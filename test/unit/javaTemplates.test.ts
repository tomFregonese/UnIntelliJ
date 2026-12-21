import { describe, expect, it } from 'vitest';
import { javaScope } from '../../src/templates/javaScope';
import { elementName, importEdit, JAVA_TEMPLATES, templatesAt, typeArguments } from '../../src/templates/javaTemplates';

const CLASS = `package demo;

import java.util.List;
import java.util.Map;

public class UserService extends Base<User> {
    private static final int[] SIZES = {1, 2};
    private final Map<String, List<User>> groups = new HashMap<>();

    @Override
    public void save(String prefix, List<User> users) throws IOException {
        int i = 0;
        if (a < b && c > d) { int hidden = 1; }
`;
const names = (before: string) => templatesAt(javaScope(before)).map((t) => t.name);
const body = (name: string, before: string) => JAVA_TEMPLATES.find((t) => t.name === name)!.body(javaScope(before));

describe('javaScope', () => {
  it('knows the class, the method, its parameters and the visible variables', () => {
    const scope = javaScope(CLASS);
    expect(scope).toMatchObject({ place: 'statement', className: 'UserService', methodName: 'save' });
    expect(scope.parameters).toEqual([{ name: 'prefix', type: 'String' }, { name: 'users', type: 'List<User>' }]);
    expect(scope.variables).toEqual([
      { name: 'i', type: 'int' },
      { name: 'users', type: 'List<User>' },
      { name: 'prefix', type: 'String' },
      { name: 'groups', type: 'Map<String, List<User>>' },
      { name: 'SIZES', type: 'int[]' },
    ]);
  });

  it('tells declarations, statements and expressions apart', () => {
    const place = (code: string) => javaScope(code).place;
    expect(place('class A { ')).toBe('declaration');
    expect(place('class A { int x; ')).toBe('declaration');
    expect(place('class A { public ')).toBe('none');
    expect(place('class A { void m() { ')).toBe('statement');
    expect(place('class A { void m() { if (x) ')).toBe('statement');
    expect(place('class A { void m() { foo() ')).toBe('none');
    expect(place('class A { void m() { switch (x) { case 1: ')).toBe('statement');
    expect(place('class A { void m() { run(() -> { ')).toBe('statement');
    expect(place('class A { void m() { int x = ')).toBe('expression');
    expect(place('class A { void m() { return ')).toBe('expression');
    expect(place('class A { void m() { user.')).toBe('none');
    expect(place('class A { void m() { sort(new Comparator<User>() { ')).toBe('declaration');
    expect(place('class A { static { ')).toBe('statement');
    expect(place('record Point(int x, int y) { ')).toBe('declaration');
    expect(place('')).toBe('none');
  });

  it('stays out of comments and strings', () => {
    expect(javaScope('class A { void m() { // ').place).toBe('none');
    expect(javaScope('class A { /* ').place).toBe('none');
    expect(javaScope('class A { void m() { x = "').place).toBe('none');
  });

  it('forgets the variables of a closed block and keeps those of a loop', () => {
    const variables = (code: string) => javaScope(code).variables.map((v) => v.name);
    expect(variables('class A { void m() { for (User u : users) { ')).toEqual(['u']);
    expect(variables('class A { void m() { for (User u : users) { } ')).toEqual([]);
    expect(variables('class A { void m() { try (Reader r = open()) { ')).toEqual(['r']);
  });
});

describe('Java live templates', () => {
  it('are offered where IntelliJ offers them', () => {
    expect(names(CLASS)).toEqual(expect.arrayContaining(['sout', 'iter', 'fori', 'ifn', 'inn', 'thr', 'St', 'else-if']));
    expect(names(CLASS)).not.toContain('psvm');
    expect(names('class A { ')).toEqual(['psvm', 'main', 'psf', 'prsf', 'psfi', 'psfs', 'geti', 'St']);
    expect(names('class A { void m() { int x; ')).not.toContain('else-if');
    expect(names('class A { void m() { users.forEach(')).toEqual(['soutc', 'serrc', 'lst', 'toar']);
    expect(names('class A { void m() { if (')).not.toContain('soutc');
  });

  it('loops over the nearest list with the type and the name of its elements', () => {
    expect(body('iter', CLASS)).toBe('for (User ${3:user} : ${1:users}) {\n\t$0\n}');
    expect(body('iter', 'class A { void m() { ')).toBe('for (${2:Object} ${3:item} : $1) {\n\t$0\n}');
    expect(body('itar', CLASS)).toBe('for (int ${1:j} = 0; $1 < ${2:SIZES}.length; $1++) {\n\tint ${4:i} = $2[$1];\n\t$0\n}'.replace('${4:i}', '${4:item}'));
    expect(body('itm', CLASS)).toContain('for (Map.Entry<String, List<User>> ${2:entry} : ${1:groups}.entrySet())');
  });

  it('takes a free index name', () => {
    expect(body('fori', CLASS)).toBe('for (int ${1:j} = 0; $1 < $2; $1++) {\n\t$0\n}');
    expect(body('fori', 'class A { void m() { ')).toContain('${1:i}');
  });

  it('prints the method and its parameters', () => {
    expect(body('soutm', CLASS)).toBe('System.out.println("UserService.save");');
    expect(body('soutp', CLASS)).toBe('System.out.println("prefix = " + prefix + ", users = " + users);');
    expect(body('soutv', CLASS)).toBe('System.out.println("$1 = " + ${1:i});');
  });

  it('has unique names', () => {
    expect(new Set(JAVA_TEMPLATES.map((t) => t.name)).size).toBe(JAVA_TEMPLATES.length);
  });
});

describe('helpers', () => {
  it('reads type arguments and names elements', () => {
    expect(typeArguments('Map<String, List<? extends User>>')).toEqual(['String', 'List<? extends User>']);
    expect(typeArguments('List<? extends User>')).toEqual(['User']);
    const scope = javaScope('class A { void m() { ');
    expect(elementName('entries', 'Entry', scope)).toBe('entry');
    expect(elementName('list', 'OrderLine', scope)).toBe('orderLine');
    expect(elementName('list', 'String', scope)).toBe('s');
  });

  it('adds a missing import after the others', () => {
    expect(importEdit(CLASS, 'java.util.List')).toBeUndefined();
    expect(importEdit('package a;\nimport java.util.*;\n', 'java.util.Map')).toBeUndefined();
    const edit = importEdit(CLASS, 'java.util.Iterator')!;
    expect(CLASS.slice(0, edit.offset) + edit.text).toMatch(/import java\.util\.Map;\nimport java\.util\.Iterator;$/);
    expect(importEdit('package a;\nclass A {}', 'x.B')).toEqual({ offset: 10, text: '\n\nimport x.B;' });
    expect(importEdit('class A {}', 'x.B')).toEqual({ offset: 0, text: 'import x.B;\n\n' });
  });
});
