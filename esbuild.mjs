import { execFileSync } from 'node:child_process';
import { copyFile, cp, mkdir } from 'node:fs/promises';
import * as esbuild from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const extension = {
  entryPoints: { extension: 'src/extension.ts', uninstall: 'src/islandsPlus/uninstall.ts', indexWorker: 'src/indexing/worker.ts' },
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
  entryPoints: { settings: 'src/webview/settings.ts', commit: 'src/webview/commit.ts', gitLog: 'src/webview/gitLog.ts', runConfigs: 'src/webview/runConfigs.ts', dataSources: 'src/webview/dataSources.ts', results: 'src/webview/results.ts', database: 'src/webview/database.ts', pdf: 'src/webview/pdf.ts', conflicts: 'src/webview/conflicts.ts', project: 'src/webview/project.ts', tests: 'src/webview/tests.ts', search: 'src/webview/search.ts', usages: 'src/webview/usages.ts', push: 'src/webview/push.ts', merge: 'src/webview/merge.ts', compare: 'src/webview/compare.ts', menu: 'src/webview/menu.ts', dialog: 'src/webview/dialog.ts' },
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

// PDF viewer (pdf.js): its worker, fonts, color profiles and style sheet are served from the extension folder.
const pdfjs = 'node_modules/pdfjs-dist';
await mkdir('dist/pdf', { recursive: true });
await copyFile(`${pdfjs}/build/pdf.worker.min.mjs`, 'dist/pdf/pdf.worker.min.mjs');
await copyFile(`${pdfjs}/web/pdf_viewer.css`, 'dist/pdf/pdf_viewer.css');
await copyFile(`${pdfjs}/LICENSE`, 'dist/pdf/LICENSE');
for (const folder of ['cmaps', 'standard_fonts', 'iccs', 'wasm']) {
  await cp(`${pdfjs}/${folder}`, `dist/pdf/${folder}`, { recursive: true });
}

// The JDBC bridge (H2 data sources), compiled for Java 11 and later. A release needs it.
try {
  execFileSync('javac', ['--release', '11', '-d', 'dist/jdbc', 'java/JdbcBridge.java'], { stdio: 'inherit' });
} catch (error) {
  if (production) {
    throw error;
  }
  console.warn(`javac failed or is missing: H2 data sources will not work in this build (${error.message})`);
}

if (watch) {
  for (const options of [extension, webviews]) {
    const context = await esbuild.context(options);
    await context.watch();
  }
} else {
  await Promise.all([esbuild.build(extension), esbuild.build(webviews)]);
}
