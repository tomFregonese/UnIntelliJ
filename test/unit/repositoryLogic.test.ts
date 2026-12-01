import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pickRepository, workspaceRepositories } from '../../src/vcs/repositoryLogic';

const p = (...parts: string[]) => path.resolve('/dev', ...parts);
const project = p('project');
const other = p('scripts');
const loaded = () => true;

describe('workspaceRepositories', () => {
  it('keeps repositories inside a workspace folder or holding one', () => {
    expect(workspaceRepositories([other, project, p('project', 'lib')], [project])).toEqual([project, p('project', 'lib')]);
    expect(workspaceRepositories([p()], [project])).toEqual([p()]);
  });
});

describe('pickRepository', () => {
  it('ignores the repository of a file opened from outside the workspace', () => {
    // Git opened `other` for the SQL file in the editor, and lists it first.
    expect(pickRepository([other, project], [project], other, undefined, loaded)).toBe(project);
    expect(pickRepository([other, project], [project], undefined, undefined, loaded)).toBe(project);
  });

  it('follows the active file among the workspace repositories, and keeps it for files elsewhere', () => {
    const a = p('ws', 'a');
    const b = p('ws', 'b');
    expect(pickRepository([a, b], [p('ws')], b, a, loaded)).toBe(b);
    expect(pickRepository([a, b, other], [p('ws')], other, b, loaded)).toBe(b);
    expect(pickRepository([a, b], [p('ws')], undefined, undefined, (r) => r === b)).toBe(b);
  });

  it('falls back to any repository when the workspace has none', () => {
    expect(pickRepository([other], [project], other, undefined, loaded)).toBe(other);
    expect(pickRepository([], [project], undefined, undefined, loaded)).toBeUndefined();
  });
});
