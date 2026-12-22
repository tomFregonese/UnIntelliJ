import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readRepository } from '../../src/maven/localRepository';
import { compareMavenVersions, pomContext, suggest } from '../../src/maven/pomCompletionLogic';

/** Context at the `|` of the text. */
const at = (marked: string) => pomContext(marked.replace('|', ''), marked.indexOf('|'));

const ARTIFACTS = [
  { groupId: 'org.slf4j', artifactId: 'slf4j-api', versions: ['2.0.9', '1.7.36'] },
  { groupId: 'org.slf4j', artifactId: 'slf4j-simple', versions: ['2.0.9'] },
  { groupId: 'com.acme', artifactId: 'slf4j-api', versions: ['1'] },
  { groupId: 'org.apache.maven.plugins', artifactId: 'maven-jar-plugin', versions: ['3.4.1'] },
  { groupId: 'org.springframework.boot', artifactId: 'spring-boot-maven-plugin', versions: ['3.3.0'] },
];
const values = (marked: string) => suggest(at(marked)!, ARTIFACTS).map((s) => s.value);

describe('pom.xml completion', () => {
  it('finds the coordinates of the block around the caret', () => {
    expect(at('<dependency><groupId>org.slf4j</groupId><artifactId>slf|4j</artifactId></dependency>')).toMatchObject({ element: 'artifactId', block: 'dependency', groupId: 'org.slf4j', start: 52, end: 57 });
    expect(at('<dependency>\n<version>|\n<groupId>a.b</groupId></dependency>')).toMatchObject({ element: 'version', groupId: 'a.b' });
  });

  it('does not mix a dependency with its exclusions', () => {
    const pom = (caretInside: boolean) =>
      `<dependency><groupId>a</groupId><exclusions><exclusion><groupId>b</groupId><artifactId>${caretInside ? '|' : ''}</artifactId></exclusion></exclusions><artifactId>${caretInside ? '' : '|'}</artifactId></dependency>`;
    expect(at(pom(true))).toMatchObject({ block: 'exclusion', groupId: 'b' });
    expect(at(pom(false))).toMatchObject({ block: 'dependency', groupId: 'a' });
  });

  it('stays quiet elsewhere: the project itself, comments, tags', () => {
    expect(at('<project><version>|</version></project>')).toBeUndefined();
    expect(at('<dependency><!-- <version>|</version> --></dependency>')).toBeUndefined();
    expect(at('<dependency><vers|ion></version></dependency>')).toBeUndefined();
    expect(at('|<project/>')).toBeUndefined();
  });

  it('suggests groups, artifacts and versions', () => {
    expect(values('<dependency><groupId>|</groupId><artifactId>slf4j-api</artifactId></dependency>')).toEqual(['com.acme', 'org.slf4j']);
    expect(values('<dependency><groupId>org.slf4j</groupId><artifactId>|</artifactId></dependency>')).toEqual(['slf4j-api', 'slf4j-simple']);
    expect(values('<dependency><groupId>org.slf4j</groupId><artifactId>slf4j-api</artifactId><version>|</version></dependency>')).toEqual(['2.0.9', '1.7.36']);
    expect(values('<dependency><groupId>unknown</groupId><artifactId>|</artifactId></dependency>')).toEqual([]);
  });

  it('writes the group of an artifact chosen first, except for the plugins of Maven', () => {
    expect(suggest(at('<plugin><artifactId>|</artifactId></plugin>')!, ARTIFACTS)).toEqual([
      { value: 'maven-jar-plugin', detail: 'org.apache.maven.plugins', groupId: undefined },
      { value: 'spring-boot-maven-plugin', detail: 'org.springframework.boot', groupId: 'org.springframework.boot' },
    ]);
    expect(values('<plugin><artifactId>maven-jar-plugin</artifactId><version>|</version></plugin>')).toEqual(['3.4.1']);
  });

  it('sorts versions latest first', () => {
    const sorted = ['2.0.0', '2.1.0-SNAPSHOT', '2.1.0', '2.1.0-RC1', '2.1.0-M2', '1.10', '1.9', '2.1.0-RC2', '2.0.1.RELEASE'].sort(compareMavenVersions);
    expect(sorted).toEqual(['2.1.0', '2.1.0-SNAPSHOT', '2.1.0-RC2', '2.1.0-RC1', '2.1.0-M2', '2.0.1.RELEASE', '2.0.0', '1.10', '1.9']);
  });

  it('reads a local repository', async () => {
    const root = mkdtempSync(join(tmpdir(), 'unintellij-m2-'));
    try {
      for (const version of ['1.7.36', '2.0.9']) {
        mkdirSync(join(root, 'org/slf4j/slf4j-api', version), { recursive: true });
        writeFileSync(join(root, 'org/slf4j/slf4j-api', version, `slf4j-api-${version}.pom`), '');
      }
      mkdirSync(join(root, 'org/slf4j/slf4j-api/3.0.0'), { recursive: true }); // A failed download: no pom.
      expect(await readRepository(root)).toEqual([{ groupId: 'org.slf4j', artifactId: 'slf4j-api', versions: ['2.0.9', '1.7.36'] }]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
