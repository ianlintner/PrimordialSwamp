import enemiesData from '../data/enemies.json';
import { BiomeType, NodeType, type CurrentRunState } from '../types/Encounter.types';
import { DinosaurType, type Stats } from '../types/Dinosaur.types';
import { isEligible, normalizeBiome, type Habitat } from './Biomes';
import { SeededRandom } from '../utils/SeededRandom';
import { DifficultyScaler, type ScalingFactors } from './DifficultyScaler';

/** Enemy data used by combat, narrowed to the fields the encounter needs. */
export interface EncounterEnemy {
  id: string;
  name: string;
  tier: string;
  /** Habitat tag from enemies.json, not a BiomeType. */
  biome: Habitat;
  emoji: string;
  stats: { hp: number; attack: number; defense: number; speed: number };
  rewards: { fossils: number; experience?: number };
}

export interface ScaledEnemyStats {
  hp: number;
  attack: number;
  defense: number;
  speed: number;
}

export interface ScaledEnemy {
  scaling: ScalingFactors;
  stats: ScaledEnemyStats;
  /** Fossil payout for this fight, scaled from the enemy's own rewards.fossils. */
  fossilReward: number;
  /** Phaser HUD label, e.g. "Depth 3 · Hard". */
  description: string;
  coefficient: number;
  color: number;
}

const ENEMIES = enemiesData as unknown as EncounterEnemy[];

const FALLBACK_RUN: CurrentRunState = {
  seed: 'offline',
  dinosaur: DinosaurType.DEINONYCHUS,
  currentNodeId: '0-0',
  nodesVisited: [],
  mapNodes: [],
  health: 100,
  stamina: 100,
  traits: [],
  inventory: [],
  biome: BiomeType.COASTAL_WETLANDS,
  depth: 1,
  fossilsCollected: 0,
  combatsWon: 0,
  startTime: 0,
};

/**
 * Depth-tiered enemy pools: 1-2 basic, 3 basic + advanced, 4+ advanced.
 * Elite and boss nodes always use their own tiers, regardless of depth.
 *
 * Omitting the biome keeps the legacy unfiltered path (slice 1 only). An
 * explicit biome filters by habitat, preserving enemies.json order per tier;
 * an empty eligible tier falls back to the global rows for that same tier.
 */
export function enemyPool(depth: number, nodeType: NodeType, biome?: BiomeType): EncounterEnemy[] {
  const eligible = eligibleEnemies(biome);
  // Emergency fallback is per tier: shipped data never needs it.
  const byTier = (tier: string) => {
    const filtered = eligible.filter((enemy) => enemy.tier === tier);
    return filtered.length ? filtered : ENEMIES.filter((enemy) => enemy.tier === tier);
  };

  if (nodeType === NodeType.BOSS) return byTier('boss');
  if (nodeType === NodeType.ELITE) return byTier('elite');

  const basic = byTier('basic');
  if (depth <= 2) return basic;
  const advanced = byTier('advanced');
  return depth === 3 ? [...basic, ...advanced] : advanced;
}

function eligibleEnemies(biome?: BiomeType): EncounterEnemy[] {
  if (biome === undefined) return ENEMIES;
  const normalized = normalizeBiome(biome);
  return ENEMIES.filter((enemy) => isEligible(enemy.id, enemy.biome, normalized));
}

/**
 * Pick from the pool with the fight's seeded stream. An explicit id in the
 * node data still wins; same seed + node id always selects the same enemy.
 * The special `boss` request routes through the biome-filtered boss tier.
 */
export function selectEnemy(
  depth: number,
  nodeType: NodeType,
  rng: SeededRandom,
  requestedId = 'random',
  biome?: BiomeType
): EncounterEnemy {
  if (requestedId && requestedId !== 'random' && requestedId !== 'boss') {
    const explicit = ENEMIES.find((enemy) => enemy.id === requestedId);
    if (explicit) return explicit;
  }
  const pool =
    requestedId === 'boss'
      ? enemyPool(depth, NodeType.BOSS, biome)
      : enemyPool(depth, nodeType, biome);
  return rng.pick(pool);
}

/**
 * Scale a selected enemy with depth only: performance never rubber-bands the
 * player, and the reward comes from enemies.json rather than a random roll.
 */
export function scaleEnemy(
  enemy: EncounterEnemy,
  run: CurrentRunState | null | undefined,
  depth: number
): ScaledEnemy {
  const scaler = new DifficultyScaler({ performanceWeight: 0 });
  const runAtDepth: CurrentRunState = run ? { ...run, depth } : { ...FALLBACK_RUN, depth };
  const scaling = scaler.calculateScaling(runAtDepth);
  const coefficient = scaler.getCurrentCoefficient(runAtDepth);
  const baseStats: Stats = {
    health: enemy.stats.hp,
    maxHealth: enemy.stats.hp,
    attack: enemy.stats.attack,
    defense: enemy.stats.defense,
    speed: enemy.stats.speed,
    stamina: 0,
    maxStamina: 0,
    level: 1,
    experience: 0,
  };
  const scaled = scaler.scaleEnemyStats(baseStats, scaling);

  return {
    scaling,
    stats: {
      hp: Math.max(1, scaled.maxHealth),
      attack: Math.max(1, scaled.attack),
      defense: Math.max(0, scaled.defense),
      speed: Math.max(1, scaled.speed),
    },
    fossilReward: scaler.scaleReward(enemy.rewards.fossils, scaling),
    description: `Depth ${depth} · ${scaler.getDifficultyDescription(coefficient)}`,
    coefficient,
    color: scaler.getDifficultyColor(coefficient),
  };
}
