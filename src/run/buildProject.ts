import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { INTEGRATIONS } from '../integrations';
import { runTask } from '../testing/gutterRunner';
import { outermost, tsconfigs } from './buildLogic';
import { mavenExecution } from './shell';

const EXCLUDED = '{**/node_modules/**,**/target/**,**/dist/**,**/build/**,**/.git/**}';

/** `CompileWorkspaceStatus` of the Java extension. */
const JAVA_SUCCEEDED = 1;
const JAVA_CANCELLED = 3;

type Outcome = 'ok' | 'failed' | 'cancelled';

/**
 * IntelliJ's Build Project: compiles Java (by the Java extension, else Maven) and checks TypeScript
 * (`ngc` in Angular projects, else `tsc`), without writing any file for the latter. Errors go to Problems.
 */
export function registerBuildProject(): vscode.Disposable {
  let building: Promise<void> | undefined;
  return vscode.commands.registerCommand('unintellij.buildProject', () => (building ??= build().finally(() => (building = undefined))));
}

async function build(): Promise<void> {
  await vscode.workspace.saveAll(false);
  const [java, typescript] = await Promise.all([javaBuilds(), typescriptBuilds()]);
  const builds = [...java, ...typescript];
  if (builds.length === 0) {
    void vscode.window.showInformationMessage(t('Nothing to build: no Java project, and no tsconfig.json with TypeScript installed.'));
    return;
  }
  const started = Date.now();
  const outcomes = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: t('Building…') }, () => Promise.all(builds.map((run) => run())));
  if (outcomes.includes('failed')) {
    vscode.window.setStatusBarMessage(`$(error) ${t('Build failed')}`, 8000);
    // The caret stays in the editor, as in IntelliJ.
    await vscode.commands.executeCommand('workbench.actions.view.problems');
    await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
  } else if (outcomes.includes('cancelled')) {
    vscode.window.setStatusBarMessage(t('Build cancelled'), 5000);
  } else {
    vscode.window.setStatusBarMessage(`$(check) ${t('Build completed successfully in {0} s', ((Date.now() - started) / 1000).toFixed(1))}`, 5000);
  }
}

const find = async (glob: string): Promise<string[]> => (await vscode.workspace.findFiles(glob, EXCLUDED)).map((uri) => uri.fsPath);

async function javaBuilds(): Promise<(() => Promise<Outcome>)[]> {
  const files = await find('**/{pom.xml,build.gradle,build.gradle.kts}');
  const extension = vscode.extensions.getExtension(INTEGRATIONS.java.extensionId);
  if (files.length > 0 && extension) {
    return [
      async () => {
        await extension.activate();
        const status = await vscode.commands.executeCommand<number>('java.workspace.compile', false);
        return status === JAVA_SUCCEEDED ? 'ok' : status === JAVA_CANCELLED ? 'cancelled' : 'failed';
      },
    ];
  }
  const poms = files.filter((file) => path.basename(file) === 'pom.xml').map((file) => path.dirname(file));
  return outermost(poms).map((dir) => () => task(`mvn compile (${path.basename(dir)})`, dir, mavenExecution(dir, ['-q', 'test-compile']), '$unintellij-maven'));
}

async function typescriptBuilds(): Promise<(() => Promise<Outcome>)[]> {
  return tsconfigs(await find('**/{tsconfig.json,tsconfig.app.json}')).flatMap((file) => {
    const root = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(file))!.uri.fsPath;
    const compiler = findCompiler(path.dirname(file), root);
    // Without node_modules every import would be an error.
    if (!compiler) {
      return [];
    }
    // Started from the workspace folder: the paths it prints are relative to where it runs.
    const relative = (target: string) => `"${path.relative(root, target).split(path.sep).join('/')}"`;
    const name = `${compiler.name} (${path.basename(path.dirname(file))})`;
    return [() => task(name, root, `node ${relative(compiler.script)} --noEmit -p ${relative(file)}`, '$unintellij-typescript')];
  });
}

/** Angular's compiler, which also checks the templates, else TypeScript's: the project's own, from the nearest node_modules. */
function findCompiler(dir: string, root: string): { name: string; script: string } | undefined {
  for (const [name, module] of [
    ['ngc', '@angular/compiler-cli'],
    ['tsc', 'typescript'],
  ]) {
    for (let current = dir; ; current = path.dirname(current)) {
      const home = path.join(current, 'node_modules', module);
      if (existsSync(path.join(home, 'package.json'))) {
        const { bin } = JSON.parse(readFileSync(path.join(home, 'package.json'), 'utf8')) as { bin?: Record<string, string> };
        if (bin?.[name]) {
          return { name, script: path.join(home, bin[name]) };
        }
      }
      if (current === root || current === path.dirname(current)) {
        break;
      }
    }
  }
  return undefined;
}

async function task(name: string, cwd: string, command: string | vscode.ShellExecution, matcher: string): Promise<Outcome> {
  const code = await runTask(name, cwd, command, vscode.workspace.getWorkspaceFolder(vscode.Uri.file(cwd)), matcher);
  return code === undefined ? 'cancelled' : code === 0 ? 'ok' : 'failed';
}
