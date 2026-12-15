import { describe, expect, it } from 'vitest';
import { isRegistered } from '../../src/vcs/uninstallLogic';

const entry = (id: string, version: string) => ({ identifier: { id }, version, location: { path: `/x/${id}-${version}` } });

describe('isRegistered', () => {
  it('finds the extension whatever the case of its id', () => {
    expect(isRegistered(JSON.stringify([entry('ms-python.python', '1'), entry('tomfregonese.unintellij', '0.8.1')]), 'TomFregonese.UnIntelliJ')).toBe(true);
  });

  it('is false once the extension is uninstalled (an empty or other list)', () => {
    expect(isRegistered('[]', 'tomfregonese.unintellij')).toBe(false);
    expect(isRegistered(JSON.stringify([entry('ms-python.python', '1')]), 'tomfregonese.unintellij')).toBe(false);
  });

  it('knows nothing from a file it cannot read', () => {
    expect(isRegistered('', 'tomfregonese.unintellij')).toBeUndefined();
    expect(isRegistered('{"a":1}', 'tomfregonese.unintellij')).toBeUndefined();
  });
});
