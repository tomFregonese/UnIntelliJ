import type { ViewFocus } from '../appearance/viewFocusProtocol';

/** Tells the extension when this view gets and loses the keyboard focus. */
export function reportFocus(post: (message: ViewFocus) => void): void {
  window.addEventListener('focus', () => post({ type: 'viewFocus', focused: true }));
  window.addEventListener('blur', () => post({ type: 'viewFocus', focused: false }));
}
