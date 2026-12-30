/** Colors of the code in the merge tool: CodeMirror's parsers, with the colors of VS Code's theme. */
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { PostgreSQL, sql } from '@codemirror/lang-sql';
import { xml } from '@codemirror/lang-xml';
import { yaml } from '@codemirror/lang-yaml';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { tags, type Tag } from '@lezer/highlight';
import type { TokenStyles } from '../../vcs/mergeProtocol';

/** By VS Code's language id. */
const LANGUAGES: Record<string, () => Extension> = {
  java,
  javascript: () => javascript({ jsx: true }),
  javascriptreact: () => javascript({ jsx: true }),
  typescript: () => javascript({ typescript: true }),
  typescriptreact: () => javascript({ typescript: true, jsx: true }),
  html,
  css,
  scss: css,
  less: css,
  json,
  jsonc: json,
  xml,
  xsl: xml,
  sql: () => sql({ dialect: PostgreSQL }),
  yaml,
  dockercompose: yaml,
  markdown,
};

/** Nothing for the others: plain text. */
export const languageOf = (languageId: string): Extension => LANGUAGES[languageId]?.() ?? [];

/** The property names of these languages have a color of their own. */
const PROPERTIES: Record<string, keyof TokenStyles> = { json: 'jsonKey', jsonc: 'jsonKey', yaml: 'yamlKey', dockercompose: 'yamlKey', css: 'cssProperty', scss: 'cssProperty', less: 'cssProperty' };

export function colorsOf(languageId: string, styles: TokenStyles): Extension {
  const kinds: [keyof TokenStyles, Tag | Tag[]][] = [
    ['keyword', [tags.keyword, tags.modifier, tags.self, tags.standard(tags.typeName)]],
    ['constant', [tags.bool, tags.null, tags.atom]],
    ['string', [tags.string, tags.special(tags.string), tags.attributeValue]],
    ['escape', tags.escape],
    ['regexp', tags.regexp],
    ['number', tags.number],
    ['comment', tags.comment],
    ['docComment', tags.docComment],
    ['functionDeclaration', tags.function(tags.definition(tags.variableName))],
    [PROPERTIES[languageId] ?? 'property', [tags.propertyName, tags.definition(tags.propertyName)]],
    ['annotation', [tags.annotation, tags.meta]],
    ['tag', [tags.tagName, tags.angleBracket]],
    ['attribute', tags.attributeName],
    ['heading', tags.heading],
    ['link', [tags.link, tags.url]],
    ['code', tags.monospace],
    ['emphasis', tags.emphasis],
    ['strong', tags.strong],
  ];
  return syntaxHighlighting(
    HighlightStyle.define(
      kinds.map(([kind, tag]) => {
        const { color, bold, italic } = styles[kind];
        return { tag, ...(color && { color }), ...(bold && { fontWeight: 'bold' }), ...(italic && { fontStyle: 'italic' }) };
      }),
    ),
  );
}
