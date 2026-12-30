import * as vscode from 'vscode';

/** The workspace folder that `uri` is itself, not one it is in: `asRelativePath` gives its absolute path. */
export function workspaceFolderAt(uri: vscode.Uri): vscode.WorkspaceFolder | undefined {
  return vscode.workspace.workspaceFolders?.find((folder) => folder.uri.toString() === uri.toString());
}

/** A folder as its path in the project, or its name when it is the project. */
export function folderLabel(uri: vscode.Uri): string {
  return workspaceFolderAt(uri)?.name ?? vscode.workspace.asRelativePath(uri, false);
}
