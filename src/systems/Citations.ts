/**
 * Pure, Phaser-free mapping from playable kits, shipped biomes and Codex fauna
 * to the peer-reviewed reading list in citations.json.
 *
 * These links describe the scientific reading that inspired a design; they are
 * NOT sources for the game's balance numbers, which are authored for play.
 */
import citationsData from '../data/citations.json';
import enemiesData from '../data/enemies.json';
import { DinosaurType } from '../types/Dinosaur.types';
import { BiomeType } from '../types/Encounter.types';
import { normalizeBiome } from './Biomes';

export type ShippedBiomeType =
  | BiomeType.COASTAL_WETLANDS
  | BiomeType.FERN_PRAIRIES
  | BiomeType.VOLCANIC_HIGHLANDS;

export interface Citation {
  id: string;
  author: string;
  year: number;
  title: string;
  [key: string]: unknown;
}

/** The full, shared reading list, immutable at runtime. */
export const CITATIONS: readonly Citation[] = citationsData as unknown as Citation[];

const byId = new Map(CITATIONS.map((citation) => [citation.id, citation]));

/** Own-property lookup: an id like 'constructor' must never reach Object.prototype. */
function ownList(
  registry: Record<string, readonly string[] | undefined>,
  key: string
): readonly string[] {
  return Object.prototype.hasOwnProperty.call(registry, key)
    ? registry[key] ?? []
    : [];
}

/** Literal scientific-reading links for each of the twelve supported kits. */
export const SPECIES_KIT_CITATIONS: Partial<Record<DinosaurType, readonly string[]>> = {
  [DinosaurType.DEINONYCHUS]: ['fowler2011sickle_claw_function', 'prum2002evolution_feathers'],
  [DinosaurType.ANKYLOSAURUS]: ['arbour2009ankylosaurid_tail_club', 'carpenter2004ankylosaurid_weapons'],
  [DinosaurType.PTERANODON]: ['witton2010pterosaur_launch'],
  [DinosaurType.TYRANNOSAURUS]: ['bates2012estimating_bite_force', 'witmer2009trex_senses'],
  [DinosaurType.SPINOSAURUS]: ['ibrahim2020spinosaurus_aquatic', 'ibrahim2014spinosaurus'],
  [DinosaurType.PACHYCEPHALOSAURUS]: ['snively2008pachycephalosaurid_combat', 'peterson2012dome_skull_function'],
  [DinosaurType.UTAHRAPTOR]: ['manning2006raptor_prey_restraint', 'maxwell1995pack_hunting'],
  [DinosaurType.CARNOTAURUS]: ['gianechini2011venom_debate', 'grady2014dinosaur_metabolism'],
  [DinosaurType.PARASAUROLOPHUS]: ['weishampel1981lambeosaurine_crests', 'diegert1998parasaurolophus_acoustics'],
  [DinosaurType.TROODON]: ['schmitz2011dinosaur_activity_patterns', 'choiniere2021nocturnal_dinosaurs'],
  [DinosaurType.BARYONYX]: ['cuff2013spinosaurid_sensing', 'ibrahim2014spinosaurus'],
  [DinosaurType.COMPSOGNATHUS]: ['ostrom1978compsognathus']
};

/** Habitat reading links. Parked biome ids normalize to Coastal Wetlands. */
export const BIOME_CITATIONS: Record<ShippedBiomeType, readonly string[]> = {
  [BiomeType.COASTAL_WETLANDS]: ['ibrahim2020spinosaurus_sail', 'arbour2016ankylosaurid_armor'],
  [BiomeType.FERN_PRAIRIES]: ['sampson2010ceratopsian_evolution', 'weishampel1981lambeosaurine_crests'],
  [BiomeType.VOLCANIC_HIGHLANDS]: ['schoene2015deccan', 'vajda2001fern_spike']
};

