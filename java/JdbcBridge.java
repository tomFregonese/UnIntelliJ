import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.sql.Array;
import java.sql.Blob;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Types;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * UnIntelliJ's link to databases that only have a JDBC driver (H2): the driver is on the class path,
 * requests come as JSON lines on standard input, answers go as JSON lines on standard output.
 *
 * <p>Requests: {"id", "op": "connect" | "query" | "close" | "cancel", "conn", ...}. Each connection
 * runs its requests in order on its own thread; "cancel" is handled at once (Statement.cancel).
 * BEGIN / COMMIT / ROLLBACK switch JDBC's auto-commit, as the SQL editor's transactions expect.
 */
public final class JdbcBridge {
  private static final PrintStream OUT = new PrintStream(System.out, true, StandardCharsets.UTF_8);
  private static final Map<String, Session> SESSIONS = new ConcurrentHashMap<>();
  private static final Pattern BEGIN = Pattern.compile("^\\s*(BEGIN|START\\s+TRANSACTION)(\\s+TRANSACTION|\\s+WORK)?\\s*;?\\s*$", Pattern.CASE_INSENSITIVE);
  private static final Pattern COMMIT = Pattern.compile("^\\s*(COMMIT|END)(\\s+TRANSACTION|\\s+WORK)?\\s*;?\\s*$", Pattern.CASE_INSENSITIVE);
  private static final Pattern ROLLBACK = Pattern.compile("^\\s*ROLLBACK(\\s+TRANSACTION|\\s+WORK)?\\s*;?\\s*$", Pattern.CASE_INSENSITIVE);

  private static final class Session {
    final ExecutorService worker = Executors.newSingleThreadExecutor();
    volatile Connection connection;
    volatile Statement running;
  }

  public static void main(String[] args) throws Exception {
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    String line;
    while ((line = in.readLine()) != null) {
      if (line.isBlank()) {
        continue;
      }
      Map<String, Object> request;
      try {
        @SuppressWarnings("unchecked")
        Map<String, Object> parsed = (Map<String, Object>) new Json(line).value();
        request = parsed;
      } catch (RuntimeException e) {
        continue;
      }
      handle(request);
    }
    for (Session session : SESSIONS.values()) {
      try {
        if (session.connection != null) {
          session.connection.close();
        }
      } catch (SQLException ignored) {
        // Closing anyway.
      }
    }
    System.exit(0);
  }

  private static void handle(Map<String, Object> request) {
    Object id = request.get("id");
    String op = String.valueOf(request.get("op"));
    String conn = String.valueOf(request.get("conn"));
    if (op.equals("cancel")) {
      Session session = SESSIONS.get(conn);
      Statement running = session == null ? null : session.running;
      try {
        if (running != null) {
          running.cancel();
        }
        reply(id, Map.of("ok", true));
      } catch (SQLException e) {
        fail(id, e);
      }
      return;
    }
    Session session = op.equals("connect") ? SESSIONS.computeIfAbsent(conn, k -> new Session()) : SESSIONS.get(conn);
    if (session == null) {
      replyError(id, "Not connected");
      return;
    }
    session.worker.submit(() -> {
      try {
        switch (op) {
          case "connect":
            connect(session, request);
            reply(id, Map.of("ok", true, "version", session.connection.getMetaData().getDatabaseProductName() + " " + session.connection.getMetaData().getDatabaseProductVersion()));
            break;
          case "query":
            reply(id, query(session, request));
            break;
          case "close":
            SESSIONS.remove(conn);
            if (session.connection != null) {
              session.connection.close();
            }
            reply(id, Map.of("ok", true));
            session.worker.shutdown();
            break;
          default:
            replyError(id, "Unknown operation " + op);
        }
      } catch (SQLException e) {
        fail(id, e);
      } catch (Throwable e) {
        replyError(id, String.valueOf(e));
      }
    });
  }

  private static void connect(Session session, Map<String, Object> request) throws SQLException {
    Properties properties = new Properties();
    if (request.get("user") != null) {
      properties.setProperty("user", String.valueOf(request.get("user")));
    }
    properties.setProperty("password", request.get("password") == null ? "" : String.valueOf(request.get("password")));
    session.connection = DriverManager.getConnection(String.valueOf(request.get("url")), properties);
    session.connection.setAutoCommit(true);
  }

