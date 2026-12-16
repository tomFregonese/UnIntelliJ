import { describe, expect, it } from 'vitest';
import { ExtensionState, packById, packStatus, PACKS } from '../../src/settings/extensionPacks';

describe('extension packs', () => {
  it('has unique ids and non-empty packs', () => {
    expect(new Set(PACKS.map((p) => p.id)).size).toBe(PACKS.length);
    for (const pack of PACKS) {
      expect(pack.extensions.length).toBeGreaterThan(0);
      expect(new Set(pack.extensions.map((e) => e.id)).size).toBe(pack.extensions.length);
    }
  });

  it('recommends nothing that signs in, needs a paid license, or UnIntelliJ replaces', () => {
    const ids = PACKS.flatMap((p) => p.extensions.map((e) => e.id.toLowerCase()));
    for (const refused of ['ms-dotnettools.csdevkit', 'dbaeumer.vscode-eslint', 'vscjava.vscode-gradle', 'vscjava.vscode-maven', 'vscjava.vscode-java-dependency', 'vscjava.vscode-java-pack', 'vmware.vscode-spring-boot']) {
      expect(ids).not.toContain(refused);
    }
  });

  it('puts Java in the Java pack and C# in the .NET pack', () => {
    expect(packById('java')!.extensions.map((e) => e.id)).toEqual(expect.arrayContaining(['redhat.java', 'vscjava.vscode-java-debug', 'vscjava.vscode-java-test']));
    expect(packById('dotnet')!.extensions.map((e) => e.id)).toContain('ms-dotnettools.csharp');
    expect(packById('unknown')).toBeUndefined();
  });
});

describe('packStatus', () => {
  const java = packById('java')!;
  const states = (installed: string[], disabled: string[] = []) => (id: string): ExtensionState => (installed.includes(id) ? 'enabled' : disabled.includes(id) ? 'disabled' : 'missing');

  it('is missing when nothing is installed', () => {
    const status = packStatus(java, states([]));
    expect(status.state).toBe('missing');
    expect(status.missing).toHaveLength(java.extensions.length);
  });

  it('is partial when some are installed, and lists only the rest', () => {
    const status = packStatus(java, states(['redhat.java']));
    expect(status.state).toBe('partial');
    expect(status.installed).toBe(1);
    expect(status.missing.map((e) => e.id)).not.toContain('redhat.java');
  });

  it('counts a disabled extension as installed: installing it again would change nothing', () => {
    const all = java.extensions.map((e) => e.id);
    expect(packStatus(java, states(all.slice(1), all.slice(0, 1))).state).toBe('installed');
  });

  it('is installed when everything is', () => {
    expect(packStatus(java, states(java.extensions.map((e) => e.id))).state).toBe('installed');
  });
});
