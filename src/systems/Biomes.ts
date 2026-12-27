import biomesData from '../data/biomes.json';
import { BiomeType } from '../types/Encounter.types';

/** Habitat tags carried by existing enemies.json rows (the `biome` field). */
export type Habitat = 'swamp' | 'coastal' | 'cliffs' | 'plains' | 'forest' | 'all';

/** Coastal Wetlands is the default for legacy saves and parked biome ids. */
export const DEFAULT_BIOME: BiomeType = BiomeType.COASTAL_WETLANDS;

/** The three biomes an expedition can be played in; order is significant. */
export const SHIPPED_BIOMES: readonly BiomeType[] = [
  BiomeType.COASTAL_WETLANDS,
  BiomeType.FERN_PRAIRIES,
  BiomeType.VOLCANIC_HIGHLANDS,
];

/**
 * One habitat eligibility map per shipped biome. Coastal covers wetlands and
 * shoreline flyers; the two forest-tagged wetland secondary fauna are added
 * by id rather than by widening the habitat set. Fern covers woodland edges.
 * Volcanic Highlands uses an explicit fauna id list instead of habitats, so
 * its tier pool is complete without changing enemies.json. The universal
 * habitat is handled in isEligible for every shipped biome. Parked biome ids
 * have no habitat map and normalize to Coastal.
 */
export const BIOME_HABITATS: Readonly<Partial<Record<BiomeType, readonly Habitat[]>>> = {
  [BiomeType.COASTAL_WETLANDS]: ['swamp', 'coastal', 'cliffs'],
  [BiomeType.FERN_PRAIRIES]: ['plains', 'forest'],
  [BiomeType.VOLCANIC_HIGHLANDS]: [],
};

const WETLAND_SECONDARY_FAUNA = new Set(['compsognathus_pack', 'dilophosaurus']);

/** The tier-complete Volcanic Highlands fauna, by enemy id (no data edits). */
export const VOLCANIC_HIGHLAND_FAUNA = new Set<string>([
  'velociraptor', 'dilophosaurus', 'coelophysis', 'titanomyrma',
  'iguanodon', 'pachyrhinosaurus', 'dimetrodon', 'pteranodon_enemy',
  'quetzalcoatlus', 'allosaurus', 'carnotaurus_enemy', 'acrocanthosaurus',
  'giganotosaurus', 'therizinosaurus_enemy', 'tyrannosaurus_boss',
]);

/** Only a shipped id survives; everything else parks on the default. */
export function normalizeBiome(value: unknown): BiomeType {
  return SHIPPED_BIOMES.find((biome) => biome === value) ?? DEFAULT_BIOME;
}

/** Full display name from biomes.json, with a safe default for bad input. */
export function biomeName(value: unknown): string {
  const id = normalizeBiome(value);
  return biomesData.find((biome) => biome.id === id)?.name ?? biomesData[0].name;
}

/** HUD accent colour for a biome (also used by the map and portrait kit). */
export function biomeAccentColor(biome: BiomeType): string {
  switch (biome) {
    case BiomeType.FERN_PRAIRIES: return '#FFC15E';
    case BiomeType.VOLCANIC_HIGHLANDS: return '#FF7A45';
    default: return '#59D9CA';
  }
}

/** Compact toggle label naming the *next* biome in the shipped cycle. */
export function biomeShortLabel(biome: BiomeType): string {
  switch (biome) {
    case BiomeType.FERN_PRAIRIES: return 'PRAIRIE ↔';
    case BiomeType.VOLCANIC_HIGHLANDS: return 'VOLCANIC ↔';
    default: return 'WETLANDS ↔';
  }
}

/** Is an enemy with this habitat eligible in this normalized biome? */
export function isEligible(id: string, habitat: Habitat, biome: BiomeType): boolean {
  const normalized = normalizeBiome(biome);
  if (habitat === 'all') return true;
  if (normalized === BiomeType.VOLCANIC_HIGHLANDS) return VOLCANIC_HIGHLAND_FAUNA.has(id);
  if (WETLAND_SECONDARY_FAUNA.has(id) && normalized === BiomeType.COASTAL_WETLANDS) return true;
  return BIOME_HABITATS[normalized]?.includes(habitat) ?? false;
}
