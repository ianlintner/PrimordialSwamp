import { describe, expect, it } from 'vitest';
import biomesData from '@/data/biomes.json';
import enemiesData from '@/data/enemies.json';
import { BiomeType } from '@/types/Encounter.types';
import {
  BIOME_HABITATS,
  DEFAULT_BIOME,
  SHIPPED_BIOMES,
  biomeName,
  isEligible,
  normalizeBiome,
  type Habitat,
} from '@/systems/Biomes';

const ENEMIES = enemiesData as unknown as Array<{
  id: string;
  tier: string;
  biome: Habitat;
}>;

describe('biome catalog', () => {
  it('defaults to Coastal Wetlands and ships Coastal before Fern', () => {
    expect(DEFAULT_BIOME).toBe(BiomeType.COASTAL_WETLANDS);
    expect(SHIPPED_BIOMES).toEqual([BiomeType.COASTAL_WETLANDS, BiomeType.FERN_PRAIRIES]);
  });

  it('normalizes only shipped ids and parks everything else on the default', () => {
    expect(normalizeBiome(BiomeType.COASTAL_WETLANDS)).toBe(BiomeType.COASTAL_WETLANDS);
    expect(normalizeBiome(BiomeType.FERN_PRAIRIES)).toBe(BiomeType.FERN_PRAIRIES);
    for (const parked of [
      BiomeType.VOLCANIC_HIGHLANDS,
      BiomeType.TAR_PITS,
      BiomeType.ANCIENT_FOREST,
      BiomeType.INLAND_SEA,
      'unknown',
      '',
      null,
      undefined,
      42,
      {},
    ]) {
      expect(normalizeBiome(parked)).toBe(DEFAULT_BIOME);
    }
  });

  it('names shipped biomes from the JSON data and parks the rest on default', () => {
    expect(Object.keys(BiomeType)).toHaveLength(6);
    for (const biome of SHIPPED_BIOMES) {
      const row = biomesData.find((entry) => entry.id === biome);
      expect(row, `biome row for ${biome}`).toBeDefined();
      expect(biomeName(biome)).toBe(row!.name);
    }
    for (const parked of [
      BiomeType.VOLCANIC_HIGHLANDS,
      BiomeType.TAR_PITS,
      BiomeType.ANCIENT_FOREST,
      BiomeType.INLAND_SEA,
      'not_a_biome',
      null,
    ]) {
      expect(biomeName(parked)).toBe(biomeName(DEFAULT_BIOME));
    }
  });

  it('exposes exactly one habitat set per shipped biome', () => {
    expect(Object.keys(BIOME_HABITATS).sort()).toEqual([...SHIPPED_BIOMES].sort());
    expect(BIOME_HABITATS[BiomeType.COASTAL_WETLANDS]).toEqual([
      'swamp',
      'coastal',
      'cliffs',
    ]);
    expect(BIOME_HABITATS[BiomeType.FERN_PRAIRIES]).toEqual(['plains', 'forest']);
  });

  it('keeps universal habitats eligible in both shipped biomes', () => {
    for (const biome of SHIPPED_BIOMES) {
      expect(isEligible('tyrannosaurus_boss', 'all', biome)).toBe(true);
    }
  });

  it('adds the two forest-tagged wetland secondary fauna to Coastal only', () => {
    for (const id of ['compsognathus_pack', 'dilophosaurus']) {
      expect(isEligible(id, 'forest', BiomeType.COASTAL_WETLANDS)).toBe(true);
      expect(isEligible(id, 'forest', BiomeType.FERN_PRAIRIES)).toBe(true);
    }
    expect(isEligible('stegosaurus', 'forest', BiomeType.COASTAL_WETLANDS)).toBe(false);
    expect(isEligible('dimetrodon', 'swamp', BiomeType.COASTAL_WETLANDS)).toBe(true);
    expect(isEligible('dimetrodon', 'swamp', BiomeType.FERN_PRAIRIES)).toBe(false);
    expect(isEligible('velociraptor', 'plains', BiomeType.FERN_PRAIRIES)).toBe(true);
    expect(isEligible('pteranodon_enemy', 'cliffs', BiomeType.FERN_PRAIRIES)).toBe(false);
  });

  it('splits the 33 existing enemies into the expected eligible tier counts', () => {
    expect(ENEMIES).toHaveLength(33);
    const eligibleIds = (biome: BiomeType) =>
      ENEMIES.filter((enemy) => isEligible(enemy.id, enemy.biome, biome));
    const coastal = eligibleIds(BiomeType.COASTAL_WETLANDS);
    const fern = eligibleIds(BiomeType.FERN_PRAIRIES);
    const counts = (rows: typeof coastal) =>
      ['basic', 'advanced', 'elite', 'boss'].map((tier) => rows.filter((e) => e.tier === tier).length);
    expect(counts(coastal)).toEqual([3, 6, 6, 2]);
    expect(counts(fern)).toEqual([9, 4, 3, 3]);
    expect(new Set([...coastal, ...fern].map((e) => e.id)).size).toBe(33);
  });
});
