import { describe, expect, it } from 'vitest';
import { contentHeight, typeOver } from '../../src/dialog/dialogProtocol';

describe('Dialog', () => {
  it('puts what is typed in place of the selection only', () => {
    expect(typeOver('Order.java', [0, 5], 'Cart')).toEqual({ value: 'Cart.java', selection: [4, 4] });
    expect(typeOver('', [0, 0], 'a')).toEqual({ value: 'a', selection: [1, 1] });
  });

  it('is higher with more fields and longer texts', () => {
    const buttons = ['OK'];
    const field = { type: 'text' as const, name: 'a', label: 'A', value: '' };
    const one = contentHeight({ fields: [field], buttons });
    expect(contentHeight({ fields: [field, { type: 'checkbox', name: 'b', label: 'B', value: true }], buttons })).toBeGreaterThan(one);
    const message = (text: string) => contentHeight({ message: { text }, fields: [], buttons });
    expect(message('long '.repeat(40))).toBeGreaterThan(message('short'));
  });
});
