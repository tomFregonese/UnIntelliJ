import { describe, expect, it } from 'vitest';
import { javaScope } from '../../src/templates/javaScope';
import { postfixTarget, postfixTemplates, variableName } from '../../src/templates/postfixLogic';

const JAVA = 'class A {\n    void m(List<User> users, int count, boolean ready, User owner) {\n        ';
const java = (code: string) => {
  const before = JAVA + code;
  return postfixTemplates(before, 'java', (offset) => javaScope(before.slice(0, offset)));
};
const ts = (code: string) => postfixTemplates(code, 'ts');
const names = (list: ReturnType<typeof ts>) => list.map((a) => a.template.name);
const body = (list: ReturnType<typeof ts>, name: string) => list.find((a) => a.template.name === name)?.body;

describe('postfixTarget', () => {
  const read = (code: string, language: 'java' | 'ts' = 'ts') => {
    const target = postfixTarget(code, language);
    return target && { operand: code.slice(target.operand), statement: target.statement === undefined ? undefined : code.slice(target.statement) };
  };

  it('takes the operand and the whole expression of the statement', () => {
    expect(read('foo(); user.name')).toEqual({ operand: 'user.name', statement: 'user.name' });
    expect(read('{ a + this.b(1, 2)[0].c')).toEqual({ operand: 'this.b(1, 2)[0].c', statement: 'a + this.b(1, 2)[0].c' });
    expect(read('; a >= b')).toEqual({ operand: 'b', statement: 'a >= b' });
    expect(read('; new Map<string, User>(x)')).toEqual({ operand: 'new Map<string, User>(x)', statement: 'new Map<string, User>(x)' });
    expect(read('; await fetch(url)')).toEqual({ operand: 'fetch(url)', statement: 'await fetch(url)' });
    expect(read('; !user?.active')).toEqual({ operand: 'user?.active', statement: '!user?.active' });
    expect(read('if (x) y')).toEqual({ operand: 'y', statement: 'y' });
  });

  it('has no statement when the expression is part of something else', () => {
    for (const code of ['const x = foo', 'x += foo', 'call(foo', 'return foo', 'a ? b : foo', '[1, foo', 'x => foo']) {
      expect(read(code), code).toEqual({ operand: 'foo', statement: undefined });
    }
    expect(read('User user', 'java')).toEqual({ operand: 'user', statement: undefined });
  });

  it('accepts a line without a semicolon before it in TypeScript only', () => {
    expect(read('const a = 1\nfoo()')?.statement).toBe('foo()');
    expect(read('list\n  .map(x)')?.statement).toBe('list\n  .map(x)');
    expect(read('a &&\n  b')?.statement).toBe('a &&\n  b');
    expect(read('a b\nfoo()', 'java')?.statement).toBeUndefined();
  });

  it('gives nothing in comments, strings, and after a condition', () => {
    for (const code of ['// foo', '/* foo', "'foo", 'if (a)', 'return', 'x = ', '']) {
      expect(read(code), code).toBeUndefined();
    }
  });
});

describe('postfix templates in Java', () => {
  it('use the type of the variable', () => {
    expect(body(java('users'), 'for')).toBe('for (User ${1:user} : users) {\n\t$0\n}');
    expect(body(java('users'), 'fori')).toBe('for (int ${1:i} = 0; $1 < users.size(); $1++) {\n\t$0\n}');
    expect(body(java('count'), 'fori')).toBe('for (int ${1:i} = 0; $1 < count; $1++) {\n\t$0\n}');
    expect(names(java('count'))).not.toContain('null');
    expect(names(java('users'))).not.toContain('if');
    expect(names(java('ready'))).toEqual(expect.arrayContaining(['if', 'else', 'while', 'not']));
    expect(body(java('new StringBuilder(count)'), 'var')).toBe('StringBuilder ${1:stringBuilder} = new StringBuilder(count);$0');
    expect(body(java('user.getName()'), 'var')).toBe('var ${1:name} = user.getName();$0');
  });

  it('negate and compare a whole condition', () => {
    expect(body(java('count > 0 && ready'), 'else')).toBe('if (!(count > 0 && ready)) {\n\t$0\n}');
    expect(body(java('!ready'), 'else')).toBe('if (ready) {\n\t$0\n}');
    expect(body(java('owner'), 'nn')).toBe('if (owner != null) {\n\t$0\n}');
  });

  it('keep statements out of expressions and class bodies', () => {
    const inside = names(java('int x = user.age()'));
    expect(inside).toEqual(expect.arrayContaining(['cast', 'par', 'arg', 'opt']));
    expect(inside).not.toContain('return');
    const field = 'class A {\n  foo';
    expect(names(postfixTemplates(field, 'java', (offset) => javaScope(field.slice(0, offset))))).not.toContain('return');
  });

  it('offer `new` on a type name only', () => {
    expect(names(java('User'))).toEqual(['new']);
    expect(names(java('owner'))).not.toContain('new');
  });

  it('quote the expression printed by soutv', () => {
    expect(body(java('user.get("a")'), 'soutv')).toBe('System.out.println("user.get(\\\\"a\\\\") = " + user.get("a"));$0');
  });
});

describe('postfix templates in TypeScript', () => {
  it('write TypeScript', () => {
    expect(body(ts('users'), 'forof')).toBe('for (const ${1:user} of users) {\n\t$0\n}');
    expect(body(ts('getUser()'), 'const')).toBe('const ${1:user} = getUser();$0');
    expect(body(ts('a.b'), 'notnull')).toBe('if (a.b !== null) {\n\t$0\n}');
    expect(body(ts('a.b'), 'log')).toBe('console.log(a.b);$0');
    expect(names(ts('a.b'))).not.toContain('sout');
  });

  it('protect the snippet characters and remove the indentation VS Code adds back', () => {
    expect(body(ts('  $el\n    .find(x)'), 'return')).toBe('return \\$el\n  .find(x);$0');
  });
});

describe('variableName', () => {
  it('names a value after the call that gives it', () => {
    const scope = javaScope('class A { void m(String name) { ');
    expect(variableName('repo.findAll()', scope)).toBe('all');
    expect(variableName('new OrderLine(a, b)', scope)).toBe('orderLine');
    expect(variableName('user.getName()', scope)).toBe('value');
    expect(variableName('load(1)', scope)).toBe('value');
    expect(variableName('findUser(1)', scope)).toBe('user');
  });
});
