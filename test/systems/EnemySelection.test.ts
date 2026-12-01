import { describe, expect, it } from 'vitest';
import { BiomeType, NodeType, type CurrentRunState } from '@/types/Encounter.types';
import { DinosaurType } from '@/types/Dinosaur.types';
import { DifficultyScaler } from '@/systems/DifficultyScaler';
import { createCombatRng } from '@/utils/CombatRandom';
import {
  enemyPool,
  scaleEnemy,
  selectEnemy,
  type EncounterEnemy,
} from '@/systems/EnemySelection';
import enemiesData from '../../src/data/enemies.json';

const ENEMIES = enemiesData as unknown as EncounterEnemy[];

function makeRun(depth: number): CurrentRunState {
  return {
    seed: 'ps-fun-5',
    dinosaur: DinosaurType.DEINONYCHUS,
    currentNodeId: `${depth - 1}-0`,
    nodesVisited: [],
    mapNodes: [],
    health: 100,
    stamina: 100,
    traits: [],
    inventory: [],
    biome: BiomeType.COASTAL_WETLANDS,
    depth,
    fossilsCollected: 0,
    combatsWon: 0,
    startTime: 0,
  };
}

function pickIds(depth: number, nodeType: NodeType, count = 60): string[] {
  return Array.from({ length: count }, (_, index) =>
    selectEnemy(depth, nodeType, createCombatRng(`ps-fun-5-${index}`, `${depth - 1}-0`)).id
  );
}

function byId(id: string): EncounterEnemy {
  const enemy = ENEMIES.find((candidate) => candidate.id === id);
  if (!enemy) throw new Error(`missing fixture enemy ${id}`);
  return enemy;
}

describe('depth-tiered enemy selection', () => {
  it('offers a non-empty pool at every depth and node type', () => {
    for (const depth of [1, 2, 3, 4]) {
      for (const nodeType of [NodeType.COMBAT, NodeType.ELITE, NodeType.BOSS]) {
        expect(enemyPool(depth, nodeType).length, `depth ${depth} ${nodeType}`).toBeGreaterThan(0);
      }
    }
  });

  it('never yields advanced, elite or boss enemies on depth 1', () => {
    const ids = pickIds(1, NodeType.COMBAT);
    const tiers = ENEMIES.filter((enemy) => ids.includes(enemy.id)).map((enemy) => enemy.tier);
    expect(tiers.length).toBeGreaterThan(0);
    expect(new Set(tiers)).toEqual(new Set(['basic']));
  });

  it('keeps depth 3 to basic + advanced and depth 4 to advanced only', () => {
    for (const id of pickIds(3, NodeType.COMBAT)) {
      expect(['basic', 'advanced']).toContain(byId(id).tier);
    }
    for (const id of pickIds(4, NodeType.COMBAT)) {
      expect(byId(id).tier).toBe('advanced');
    }
  });

  it('restricts elite nodes to elite enemies and boss nodes to boss enemies', () => {
    for (const id of pickIds(2, NodeType.ELITE)) expect(byId(id).tier).toBe('elite');
    for (const id of pickIds(4, NodeType.BOSS)) expect(byId(id).tier).toBe('boss');
  });

  it('honours an explicit enemy id from the node data', () => {
    expect(selectEnemy(4, NodeType.COMBAT, createCombatRng('seed', '3-0'), 'velociraptor').id).toBe(
      'velociraptor'
    );
  });

  it('replays the same enemy for the same seed and node id', () => {
    const first = selectEnemy(2, NodeType.COMBAT, createCombatRng('ps-fun-5', '1-0'));
    const second = selectEnemy(2, NodeType.COMBAT, createCombatRng('ps-fun-5', '1-0'));
    expect(first.id).toBe(second.id);
  });
});

describe('depth scaling for the selected enemy', () => {
  it('raises hp and attack at depth 4 above depth 1 for the same enemy', () => {
    const enemy = byId('megalodon'); // enough base attack that floor-rounded scaling still rises
    const shallow = scaleEnemy(enemy, makeRun(1), 1);
    const deep = scaleEnemy(enemy, makeRun(4), 4);
    expect(deep.stats.hp).toBeGreaterThan(shallow.stats.hp);
    expect(deep.stats.attack).toBeGreaterThan(shallow.stats.attack);
  });

  it('pays the scaler-scaled fossil reward for that enemy', () => {
    const enemy = byId('velociraptor');
    const result = scaleEnemy(enemy, makeRun(2), 2);
    const scaler = new DifficultyScaler({ performanceWeight: 0 });
    expect(result.fossilReward).toBe(scaler.scaleReward(enemy.rewards.fossils, result.scaling));
  });

  it('describes the current depth without a rubber-banding performance factor', () => {
    const result = scaleEnemy(byId('velociraptor'), makeRun(3), 3);
    expect(result.description).toBe('Depth 3 · Hard');
    expect(result.coefficient).toBeCloseTo(1.3);
  });
});
