/** Messages between the Database tool window (webview) and the extension. Pure. */

/** What a row can be dragged as: a data source folder (by path) or a data source (by id). */
export type DragItem = { folder: readonly string[] } | { source: string };

/** One visible row of the tree, top to bottom. */
export interface TreeRow {
  /** Stable identity of the node. */
  key: string;
  depth: number;
  label: string;
  description?: string;
  /** Icon file name under media/database, or `folder`, `error`. */
  icon: string;
  tooltip?: string;
  expandable: boolean;
  expanded: boolean;
  /** Children being read. */
  loading?: boolean;
  /** `webviewSection` of the native context menu (what package.json menus test); none: no menu. */
  section?: string;
  /** Data sources and folders can be dragged; they and folders accept drops. */
  drag?: DragItem;
  dropTarget?: boolean;
  /** Button shown on hover at the right of the row: choose the shown databases / schemas. */
  action?: 'chooseDatabases' | 'chooseSchemas';
  error?: boolean;
}

export type ToDatabaseView = { type: 'rows'; rows: TreeRow[]; empty?: string };

export type FromDatabaseView =
  | { type: 'ready' }
  | { type: 'toggle'; key: string }
  | { type: 'select'; key: string | undefined }
  /** Double-click or Enter: opens a table's data. */
  | { type: 'open'; key: string }
  | { type: 'action'; key: string; action: NonNullable<TreeRow['action']> }
  /** Dropped on the row `target` (none: the empty space below the rows). */
  | { type: 'drop'; items: DragItem[]; target?: string };
