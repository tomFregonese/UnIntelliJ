import { describe, expect, it } from 'vitest';
import { oneLine, PastQuery, withQuery } from '../../src/database/queryHistoryLogic';

const run = (...statements: string[]): PastQuery[] => statements.reduce<PastQuery[]>((history, sql, i) => withQuery(history, sql, i), []);

describe('withQuery', () => {
  it('puts the latest statement first, once', () => {
    expect(run('a', 'b', 'a')).toEqual([
      { sql: 'a', at: 2 },
      { sql: 'b', at: 1 },
    ]);
  });

  it('keeps the last 100', () => {
    const history = run(...Array.from({ length: 120 }, (_, i) => `select ${i}`));
    expect(history).toHaveLength(100);
    expect(history[99].sql).toBe('select 20');
  });

  it('leaves out passwords and loaded data', () => {
    expect(run("create role bob login PASSWORD 'x'", "alter user bob password E'x'", 'alter role bob password $$x$$', "SET PASSWORD = 'x'", `insert into a values ('${'x'.repeat(10_000)}')`)).toEqual([]);
    expect(run('select password from users', "select * from users where password_hash = 'x'")).toHaveLength(2);
  });
});

describe('oneLine', () => {
  it('fits a statement on a line', () => {
    expect(oneLine('select a\n  from b')).toBe('select a from b');
    expect(oneLine('x'.repeat(300))).toHaveLength(201);
  });
});
