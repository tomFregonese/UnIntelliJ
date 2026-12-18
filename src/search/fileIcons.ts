import * as vscode from 'vscode';
import { fileIcons } from './fileIconTheme';

/** IntelliJ New UI icon of a file, for Quick Pick items. */
export function fileIconPath(extensionUri: vscode.Uri, fileName: string): { light: vscode.Uri; dark: vscode.Uri } {
  const { dark, light } = fileIcons(fileName);
  return { dark: vscode.Uri.joinPath(extensionUri, 'icons', dark), light: vscode.Uri.joinPath(extensionUri, 'icons', light) };
}