  private static Map<String, Object> query(Session session, Map<String, Object> request) throws SQLException {
    Connection connection = session.connection;
    String sql = String.valueOf(request.get("sql"));
    boolean raw = Boolean.TRUE.equals(request.get("raw"));
    Map<String, Object> result = new LinkedHashMap<>();
    if (BEGIN.matcher(sql).matches()) {
      connection.setAutoCommit(false);
      return command(result, "BEGIN", null);
    }
    if (COMMIT.matcher(sql).matches() || ROLLBACK.matcher(sql).matches()) {
      boolean commit = COMMIT.matcher(sql).matches();
      if (!connection.getAutoCommit()) {
        if (commit) {
          connection.commit();
        } else {
          connection.rollback();
        }
        connection.setAutoCommit(true);
      }
      return command(result, commit ? "COMMIT" : "ROLLBACK", null);
    }
    @SuppressWarnings("unchecked")
    List<Object> params = (List<Object>) request.getOrDefault("params", List.of());
    long started = System.nanoTime();
    try (PreparedStatement statement = connection.prepareStatement(sql)) {
      for (int i = 0; i < params.size(); i++) {
        Object value = params.get(i);
        if (value == null) {
          statement.setNull(i + 1, java.sql.Types.NULL);
        } else if (value instanceof Double) {
          double d = (Double) value;
          if (d == Math.rint(d) && Math.abs(d) < 9e15) {
            statement.setLong(i + 1, (long) d);
          } else {
            statement.setDouble(i + 1, d);
          }
        } else if (value instanceof Boolean) {
          statement.setBoolean(i + 1, (Boolean) value);
        } else {
          statement.setString(i + 1, String.valueOf(value));
        }
      }
      session.running = statement;
      boolean rows = statement.execute();
      if (!rows) {
        long count = statement.getLargeUpdateCount();
        return command(result, firstWord(sql), count < 0 ? null : count);
      }
      try (ResultSet set = statement.getResultSet()) {
        ResultSetMetaData meta = set.getMetaData();
        int n = meta.getColumnCount();
        List<Object> columns = new ArrayList<>();
        for (int i = 1; i <= n; i++) {
          columns.add(meta.getColumnLabel(i));
        }
        List<Object> data = new ArrayList<>();
        while (set.next()) {
          List<Object> row = new ArrayList<>(n);
          for (int i = 1; i <= n; i++) {
            row.add(raw ? text(set, i) : cell(set, meta, i));
          }
          data.add(row);
        }
        result.put("columns", columns);
        result.put("rows", data);
        result.put("rowCount", data.size());
        result.put("command", "SELECT");
        result.put("durationMs", (System.nanoTime() - started) / 1_000_000);
        return result;
      }
    } finally {
      session.running = null;
    }
  }

  private static Map<String, Object> command(Map<String, Object> result, String command, Long count) {
    result.put("columns", List.of());
    result.put("rows", List.of());
    result.put("rowCount", count);
    result.put("command", command);
    return result;
  }

  private static String firstWord(String sql) {
    String trimmed = sql.replaceAll("(?s)^(\\s|--[^\\n]*\\n|/\\*.*?\\*/)+", "");
    int end = 0;
    while (end < trimmed.length() && Character.isLetter(trimmed.charAt(end))) {
      end++;
    }
    return trimmed.substring(0, end).toUpperCase();
  }

  /** A cell: dates, times and JSON as the database writes them, other values by their Java type. */
  private static Object cell(ResultSet set, ResultSetMetaData meta, int column) throws SQLException {
    Object value = set.getObject(column);
    if (value instanceof java.util.Date || value instanceof java.time.temporal.TemporalAccessor || "JSON".equalsIgnoreCase(meta.getColumnTypeName(column))) {
      return set.getString(column);
    }
    return value(value);
  }

  /** A cell as the database's text, but booleans in lower case and binary data that is not text in hexadecimal. */
  private static Object text(ResultSet set, int column) throws SQLException {
    String text = set.getString(column);
    if (text != null && text.indexOf('\uFFFD') >= 0) {
      Object value = set.getObject(column);
      if (value instanceof byte[] || value instanceof Blob) {
        return value(set.getBytes(column));
      }
    }
    return text != null && set.getMetaData().getColumnType(column) == Types.BOOLEAN ? text.toLowerCase() : text;
  }

  /** JSON form of a column value: numbers that fit, booleans, arrays; anything else as its text. */
  private static Object value(Object value) throws SQLException {
    if (value == null || value instanceof Boolean || value instanceof String) {
      return value;
    }
    if (value instanceof Integer || value instanceof Short || value instanceof Byte) {
      return ((Number) value).longValue();
    }
    if (value instanceof Long) {
      long l = (Long) value;
      return Math.abs(l) <= 9007199254740991L ? (Object) l : Long.toString(l);
    }
    if (value instanceof Double || value instanceof Float) {
      double d = ((Number) value).doubleValue();
      return Double.isFinite(d) ? (Object) d : Double.toString(d);
    }
    if (value instanceof BigDecimal) {
      return ((BigDecimal) value).toPlainString();
    }
    if (value instanceof BigInteger) {
      return value.toString();
    }
    if (value instanceof byte[]) {
      StringBuilder hex = new StringBuilder("\\x");
      for (byte b : (byte[]) value) {
        hex.append(String.format("%02x", b));
      }
      return hex.toString();
    }
    if (value instanceof Array) {
      Object[] items = (Object[]) ((Array) value).getArray();
      List<Object> list = new ArrayList<>();
      for (Object item : items) {
        list.add(value(item));
      }
      return list;
    }
    if (value instanceof Object[]) {
      List<Object> list = new ArrayList<>();
      for (Object item : (Object[]) value) {
        list.add(value(item));
      }
      return list;
    }
    return value.toString();
  }

