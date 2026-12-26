/**
 * Wrapped line count for Character Select card copy. The card font is
 * monospaced, so the count needs no canvas and unit tests can enforce the
 * budget. `e2e/layout-bounds.spec.ts` checks it against Phaser's own wrapping.
 */
export const CARD_MAX_LINES = 4;

/** Advance width of Courier New and Liberation Mono, in em. */
const MONO_ADVANCE_EM = 0.6;

export function wrappedLineCount(text: string, fontSizePx: number, width: number): number {
  const cols = Math.max(1, Math.floor(width / (fontSizePx * MONO_ADVANCE_EM)));
  let lines = 0;
  for (const paragraph of text.split('\n')) {
    let used = 0;
    lines++;
    for (const word of paragraph.split(' ')) {
      if (used > 0 && used + 1 + word.length > cols) {
        lines++;
        used = word.length;
      } else {
        used += (used > 0 ? 1 : 0) + word.length;
      }
    }
  }
  return lines;
}
