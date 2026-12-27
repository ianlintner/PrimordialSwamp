import { describe, expect, it, vi } from 'vitest';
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
import {
  DEFAULT_BIOME,
  SHIPPED_BIOMES,
  normalizeBiome,
  type Habitat,
} from '@/systems/Biomes';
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

// Slice 3: omitting the biome is the shipped default, not an unfiltered path.
describe('omitted biome equals explicit Coastal Wetlands', () => {
  it('matches explicit Coastal at every depth and node type', () => {
    for (const depth of [1, 2, 3, 4, 5]) {
      for (const nodeType of [NodeType.COMBAT, NodeType.ELITE, NodeType.BOSS]) {
        expect(enemyPool(depth, nodeType)).toEqual(
          enemyPool(depth, nodeType, DEFAULT_BIOME)
        );
        expect(enemyPool(depth, nodeType, undefined)).toEqual(
          enemyPool(depth, nodeType, DEFAULT_BIOME)
        );
      }
    }
    expect(enemyPool(1, NodeType.COMBAT).map((enemy: EncounterEnemy) => enemy.id)).toEqual([
      'compsognathus_pack', 'dilophosaurus', 'meganeuropsis',
    ]);
  });

  it('selects the same enemy with the omitted and explicit default biome', () => {
    for (const nodeType of [NodeType.COMBAT, NodeType.ELITE, NodeType.BOSS]) {
      for (const [index, depth] of [1, 3, 4, 5].entries()) {
        const rng = () => createCombatRng('ps-fun-5', `${index}-0`);
        expect(
          selectEnemy(depth, nodeType, rng(), 'random').id
        ).toBe(
          selectEnemy(depth, nodeType, rng(), 'random', DEFAULT_BIOME).id
        );
      }
    }
  });

  it('does not filter an explicit id when the biome is omitted', () => {
    expect(selectEnemy(4, NodeType.COMBAT, createCombatRng('seed', '3-0'), 'velociraptor').id).toBe(
      'velociraptor'
    );
  });
});

const EXPECTED_TIERS: Record<string, Record<string, string[]>> = {
  coastal_wetlands: {
    basic: ['compsognathus_pack', 'dilophosaurus', 'meganeuropsis'],
    advanced: [
      'dimetrodon',
      'pteranodon_enemy',
      'sarcosuchus',
      'arthropleura',
      'archelon',
      'kaprosuchus',
    ],
    elite: [
      'quetzalcoatlus',
      'deinosuchus',
      'mosasaurus',
      'kronosaurus',
      'spinosaurus_enemy',
      'liopleurodon',
    ],
    boss: ['tyrannosaurus_boss', 'megalodon'],
  },
  fern_prairies: {
    basic: [
      'compsognathus_pack',
      'velociraptor',
      'oviraptor',
      'dilophosaurus',
      'stegosaurus',
      'coelophysis',
      'didelphodon',
      'repenomamus',
      'titanomyrma',
    ],
    advanced: ['iguanodon', 'triceratops', 'pachyrhinosaurus', 'terror_bird'],
    elite: ['allosaurus', 'carnotaurus_enemy', 'acrocanthosaurus'],
    boss: ['giganotosaurus', 'therizinosaurus_enemy', 'tyrannosaurus_boss'],
  },
  volcanic_highlands: {
    basic: ['velociraptor', 'dilophosaurus', 'coelophysis', 'titanomyrma'],
    advanced: ['iguanodon', 'pachyrhinosaurus', 'dimetrodon', 'pteranodon_enemy'],
    elite: ['quetzalcoatlus', 'allosaurus', 'carnotaurus_enemy', 'acrocanthosaurus'],
    boss: ['giganotosaurus', 'therizinosaurus_enemy', 'tyrannosaurus_boss'],
  },
};

function eligibleIds(depth: number, nodeType: NodeType, biome: BiomeType): string[] {
  return enemyPool(depth, nodeType, biome).map((enemy) => enemy.id);
}

