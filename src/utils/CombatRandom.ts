import { NodeType } from '../types/Encounter.types';
import { SeededRandom } from './SeededRandom';

export interface CombatEnemyCandidate {
  id: string;
  tier?: string;
}

/** One seeded stream per fight: same run seed + node id always replays the same combat. */
export function createCombatRng(runSeed: string, nodeId: string): SeededRandom {
  return new SeededRandom(`${runSeed}:${nodeId}`);
}

/** Enemy selection used by CombatScene.init, driven by the fight's RNG. */
export function pickCombatEnemy<T extends CombatEnemyCandidate>(
  enemies: readonly T[],
  requestedId: string | undefined,
  nodeType: NodeType,
  rng: SeededRandom
): T | undefined {
  if (requestedId === 'random') {
    const tier = nodeType === NodeType.ELITE ? 'elite' : 'basic';
    const valid = enemies.filter((e) => e.tier === tier || e.tier === 'advanced');
    return valid.length ? rng.pick(valid) : undefined;
  }
  if (requestedId === 'boss') {
    const bosses = enemies.filter((e) => e.tier === 'boss');
    return bosses.length ? rng.pick(bosses) : undefined;
  }
  return enemies.find((e) => e.id === requestedId);
}

/** Same damage formula as the game, with the ±10% variance drawn from the fight RNG. */
export function rollDamage(rng: SeededRandom, baseDamage: number, defense: number): number {
  const damageMultiplier = 100 / (100 + defense);
  return Math.max(1, Math.floor(baseDamage * damageMultiplier * rng.nextFloat(0.9, 1.1)));
}
