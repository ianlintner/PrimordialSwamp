import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { BiomeType, NodeType } from '../src/types/Encounter.types';
import { generateMapLayout } from '../src/utils/mapLayout';
import { capture, clickWhere, dismissHowTo, gameSnapshot, waitForScene } from './helpers';
import { resolveArtifactDir } from './artifactDir';

/**
 * PS-CONTENT 3/6: isolated routing proof for the persisted biome and the live
 * enemy id. Scene.start is used ONLY here, with the saved run already loaded;
 * earning/run-completion proof stays in the real-controls specs.
 */

const SEED = 'ps-content-biome-combat';
const SAVE_KEY = 'primordial_swamp_save_v1';
const ENEMIES = JSON.parse(readFileSync('src/data/enemies.json', 'utf8')) as {
  id: string;
  tier: string;
  name: string;
}[];

const TIERS: Record<string, Record<string, string[]>> = {
  [BiomeType.COASTAL_WETLANDS]: {
    basic: ['compsognathus_pack', 'dilophosaurus', 'meganeuropsis'],
    advanced: [
      'dimetrodon', 'pteranodon_enemy', 'sarcosuchus', 'arthropleura',
      'archelon', 'kaprosuchus',
    ],
    elite: [
      'quetzalcoatlus', 'deinosuchus', 'mosasaurus', 'kronosaurus',
      'spinosaurus_enemy', 'liopleurodon',
    ],
    boss: ['tyrannosaurus_boss', 'megalodon'],
  },
  [BiomeType.FERN_PRAIRIES]: {
    basic: [
      'compsognathus_pack', 'velociraptor', 'oviraptor', 'dilophosaurus',
      'stegosaurus', 'coelophysis', 'didelphodon', 'repenomamus', 'titanomyrma',
    ],
    advanced: ['iguanodon', 'triceratops', 'pachyrhinosaurus', 'terror_bird'],
    elite: ['allosaurus', 'carnotaurus_enemy', 'acrocanthosaurus'],
    boss: ['giganotosaurus', 'therizinosaurus_enemy', 'tyrannosaurus_boss'],
  },
  [BiomeType.VOLCANIC_HIGHLANDS]: {
    basic: ['velociraptor', 'dilophosaurus', 'coelophysis', 'titanomyrma'],
    advanced: ['iguanodon', 'pachyrhinosaurus', 'dimetrodon', 'pteranodon_enemy'],
    elite: ['quetzalcoatlus', 'allosaurus', 'carnotaurus_enemy', 'acrocanthosaurus'],
    boss: ['giganotosaurus', 'therizinosaurus_enemy', 'tyrannosaurus_boss'],
  },
};

interface Fixture {
  biome: BiomeType;
  /** Delta applied to the node's persisted encounter id, if any. */
  enemyOverride?: string;
}

function saveFixture({ biome, enemyOverride }: Fixture): Record<string, unknown> {
  const mapNodes = generateMapLayout(SEED);
  if (enemyOverride) {
    for (const column of mapNodes) {
      for (const node of column) {
        if (node.id === '0-0') node.data.enemy = enemyOverride;
      }
    }
  }
  return {
    currentRun: {
      seed: SEED,
      dinosaur: 'deinonychus',
      currentNodeId: '0-0',
      nodesVisited: [],
      mapNodes,
      health: 100,
      stamina: 100,
      traits: [],
      inventory: [],
      biome,
      depth: 0,
      fossilsCollected: 0,
      combatsWon: 0,
      startTime: 0,
      maxHpBonus: 0,
      maxStaminaBonus: 0,
      fossilsSpent: 0,
    },
    metaProgress: {
      fossilFragments: 0,
      unlockedDinosaurs: ['deinonychus', 'ankylosaurus', 'pteranodon'],
      unlockedTraits: [],
      codexEntries: [],
      achievements: [],
      totalRuns: 1,
      victories: 0,
      totalDeaths: 0,
      statistics: {
        totalPlayTime: 0, totalEncounters: 0, totalCombats: 0, deepestDepth: 0,
        mostFossilsInRun: 0, fastestVictory: 0, longestRun: 0,
        encountersByType: {}, deathsByEnemy: {},
      },
    },
    settings: {
      volume: 1, musicVolume: 0.5, sfxVolume: 0.8, masterVolume: 1, muted: false,
      accessibility: {
        highContrast: false, colorBlindMode: 'none', textSize: 1,
        screenReader: false, reducedMotion: false, autoAdvanceText: false,
      },
      graphics: {
        particleEffects: true, screenShake: true, flashEffects: true, pixelPerfect: true,
      },
      controls: { keyBindings: {}, gamepadEnabled: true, touchControls: false },
      onboarding: { howToSeen: true },
    },
  };
}

