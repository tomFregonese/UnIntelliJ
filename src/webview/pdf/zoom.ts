/** Zoom arithmetic of the PDF viewer. Pure: no DOM. */

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 10;

/** Pixels a mouse wheel notch is worth when the event counts lines or pages. */
const LINE_PIXELS = 16;
const PAGE_PIXELS = 400;
const WHEEL_RANGE = 300;

/**
 * Scale after a wheel event with Ctrl held (or a trackpad pinch). Smooth: a pinch sends many small
 * deltas, a wheel notch sends about 100 pixels, both multiply the scale by e^(-delta / 300): a notch (about 100 pixels) is ×1.4, a pinch step a few percent.
 */
export function wheelScale(scale: number, deltaY: number, deltaMode: number): number {
  const pixels = deltaMode === 1 ? deltaY * LINE_PIXELS : deltaMode === 2 ? deltaY * PAGE_PIXELS : deltaY;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * Math.exp(-pixels / WHEEL_RANGE)));
}
