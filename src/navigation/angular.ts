import * as path from 'node:path';
import * as vscode from 'vscode';
import { AngularClass, angularClasses, memberOffset, memberUsages, selectorUsages, templateNameAt } from './angularLogic';

const ANGULAR_LANGUAGE_SERVICE = 'Angular.ng-template';
const EXCLUDE = '{**/node_modules/**,**/dist/**,**/.angular/**}';

interface FileClasses {
  uri: vscode.Uri;
  classes: AngularClass[];
}

/**
 * Ctrl+click and usages between Angular templates and classes without Angular Language Service:
 * a tag, attribute or pipe of a template leads to its component, directive or pipe, a name in a
 * binding to the member of the template's component; the usages of a class or member include its
 * uses in templates. Angular Language Service, when installed, does all of it (and more) instead.
 */
export class AngularNavigation implements vscode.Disposable {
  private index: Promise<Map<string, FileClasses>> | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor() {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.ts');
    const changed = (uri: vscode.Uri) => void this.index?.then((index) => this.indexFile(index, uri));
    this.disposables.push(
      watcher,
      watcher.onDidChange(changed),
      watcher.onDidCreate(changed),
      watcher.onDidDelete((uri) => void this.index?.then((index) => index.delete(uri.toString()))),
      vscode.languages.registerDefinitionProvider({ language: 'html' }, { provideDefinition: (document, position) => this.definition(document, position) }),
      vscode.languages.registerReferenceProvider({ language: 'typescript' }, { provideReferences: (document, position) => this.references(document, position) }),
    );
  }

  private get active(): boolean {
    return vscode.extensions.getExtension(ANGULAR_LANGUAGE_SERVICE) === undefined;
  }

  private classes(): Promise<Map<string, FileClasses>> {
    this.index ??= (async () => {
      const index = new Map<string, FileClasses>();
      const files = await vscode.workspace.findFiles('**/*.ts', EXCLUDE);
      await Promise.all(files.filter((uri) => !uri.path.endsWith('.d.ts') && !/\.(spec|test)\.ts$/.test(uri.path)).map((uri) => this.indexFile(index, uri)));
      return index;
    })();
    return this.index;
  }

  private async indexFile(index: Map<string, FileClasses>, uri: vscode.Uri): Promise<void> {
    const text = await readText(uri);
    const classes = text && /@(?:Component|Directive|Pipe)\b/.test(text) ? angularClasses(text) : [];
    if (classes.length) {
      index.set(uri.toString(), { uri, classes });
    } else {
      index.delete(uri.toString());
    }
  }

  private async definition(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Location[]> {
    if (!this.active) {
      return [];
    }
    const name = templateNameAt(document.getText(), document.offsetAt(position));
    if (!name) {
      return [];
    }
    const all = [...(await this.classes()).values()].flatMap((file) => file.classes.map((cls) => ({ uri: file.uri, cls })));
    const classes = (keep: (cls: AngularClass) => boolean) => Promise.all(all.filter((entry) => keep(entry.cls)).map((entry) => location(entry.uri, entry.cls.classOffset)));
    const members = async (keep: (cls: AngularClass) => boolean, member: string) => {
      const found = await Promise.all(
        all
          .filter((entry) => keep(entry.cls))
          .map(async (entry) => {
            const text = await readText(entry.uri);
            const offset = text === undefined ? undefined : memberOffset(text, entry.cls.classOffset, member);
            return offset === undefined ? undefined : location(entry.uri, offset, text);
          }),
      );
      return (await Promise.all(found.filter((l) => l !== undefined))) as vscode.Location[];
    };
    switch (name.kind) {
      case 'element':
        return classes((cls) => cls.elements.includes(name.name));
      case 'pipe':
        return classes((cls) => cls.pipeName === name.name);
      case 'attribute': {
        // An input or output of the tag's component, else the directive the attribute applies.
        const inputs = await members((cls) => cls.elements.includes(name.element), name.name);
        return inputs.length ? inputs : classes((cls) => cls.attributes.includes(name.name));
      }
      case 'expression': {
        const template = document.uri.fsPath;
        const owners = all.filter((entry) => entry.cls.templateUrl && path.resolve(path.dirname(entry.uri.fsPath), entry.cls.templateUrl) === template);
        return members((cls) => owners.some((o) => o.cls === cls), name.name);
      }
    }
  }

  private async references(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Location[]> {
    const range = document.getWordRangeAtPosition(position, /[\w$]+/);
    if (!this.active || !range) {
      return [];
    }
    const word = document.getText(range);
    const text = document.getText();
    const start = document.offsetAt(range.start);
    const classes = angularClasses(text);
    const named = classes.find((cls) => cls.className === word);
    if (named) {
      return this.inTemplates((html) => selectorUsages(html, named));
    }
    // The member's class: the last one declared before it.
    const owner = classes.filter((cls) => cls.classOffset < start).pop();
    if (!owner || memberOffset(text, owner.classOffset, word) !== start) {
      return [];
    }
    const found: vscode.Location[] = [];
    if (owner.templateUrl) {
      const uri = vscode.Uri.file(path.resolve(path.dirname(document.uri.fsPath), owner.templateUrl));
      const html = await readText(uri);
      if (html !== undefined) {
        found.push(...(await Promise.all(memberUsages(html, word).map((offset) => location(uri, offset, html)))));
      }
    }
    // Inputs and outputs bound on the component's tags.
    if (owner.elements.length) {
      found.push(...(await this.inTemplates((html) => selectorUsages(html, { elements: [], attributes: [word] }).filter((offset) => owner.elements.includes((templateNameAt(html, offset) as { element?: string }).element ?? '')))));
    }
    return found;
  }

  private async inTemplates(find: (html: string) => number[]): Promise<vscode.Location[]> {
    const files = await vscode.workspace.findFiles('**/*.html', EXCLUDE);
    const found = await Promise.all(
      files.map(async (uri) => {
        const html = await readText(uri);
        return html === undefined ? [] : Promise.all(find(html).map((offset) => location(uri, offset, html)));
      }),
    );
    return found.flat();
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

/** The open document's text (unsaved changes included), else the file's. */
async function readText(uri: vscode.Uri): Promise<string | undefined> {
  const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
  if (open) {
    return open.getText();
  }
  try {
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    return undefined;
  }
}

async function location(uri: vscode.Uri, offset: number, text?: string): Promise<vscode.Location> {
  const content = text ?? (await readText(uri)) ?? '';
  const before = content.slice(0, offset);
  const line = before.split('\n').length - 1;
  return new vscode.Location(uri, new vscode.Position(line, offset - (before.lastIndexOf('\n') + 1)));
}
