import { describe, it, expect, vi } from 'vitest';
import { BiomeType } from '../../src/types/Encounter.types';

// combatPalette is pure; stubbing Phaser keeps this unit test DOM-free.
vi.mock('phaser', () => ({
  default: { Display: { Color: { GetColor: () => 0 } } }
}));

const { combatPalette } = await import('../../src/art/BiomeArt');

describe('BiomeArt procedural palettes', () => {
  it('gives the two shipped biomes distinct deterministic palettes', () => {
    const coastal = combatPalette(BiomeType.COASTAL_WETLANDS);
    const fern = combatPalette(BiomeType.FERN_PRAIRIES);
    expect(coastal).toEqual(combatPalette(BiomeType.COASTAL_WETLANDS));
    expect(fern).toEqual(combatPalette(BiomeType.FERN_PRAIRIES));
    expect(coastal).not.toEqual(fern);
    // Coastal is teal/emerald; Fern is warm amber dusk.
    expect(coastal.skyBottom).toBeGreaterThan(coastal.skyTop);
    expect((fern.skyBottom & 255)).toBeLessThan((fern.skyBottom >> 16) & 255);
  });
});
