/**
 * Which UnIntelliJ tool window of the side bar to open again. VS Code starts every window on the Explorer
 * (it gives back the side bar view only when a window is reloaded); IntelliJ reopens what was there.
 * Pure: no `vscode` import.
 */

/** A project never seen before starts on the Project view, as in IntelliJ. */
const FIRST_VIEW = 'unintellij.project';

/** The view to remember once view `id` is shown or hidden; '' when the side bar showed something else. */
export function sideViewAfter(remembered: string | undefined, id: string, visible: boolean): string | undefined {
  // The view shown next may have been recorded first: hiding this one must not erase it.
  return visible ? id : remembered === id ? '' : remembered;
}

export function viewToReopen(remembered: string | undefined): string | undefined {
  return (remembered ?? FIRST_VIEW) || undefined;
}