  private static void fail(Object id, SQLException e) {
    // H2 appends the statement to its messages: the SQL editor already shows it.
    String message = String.valueOf(e.getMessage()).replaceFirst("(?s);\\s*SQL statement:.*$", "");
    Map<String, Object> error = new LinkedHashMap<>();
    error.put("message", message);
    error.put("sqlState", e.getSQLState());
    error.put("code", e.getErrorCode());
    reply(id, Map.of("error", error));
  }

  private static void replyError(Object id, String message) {
    reply(id, Map.of("error", Map.of("message", message)));
  }

  private static void reply(Object id, Map<String, Object> body) {
    Map<String, Object> message = new LinkedHashMap<>();
    message.put("id", id);
    message.putAll(body);
    String text = Json.write(message);
    synchronized (OUT) {
      OUT.println(text);
    }
  }

  /** Just enough JSON for the requests and answers. */
  static final class Json {
    private final String text;
    private int at;

    Json(String text) {
      this.text = text;
    }

    Object value() {
      skip();
      char c = text.charAt(at);
      switch (c) {
        case '{': {
          at++;
          Map<String, Object> map = new LinkedHashMap<>();
          skip();
          if (text.charAt(at) == '}') {
            at++;
            return map;
          }
          while (true) {
            skip();
            String key = string();
            skip();
            expect(':');
            map.put(key, value());
            skip();
            if (text.charAt(at) == ',') {
              at++;
              continue;
            }
            expect('}');
            return map;
          }
        }
        case '[': {
          at++;
          List<Object> list = new ArrayList<>();
          skip();
          if (text.charAt(at) == ']') {
            at++;
            return list;
          }
          while (true) {
            list.add(value());
            skip();
            if (text.charAt(at) == ',') {
              at++;
              continue;
            }
            expect(']');
            return list;
          }
        }
        case '"':
          return string();
        case 't':
          at += 4;
          return Boolean.TRUE;
        case 'f':
          at += 5;
          return Boolean.FALSE;
        case 'n':
          at += 4;
          return null;
        default: {
          int start = at;
          while (at < text.length() && "+-0123456789.eE".indexOf(text.charAt(at)) >= 0) {
            at++;
          }
          return Double.parseDouble(text.substring(start, at));
        }
      }
    }

    private String string() {
      expect('"');
      StringBuilder out = new StringBuilder();
      while (true) {
        char c = text.charAt(at++);
        if (c == '"') {
          return out.toString();
        }
        if (c != '\\') {
          out.append(c);
          continue;
        }
        char e = text.charAt(at++);
        switch (e) {
          case 'n':
            out.append('\n');
            break;
          case 'r':
            out.append('\r');
            break;
          case 't':
            out.append('\t');
            break;
          case 'b':
            out.append('\b');
            break;
          case 'f':
            out.append('\f');
            break;
          case 'u':
            out.append((char) Integer.parseInt(text.substring(at, at + 4), 16));
            at += 4;
            break;
          default:
            out.append(e);
        }
      }
    }

    private void skip() {
      while (at < text.length() && Character.isWhitespace(text.charAt(at))) {
        at++;
      }
    }

    private void expect(char c) {
      if (text.charAt(at) != c) {
        throw new IllegalArgumentException("Expected " + c + " at " + at);
      }
      at++;
    }

    static String write(Object value) {
      StringBuilder out = new StringBuilder();
      write(value, out);
      return out.toString();
    }

    private static void write(Object value, StringBuilder out) {
      if (value == null) {
        out.append("null");
      } else if (value instanceof String) {
        out.append('"');
        for (char c : ((String) value).toCharArray()) {
          switch (c) {
            case '"':
              out.append("\\\"");
              break;
            case '\\':
              out.append("\\\\");
              break;
            case '\n':
              out.append("\\n");
              break;
            case '\r':
              out.append("\\r");
              break;
            case '\t':
              out.append("\\t");
              break;
            default:
              if (c < 0x20 || c == 0x2028 || c == 0x2029) {
                out.append(String.format("\\u%04x", (int) c));
              } else {
                out.append(c);
              }
          }
        }
        out.append('"');
      } else if (value instanceof Boolean || value instanceof Long || value instanceof Integer) {
        out.append(value);
      } else if (value instanceof Double) {
        double d = (Double) value;
        out.append(d == Math.rint(d) && Math.abs(d) < 1e15 ? Long.toString((long) d) : Double.toString(d));
      } else if (value instanceof Map) {
        out.append('{');
        boolean first = true;
        for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
          if (!first) {
            out.append(',');
          }
          first = false;
          write(String.valueOf(entry.getKey()), out);
          out.append(':');
          write(entry.getValue(), out);
        }
        out.append('}');
      } else if (value instanceof List) {
        out.append('[');
        boolean first = true;
        for (Object item : (List<?>) value) {
          if (!first) {
            out.append(',');
          }
          first = false;
          write(item, out);
        }
        out.append(']');
      } else {
        write(String.valueOf(value), out);
      }
    }
  }
}
