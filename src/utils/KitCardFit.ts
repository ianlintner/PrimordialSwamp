/**
 * Measure how many wrapped lines the Character Select card copy needs before
 * the canvas renders it. Phaser wraps text with the browser's own font
 * metrics, so the same font/size/width is measured through a detached DOM span
 * and the result trimmed back to a line box. Keeping the fit check here lets
 * the scene shrink the copy instead of silently spilling past four lines.
 */
export const CARD_MAX_LINES = 4;
export const CARD_FONT_FAMILY = 'Courier New, monospace';

let measureEl: HTMLSpanElement | null = null;

function measurer(text: string, fontSize: string, width: number): HTMLSpanElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (!measureEl) {
    measureEl = document.createElement('span');
    measureEl.style.position = 'absolute';
    measureEl.style.visibility = 'hidden';
    measureEl.style.left = '-9999px';
    measureEl.style.top = '0';
    measureEl.style.whiteSpace = 'pre-wrap';
    measureEl.style.overflowWrap = 'break-word';
    document.body.appendChild(measureEl);
  }
  measureEl.style.fontFamily = CARD_FONT_FAMILY;
  measureEl.style.fontSize = fontSize;
  measureEl.style.lineHeight = '1';
  measureEl.style.width = `${width}px`;
  measureEl.textContent = text;
  return measureEl;
}

/** Wrapped line count for `text` at the card's font and width. */
export function measureCardLineCount(text: string, fontSize: string, width: number): number {
  const el = measurer(text, fontSize, width);
  if (!el || !Number.isFinite(width) || width <= 0) return 0;
  const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
  if (!Number.isFinite(lineHeight) || lineHeight <= 0) return 0;
  const height = el.getBoundingClientRect().height;
  return Math.max(1, Math.round(height / lineHeight));
}

/** True when the copy fits inside `maxLines` wrapped lines. */
export function cardCopyFits(text: string, fontSize: string, width: number, maxLines = CARD_MAX_LINES): boolean {
  const lines = measureCardLineCount(text, fontSize, width);
  // A failed measurement (no DOM, headless build) never blocks a card.
  return lines === 0 || lines <= maxLines;
}

/** Pure width estimate used only when no DOM measurer exists (SSR/tests). */
export function estimatedWrappedLines(text: string, fontSizePx: number, width: number): number {
  const charWidth = fontSizePx * 0.6;
  return text.split('\n').reduce((sum, line) => {
    const cols = Math.max(1, Math.floor(width / charWidth));
    return sum + Math.max(1, Math.ceil(line.length / cols));
  }, 0);
}
