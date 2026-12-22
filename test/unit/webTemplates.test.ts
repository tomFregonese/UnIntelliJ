import { describe, expect, it } from 'vitest';
import { htmlPlace, HTML_TEMPLATES, SCRIPT_TEMPLATES, scriptImportEdit, scriptPlace, webTemplatesAt } from '../../src/templates/webTemplates';

const apply = (text: string, edit: { offset: number; text: string } | undefined) => (edit ? text.slice(0, edit.offset) + edit.text + text.slice(edit.offset) : text);

describe('TypeScript and Angular live templates', () => {
  it('knows where a statement, a member or a declaration fits', () => {
    expect(scriptPlace('')).toBe('file');
    expect(scriptPlace("import { A } from 'a'\n\n")).toBe('file');
    expect(scriptPlace('export class A {\n  x = 1;\n  ')).toBe('member');
    expect(scriptPlace('@Component({ selector: "a" })\nexport class A extends B {\n  constructor(private readonly b: B) {}\n\n  ')).toBe('member');
    expect(scriptPlace('class A {\n  run(): void {\n    ')).toBe('statement');
    expect(scriptPlace('const run = () => {\n  start()\n  ')).toBe('statement');
    expect(scriptPlace('if (a) {\n}\n')).toBe('file');
    expect(scriptPlace('class A { run() { items.forEach((i) => { ')).toBe('statement');
  });

  it('offers nothing in the middle of an expression, an object, a string or a comment', () => {
    for (const before of ['const a = ', 'a.', 'run(', 'const o = {\n  ', 'const o = [\n  ', 'const s = "', '// ', 'const a =\n  ', 'interface A {\n  ', 'items\n  .map(x).']) {
      expect(scriptPlace(before), before).toBeUndefined();
    }
  });

  it('tells a tag being written from the content', () => {
    expect(htmlPlace('<div ')).toBe('attribute');
    expect(htmlPlace('<li class="a > b"\n    ')).toBe('attribute');
    expect(htmlPlace('<li *ngIf="a" ')).toBe('attribute');
    expect(htmlPlace('')).toBe('content');
    expect(htmlPlace('<ul>\n  ')).toBe('content');
    expect(htmlPlace('<li *ngIf="a > b">\n')).toBe('content');
    for (const before of ['<', '<di', '<div class="', '<div class', '<!-- ', '<p>{{ ', '<script>\n']) {
      expect(htmlPlace(before), before).toBeUndefined();
    }
  });

  it('keeps the Angular ones for Angular projects', () => {
    const names = (angular: boolean) => webTemplatesAt('script', '', angular).map((t) => t.name);
    expect(names(false)).toEqual(['iter', 'itar', 'itin', 'fori', 'log', 'logv']);
    expect(names(true)).toContain('a-component');
    expect(names(true)).not.toContain('a-ngOnInit');
    expect(webTemplatesAt('html', '<ul>', false)).toEqual([]);
  });

  it('completes the import of a module or adds one', () => {
    expect(apply("import { Component } from '@angular/core';\n", scriptImportEdit("import { Component } from '@angular/core';\n", '@angular/core', ['Component', 'Input']))).toBe("import { Component, Input } from '@angular/core';\n");
    expect(apply("import {\n  A,\n} from 'm';\n", scriptImportEdit("import {\n  A,\n} from 'm';\n", 'm', ['B']))).toBe("import {\n  A, B\n} from 'm';\n");
    expect(scriptImportEdit("import { type A } from 'm';\n", 'm', ['A'])).toBeUndefined();
    expect(apply("import { X } from 'x';\n\nclass A {}\n", scriptImportEdit("import { X } from 'x';\n\nclass A {}\n", 'm', ['B']))).toBe("import { X } from 'x';\nimport { B } from 'm';\n\nclass A {}\n");
    expect(apply('', scriptImportEdit('', 'm', ['B']))).toBe("import { B } from 'm';\n\n");
  });

  it('has balanced bodies and no duplicate name', () => {
    for (const list of [SCRIPT_TEMPLATES, HTML_TEMPLATES]) {
      expect(new Set(list.map((t) => t.name)).size).toBe(list.length);
      for (const { name, body } of list) {
        expect(body.split('{').length, name).toBe(body.split('}').length);
      }
    }
  });
});
