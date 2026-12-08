import { execFile } from 'node:child_process';

/** The paths reach the scripts through the environment: nothing to escape. */
const PATHS_VARIABLE = 'UNINTELLIJ_CLIPBOARD_PATHS';
const CUT_VARIABLE = 'UNINTELLIJ_CLIPBOARD_CUT';

/** macOS: file URLs (what Finder pastes) and the paths as text, through AppKit from JavaScript for Automation. */
const MACOS_SCRIPT = `
ObjC.import('AppKit');
const env = $.NSProcessInfo.processInfo.environment;
const paths = ObjC.unwrap(env.objectForKey('${PATHS_VARIABLE}')).split('\\n');
const pasteboard = $.NSPasteboard.generalPasteboard;
pasteboard.clearContents;
pasteboard.writeObjects($(paths.map((p) => $.NSURL.fileURLWithPath(p))));
pasteboard.setStringForType($(paths.join('\\n')), $.NSPasteboardTypeString);
`;

/**
 * Windows: a file drop list (what File Explorer pastes), "Preferred DropEffect" so that a cut moves
 * the files there (2 = move, 5 = copy), and the paths as text.
 */
const WINDOWS_SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms
$paths = $env:${PATHS_VARIABLE} -split "\`n"
$files = New-Object System.Collections.Specialized.StringCollection
$files.AddRange([string[]]$paths)
$data = New-Object System.Windows.Forms.DataObject
$data.SetFileDropList($files)
$data.SetText($paths -join "\`r\`n")
$effect = if ($env:${CUT_VARIABLE} -eq '1') { 2 } else { 5 }
$data.SetData('Preferred DropEffect', (New-Object System.IO.MemoryStream(,[byte[]]($effect, 0, 0, 0))))
[System.Windows.Forms.Clipboard]::SetDataObject($data, $true)
`;

/**
 * Puts files on the system clipboard as files, like IntelliJ's Copy / Cut in the Project view, so that
 * Finder or File Explorer can paste them; the paths stay available as text. VS Code's API only writes
 * text. Rejects when the platform has no way to do it (Linux) or the script fails.
 */
export function writeFilesToClipboard(paths: readonly string[], cut: boolean): Promise<void> {
  const env = { ...process.env, [PATHS_VARIABLE]: paths.join('\n'), [CUT_VARIABLE]: cut ? '1' : '0' };
  const run = (file: string, args: string[]) =>
    new Promise<void>((resolve, reject) => execFile(file, args, { env, timeout: 15000, windowsHide: true }, (error) => (error ? reject(error) : resolve())));
  if (process.platform === 'darwin') {
    return run('osascript', ['-l', 'JavaScript', '-e', MACOS_SCRIPT]);
  }
  if (process.platform === 'win32') {
    return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_SCRIPT]);
  }
  return Promise.reject(new Error(`No file clipboard on ${process.platform}`));
}
