import { describe, expect, it } from 'vitest';
import { toBytes } from '../../src/webview/pdf/bytes';
import { MAX_SCALE, MIN_SCALE, wheelScale } from '../../src/webview/pdf/zoom';

describe('toBytes', () => {
  it('accepts an ArrayBuffer, a typed array, an array and a plain object', () => {
    const bytes = new Uint8Array([37, 80, 68, 70]);
    expect([...toBytes(bytes.buffer)]).toEqual([37, 80, 68, 70]);
    expect([...toBytes(bytes)]).toEqual([37, 80, 68, 70]);
    expect([...toBytes(new Uint8Array(bytes.buffer, 1, 2))]).toEqual([80, 68]);
    expect([...toBytes([37, 80])]).toEqual([37, 80]);
    expect([...toBytes({ 0: 37, 1: 80 })]).toEqual([37, 80]);
  });

  it('refuses anything else', () => {
    expect(() => toBytes(undefined)).toThrow();
  });
});

describe('wheelScale', () => {
  it('zooms in when the wheel goes up (negative delta) and out when it goes down', () => {
    expect(wheelScale(1, -100, 0)).toBeGreaterThan(1);
    expect(wheelScale(1, 100, 0)).toBeLessThan(1);
  });

  it('is smooth: small pinch deltas make small changes', () => {
    expect(wheelScale(1, -3, 0)).toBeCloseTo(1.01, 2);
  });

  it('counts lines and pages like pixels', () => {
    expect(wheelScale(1, -1, 1)).toBeCloseTo(wheelScale(1, -16, 0), 10);
    expect(wheelScale(1, -1, 2)).toBeCloseTo(wheelScale(1, -400, 0), 10);
  });

  it('stays between the limits', () => {
    expect(wheelScale(5, -5000, 0)).toBe(MAX_SCALE);
    expect(wheelScale(0.5, 5000, 0)).toBe(MIN_SCALE);
  });
});
