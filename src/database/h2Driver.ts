import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { confirm } from '../dialog/confirm';
import type { ModalWindows } from '../window/modalWindows';
import { t } from '../i18n/i18n';
import { JdbcBridge } from './jdbcBridge';
import { compareVersions, H2_DOWNLOAD_VERSION, h2JarVersion } from './h2DriverLogic';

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

/** Downloads the H2 driver from Maven Central after asking, checking its SHA-1. */
async function downloadH2(windows: ModalWindows): Promise<string | undefined> {
  const confirmed = await confirm(windows, {
    title: t('Download'),
    question: t('Download H2 {0} from Maven Central?', H2_DOWNLOAD_VERSION),
    detail: t('The H2 driver is not on this computer (it is looked for in Maven and Gradle caches).'),
    icon: 'question',
    button: t('Download'),
  });
  if (!confirmed) {
    return undefined;
  }
  const base = `https://repo1.maven.org/maven2/com/h2database/h2/${H2_DOWNLOAD_VERSION}/h2-${H2_DOWNLOAD_VERSION}.jar`;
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
    const file = path.join(DRIVERS_DIR, `h2-${H2_DOWNLOAD_VERSION}.jar`);
    await writeFile(`${file}.tmp`, bytes);
    await rename(`${file}.tmp`, file);
    return file;
  });
}

/** The Java processes running the H2 driver: one, started on first use. */
export class H2Drivers implements vscode.Disposable {
  private bridge: Promise<JdbcBridge> | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly windows: ModalWindows,
  ) {}

  get(): Promise<JdbcBridge> {
    if (!this.bridge) {
      this.bridge = (async () => {
        const jar = installedH2Jars()[0] ?? (await downloadH2(this.windows));
        if (!jar) {
          throw new Error(t('No H2 driver: connecting needs h2-*.jar (Maven or Gradle cache, or downloaded).'));
        }
        const bridge = new JdbcBridge(findJava(), vscode.Uri.joinPath(this.extensionUri, 'dist', 'jdbc').fsPath, jar);
        bridge.onExit(() => {
          this.bridge = undefined;
        });
        return bridge;
      })();
      this.bridge.catch(() => (this.bridge = undefined));
    }
    return this.bridge;
  }

  dispose(): void {
    void this.bridge?.then((b) => b.dispose(), () => undefined);
  }
}
