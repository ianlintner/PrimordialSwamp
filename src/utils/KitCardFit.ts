/**
 * Measure how many wrapped lines the Character Select card copy needs before
 * the canvas renders it. Phaser wraps with the browser's own font metrics, so
 * the copy is measured through a detached DOM span in the same font, size and
 * width. When no layout engine is available (jsdom / SSR) the measurement
 * falls back to a conservative character-width estimate so the 4-line budget is
 * still enforced in unit tests.
 */
export const CARD_MAX_LINES = 4;
/** 12px font + Phaser lineSpacing 1px, rounded up to a whole pixel box. */
export const CARD_LINE_BOX_PX = 16;
export const CARD_FONT_FAMILY = 'Courier New, monospace';

let measureEl: HTMLSpanElement | null = null;

function measurer(text: string, fontSize: string, width: number): HTMLSpanElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (!measureEl) {
    measureEl = document.createElement('span');
    measureEl.style.position = 'absolute';
    measureEl.style.display = 'block';
    measureEl.style.visibility = 'hidden';
    measureEl.style.left = '-9999px';
    measureEl.style.top = '0';
    measureEl.style.whiteSpace = 'pre-wrap';
    measureEl.style.overflowWrap = 'break-word';
    document.body.appendChild(measureEl);
  }
  measureEl.style.fontFamily = CARD_FONT_FAMILY;
  measureEl.style.fontSize = fontSize;
  measureEl.style.lineHeight = `${CARD_LINE_BOX_PX}px`;
  measureEl.style.width = `${width}px`;
  measureEl.textContent = text;
  return measureEl;
}

/** Wrapped line count for `text` at the card's font and width. */
export function measureCardLineCount(text: string, fontSize: string, width: number): number {
  const el = measurer(text, fontSize, width);
  if (!el || !Number.isFinite(width) || width <= 0) {
    return estimatedWrappedLines(text, parseFloat(fontSize) || 12, width);
  }
  const height = el.getBoundingClientRect().height;
  if (!Number.isFinite(height) || height <= 0) {
    return estimatedWrappedLines(text, parseFloat(fontSize) || 12, width);
  }
  return Math.max(1, Math.ceil(height / CARD_LINE_BOX_PX));
}

/** True when the copy fits inside `maxLines` wrapped lines. */
export function cardCopyFits(text: string, fontSize: string, width: number, maxLines = CARD_MAX_LINES): boolean {
  const lines = measureCardLineCount(text, fontSize, width);
  // A failed measurement never blocks a card.
  return lines === 0 || lines <= maxLines;
}

/**
 * Character-width estimate: Courier is half an em, so a line holds width /
 * (fontSize * 0.5) glyphs. Used only where no layout engine exists.
 */
export function estimatedWrappedLines(text: string, fontSizePx: number, width: number): number {
  const charWidth = Math.max(1, fontSizePx * 0.5);
  const cols = Math.max(1, Math.floor(width / charWidth));
  return text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / cols)), 0);
}
