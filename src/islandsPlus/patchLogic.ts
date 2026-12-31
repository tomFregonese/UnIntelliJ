/** Islands+ patching of VS Code's workbench.html. Pure: no `vscode` import. */
import { createHash } from 'node:crypto';

/** Bump when the injected block or assets change, so existing patches are refreshed. */
export const PATCH_VERSION = 4;
export const ASSET_CSS = 'unintellij-islands.css';
export const ASSET_JS = 'unintellij-islands.js';
const START = '<!-- UNINTELLIJ-ISLANDS-START';
const END = '<!-- UNINTELLIJ-ISLANDS-END -->';

/** Status bar entry UnIntelliJ shows while it runs: without it, the injected script turns Islands+ off. */
export const ALIVE_ITEM = 'unintellij.alive';

export type PatchStatus = 'clean' | 'patched' | 'outdated' | 'unsupported';

/** Whether the injected script needs its local connection to UnIntelliJ: only when Islands+ is on, and in the window. */
export function usesBridge(enabled: boolean, status: PatchStatus): boolean {
  return enabled && (status === 'patched' || status === 'outdated');
}

/** Locations of workbench.html relative to VS Code's `appRoot`, newest layout first. */
export const WORKBENCH_CANDIDATES = [
  'out/vs/code/electron-browser/workbench/workbench.html',
  'out/vs/code/electron-sandbox/workbench/workbench.html',
  'out/vs/code/electron-sandbox/workbench/workbench.esm.html',
];

/**
 * The injected lines. `stamp` (from the assets' content) changes the asset URLs at each update:
 * without it, the window may keep using its cached copy of the previous stylesheet.
 */
export function block(version = PATCH_VERSION, stamp = ''): string {
  const query = stamp ? `?v=${stamp}` : '';
  return [`${START} v${version} -->`, `<link rel="stylesheet" href="./${ASSET_CSS}${query}">`, `<script src="./${ASSET_JS}${query}"></script>`, END].join('\n');
}

/** Short stamp of the assets' content, for `block`. */
export function assetsStamp(...contents: (Buffer | string)[]): string {
  const hash = createHash('sha256');
  contents.forEach((content) => hash.update(content));
  return hash.digest('hex').slice(0, 12);
}

/** Version of the Islands+ block in the HTML, or undefined when not patched. */
export function patchedVersion(html: string): number | undefined {
  const match = /<!-- UNINTELLIJ-ISLANDS-START v(\d+) -->/.exec(html);
  return match ? Number(match[1]) : undefined;
}

export function removeBlock(html: string): string {
  const start = html.indexOf(START);
  if (start < 0) {
    return html;
  }
  const end = html.indexOf(END, start);
  if (end < 0) {
    return html;
  }
  // injectBlock adds a newline on each side of the block: remove both so that removal is its exact inverse.
  const from = html[start - 1] === '\n' ? start - 1 : start;
  const to = end + END.length + (html[end + END.length] === '\n' ? 1 : 0);
  return html.slice(0, from) + html.slice(to);
}

/** Inserts (or replaces) the block right before `</html>`, after VS Code's own scripts. */
export function injectBlock(html: string, version = PATCH_VERSION, stamp = ''): string {
  const clean = removeBlock(html);
  const close = clean.lastIndexOf('</html>');
  if (close < 0) {
    throw new Error('Unexpected workbench.html: no </html>');
  }
  return `${clean.slice(0, close)}\n${block(version, stamp)}\n${clean.slice(close)}`;
}

/** VS Code's checksum format: base64 SHA-256 without padding. */
export function checksum(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('base64').replace(/=+$/, '');
}

/** product.json with the checksum of `key` (path relative to `out/`) replaced, or unchanged when absent. */
export function updateChecksum(productJson: string, key: string, value: string): string {
  const product = JSON.parse(productJson) as { checksums?: Record<string, string> };
  if (!product.checksums || !(key in product.checksums)) {
    return productJson;
  }
  product.checksums[key] = value;
  const indent = /\n(\t| +)"/.exec(productJson)?.[1] ?? '\t';
  return `${JSON.stringify(product, null, indent)}${productJson.endsWith('\n') ? '\n' : ''}`;
}

/** Checksum key of a workbench file: its path relative to `out/`. */
export function checksumKey(relativePath: string): string {
  return relativePath.replace(/^out\//, '');
}

/**
 * Candidate `appRoot`s of the VS Code installation running `execPath` (used by the uninstall hook,
 * which runs in plain Node without the `vscode` API): Windows / Linux keep `resources/app` next to
 * the executable (Windows may add a version folder), macOS has it in `Contents/Resources/app`.
 */
export function appRootCandidates(execPath: string, join: (...parts: string[]) => string, dirname: (p: string) => string, subfolders: (dir: string) => string[]): string[] {
  const dir = dirname(execPath);
  return [join(dir, 'resources', 'app'), join(dir, '..', 'Resources', 'app'), ...subfolders(dir).map((sub) => join(dir, sub, 'resources', 'app'))];
}
