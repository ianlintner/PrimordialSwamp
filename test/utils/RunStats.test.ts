import { describe, it, expect } from 'vitest';
import { getRunMaxStats } from '@/utils/RunStats';
import { CurrentRunState, BiomeType } from '@/types/Encounter.types';
import { DinosaurType } from '@/types/Dinosaur.types';
import dinosaursData from '../../src/data/dinosaurs.json';

const DEINO = dinosaursData.find((d) => d.id === DinosaurType.DEINONYCHUS)!.baseStats;
const ANKY = dinosaursData.find((d) => d.id === DinosaurType.ANKYLOSAURUS)!.baseStats;
const VITALITY_HP = 20;
const ENDURANCE_STAMINA = 20;

function run(overrides: Partial<CurrentRunState> = {}): CurrentRunState {
  return {
    seed: 'ps-fun-1',
    dinosaur: DinosaurType.DEINONYCHUS,
    currentNodeId: '0-0',
    nodesVisited: [],
    mapNodes: [],
    health: DEINO.health,
    stamina: DEINO.stamina,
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
    expect(getRunMaxStats(run())).toEqual({ maxHp: DEINO.health, maxStamina: DEINO.stamina });
    expect(getRunMaxStats(run({ dinosaur: DinosaurType.ANKYLOSAURUS }))).toEqual({
      maxHp: ANKY.health,
      maxStamina: ANKY.stamina
    });
  });

  it('adds vitality and endurance passive-stat effects', () => {
    expect(getRunMaxStats(run({ traits: ['vitality'] }))).toEqual({
      maxHp: DEINO.health + VITALITY_HP,
      maxStamina: DEINO.stamina
    });
    expect(getRunMaxStats(run({ traits: ['endurance'] }))).toEqual({
      maxHp: DEINO.health,
      maxStamina: DEINO.stamina + ENDURANCE_STAMINA
    });
    expect(getRunMaxStats(run({ traits: ['vitality', 'endurance'] }))).toEqual({
      maxHp: DEINO.health + VITALITY_HP,
      maxStamina: DEINO.stamina + ENDURANCE_STAMINA
    });
  });

  it('ignores traits whose effects are not run vitals', () => {
    expect(getRunMaxStats(run({ traits: ['sharp_claws', 'ambush_predator'] }))).toEqual({
      maxHp: DEINO.health,
      maxStamina: DEINO.stamina
    });
  });

  it('adds explicit run bonuses', () => {
    expect(
      getRunMaxStats(run({ maxHpBonus: 8, maxStaminaBonus: 15, traits: ['vitality'] }))
    ).toEqual({
      maxHp: DEINO.health + VITALITY_HP + 8,
      maxStamina: DEINO.stamina + 15
    });
  });

  it('defaults missing fields on old saves to zero bonuses', () => {
    const oldSave = run() as Omit<CurrentRunState, 'maxHpBonus' | 'maxStaminaBonus' | 'fossilsSpent'>;
    expect(getRunMaxStats(oldSave as CurrentRunState)).toEqual({
      maxHp: DEINO.health,
      maxStamina: DEINO.stamina
    });
  });
});
