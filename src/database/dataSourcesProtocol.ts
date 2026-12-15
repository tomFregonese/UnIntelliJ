/** Messages between the Data Sources window and the extension. Pure. */
import type { DataSource } from './dataSourceLogic';
import type { H2Detected } from './h2DetectLogic';

export interface DataSourcesModel {
  sources: DataSource[];
  /** Ids of the sources with a stored password. */
  withPassword: string[];
  selected?: string;
}

export type ToDataSourcesWebview =
  | { type: 'model'; model: DataSourcesModel }
  | { type: 'testResult'; ok: boolean; message: string }
  | { type: 'detected'; items: H2Detected[] };

export type FromDataSourcesWebview =
  | { type: 'ready' }
  /** passwords: new value, null = remove, absent = keep. */
  | { type: 'save'; sources: DataSource[]; passwords: Record<string, string | null>; /** New id → id whose stored password it takes (duplicated sources). */ copies?: Record<string, string>; close: boolean }
  | { type: 'test'; source: DataSource; password?: string }
  /** Looks for H2 databases (configuration, files, servers). */
  | { type: 'detect' }
  | { type: 'cancel' };
