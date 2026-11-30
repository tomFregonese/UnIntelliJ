import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { classpathArgFile, classpathArguments, classpathMavenArgs, javaArguments, javaExecutable, MAX_INLINE_CLASSPATH, reactorRoot, reactorSelector, readClasspath, shellLine, splitArguments } from '../../src/run/javaLaunchLogic';

const root = path.resolve('/work/scp');
const poms: Record<string, string[]> = {
  [root]: ['scp-core', 'scp-ws'],
  [path.join(root, 'scp-ws')]: ['scp-ws-api/pom.xml'],
  [path.join(root, 'scp-core')]: [],
  [path.join(root, 'scp-ws', 'scp-ws-api')]: [],
};
const modulesOf = (dir: string) => poms[path.resolve(dir)];

describe('reactorSelector', () => {
  it('finds nested modules, including <module> naming a pom file', () => {
    expect(reactorSelector(root, path.join(root, 'scp-core'), modulesOf)).toBe('scp-core');
    expect(reactorSelector(root, path.join(root, 'scp-ws', 'scp-ws-api'), modulesOf)).toBe('scp-ws/scp-ws-api');
    expect(reactorSelector(root, root, modulesOf)).toBe('');
    expect(reactorSelector(root, path.resolve('/elsewhere'), modulesOf)).toBeUndefined();
  });
});

describe('reactorRoot', () => {
  it('picks the topmost aggregator including the module', () => {
    const module = path.join(root, 'scp-ws', 'scp-ws-api');
    expect(reactorRoot(module, [module, path.join(root, 'scp-ws'), root], modulesOf)).toEqual({ root, selector: 'scp-ws/scp-ws-api' });
  });

  it('falls back to the module alone when no parent lists it', () => {
    const lone = path.resolve('/work/lone');
    expect(reactorRoot(lone, [lone, path.resolve('/work')], () => [])).toEqual({ root: lone, selector: '' });
  });
});

describe('classpathMavenArgs', () => {
  it('builds the module with the modules it needs and writes its runtime classpath', () => {
    expect(classpathMavenArgs('scp-ws', 'scp/pom.xml')).toEqual(['-B', '-ntp', '-f', 'scp/pom.xml', '-pl', 'scp-ws', '-am', 'compile', 'dependency:build-classpath', '-Dmdep.outputFile=target/unintellij.classpath', '-Dmdep.includeScope=runtime']);
    expect(classpathMavenArgs('')).not.toContain('-pl');
  });
});

describe('splitArguments', () => {
  it('splits like Eclipse: double quotes group', () => {
    expect(splitArguments('-Xmx1g  -Dname="a b"\n--port 8080 ""')).toEqual(['-Xmx1g', '-Dname=a b', '--port', '8080', '']);
    expect(splitArguments('-Dq=\\"x\\"')).toEqual(['-Dq="x"']);
    expect(splitArguments(undefined)).toEqual([]);
  });
});

describe('classpath', () => {
  it('reads Maven output and passes short classpaths inline', () => {
    expect(readClasspath('a.jar;b.jar\r\n', ';')).toEqual(['a.jar', 'b.jar']);
    expect(classpathArguments(['a', 'b'], ':', '/t/args')).toEqual({ args: ['-cp', 'a:b'] });
  });

  it('uses an argument file for long ones, with backslashes escaped', () => {
    const entries = Array.from({ length: 800 }, (_, i) => `C:\\Users\\me\\.m2\\repository\\lib${i}.jar`);
    const result = classpathArguments(entries, ';', 'C:\\p\\target\\unintellij.args');
    expect(entries.join(';').length).toBeGreaterThan(MAX_INLINE_CLASSPATH);
    expect(result.args).toEqual(['@C:\\p\\target\\unintellij.args']);
    expect(classpathArgFile(['C:\\a b\\x.jar', 'y.jar'], ';')).toBe('-cp\n"C:\\\\a b\\\\x.jar;y.jar"\n');
  });
});

describe('javaArguments', () => {
  it('puts the user VM arguments after the defaults, then classpath, main class and arguments', () => {
    const args = javaArguments({ classpath: ['-cp', 'cp'], mainClass: 'a.Main', vmArgs: ['-Dstdout.encoding=Cp1252'], programArgs: ['x'], debugPort: 5005 });
    expect(args.slice(-5)).toEqual(['-Dstdout.encoding=Cp1252', '-cp', 'cp', 'a.Main', 'x']);
    expect(args).toContain('-agentlib:jdwp=transport=dt_socket,server=y,suspend=n,address=5005');
    expect(javaArguments({ classpath: [], mainClass: 'M', vmArgs: [], programArgs: [] }).some((a) => a.startsWith('-agentlib'))).toBe(false);
  });

  it('uses JAVA_HOME, else java from the PATH', () => {
    expect(javaExecutable({ JAVA_HOME: 'C:\\Java\\jdk-17' }, 'win32')).toBe('C:\\Java\\jdk-17\\bin\\java.exe');
    expect(javaExecutable({}, 'darwin')).toBe('java');
  });
});

describe('shellLine', () => {
  it('quotes only what the shell would split', () => {
    expect(shellLine('mvn', ['-pl', 'my module', '-Dx=a.b'])).toBe('mvn -pl "my module" -Dx=a.b');
    expect(shellLine('.\\mvnw.cmd', ['compile'])).toBe('.\\mvnw.cmd compile');
  });
});
