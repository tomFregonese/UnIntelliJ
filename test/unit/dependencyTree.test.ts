import { describe, expect, it } from 'vitest';
import { DependencyNode, DependencyResolver, nodeLabel, parseRawPom } from '../../src/maven/dependencyTree';

const dep = (id: string, extra = '') => {
  const [artifactId, version] = id.split(':');
  return `<dependency><groupId>g</groupId><artifactId>${artifactId}</artifactId>${version ? `<version>${version}</version>` : ''}${extra}</dependency>`;
};
const pom = (id: string, body: string) => {
  const [artifactId, version] = id.split(':');
  return `<project><groupId>g</groupId><artifactId>${artifactId}</artifactId><version>${version}</version>${body}</project>`;
};
const deps = (...list: string[]) => `<dependencies>${list.join('')}</dependencies>`;
const managed = (...list: string[]) => `<dependencyManagement>${deps(...list)}</dependencyManagement>`;

/** One line per dependency, indented: `artifact:version scope`. */
async function tree(repository: string[], project: string): Promise<string[]> {
  const poms = new Map(repository.map((xml) => [parseRawPom(xml), xml]).map(([raw]) => [`${(raw as ReturnType<typeof parseRawPom>).artifactId}:${(raw as ReturnType<typeof parseRawPom>).version}`, raw as ReturnType<typeof parseRawPom>]));
  const nodes = await new DependencyResolver(async (c) => poms.get(`${c.artifactId}:${c.version}`)).tree(parseRawPom(project));
  const show = (n: DependencyNode, depth: number): string[] => [
    `${' '.repeat(depth)}${n.artifactId}:${n.version} ${n.scope}${n.omittedFor ? ` -> ${n.omittedFor}` : ''}${n.missing ? ' missing' : ''}`,
    ...n.children.flatMap((c) => show(c, depth + 1)),
  ];
  return nodes.flatMap((n) => show(n, 0));
}

describe('Maven dependency tree', () => {
  it('keeps the version closest to the project, then the first declared', async () => {
    const repository = [pom('a:1', deps(dep('b:1'))), pom('b:1', deps(dep('c:1'))), pom('c:1', ''), pom('c:2', ''), pom('d:1', deps(dep('c:2')))];
    expect(await tree(repository, pom('p:1', deps(dep('a:1'), dep('d:1'))))).toEqual(['a:1 compile', ' b:1 compile', '  c:1 compile -> 2', 'd:1 compile', ' c:2 compile']);
  });

  it('applies parents, properties and imported BOMs', async () => {
    const repository = [
      pom('bom:1', `<properties><x>9</x></properties>${managed(dep('a:${x}'), dep('b:1'))}`),
      pom('parent:1', `<properties><v>3</v></properties>${managed(dep('b:${v}'), dep('bom:1', '<type>pom</type><scope>import</scope>'))}${deps(dep('inherited:1'))}`),
      pom('a:9', deps(dep('b:0'))),
      pom('b:4', ''),
      pom('inherited:1', ''),
    ];
    const project = `<project><parent><groupId>g</groupId><artifactId>parent</artifactId><version>1</version></parent><artifactId>p</artifactId><properties><v>4</v></properties>${deps(dep('a'))}</project>`;
    expect(await tree(repository, project)).toEqual(['a:9 compile', ' b:4 compile', 'inherited:1 compile']);
  });

  it('leaves out exclusions, optional, test and provided dependencies of dependencies', async () => {
    const repository = [pom('a:1', deps(dep('b:1'), dep('c:1', '<optional>true</optional>'), dep('d:1', '<scope>test</scope>'), dep('e:1', '<scope>provided</scope>'), dep('f:1'))), pom('f:1', deps(dep('b:1'))), pom('b:1', '')];
    const exclusion = '<exclusions><exclusion><groupId>g</groupId><artifactId>b</artifactId></exclusion></exclusions>';
    expect(await tree(repository, pom('p:1', deps(dep('a:1', exclusion))))).toEqual(['a:1 compile', ' f:1 compile']);
  });

  it('gives a dependency its widest scope, and what it brings follows', async () => {
    const repository = [pom('t:1', deps(dep('a:1'))), pom('a:1', deps(dep('b:1'))), pom('b:1', ''), pom('c:1', deps(dep('a:1')))];
    expect(await tree(repository, pom('p:1', deps(dep('t:1', '<scope>test</scope>'), dep('c:1'))))).toEqual(['t:1 test', ' a:1 compile', '  b:1 compile', 'c:1 compile', ' a:1 compile -> 1']);
  });

  it('says when a pom was never downloaded', async () => {
    expect(await tree([], pom('p:1', deps(dep('a:1'))))).toEqual(['a:1 compile missing']);
  });

  it('shows the type, the classifier and the scope when they are not the usual ones', () => {
    const node = { groupId: 'g', artifactId: 'a', version: '1', type: 'test-jar', classifier: 'tests', scope: 'test', optional: true, children: [] };
    expect(nodeLabel(node)).toEqual({ label: 'g:a:test-jar:tests:1', notes: ['test', 'optional'] });
  });
});
