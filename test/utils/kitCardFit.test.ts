import { describe, expect, it } from 'vitest';
import { SUPPORTED_SPECIES } from '@/systems/Species';
import { getSpeciesKit } from '@/systems/SpeciesKits';
import { kitCardCopy } from '@/utils/KitCardCopy';
import { CARD_MAX_LINES, wrappedLineCount } from '@/utils/KitCardFit';

/** 300px card less 16px padding on each side. */
const CARD_INNER_WIDTH = 268;

describe('Character Select kit card copy fits four lines', () => {
  it('wraps on words at the monospace advance width', () => {
    // 12px at 0.6em is 7.2px a glyph: 37 columns in 268px.
    expect(wrappedLineCount('x'.repeat(37), 12, CARD_INNER_WIDTH)).toBe(1);
    expect(wrappedLineCount(`${'x'.repeat(30)} ${'y'.repeat(7)}`, 12, CARD_INNER_WIDTH)).toBe(2);
    expect(wrappedLineCount('one\ntwo', 12, CARD_INNER_WIDTH)).toBe(2);
  });

  it('counts five lines for the copy that Phaser wrapped to five', () => {
    const old = 'Resonating Call (20 STA): A crest-borne call that weakens and heals.\nPassive — Herd Endurance: Brace: +5 extra stamina.';
    expect(wrappedLineCount(old, 12, CARD_INNER_WIDTH)).toBe(5);
  });

  it.each(SUPPORTED_SPECIES)('keeps %s inside the budget', (id) => {
    const copy = kitCardCopy(getSpeciesKit(id));
    expect(copy.length).toBeGreaterThan(20);
    expect(wrappedLineCount(copy, 12, CARD_INNER_WIDTH), copy).toBeLessThanOrEqual(CARD_MAX_LINES);
  });
});