async function openWithFixture(page: Page, fixture: Fixture): Promise<void> {
  await page.addInitScript(
    ({ key, save }) => localStorage.setItem(key, JSON.stringify(save)),
    { key: SAVE_KEY, save: saveFixture(fixture) }
  );
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1300); // let entrance tweens/fades settle before scene.start
  // The fixture must survive navigation: every reload re-seeds the same run.
  const observed = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? '{}')?.currentRun?.biome,
    SAVE_KEY
  );
  expect(observed, 'saved run is loaded before combat').toBe(fixture.biome);
}

async function startCombat(
  page: Page,
  data: { enemy?: string; nodeType?: NodeType; nodeId?: string }
): Promise<void> {
  await page.evaluate((payload) => {
    const game = (window as any).__psGame;
    const full = {
      dinosaur: 'deinonychus',
      nodeType: 'combat',
      nodeId: '0-0',
      traits: [],
      ...payload,
    };
    const current = game.scene.getScene('CombatScene');
    if (current?.scene?.isActive()) {
      current.scene.restart(full);
      return;
    }
    for (const scene of game.scene.getScenes(true) as any[]) scene.scene.stop();
    game.scene.start('CombatScene', full);
  }, data);
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(250);
}

async function liveEnemy(page: Page): Promise<{ id: string; tier: string }> {
  const enemy = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return { id: scene?.enemy?.id ?? '', tier: scene?.enemy?.tier ?? '' };
  });
  expect(ENEMIES.some((candidate) => candidate.id === enemy.id), `live enemy ${enemy.id} in JSON`).toBe(true);
  return enemy;
}

