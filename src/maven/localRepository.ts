import { readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { Coordinates, parseRawPom, RawPom } from './dependencyTree';
import { Artifact, compareMavenVersions } from './pomCompletionLogic';

/** Maven's local repository: `<localRepository>` of ~/.m2/settings.xml, else ~/.m2/repository. */
export function mavenRepository(): string {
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

export function pomPath({ groupId, artifactId, version }: Coordinates): string {
  return path.join(mavenRepository(), ...groupId.split('.'), artifactId, version, `${artifactId}-${version}.pom`);
}

/** The pom of an artifact, or undefined when it was never downloaded. */
export async function readRepositoryPom(coordinates: Coordinates): Promise<RawPom | undefined> {
  try {
    return parseRawPom(await readFile(pomPath(coordinates), 'utf8'));
  } catch {
    return undefined;
  }
}

/** Every artifact of a local repository (`group/parts/artifact/version/*.pom`), its versions latest first. */
export async function readRepository(root: string): Promise<Artifact[]> {
  const artifacts = new Map<string, Artifact>();
  const visit = async (parts: string[]): Promise<void> => {
    const entries = await readdir(path.join(root, ...parts), { withFileTypes: true }).catch(() => []);
    if (parts.length >= 3 && entries.some((e) => e.name.endsWith('.pom'))) {
      const groupId = parts.slice(0, -2).join('.');
      const [artifactId, version] = parts.slice(-2);
      const key = `${groupId}:${artifactId}`;
      const artifact = artifacts.get(key) ?? { groupId, artifactId, versions: [] };
      artifact.versions.push(version);
      artifacts.set(key, artifact);
      return;
    }
    await Promise.all(entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => visit([...parts, e.name])));
  };
  await visit([]);
  for (const artifact of artifacts.values()) {
    artifact.versions.sort(compareMavenVersions);
  }
  return [...artifacts.values()];
}
