import { describe, expect, it } from 'vitest';
import { SUPPORTED_SPECIES } from '@/systems/Species';
import { getSpeciesKit } from '@/systems/SpeciesKits';
import { kitCardCopy } from '@/utils/KitCardCopy';
import { CARD_MAX_LINES, measureCardLineCount } from '@/utils/KitCardFit';

/**
 * The Character Select copy must fit the card's four-line budget. The scene
 * measures with the same helper, so these cases pin both the full copy and the
 * trimmed variants the scene may fall back to.
 */
const CARD_INNER_WIDTH = 264;

describe('Character Select kit card copy fits four lines', () => {
  it('measures wrapped line counts with the card font and width', () => {
    const lines = measureCardLineCount('short', '12px', CARD_INNER_WIDTH);
    expect(lines).toBeGreaterThanOrEqual(1);
    const long = measureCardLineCount(kitCardCopy(getSpeciesKit('parasaurolophus')), '12px', CARD_INNER_WIDTH);
    expect(long).toBeGreaterThanOrEqual(lines);
  });

  it('keeps every species card inside the four-line budget', () => {
    for (const id of SUPPORTED_SPECIES) {
      const kit = getSpeciesKit(id);
      const copy = kitCardCopy(kit);
      expect(copy.length, `${id}: copy is not empty`).toBeGreaterThan(20);
      expect(measureCardLineCount(copy, '12px', CARD_INNER_WIDTH), `${id}: full copy lines`).toBeLessThanOrEqual(
        CARD_MAX_LINES
      );
    }
  });
});
