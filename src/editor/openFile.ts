import * as vscode from 'vscode';

/**
 * Opens a file in the editor VS Code has for it: an image, a PDF or another binary file cannot be opened
 * with `showTextDocument`, which only knows text.
 */
export async function openFile(uri: vscode.Uri, options: vscode.TextDocumentShowOptions = {}): Promise<void> {
  await vscode.commands.executeCommand('vscode.open', uri, options);
}
