import * as vscode from 'vscode';
import { fileIcons, folderIcons, IconPair } from './fileIconTheme';

/** IntelliJ New UI icon of a file, for Quick Pick items. */
export function fileIconPath(extensionUri: vscode.Uri, fileName: string): { light: vscode.Uri; dark: vscode.Uri } {
  return iconPath(extensionUri, fileIcons(fileName));
}

export function folderIconPath(extensionUri: vscode.Uri, name: string): { light: vscode.Uri; dark: vscode.Uri } {
  return iconPath(extensionUri, folderIcons(name, false));
}

function iconPath(extensionUri: vscode.Uri, { dark, light }: IconPair): { light: vscode.Uri; dark: vscode.Uri } {
  return { dark: vscode.Uri.joinPath(extensionUri, 'icons', dark), light: vscode.Uri.joinPath(extensionUri, 'icons', light) };
}
