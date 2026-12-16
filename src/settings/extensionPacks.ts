/**
 * Recommended extensions, grouped in packs: a pack is offered as a whole when the project has files
 * it is for, and installed with one click. Pure: no `vscode` import.
 */

export interface PackExtension {
  id: string;
  /** Marketplace name (not translated). */
  label: string;
}

export interface ExtensionPack {
  id: 'java' | 'web' | 'dotnet';
  name: string;
  description: string;
  /** The pack is offered when the workspace has a file matching this glob. */
  files: string;
  extensions: readonly PackExtension[];
}

const XML: PackExtension = { id: 'redhat.vscode-xml', label: 'XML (Red Hat)' };
/** Indentation and line endings from `.editorconfig`; does nothing without such a file. */
const EDITORCONFIG: PackExtension = { id: 'editorconfig.editorconfig', label: 'EditorConfig' };

/**
 * The extensions that give Ctrl+click (go to declaration) and completion where VS Code has none
 * built in (TypeScript, JavaScript, JSON and CSS are built in). Kept small on purpose: no extension
 * pack of another publisher, no linter or formatter (a team choice), no extension that signs in
 * or needs a paid license (C# Dev Kit), nothing UnIntelliJ already does (Maven, Project Manager).
 */
export const PACKS: readonly ExtensionPack[] = [
  {
    id: 'java',
    name: 'Java',
    description: 'Completion, Ctrl+click, errors, run, debug and tests for Java and Maven projects.',
    files: '{**/pom.xml,**/build.gradle,**/build.gradle.kts,**/*.java}',
    extensions: [
      { id: 'redhat.java', label: 'Language Support for Java (Red Hat)' },
      { id: 'vscjava.vscode-java-debug', label: 'Debugger for Java (Microsoft)' },
      { id: 'vscjava.vscode-java-test', label: 'Test Runner for Java (Microsoft)' },
      XML,
      EDITORCONFIG,
    ],
  },
  {
    id: 'web',
    name: 'Web',
    description: 'Angular templates, Ctrl+click from HTML to CSS, and CSS class completion in HTML.',
    files: '{**/angular.json,**/*.html,**/*.css,**/*.scss,**/*.less}',
    extensions: [
      { id: 'Angular.ng-template', label: 'Angular Language Service' },
      { id: 'pucelle.vscode-css-navigation', label: 'CSS Navigation' },
      { id: 'ecmel.vscode-html-css', label: 'HTML CSS Support' },
      EDITORCONFIG,
    ],
  },
  {
    id: 'dotnet',
    name: 'C# / .NET',
    description: 'Completion, Ctrl+click, errors and debugging for C# projects (without C# Dev Kit: it needs a sign-in and a Visual Studio license).',
    files: '{**/*.cs,**/*.csproj,**/*.sln}',
    extensions: [{ id: 'ms-dotnettools.csharp', label: 'C# (Microsoft)' }, XML, EDITORCONFIG],
  },
];

export type ExtensionState = 'enabled' | 'disabled' | 'missing';

export interface PackStatus {
  /** Extensions to install (the installed-but-disabled ones are not: installing would change nothing). */
  missing: PackExtension[];
  /** Installed (enabled or not), out of `total`. */
  installed: number;
  total: number;
  state: 'installed' | 'partial' | 'missing';
}

export function packStatus(pack: ExtensionPack, stateOf: (id: string) => ExtensionState): PackStatus {
  const missing = pack.extensions.filter((e) => stateOf(e.id) === 'missing');
  const installed = pack.extensions.length - missing.length;
  return { missing, installed, total: pack.extensions.length, state: missing.length === 0 ? 'installed' : installed === 0 ? 'missing' : 'partial' };
}

export function packById(id: string): ExtensionPack | undefined {
  return PACKS.find((p) => p.id === id);
}