describe('biome-filtered deterministic pools', () => {
  it('normalizes every shipped and parked enum id for explicit biome arguments', () => {
    for (const value of Object.values(BiomeType)) {
      const normalized = normalizeBiome(value);
      expect(SHIPPED_BIOMES).toContain(normalized);
      expect(eligibleIds(1, NodeType.COMBAT, value)).toEqual(
        eligibleIds(1, NodeType.COMBAT, normalized)
      );
    }
    expect(normalizeBiome('parked')).toBe(DEFAULT_BIOME);
  });

  it('keeps exact JSON tier membership and depth ordering for each shipped biome', () => {
    for (const biome of SHIPPED_BIOMES) {
      const tiers = EXPECTED_TIERS[biome];
      for (const tier of ['basic', 'advanced', 'elite', 'boss']) {
        const expected = tiers[tier];
        expect(expected.length).toBeGreaterThan(0);
        // Isolated elite/boss tiers, probed through a deep/elite node respectively.
        const isolated =
          tier === 'elite'
            ? enemyPool(4, NodeType.ELITE, biome)
            : tier === 'boss'
              ? enemyPool(4, NodeType.BOSS, biome)
              : enemyPool(tier === 'basic' ? 1 : 4, NodeType.COMBAT, biome);
        expect(isolated.map((enemy) => enemy.id), `${biome} ${tier}`).toEqual(expected);
      }
      expect(eligibleIds(2, NodeType.COMBAT, biome)).toEqual(tiers.basic);
      expect(eligibleIds(3, NodeType.COMBAT, biome)).toEqual([...tiers.basic, ...tiers.advanced]);
      expect(eligibleIds(5, NodeType.COMBAT, biome)).toEqual(tiers.advanced);
    }
  });

  it('includes a universal entry once when multiple habitats overlap', () => {
    for (const biome of SHIPPED_BIOMES) {
      for (const depth of [1, 3, 4]) {
        const ids = eligibleIds(depth, NodeType.COMBAT, biome);
        expect(new Set(ids).size).toBe(ids.length);
      }
      const bossIds = eligibleIds(4, NodeType.BOSS, biome);
      expect(new Set(bossIds).size).toBe(bossIds.length);
    }
  });

  it('routes random, explicit and special boss requests through the biome filter', () => {
    for (const biome of SHIPPED_BIOMES) {
      const picked = new Set(
        Array.from({ length: 60 }, (_, i) =>
          selectEnemy(4, NodeType.COMBAT, createCombatRng('ps-fun-5', `${i}`), 'random', biome).id
        )
      );
      for (const id of picked) expect(EXPECTED_TIERS[biome].advanced).toContain(id);

      const explicit = EXPECTED_TIERS[biome].basic[0];
      expect(
        selectEnemy(4, NodeType.COMBAT, createCombatRng('seed', '3-0'), explicit, biome).id
      ).toBe(explicit);

      const bosses = Array.from({ length: 60 }, (_, i) =>
        selectEnemy(4, NodeType.BOSS, createCombatRng('ps-fun-5', `${i}`), 'boss', biome).id
      );
      expect(new Set(bosses).size).toBeGreaterThan(0);
      for (const id of bosses) expect(EXPECTED_TIERS[biome].boss).toContain(id);
    }
  });

  it('falls back to the seeded all-tier pool for an unknown explicit id', () => {
    for (const biome of SHIPPED_BIOMES) {
      const enemy = selectEnemy(1, NodeType.COMBAT, createCombatRng('seed', '0-0'), 'no_such_id', biome);
      expect(enemy).toBeDefined();
      expect(ENEMIES.map((candidate) => candidate.id)).toContain(enemy.id);
    }
  });

  it('replays biome picks deterministically for the same seed and node', () => {
    for (const biome of SHIPPED_BIOMES) {
      const first = selectEnemy(3, NodeType.COMBAT, createCombatRng('ps-fun-5', '2-0'), 'random', biome);
      const second = selectEnemy(3, NodeType.COMBAT, createCombatRng('ps-fun-5', '2-0'), 'random', biome);
      expect(first.id).toBe(second.id);
    }
  });
});

describe('emergency global fallback for an empty eligible tier', () => {
  it('falls back to the global same tier and unmocks cleanly', async () => {
    vi.resetModules();
    vi.doMock('../../src/data/enemies.json', () => ({
      default: [
        { id: 'forest_only', name: 'Forest Only', tier: 'basic', biome: 'forest' as Habitat },
        { id: 'swamp_boss', name: 'Swamp Boss', tier: 'boss', biome: 'swamp' as Habitat },
      ],
    }));
    try {
      const reloaded = await import('../../src/systems/EnemySelection');
      const coastalBasic = reloaded.enemyPool(1, NodeType.COMBAT, BiomeType.COASTAL_WETLANDS);
      expect(coastalBasic.map((enemy) => enemy.id)).toEqual(['forest_only']);
      const fernBoss = reloaded.enemyPool(4, NodeType.BOSS, BiomeType.FERN_PRAIRIES);
      expect(fernBoss.map((enemy) => enemy.id)).toEqual(['swamp_boss']);
    } finally {
      vi.doUnmock('../../src/data/enemies.json');
      vi.resetModules();
    }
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
