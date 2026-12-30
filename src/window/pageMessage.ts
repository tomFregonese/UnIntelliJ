/** What every page of a {@link ModalPage} says, besides its own messages. Pure: no `vscode` import. */
export type PageMessage = { type: 'ready'; /** Id of the color theme that VS Code shows. */ theme?: string; /** Height of VS Code's window. */ height?: number } | { type: 'size'; width: number; height: number } | { type: 'close' };
