import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { outermost, PROBLEM_MATCHERS, tsconfigs } from '../../src/run/buildLogic';

const p = (file: string) => path.normalize(file);

describe('Build Project', () => {
  it('builds modules through their parent pom.xml', () => {
    expect(outermost([p('/w/api'), p('/w/api/core'), p('/w/api-client'), p('/w/web')])).toEqual([p('/w/api'), p('/w/api-client'), p('/w/web')]);
  });

  it('checks tsconfig.app.json rather than the tsconfig.json next to it', () => {
    expect(tsconfigs([p('/w/a/tsconfig.json'), p('/w/a/tsconfig.app.json'), p('/w/b/tsconfig.json')])).toEqual([p('/w/a/tsconfig.app.json'), p('/w/b/tsconfig.json')]);
  });

  it('recognizes the errors of tsc, ngc and Maven', () => {
    const match = (index: number, line: string) => new RegExp(PROBLEM_MATCHERS[index].pattern.regexp).exec(line)?.slice(1);
    expect(match(0, "src/a.ts(3,7): error TS2322: Type 'x'.")).toEqual(['src/a.ts', '3', '7', 'error', 'TS2322', "Type 'x'."]);
    expect(match(0, "src/a.ts:3:7 - error TS2322: Type 'x'.")).toEqual(['src/a.ts', '3', '7', 'error', 'TS2322', "Type 'x'."]);
    expect(match(0, "src/app/a.html:1:5 - error NG8002: Can't bind.")).toEqual(['src/app/a.html', '1', '5', 'error', 'NG8002', "Can't bind."]);
    expect(match(0, "src/app/a.html:1:5 - warning NG8107: '?.'.")).toEqual(['src/app/a.html', '1', '5', 'warning', 'NG8107', "'?.'."]);
    expect(match(0, 'Found 2 errors in 1 file: x')).toBeUndefined();
    expect(match(1, '[ERROR] /w/src/A.java:[5,16] incompatible types')).toEqual(['ERROR', '/w/src/A.java', '5', '16', 'incompatible types']);
    expect(match(1, '[ERROR] /C:/w/src/A.java:[5,16] incompatible types')).toEqual(['ERROR', 'C:/w/src/A.java', '5', '16', 'incompatible types']);
    expect(match(1, '[ERROR] Failed to execute goal')).toBeUndefined();
  });
});
