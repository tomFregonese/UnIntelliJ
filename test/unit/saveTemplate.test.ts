import { describe, expect, it } from 'vitest';
import { templateBody, templateNames, withTemplate } from '../../src/editor/saveTemplateLogic';

describe('templateBody', () => {
  it('drops the shared indentation, the rest becomes tabs', () => {
    expect(templateBody('    if (ok) {\n        run();\n\n    }\n', '', 4)).toEqual(['if (ok) {', '\trun();', '', '}']);
  });

  it('a selection starting after the indentation', () => {
    expect(templateBody('if (ok) {\n    run();\n  }', '  ', 2)).toEqual(['if (ok) {', '\trun();', '}']);
  });

  it('mixed tabs and spaces', () => {
    expect(templateBody('\tif (ok) {\r\n\t    run();\r\n\t}', '', 4)).toEqual(['if (ok) {', '\trun();', '}']);
  });

  it('nothing is taken for a variable', () => {
    expect(templateBody('log(`${name}\\n`)', '', 2)).toEqual(['log(`\\${name}\\\\n`)']);
  });
});

describe('the snippets file', () => {
  const template = { prefix: 'sv', body: ['save();'] };

  it('is created', () => {
    expect(JSON.parse(withTemplate('', template))).toEqual({ sv: template });
  });

  it('keeps comments and other snippets', () => {
    const file = '{\n\t// mine\n\t"other": { "prefix": "o", "body": "x" },\n}\n';
    const next = withTemplate(file, template);
    expect(next).toContain('// mine');
    expect(templateNames(next)).toEqual(['other', 'sv']);
    expect(templateNames(withTemplate(next, { ...template, body: ['again();'] }))).toEqual(['other', 'sv']);
  });

  it('only comments in it, as VS Code creates it', () => {
    const file = '{\n\t// Place your snippets for java here.\n}';
    const next = withTemplate(file, template);
    expect(next).toContain('// Place your');
    expect(templateNames(next)).toEqual(['sv']);
  });

  it('a broken file is not touched', () => {
    expect(templateNames('{ "a": ')).toBeUndefined();
    expect(templateNames('[]')).toBeUndefined();
    expect(templateNames('')).toEqual([]);
  });
});
