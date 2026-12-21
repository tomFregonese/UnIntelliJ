import { describe, expect, it } from 'vitest';
import { sideViewAfter, viewToReopen } from '../../src/appearance/sideViewLogic';

describe('side bar view reopened at startup', () => {
  it('opens the Project view in a project seen for the first time', () => {
    expect(viewToReopen(undefined)).toBe('unintellij.project');
  });

  it('opens the view that was showing', () => {
    expect(viewToReopen(sideViewAfter(undefined, 'unintellij.database', true))).toBe('unintellij.database');
  });

  it('opens nothing when the side bar showed something else or was closed', () => {
    expect(viewToReopen(sideViewAfter('unintellij.project', 'unintellij.project', false))).toBeUndefined();
  });

  it('keeps the newly shown view when the previous one is hidden afterwards', () => {
    expect(sideViewAfter('unintellij.commit', 'unintellij.project', false)).toBe('unintellij.commit');
  });
});
