import { describe, it, expect } from 'vitest';
import { createCombatRng, pickCombatEnemy, rollDamage } from '@/utils/CombatRandom';
import { NodeType } from '@/types/Encounter.types';
import enemiesData from '../../src/data/enemies.json';

function fight(seed: string, nodeId: string, enemyId = 'random', nodeType = NodeType.COMBAT) {
  const rng = createCombatRng(seed, nodeId);
  const enemy = pickCombatEnemy(enemiesData, enemyId, nodeType, rng);
  const damage = Array.from({ length: 6 }, () => rollDamage(rng, 12, 3));
  return { enemy: enemy?.id, damage };
}

describe('seeded combat randomness', () => {
  it('replays the same enemy and damage sequence for the same seed + node id', () => {
    expect(fight('ps-fun-1', '2-1')).toEqual(fight('ps-fun-1', '2-1'));
    expect(fight('ps-fun-1', 'boss', 'boss', NodeType.BOSS)).toEqual(
      fight('ps-fun-1', 'boss', 'boss', NodeType.BOSS)
    );
  });

  it('gives each node in the same run its own stream', () => {
    expect(createCombatRng('ps-fun-1', '1-0').getInitialSeed()).not.toBe(
      createCombatRng('ps-fun-1', '1-1').getInitialSeed()
    );
  });

  it('keeps damage inside the ±10% variance and never below one', () => {
    const rng = createCombatRng('ps-fun-1', '3-2');
    for (let i = 0; i < 50; i++) {
      const damage = rollDamage(rng, 10, 0);
      expect(damage).toBeGreaterThanOrEqual(9);
      expect(damage).toBeLessThanOrEqual(11);
    }
    expect(rollDamage(rng, 1, 1000)).toBe(1);
  });
});
