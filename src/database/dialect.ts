/**
 * What differs between the supported databases: catalog queries of the Database tool window, the
 * SQL editor and the table editor, and session statements. Parameters are written `$1`, `$2`…
 * everywhere (JDBC sessions turn them into `?`). Pure: no `vscode` import.
 */
import type { Driver } from './dataSourceLogic';

export interface Dialect {
  driver: Driver;
  /** Schema selected when none is chosen. */
  defaultSchema: string;
  /** Non-system schemas, the default one first. */
  schemasSql: string;
  /** Databases of the server, or undefined when a connection has only its own (H2). */
  databasesSql?: string;
  /** Tables (or views) of schema $1, without the partitions: name, and whether the table is partitioned. */
  tablesSql(views: boolean): string;
  /** Partitions of table $2 of schema $1, when the database has some: schema, name, values, whether it is partitioned too. */
  partitionsSql?: string;
  /** Materialized views of schema $1, listed with the views. */
  materializedViewsSql?: string;
  /** Columns of table $2 of schema $1: name, type, is_nullable ('YES' / 'NO'), default, primary key. */
  treeColumnsSql: string;
  /** Functions and procedures of schema $1: name, arguments, result (empty for a procedure). */
  routinesSql: string;
  /** Sequences of schema $1: name, type. */
  sequencesSql: string;
  /** Primary, foreign and unique keys of table $2 of schema $1: name, definition. */
  keysSql: string;
  /** Indexes of table $2 of schema $1: name, definition. */
  indexesSql: string;
  /** Columns and their tables for completion, in schema $1, without the partitions: table, column, type, table type. */
  completionSql: string;
  /** Table editor metadata, see ColumnRow (tableEdit). */
  editColumnsSql: string;
  /** Hidden columns that together find a row again in a table without primary key, and their types. */
  rowId: readonly { column: string; type: string }[];
  /** A parameter (`$1`) holding a value's text, converted to a column type. */
  cast(parameter: string, type: string): string;
  /** Statements making `schemas` (first one first) the default for unqualified names. */
  searchPathSql(schemas: readonly string[]): string[];
  /** Statement making the session read-only on the server, when the database has one. */
  readOnlySql?: string;
  /** Server name and version, for Test Connection. */
  versionSql: string;
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Columns of a table, shared by PostgreSQL and H2 (both have the standard information schema). */
const TREE_COLUMNS_SQL = `SELECT c.column_name, c.data_type, c.is_nullable, c.column_default,
        EXISTS (SELECT 1 FROM information_schema.key_column_usage k JOIN information_schema.table_constraints tc
                ON tc.constraint_name = k.constraint_name AND tc.table_schema = k.table_schema
                WHERE tc.constraint_type = 'PRIMARY KEY' AND k.table_schema = c.table_schema AND k.table_name = c.table_name AND k.column_name = c.column_name)
   FROM information_schema.columns c WHERE c.table_schema = $1 AND c.table_name = $2 ORDER BY c.ordinal_position`;

const completionSql = (condition = '') => `SELECT c.table_name, c.column_name, c.data_type, t.table_type FROM information_schema.columns c
   JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
  WHERE c.table_schema = $1${condition} ORDER BY c.table_name, c.ordinal_position`;

const SEQUENCES_SQL = 'SELECT sequence_name, data_type FROM information_schema.sequences WHERE sequence_schema = $1 ORDER BY 1';

/** Keeps the partitions out of a query on information_schema.tables (`t`), which lists them like any table. */
const NOT_A_PARTITION = ` AND NOT EXISTS (SELECT 1 FROM pg_class p JOIN pg_namespace n ON n.oid = p.relnamespace
    WHERE n.nspname = t.table_schema AND p.relname = t.table_name AND p.relispartition)`;

export const POSTGRESQL: Dialect = {
  driver: 'postgresql',
  defaultSchema: 'public',
  schemasSql: `SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema' ORDER BY nspname = 'public' DESC, nspname`,
  databasesSql: 'SELECT datname FROM pg_database WHERE NOT datistemplate AND datallowconn ORDER BY datname',
  tablesSql: (views) => `SELECT t.table_name,
       EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = t.table_schema AND c.relname = t.table_name AND c.relkind = 'p')
  FROM information_schema.tables t WHERE t.table_schema = $1 AND t.table_type IN ${views ? `('VIEW')` : `('BASE TABLE', 'FOREIGN', 'LOCAL TEMPORARY')`}${NOT_A_PARTITION} ORDER BY t.table_name`,
  partitionsSql: `SELECT cn.nspname, c.relname, pg_get_expr(c.relpartbound, c.oid), c.relkind = 'p'
     FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid JOIN pg_namespace cn ON cn.oid = c.relnamespace
     JOIN pg_class t ON t.oid = i.inhparent JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = $1 AND t.relname = $2 AND c.relispartition`,
  materializedViewsSql: 'SELECT matviewname FROM pg_matviews WHERE schemaname = $1 ORDER BY 1',
  treeColumnsSql: TREE_COLUMNS_SQL,
  routinesSql: `SELECT p.proname, pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1 AND p.prokind IN ('f', 'p') ORDER BY 1, 2`,
  sequencesSql: SEQUENCES_SQL,
  keysSql: `SELECT conname, pg_get_constraintdef(c.oid) FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = $1 AND t.relname = $2 AND c.contype IN ('p', 'f', 'u') ORDER BY c.contype, conname`,
  indexesSql: 'SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = $2 ORDER BY 1',
  completionSql: completionSql(NOT_A_PARTITION),
  editColumnsSql: `SELECT a.attname AS name,
       format_type(a.atttypid, a.atttypmod) AS type,
       format_type(a.atttypid, NULL) AS cast_type,
       bt.typname AS base,
       bt.typcategory AS category,
       NOT a.attnotnull AS nullable,
       a.atthasdef AS has_default,
       a.attidentity = 'a' OR a.attgenerated <> '' AS generated,
       EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey)) AS key,
       (SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = bt.oid) AS enum_values,
       c.relkind AS relkind
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_type t ON t.oid = a.atttypid
  JOIN pg_type bt ON bt.oid = CASE WHEN t.typtype = 'd' THEN t.typbasetype ELSE t.oid END
 WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
 ORDER BY a.attnum`,
  // `ctid` is the place of a row in its own table: rows of two partitions can have the same.
  rowId: [{ column: 'tableoid', type: 'oid' }, { column: 'ctid', type: 'tid' }],
  cast: (parameter, type) => `${parameter}::${type}`,
  searchPathSql: (schemas) => [`SET search_path TO ${schemas.map(quote).join(', ')}, public`],
  readOnlySql: 'SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY',
  versionSql: 'SELECT version()',
};

export const H2: Dialect = {
  driver: 'h2',
  defaultSchema: 'PUBLIC',
  schemasSql: `SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME <> 'INFORMATION_SCHEMA' ORDER BY SCHEMA_NAME = 'PUBLIC' DESC, SCHEMA_NAME`,
  tablesSql: (views) => `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = $1 AND TABLE_TYPE IN ${views ? `('VIEW')` : `('BASE TABLE', 'GLOBAL TEMPORARY', 'LOCAL TEMPORARY')`} ORDER BY TABLE_NAME`,
  treeColumnsSql: TREE_COLUMNS_SQL,
  routinesSql: `SELECT R.ROUTINE_NAME,
       COALESCE((SELECT LISTAGG(P.DATA_TYPE, ', ') WITHIN GROUP (ORDER BY P.ORDINAL_POSITION) FROM INFORMATION_SCHEMA.PARAMETERS P
         WHERE P.SPECIFIC_SCHEMA = R.SPECIFIC_SCHEMA AND P.SPECIFIC_NAME = R.SPECIFIC_NAME), ''),
       R.DATA_TYPE
  FROM INFORMATION_SCHEMA.ROUTINES R WHERE R.ROUTINE_SCHEMA = $1 ORDER BY 1, 2`,
  sequencesSql: SEQUENCES_SQL,
  keysSql: `SELECT TC.CONSTRAINT_NAME, TC.CONSTRAINT_TYPE || ' (' || LISTAGG(K.COLUMN_NAME, ', ') WITHIN GROUP (ORDER BY K.ORDINAL_POSITION) || ')'
  FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS TC
  JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE K ON K.CONSTRAINT_SCHEMA = TC.CONSTRAINT_SCHEMA AND K.CONSTRAINT_NAME = TC.CONSTRAINT_NAME
 WHERE TC.TABLE_SCHEMA = $1 AND TC.TABLE_NAME = $2 AND TC.CONSTRAINT_TYPE IN ('PRIMARY KEY', 'FOREIGN KEY', 'UNIQUE')
 GROUP BY TC.CONSTRAINT_NAME, TC.CONSTRAINT_TYPE ORDER BY TC.CONSTRAINT_TYPE, 1`,
  indexesSql: `SELECT I.INDEX_NAME, I.INDEX_TYPE_NAME || ' (' || LISTAGG(C.COLUMN_NAME, ', ') WITHIN GROUP (ORDER BY C.ORDINAL_POSITION) || ')'
  FROM INFORMATION_SCHEMA.INDEXES I
  JOIN INFORMATION_SCHEMA.INDEX_COLUMNS C ON C.INDEX_SCHEMA = I.INDEX_SCHEMA AND C.INDEX_NAME = I.INDEX_NAME AND C.TABLE_NAME = I.TABLE_NAME
 WHERE I.TABLE_SCHEMA = $1 AND I.TABLE_NAME = $2 GROUP BY I.INDEX_NAME, I.INDEX_TYPE_NAME ORDER BY 1`,
  completionSql: completionSql(),
  // Base types and categories named like PostgreSQL's, for the table editor's cell editors. Enum
  // values are written as text (H2 converts them on assignment, an ENUM cast needs its values).
  editColumnsSql: `SELECT C.COLUMN_NAME AS "name",
       C.DATA_TYPE || CASE WHEN C.CHARACTER_MAXIMUM_LENGTH IS NOT NULL AND C.DATA_TYPE LIKE '%CHAR%' THEN '(' || C.CHARACTER_MAXIMUM_LENGTH || ')'
                           WHEN C.DATA_TYPE IN ('NUMERIC', 'DECIMAL') AND C.NUMERIC_PRECISION IS NOT NULL THEN '(' || C.NUMERIC_PRECISION || COALESCE(', ' || C.NUMERIC_SCALE, '') || ')'
                           ELSE '' END AS "type",
       CASE WHEN C.DATA_TYPE = 'ENUM' THEN 'CHARACTER VARYING'
            WHEN C.DATA_TYPE IN ('NUMERIC', 'DECIMAL') AND C.NUMERIC_PRECISION IS NOT NULL THEN C.DATA_TYPE || '(' || C.NUMERIC_PRECISION || COALESCE(', ' || C.NUMERIC_SCALE, '') || ')'
            ELSE C.DATA_TYPE END AS "cast_type",
       CASE C.DATA_TYPE WHEN 'DATE' THEN 'date' WHEN 'TIMESTAMP' THEN 'timestamp' WHEN 'TIMESTAMP WITH TIME ZONE' THEN 'timestamptz'
                        WHEN 'TIME' THEN 'time' WHEN 'TIME WITH TIME ZONE' THEN 'timetz' WHEN 'JSON' THEN 'json' WHEN 'BOOLEAN' THEN 'bool'
                        ELSE LOWER(C.DATA_TYPE) END AS "base",
       CASE WHEN C.DATA_TYPE IN ('TINYINT', 'SMALLINT', 'INTEGER', 'BIGINT', 'NUMERIC', 'DECIMAL', 'REAL', 'DOUBLE PRECISION', 'DECFLOAT') THEN 'N'
            WHEN C.DATA_TYPE = 'ENUM' THEN 'E' ELSE 'S' END AS "category",
       C.IS_NULLABLE = 'YES' AS "nullable",
       C.COLUMN_DEFAULT IS NOT NULL OR C.IS_IDENTITY = 'YES' AS "has_default",
       COALESCE(C.IS_GENERATED = 'ALWAYS', FALSE) OR COALESCE(C.IDENTITY_GENERATION = 'ALWAYS', FALSE) AS "generated",
       EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE K JOIN INFORMATION_SCHEMA.TABLE_CONSTRAINTS TC
                 ON TC.CONSTRAINT_SCHEMA = K.CONSTRAINT_SCHEMA AND TC.CONSTRAINT_NAME = K.CONSTRAINT_NAME
                WHERE TC.CONSTRAINT_TYPE = 'PRIMARY KEY' AND K.TABLE_SCHEMA = C.TABLE_SCHEMA AND K.TABLE_NAME = C.TABLE_NAME AND K.COLUMN_NAME = C.COLUMN_NAME) AS "key",
       (SELECT ARRAY_AGG(E.VALUE_NAME ORDER BY E.VALUE_ORDINAL) FROM INFORMATION_SCHEMA.ENUM_VALUES E
         WHERE E.OBJECT_SCHEMA = C.TABLE_SCHEMA AND E.OBJECT_NAME = C.TABLE_NAME AND E.OBJECT_TYPE = 'TABLE' AND E.ENUM_IDENTIFIER = C.DTD_IDENTIFIER) AS "enum_values",
       (SELECT CASE T.TABLE_TYPE WHEN 'VIEW' THEN 'v' ELSE 'r' END FROM INFORMATION_SCHEMA.TABLES T
         WHERE T.TABLE_SCHEMA = C.TABLE_SCHEMA AND T.TABLE_NAME = C.TABLE_NAME) AS "relkind"
  FROM INFORMATION_SCHEMA.COLUMNS C WHERE C.TABLE_SCHEMA = $1 AND C.TABLE_NAME = $2 ORDER BY C.ORDINAL_POSITION`,
  rowId: [{ column: '_ROWID_', type: 'BIGINT' }],
  // A JSON text is parsed with FORMAT JSON (a cast would make it a JSON string).
  cast: (parameter, type) => (type === 'JSON' ? `${parameter} FORMAT JSON` : `CAST(${parameter} AS ${type})`),
  // The first schema receives new tables, the others are searched too.
  searchPathSql: (schemas) => [`SET SCHEMA ${quote(schemas[0])}`, `SET SCHEMA_SEARCH_PATH ${[...schemas, 'PUBLIC'].map(quote).join(', ')}`],
  versionSql: `SELECT 'H2 ' || H2VERSION()`,
};

export function dialectOf(source: { driver?: Driver }): Dialect {
  return source.driver === 'h2' ? H2 : POSTGRESQL;
}
