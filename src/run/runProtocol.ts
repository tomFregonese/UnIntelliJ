/** Messages between the Edit Configurations window and the extension. Pure. */
import type { SavedConfigData } from './runConfigLogic';

export interface PackageInfo {
  /** package.json URI, as stored in NpmConfigData.packageJson. */
  path: string;
  label: string;
  scripts: string[];
}

export interface LaunchInfo {
  id: string;
  name: string;
  type: string;
  folder: string;
}

/** A database a script can run on. */
export interface TargetInfo {
  sourceId: string;
  database: string;
  label: string;
}

export interface RunConfigsModel {
  configs: SavedConfigData[];
  packages: PackageInfo[];
  targets: TargetInfo[];
  launches: LaunchInfo[];
  /** Configuration to select first. */
  selected?: string;
}

export type ToRunWebview =
  | { type: 'model'; model: RunConfigsModel }
  /** File chosen for a Database Script configuration. */
  | { type: 'file'; id: string; file: string }
  /** Deleted elsewhere: Apply must not bring it back. */
  | { type: 'removed'; id: string };

export type FromRunWebview =
  | { type: 'ready' }
  | { type: 'save'; configs: SavedConfigData[]; close: boolean }
  | { type: 'browse'; id: string; file: string }
  | { type: 'cancel' }
  | { type: 'openLaunch'; id: string };