for (const biome of [BiomeType.COASTAL_WETLANDS, BiomeType.FERN_PRAIRIES, BiomeType.VOLCANIC_HIGHLANDS]) {
  for (const [label, enemy] of [
    ['missing', undefined],
    ['empty', ''],
    ['random', 'random'],
  ] as const) {
    test(`biome combat: ${biome} ${label} enemy id uses the live node tier and biome`, async ({ page }) => {
      await openWithFixture(page, { biome });
      await startCombat(page, { enemy });
      const first = await liveEnemy(page);
      expect(TIERS[biome].basic, `${biome} ${label} basic id`).toContain(first.id);
      expect(first.tier).toBe('basic');

      // Same run seed, node id and biome always replay the same fight.
      await startCombat(page, { enemy });
      expect(await liveEnemy(page)).toEqual(first);
    });
  }

  test(`biome combat: ${biome} explicit encounter id is preserved`, async ({ page }) => {
    await openWithFixture(page, { biome });
    await startCombat(page, { enemy: 'velociraptor' });
    const expectedTier = ENEMIES.find((enemy) => enemy.id === 'velociraptor')!.tier;
    expect(await liveEnemy(page)).toEqual({ id: 'velociraptor', tier: expectedTier });
  });

  test(`biome combat: ${biome} boss node and boss sentinel stay in the biome boss tier`, async ({ page }) => {
    await openWithFixture(page, { biome });
    await startCombat(page, { enemy: 'boss', nodeType: NodeType.BOSS, nodeId: '4-0' });
    const sentinel = await liveEnemy(page);
    expect(TIERS[biome].boss).toContain(sentinel.id);
    expect(sentinel.tier).toBe('boss');

    await startCombat(page, { enemy: undefined, nodeType: NodeType.BOSS, nodeId: '4-0' });
    const nodeDriven = await liveEnemy(page);
    expect(TIERS[biome].boss).toContain(nodeDriven.id);
    expect(nodeDriven.tier).toBe('boss');
  });

  test(`biome combat: ${biome} real combat pick survives a mid-fight reload`, async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await openWithFixture(page, { biome });

    await clickWhere(page, 'CONTINUE RUN', (candidate) =>
      candidate.scene === 'MenuScene' && candidate.label === 'CONTINUE RUN'
    );
    await waitForScene(page, 'MapScene', 20_000);
    const node = (await gameSnapshot(page)).clickables.find(
      (candidate) => candidate.scene === 'MapScene' && candidate.parentName === '0-0'
    );
    expect(node, 'the seeded depth-1 combat node is reachable').toBeTruthy();
    const clicked = await clickWhere(page, 'first combat node', (candidate) =>
      candidate.scene === 'MapScene' && candidate.parentName === node!.parentName
    );
    // The observed node constrains the actual click target, not just a
    // parallel predicate that could point at a different clickable.
    expect({ name: clicked.name, x: clicked.x, y: clicked.y }).toEqual({
      name: node!.name,
      x: node!.x,
      y: node!.y,
    });
    await waitForScene(page, 'CombatScene', 20_000);
    const before = await liveEnemy(page);
    expect(TIERS[biome].basic).toContain(before.id);
    expect(JSON.parse(await page.evaluate((key) => localStorage.getItem(key) ?? '{}', SAVE_KEY))
      .currentRun.biome).toBe(biome);

    await page.reload();
    await waitForScene(page, 'MenuScene');
    await clickWhere(page, 'CONTINUE RUN', (candidate) =>
      candidate.scene === 'MenuScene' && candidate.label === 'CONTINUE RUN'
    );
    await waitForScene(page, 'MapScene', 20_000);
    await clickWhere(page, 'replayed combat node', (candidate) =>
      candidate.scene === 'MapScene' && candidate.parentName === '0-0'
    );
    await waitForScene(page, 'CombatScene', 20_000);
    expect(await liveEnemy(page), 'the same fight replays the same enemy').toEqual(before);

    const unexpected = pageErrors.filter((error) => !error.includes('Unable to decode audio data'));
    expect(unexpected, `page errors: ${unexpected.join(' | ')}`).toEqual([]);
  });
  test(`biome combat: ${biome} explicit encounter id from the saved map is preserved through real controls`, async ({ page }) => {
    // `stegosaurus` is a Fern basic: in Coastal it is not biome-eligible, so
    // this also proves an explicit node id wins over the filtered pool.
    await openWithFixture(page, { biome, enemyOverride: 'stegosaurus' });
    await clickWhere(page, 'CONTINUE RUN', (candidate) =>
      candidate.scene === 'MenuScene' && candidate.label === 'CONTINUE RUN'
    );
    await waitForScene(page, 'MapScene', 20_000);
    const savedId = await page.evaluate((key) => {
      const save = JSON.parse(localStorage.getItem(key) ?? '{}');
      return save.currentRun.mapNodes[0][0].data.enemy;
    }, SAVE_KEY);
    expect(savedId).toBe('stegosaurus');
    await clickWhere(page, 'first combat node', (candidate) =>
      candidate.scene === 'MapScene' && candidate.parentName === '0-0'
    );
    await waitForScene(page, 'CombatScene', 20_000);
    const expected = ENEMIES.find((enemy) => enemy.id === savedId)!;
    expect(await liveEnemy(page), 'explicit id survives the live biome filter').toEqual({
      id: expected.id,
      tier: expected.tier,
    });
  });
}

test('biome combat: malformed saved biome normalizes to Coastal before selecting', async ({ page }) => {
  await openWithFixture(page, { biome: 'parked' as BiomeType });
  await startCombat(page, { enemy: undefined });
  const enemy = await liveEnemy(page);
  expect(TIERS[BiomeType.COASTAL_WETLANDS].basic).toContain(enemy.id);
  expect(enemy.tier).toBe('basic');
});

test('biome combat: volcanic Sulfur Ash is telegraphed on turn 3', async ({ page }, testInfo) => {
  await openWithFixture(page, { biome: BiomeType.VOLCANIC_HIGHLANDS });
  await startCombat(page, { enemy: 'velociraptor' });
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    scene.turn = 3;
    scene.updateIntentText();
    scene.updateCombatUI();
  });
  await page.waitForTimeout(250);
  const dir = resolveArtifactDir(testInfo.outputDir);
  mkdirSync(dir, { recursive: true });
  await capture(page, 'volcanic-sulfur-ash-telegraph.png', dir);
});
