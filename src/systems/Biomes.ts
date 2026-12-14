import biomesData from '../data/biomes.json';
import { BiomeType } from '../types/Encounter.types';

/** Habitat tags carried by existing enemies.json rows (the `biome` field). */
export type Habitat = 'swamp' | 'coastal' | 'cliffs' | 'plains' | 'forest' | 'all';

/** Coastal Wetlands is the default for legacy saves and parked biome ids. */
export const DEFAULT_BIOME: BiomeType = BiomeType.COASTAL_WETLANDS;

/** The two biomes an expedition can be played in; order is significant. */
export const SHIPPED_BIOMES: readonly BiomeType[] = [
  BiomeType.COASTAL_WETLANDS,
  BiomeType.FERN_PRAIRIES,
];

/**
 * One habitat eligibility map per shipped biome. Coastal covers wetlands and
 * shoreline flyers; the two forest-tagged wetland secondary fauna are added
 * by id rather than by widening the habitat set. Fern covers woodland edges.
 * The universal habitat is handled in isEligible for every shipped biome.
 * Parked biome ids have no habitat map and normalize to Coastal.
 */
export const BIOME_HABITATS: Readonly<Partial<Record<BiomeType, readonly Habitat[]>>> = {
  [BiomeType.COASTAL_WETLANDS]: ['swamp', 'coastal', 'cliffs'],
  [BiomeType.FERN_PRAIRIES]: ['plains', 'forest'],
};

const WETLAND_SECONDARY_FAUNA = new Set(['compsognathus_pack', 'dilophosaurus']);

/** Only a shipped id survives; everything else parks on the default. */
export function normalizeBiome(value: unknown): BiomeType {
  return SHIPPED_BIOMES.find((biome) => biome === value) ?? DEFAULT_BIOME;
}

/** Full display name from biomes.json, with a safe default for bad input. */
export function biomeName(value: unknown): string {
  const id = normalizeBiome(value);
  return biomesData.find((biome) => biome.id === id)?.name ?? biomesData[0].name;
}

/** Is an enemy with this habitat eligible in this normalized biome? */
export function isEligible(id: string, habitat: Habitat, biome: BiomeType): boolean {
  const normalized = normalizeBiome(biome);
  if (habitat === 'all') return true;
  if (WETLAND_SECONDARY_FAUNA.has(id) && normalized === BiomeType.COASTAL_WETLANDS) return true;
  return BIOME_HABITATS[normalized]?.includes(habitat) ?? false;
}
