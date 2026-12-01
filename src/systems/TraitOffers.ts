/**
 * Post-fight trait offers. Pure and seeded: the same run seed + node id always
 * produces the same cards, so offers replay and cannot be save-scummed.
 */
import traitsData from '../data/traits.json';
import { SeededRandom } from '../utils/SeededRandom';
import { Trait, TraitRarity } from '../types/Trait.types';

/**
 * Only traits whose effect is resolved by `TraitEffects` in combat (or by
 * `getRunMaxStats` for max-vital traits). The other entries in traits.json
 * use effect keys no code reads and must not be offered.
 */
export const OFFERABLE_TRAIT_IDS: readonly string[] = [
  'thick_hide',
  'sharp_claws',
  'endurance',
  'vitality',
  'swift_reflexes',
  'ambush_predator',
  'regeneration',
  'vampiric_bite',
  'thorned_skin',
  'stunning_roar',
  'serrated_teeth',
  'scavenger',
  'adrenaline',
  'iron_scales',
  'apex_predator'
];

export const RARITY_WEIGHTS: Record<TraitRarity, number> = {
  [TraitRarity.COMMON]: 6,
  [TraitRarity.RARE]: 3,
  [TraitRarity.LEGENDARY]: 1
};

export const DEFAULT_OFFER_COUNT = 3;

const TRAITS = traitsData as unknown as Trait[];

export function offerSeed(run: { seed: string }, nodeId: string): string {
  return `${run.seed}:${nodeId}:offer`;
}

/**
 * Pick up to `count` distinct unowned offerable traits, weighted by rarity.
 * Returns fewer than `count` only when the pool is exhausted.
 */
export function rollTraitOffer(
  run: { seed: string; traits?: string[] },
  nodeId: string,
  count: number = DEFAULT_OFFER_COUNT
): string[] {
  const owned = new Set(run.traits ?? []);
  const pool = OFFERABLE_TRAIT_IDS.filter((id) => !owned.has(id) && TRAITS.some((t) => t.id === id));
  const rng = new SeededRandom(offerSeed(run, nodeId));
  const picks: string[] = [];

  while (picks.length < count && pool.length > 0) {
    const weights = pool.map((id) => RARITY_WEIGHTS[TRAITS.find((t) => t.id === id)!.rarity] ?? 1);
    const pick = rng.weightedPick(pool, weights);
    picks.push(pick);
    pool.splice(pool.indexOf(pick), 1);
  }
  return picks;
}