/** Every shipped Codex fauna id, including the nine with no extant literature link. */
export const ENEMY_CITATIONS: Record<string, readonly string[]> = {
  compsognathus_pack: ['ostrom1978compsognathus'],
  velociraptor: ['fowler2011sickle_claw_function', 'manning2006raptor_prey_restraint'],
  oviraptor: ['prum2002evolution_feathers', 'benson2014theropod_mass'],
  dilophosaurus: ['zelenitsky2009olfaction', 'benson2014theropod_mass'],
  stegosaurus: ['grady2014dinosaur_metabolism', 'legendre2016dinosaur_growth_rates'],
  coelophysis: ['benson2014theropod_mass', 'legendre2016dinosaur_growth_rates'],
  iguanodon: ['grady2014dinosaur_metabolism'],
  triceratops: ['sampson2010ceratopsian_evolution'],
  pachyrhinosaurus: ['sampson2010ceratopsian_evolution'],
  allosaurus: ['zelenitsky2009olfaction', 'benson2014theropod_mass'],
  spinosaurus_enemy: ['ibrahim2020spinosaurus_aquatic', 'ibrahim2014spinosaurus'],
  carnotaurus_enemy: ['gianechini2011venom_debate', 'grady2014dinosaur_metabolism'],
  acrocanthosaurus: ['zelenitsky2009olfaction', 'benson2014theropod_mass'],
  giganotosaurus: ['zelenitsky2009olfaction', 'benson2014theropod_mass'],
  therizinosaurus_enemy: ['benson2014theropod_mass', 'prum2002evolution_feathers'],
  tyrannosaurus_boss: ['bates2012estimating_bite_force', 'witmer2009trex_senses'],
  pteranodon_enemy: ['witton2010pterosaur_launch'],
  quetzalcoatlus: ['witton2010pterosaur_launch'],
  sarcosuchus: ['erickson2012feeding_biomechanics', 'seymour2013dinosaur_homeothermy'],
  deinosuchus: ['erickson2012feeding_biomechanics', 'seymour2013dinosaur_homeothermy'],
  kaprosuchus: ['erickson2012feeding_biomechanics', 'seymour2013dinosaur_homeothermy'],
  mosasaurus: ['lindgren2010mosasaur_swimming'],
  kronosaurus: ['benson2013pliosaur_skull'],
  liopleurodon: ['benson2013pliosaur_skull'],
  dimetrodon: [],
  megalodon: [],
  didelphodon: [],
  repenomamus: [],
  titanomyrma: [],
  meganeuropsis: [],
  arthropleura: [],
  archelon: [],
  terror_bird: []
};

/** Every id actually shipped in enemies.json; the map must cover exactly these. */
export const SHIPPED_ENEMY_IDS: readonly string[] = (enemiesData as unknown as { id: string }[])
  .map((enemy) => enemy.id);

/** `Author (Year)` of the first linked paper, or a truthful fallback. */
export function formatCitationShort(id: string): string {
  const citation = byId.get(id);
  if (!citation) return 'Curated field-guide record';
  const author = citation.author.split(',')[0].trim();
  return `${author} (${citation.year})`;
}

export function getCitationsForSpecies(id: DinosaurType | string): readonly string[] {
  return ownList(SPECIES_KIT_CITATIONS, id as string);
}

export function getCitationsForEnemy(id: string): readonly string[] {
  return ownList(ENEMY_CITATIONS, id);
}

export function getCitationsForBiome(biome: BiomeType | unknown): readonly string[] {
  return ownList(BIOME_CITATIONS, normalizeBiome(biome) as ShippedBiomeType);
}

/** Render the Codex/portrait footer line, with the honest empty-state copy. */
export function formatFurtherReading(ids: readonly string[]): string {
  return ids.length
    ? `Further reading: ${ids.map(formatCitationShort).join(' · ')}`
    : 'Further reading: Curated field-guide record';
}

/** Short portrait-card inspiration line; one paper only to stay within 96px. */
export function formatInspiration(ids: readonly string[]): string {
  return ids.length
    ? `Inspiration: ${formatCitationShort(ids[0])}`
    : 'Inspiration: Curated field-guide record';
}
