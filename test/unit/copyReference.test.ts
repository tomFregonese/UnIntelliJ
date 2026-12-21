import { describe, expect, it } from 'vitest';
import { referenceAt } from '../../src/editor/referenceLogic';

const JAVA = `package com.acme;

public class UserService {
    private int count;
    static class Cache { }
    void save(User user) { }
}
`;
const at = (path: string, text: string, name: string) => {
  const lines = text.split('\n');
  const line = lines.findIndex((l) => l.includes(name));
  return referenceAt(path, text, line, lines[line].indexOf(name) + 1);
};

describe('referenceAt', () => {
  it('gives the qualified name in Java', () => {
    expect(at('src/UserService.java', JAVA, 'UserService')).toBe('com.acme.UserService');
    expect(at('src/UserService.java', JAVA, 'save')).toBe('com.acme.UserService#save');
    expect(at('src/UserService.java', JAVA, 'count')).toBe('com.acme.UserService#count');
    expect(at('src/UserService.java', JAVA, 'Cache')).toBe('com.acme.UserService.Cache');
    expect(at('Main.java', 'class Main { void run() {} }', 'run')).toBe('Main#run');
  });

  it('gives the file and the name elsewhere', () => {
    const text = 'export class A {\n  go() {}\n}\nexport function run() {}\n';
    expect(at('src/a.ts', text, 'go')).toBe('src/a.ts:A.go');
    expect(at('src/a.ts', text, 'run')).toBe('src/a.ts:run');
  });

  it('gives nothing where no name is declared', () => {
    expect(referenceAt('src/UserService.java', JAVA, 0, 0)).toBeUndefined();
    expect(referenceAt('notes.txt', 'save', 0, 1)).toBeUndefined();
  });
});
