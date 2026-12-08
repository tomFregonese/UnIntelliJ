import { copyFile, mkdir } from 'node:fs/promises';
import * as esbuild from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const extension = {
  entryPoints: { extension: 'src/extension.ts', uninstall: 'src/islandsPlus/uninstall.ts' },
  bundle: true,
  outdir: 'dist',
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  // pg-native is an optional, compiled alternative to pg's JavaScript client: never used. Same for
  // ws's optional native speed-ups.
  external: ['vscode', 'pg-native', 'bufferutil', 'utf-8-validate'],
  // Prefer ESM builds: jsonc-parser's UMD build uses dynamic requires esbuild cannot bundle.
  mainFields: ['module', 'main'],
  sourcemap: !production,
  sourcesContent: false,
  minify: production,
  logLevel: 'info',
};

/** Webview scripts run in the browser. */
/** @type {import('esbuild').BuildOptions} */
const webviews = {
  entryPoints: { settings: 'src/webview/settings.ts', commit: 'src/webview/commit.ts', gitLog: 'src/webview/gitLog.ts', runConfigs: 'src/webview/runConfigs.ts', dataSources: 'src/webview/dataSources.ts', results: 'src/webview/results.ts' },
  bundle: true,
  outdir: 'dist/webview',
  format: 'iife',
  platform: 'browser',
  target: 'chrome120',
  sourcemap: !production,
  sourcesContent: false,
  minify: production,
  logLevel: 'info',
};

// The regular expression engine of TextMate grammars (code colors in popups), loaded at runtime.
await mkdir('dist', { recursive: true });
await copyFile('node_modules/vscode-oniguruma/release/onig.wasm', 'dist/onig.wasm');

if (watch) {
  for (const options of [extension, webviews]) {
    const context = await esbuild.context(options);
    await context.watch();
  }
} else {
  await Promise.all([esbuild.build(extension), esbuild.build(webviews)]);
}
