import { describe, expect, it } from 'vitest';
import { commentSyntax, findTodos, languageOfFile } from '../../src/editor/todoLogic';

/** The highlighted texts. */
const todos = (text: string, language: string) => findTodos(text, commentSyntax(language)!).map(([s, e]) => text.slice(s, e));

describe('TODO highlighting', () => {
  it('Java/TypeScript: line and block comments, to the end of the line, any case', () => {
    const java = `class A {
  // TODO: rename this
  int x = 1; // fixme later
  /* first line
   * todo check the null case
   * not this line */
  /** TODO in javadoc */
  String s = "// TODO not a comment";
  String t = "a \\" // TODO still a string";
  // TODOS and mastodon are not matches
}`;
    expect(todos(java, 'java')).toEqual(['TODO: rename this', 'fixme later', 'todo check the null case', 'TODO in javadoc']);
    expect(todos('const u = `// TODO no`; // TODO yes', 'typescript')).toEqual(['TODO yes']);
  });

  it('HTML and XML comments, apostrophes in text', () => {
    const html = `<p>L'utilisateur</p>\n<!-- TODO: traduire -->\n<div>TODO in text</div>\n<!--\n  todo multi\n-->`;
    expect(todos(html, 'html')).toEqual(['TODO: traduire', 'todo multi']);
  });

  it('# comments: YAML, properties, Python, SQL', () => {
    expect(todos('a: "x # TODO no"\nb: c#TODO no\n# TODO yes\nd: e # todo also', 'yaml')).toEqual(['TODO yes', 'todo also']);
    expect(todos("message=l'id # TODO not a comment\n# TODO comment\n! fixme too", 'properties')).toEqual(['TODO comment', 'fixme too']);
    expect(todos("s = 'it''s'  # TODO py", 'python')).toEqual(['TODO py']);
    expect(todos("SELECT 1 -- TODO index\n/* FIXME */ SELECT '-- TODO no'", 'sql')).toEqual(['TODO index', 'FIXME']);
  });

  it('an unclosed string ends with its line, CRLF is not highlighted', () => {
    expect(todos('String s = "oops\r\n// TODO next line\r\n', 'java')).toEqual(['TODO next line']);
  });

  it('knows the language of a file from its name', () => {
    expect(['/a/B.java', '/a/x.spec.ts', '/a/Dockerfile', '/a.b/README.MD', '/a/data.json', '/a.java/noext'].map(languageOfFile)).toEqual(['java', 'typescript', 'dockerfile', 'markdown', undefined, undefined]);
  });

  it('unknown languages are left alone', () => {
    expect(commentSyntax('plaintext')).toBeUndefined();
  });
});
