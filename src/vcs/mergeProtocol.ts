/** Messages between the merge tool and its page. Pure types. */
import type { Style } from '../navigation/codeColorsLogic';
import type { BlockState, Versions } from './mergeLogic';
import type { Side } from './operationLogic';

/** Kinds of tokens, each with the TextMate scope that the color themes know it by. */
export const TOKEN_SCOPES = {
  keyword: 'keyword.control',
  constant: 'constant.language',
  string: 'string.quoted.double',
  escape: 'constant.character.escape',
  regexp: 'string.regexp',
  number: 'constant.numeric',
  comment: 'comment.line.double-slash',
  docComment: 'comment.block.documentation',
  functionDeclaration: 'entity.name.function',
  property: 'variable.other.property',
  annotation: 'storage.type.annotation',
  tag: 'entity.name.tag',
  attribute: 'entity.other.attribute-name',
  cssProperty: 'support.type.property-name.css',
  jsonKey: 'support.type.property-name.json',
  yamlKey: 'entity.name.tag.yaml',
  heading: 'markup.heading',
  link: 'markup.underline.link',
  code: 'markup.inline.raw',
  emphasis: 'markup.italic',
  strong: 'markup.bold',
} as const;

export type TokenStyles = Record<keyof typeof TOKEN_SCOPES, Style>;

/** A merge under way: what a window closed too soon gives to the next one. */
export interface MergeDraft {
  text: string;
  states: BlockState[];
}

export interface MergeContent {
  type: 'merge';
  versions: Versions;
  /** The branch or commit of each side, when Git named it. */
  labels: Partial<Record<Side, string>>;
  languageId: string;
  /** In pixels. */
  lineHeight: number;
  tabSize: number;
  insertSpaces: boolean;
  draft?: MergeDraft;
}

export type ToMergePage =
  | MergeContent
  | { type: 'colors'; styles: TokenStyles }
  /** The file is no longer as it was when the merge started: writes it only if the user says so. */
  | { type: 'changed' }
  | { type: 'failed'; message: string };

/** What to write: the version of a side, or the text of the result (lines joined with `\n`). */
export type Resolution = { side: Side } | { text: string };

export type FromMergePage =
  /** Undefined when nothing was done, or all of it undone. */
  | { type: 'draft'; draft?: MergeDraft }
  | { type: 'resolve'; resolution: Resolution; overwrite: boolean }
  /** Closes without a question: the page asked it. */
  | { type: 'cancel' };
