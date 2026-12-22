import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, open, rename, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { JdbcBridge } from './jdbcBridge';
import { h2FilePath } from './h2DetectLogic';
import { compareVersions, downloadVersion, h2FileFormat, h2JarVersion, opensFormat } from './h2DriverLogic';

const DRIVERS_DIR = path.join(process.env.UNINTELLIJ_DATA_DIR ?? path.join(os.homedir(), '.unintellij'), 'drivers');

/** Maven's local repository: `<localRepository>` of ~/.m2/settings.xml, else ~/.m2/repository. */
function mavenRepository(): string {
  const home = os.homedir();
  try {
    const settings = readFileSync(path.join(home, '.m2', 'settings.xml'), 'utf8');
    const custom = /<localRepository>\s*([^<]+?)\s*<\/localRepository>/.exec(settings)?.[1];
    if (custom) {
      return custom.replace(/\$\{user\.home\}/g, home).replace(/^~(?=$|[/\\])/, home);
    }
  } catch {
    // No settings: the default repository.
  }
  return path.join(home, '.m2', 'repository');
}

const list = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/**
 * H2 driver jars already on the machine, newest first: Maven's and Gradle's caches (the version the
 * projects use), then the ones UnIntelliJ downloaded.
 */
export function installedH2Jars(): string[] {
  const jars: string[] = [];
  const maven = path.join(mavenRepository(), 'com', 'h2database', 'h2');
  for (const version of list(maven)) {
    const jar = path.join(maven, version, `h2-${version}.jar`);
    if (existsSync(jar)) {
      jars.push(jar);
    }
  }
  const gradle = path.join(os.homedir(), '.gradle', 'caches', 'modules-2', 'files-2.1', 'com.h2database', 'h2');
  for (const version of list(gradle)) {
    for (const hash of list(path.join(gradle, version))) {
      const jar = path.join(gradle, version, hash, `h2-${version}.jar`);
      if (existsSync(jar)) {
        jars.push(jar);
      }
    }
  }
  for (const file of list(DRIVERS_DIR)) {
    if (/^h2-[\d.]+\.jar$/.test(file)) {
      jars.push(path.join(DRIVERS_DIR, file));
    }
  }
  return jars.sort((a, b) => compareVersions(h2JarVersion(b), h2JarVersion(a)));
}

/** The `java` to run the bridge: Java's settings, JAVA_HOME, Red Hat Java's own runtime, else the PATH. */
export function findJava(): string {
  const exe = process.platform === 'win32' ? 'java.exe' : 'java';
  const homes = [vscode.workspace.getConfiguration('java.jdt.ls.java').get<string>('home'), vscode.workspace.getConfiguration('java').get<string>('home'), process.env.JAVA_HOME];
  for (const home of homes) {
    if (home && existsSync(path.join(home, 'bin', exe))) {
      return path.join(home, 'bin', exe);
    }
  }
  const redHat = vscode.extensions.getExtension('redhat.java')?.extensionPath;
  if (redHat) {
    for (const runtime of list(path.join(redHat, 'jre'))) {
      const java = path.join(redHat, 'jre', runtime, 'bin', exe);
      if (existsSync(java)) {
        return java;
      }
    }
  }
  return exe;
}

/** The format of the database file a URL opens; undefined for a server, a new, encrypted or locked file. */
export async function databaseFormat(url: string): Promise<number | undefined> {
  const database = h2FilePath(url, process.cwd(), os.homedir());
  if (!database) {
    return undefined;
  }
  try {
    const file = await open(`${database}.mv.db`);
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(4096), 0, 4096, 0);
      return h2FileFormat(buffer.toString('latin1', 0, bytesRead));
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

/** Downloads the H2 driver for a file format from Maven Central after asking, checking its SHA-1. */
async function downloadH2(format: number | undefined): Promise<string | undefined> {
  const version = downloadVersion(format);
  const download = t('Download');
  const answer = await vscode.window.showInformationMessage(
    format !== undefined && installedH2Jars().length > 0
      ? t('This database file was written by another version of H2 than the drivers on this computer. Download H2 {0} from Maven Central?', version)
      : t('The H2 driver is not on this computer (it is looked for in Maven and Gradle caches). Download H2 {0} from Maven Central?', version),
    { modal: true },
    download,
  );
  if (answer !== download) {
    return undefined;
  }
  const base = `https://repo1.maven.org/maven2/com/h2database/h2/${version}/h2-${version}.jar`;
  return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Downloading the H2 driver…') }, async () => {
    const [jar, sha1] = await Promise.all([fetch(base), fetch(`${base}.sha1`)]);
    if (!jar.ok || !sha1.ok) {
      throw new Error(t('Download failed ({0}).', jar.ok ? sha1.status : jar.status));
    }
    const bytes = Buffer.from(await jar.arrayBuffer());
    const expected = (await sha1.text()).trim().split(/\s/)[0].toLowerCase();
    if (createHash('sha1').update(bytes).digest('hex') !== expected) {
      throw new Error(t('The downloaded driver is damaged (checksum mismatch).'));
    }
    await mkdir(DRIVERS_DIR, { recursive: true });
    const file = path.join(DRIVERS_DIR, `h2-${version}.jar`);
    await writeFile(`${file}.tmp`, bytes);
    await rename(`${file}.tmp`, file);
    return file;
  });
}

/** The Java processes running the H2 drivers: one per driver version, started on first use. */
export class H2Drivers implements vscode.Disposable {
  private readonly bridges = new Map<string, JdbcBridge>();
  /** Downloads under way, by version: several queries of a source ask only once. */
  private readonly downloads = new Map<string, Promise<string | undefined>>();

  constructor(private readonly extensionUri: vscode.Uri) {}

  /** The driver for the files of `format` (see databaseFormat), the newest one by default. */
  async get(format?: number): Promise<JdbcBridge> {
    const jar = installedH2Jars().find((j) => opensFormat(h2JarVersion(j), format)) ?? (await this.download(format));
    if (!jar) {
      throw new Error(t('No H2 driver: connecting needs h2-{0}.jar (Maven or Gradle cache, or downloaded).', downloadVersion(format)));
    }
    let bridge = this.bridges.get(jar);
    if (!bridge) {
      const created = new JdbcBridge(findJava(), vscode.Uri.joinPath(this.extensionUri, 'dist', 'jdbc').fsPath, jar);
      created.onExit(() => this.bridges.delete(jar));
      this.bridges.set(jar, created);
      bridge = created;
    }
    return bridge;
  }

  private download(format: number | undefined): Promise<string | undefined> {
    const version = downloadVersion(format);
    let download = this.downloads.get(version);
    if (!download) {
      download = downloadH2(format).finally(() => this.downloads.delete(version));
      this.downloads.set(version, download);
    }
    return download;
  }

  dispose(): void {
    this.bridges.forEach((bridge) => bridge.dispose());
  }
}
