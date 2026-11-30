import { describe, it, expect } from 'vitest';
import { getRunMaxStats } from '@/utils/RunStats';
import { CurrentRunState, BiomeType } from '@/types/Encounter.types';
import { DinosaurType } from '@/types/Dinosaur.types';

function run(overrides: Partial<CurrentRunState> = {}): CurrentRunState {
  return {
    seed: 'ps-fun-1',
    dinosaur: DinosaurType.DEINONYCHUS,
    currentNodeId: '0-0',
    nodesVisited: [],
    mapNodes: [],
    health: 60,
    stamina: 70,
    traits: [],
    inventory: [],
    biome: BiomeType.COASTAL_WETLANDS,
    depth: 0,
    fossilsCollected: 0,
    combatsWon: 0,
    startTime: 0,
    ...overrides
  };
}

describe('getRunMaxStats', () => {
  it('uses the dinosaur base stats when there are no traits or bonuses', () => {
    expect(getRunMaxStats(run())).toEqual({ maxHp: 60, maxStamina: 70 });
    expect(getRunMaxStats(run({ dinosaur: DinosaurType.ANKYLOSAURUS }))).toEqual({
      maxHp: 120,
      maxStamina: 90
    });
  });

  it('adds vitality and endurance passive-stat effects', () => {
    expect(getRunMaxStats(run({ traits: ['vitality'] }))).toEqual({ maxHp: 80, maxStamina: 70 });
    expect(getRunMaxStats(run({ traits: ['endurance'] }))).toEqual({ maxHp: 60, maxStamina: 90 });
    expect(getRunMaxStats(run({ traits: ['vitality', 'endurance'] }))).toEqual({
      maxHp: 80,
      maxStamina: 90
    });
  });

  it('ignores traits whose effects are not run vitals', () => {
    expect(getRunMaxStats(run({ traits: ['sharp_claws', 'ambush_predator'] }))).toEqual({
      maxHp: 60,
      maxStamina: 70
    });
  });

  it('adds explicit run bonuses', () => {
    expect(
      getRunMaxStats(run({ maxHpBonus: 8, maxStaminaBonus: 15, traits: ['vitality'] }))
    ).toEqual({ maxHp: 88, maxStamina: 85 });
  });

  it('defaults missing fields on old saves to zero bonuses', () => {
    const oldSave = run() as Omit<CurrentRunState, 'maxHpBonus' | 'maxStaminaBonus' | 'fossilsSpent'>;
    expect(getRunMaxStats(oldSave as CurrentRunState)).toEqual({ maxHp: 60, maxStamina: 70 });
  });
});
