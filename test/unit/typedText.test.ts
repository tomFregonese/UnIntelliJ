import { describe, expect, it } from 'vitest';
import { TypedText } from '../../src/search/typedText';

describe('text typed while Search Everywhere opens', () => {
  it('is the last search until something is typed, which replaces it', () => {
    const typed = new TypedText('order');
    const field = typed.part();
    expect([typed.text, typed.any, field.selected]).toEqual(['order', false, true]);
    typed.change(field, 'c');
    typed.change(field, 'ca');
    expect([typed.text, typed.any]).toEqual(['ca', true]);
  });

  it('goes on in the next field, and with letters that no field received', () => {
    const typed = new TypedText('order');
    typed.change(typed.part(), 'c');
    typed.type('a');
    const second = typed.part();
    expect(second).toMatchObject({ initial: 'ca', selected: false });
    typed.change(second, 'cac');
    expect(typed.text).toBe('cac');
    typed.change(second, 'c');
    expect(typed.text).toBe('c');
  });

  it('keeps the letters that come after the next field was made', () => {
    const typed = new TypedText('order');
    const first = typed.part();
    const second = typed.part();
    typed.change(first, 'c');
    typed.type('a');
    typed.change(second, 'c');
    typed.change(second, 'che');
    expect(typed.text).toBe('cache');
  });
});
