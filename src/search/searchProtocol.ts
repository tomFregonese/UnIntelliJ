/** Messages between the Search Everywhere popup and its page. Pure: no `vscode` import. */

/** A result, or the title of a section (`separator`). */
export interface SearchRow {
  label: string;
  description?: string;
  detail?: string;
  separator?: boolean;
  /** File or symbol icon, relative to the extension's `icons` folder. */
  icon?: { dark: string; light: string };
  /** Test code: on a green background. */
  test?: boolean;
  /** A line of a file: in the editor font. */
  code?: boolean;
  /** Can be opened beside the current editor. */
  toSide?: boolean;
}

export interface SearchChrome {
  tabs: { id: string; label: string }[];
  tab: string;
  includeNonProject: boolean;
  /** The Text tab offers to go on in the Find tool window. */
  find: boolean;
  placeholder: string;
}

export type ToSearchPage =
  | { type: 'open'; value: string; typed: boolean; chrome: SearchChrome }
  | { type: 'chrome'; chrome: SearchChrome }
  | { type: 'busy'; busy: boolean }
  /** `version` comes back with the row chosen: the list may have been replaced meanwhile. */
  | { type: 'rows'; version: number; rows: SearchRow[]; active: number };

export type FromSearchPage =
  | { type: 'ready' }
  | { type: 'value'; value: string }
  | { type: 'active'; version: number; index: number }
  | { type: 'accept'; version: number; index: number; toSide: boolean }
  | { type: 'tab'; tab: string }
  | { type: 'cycle'; delta: 1 | -1 }
  | { type: 'nonProject'; include: boolean }
  | { type: 'find' }
  | { type: 'size'; width: number; height: number }
  | { type: 'close' };
