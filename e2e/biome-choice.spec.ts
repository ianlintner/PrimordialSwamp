import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { BiomeType, NodeType } from '../src/types/Encounter.types';
import { generateMapLayout } from '../src/utils/mapLayout';
import {
  capture,
  clickWhere,
  dismissHowTo,
  gameSnapshot,
  waitForScene
} from './helpers';

/**
 * PS-CONTENT 4/6: desktop proof that the biome choice made in CharacterSelect
 * is persisted, shown on the map in full with its palette accent, and used to
 * pick the first enemy. All progression uses real canvas controls; the save
 * and live scene are read-only probes.
 */
const SAVE_KEY = 'primordial_swamp_save_v1';
const ENEMIES = JSON.parse(readFileSync('src/data/enemies.json', 'utf8')) as {
  id: string; tier: string; name: string;
}[];
const FIRST_BASICS: Record<string, string[]> = {
  [BiomeType.COASTAL_WETLANDS]: ['compsognathus_pack', 'dilophosaurus', 'meganeuropsis'],
  [BiomeType.FERN_PRAIRIES]: [
    'compsognathus_pack', 'velociraptor', 'oviraptor', 'dilophosaurus',
    'stegosaurus', 'coelophysis', 'didelphodon', 'repenomamus', 'titanomyrma'
  ],
  [BiomeType.VOLCANIC_HIGHLANDS]: ['velociraptor', 'dilophosaurus', 'coelophysis', 'titanomyrma']
};
const BIOME_NAME: Record<string, string> = {
  [BiomeType.COASTAL_WETLANDS]: 'Coastal Wetlands',
  [BiomeType.FERN_PRAIRIES]: 'Fern Prairies',
  [BiomeType.VOLCANIC_HIGHLANDS]: 'Volcanic Highlands'
};
const HEADER: Record<string, { text: string; color: string }> = {
  [BiomeType.COASTAL_WETLANDS]: { text: 'EXPEDITION · Coastal Wetlands', color: '#59D9CA' },
  [BiomeType.FERN_PRAIRIES]: { text: 'EXPEDITION · Fern Prairies', color: '#FFC15E' },
  [BiomeType.VOLCANIC_HIGHLANDS]: { text: 'EXPEDITION · Volcanic Highlands', color: '#FF7A45' }
};

async function saved(page: Page): Promise<any> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), SAVE_KEY);
}

async function header(page: Page): Promise<{ text: string; color: string }> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const text = scene?.children?.getByName('mapHeaderText');
    if (!text) throw new Error('map header not found');
    return { text: text.text, color: text.style.color };
  });
}

async function liveEnemy(page: Page): Promise<{ id: string; tier: string }> {
  const enemy = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return { id: scene?.enemy?.id ?? '', tier: scene?.enemy?.tier ?? '' };
  });
  expect(ENEMIES.some((candidate) => candidate.id === enemy.id), `live enemy ${enemy.id} in JSON`).toBe(true);
  return enemy;
}

async function chooseAndStart(
  page: Page,
  seed: string,
  biome: BiomeType,
  speciesLabel: RegExp
): Promise<void> {
  await page.goto(`/?seed=${seed}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN'));
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);

  // The first non-Back/non-Start clickable on entry is an enabled species.
  const first = (await gameSnapshot(page)).clickables.find((c) =>
    c.scene === 'CharacterSelectScene' && !['BACK', 'START RUN'].includes(c.label) && !/^BIOME:/.test(c.label));
  expect(first, 'a species card is the first entry clickable').toBeTruthy();
  expect(/^panel:card-/.test(first!.name), `first clickable is a species (${first!.label})`).toBe(true);

  if (biome !== BiomeType.COASTAL_WETLANDS) {
    const clicks = biome === BiomeType.VOLCANIC_HIGHLANDS ? 2 : 1;
    const order = [BiomeType.COASTAL_WETLANDS, BiomeType.FERN_PRAIRIES, BiomeType.VOLCANIC_HIGHLANDS];
    let current = order[order.indexOf(biome) - clicks < 0 ? order.length - clicks : order.indexOf(biome) - clicks];
    for (let step = 0; step < clicks; step++) {
      const fromLabel = `BIOME: ${BIOME_NAME[current]} ↔`;
      const toLabel = `BIOME: ${BIOME_NAME[order[(order.indexOf(current) + 1) % order.length]]} ↔`;
      const toggle = (await gameSnapshot(page)).clickables.find((c) =>
        c.scene === 'CharacterSelectScene' && /^BIOME:/.test(c.label));
      expect(toggle, 'the canvas biome toggle is visible').toBeTruthy();
      expect(toggle!.label, `toggle before step ${step}`).toBe(fromLabel);
      await clickWhere(page, 'biome toggle', (c) =>
        c.scene === 'CharacterSelectScene' && c.label === fromLabel);
      await expect.poll(async () => (await gameSnapshot(page)).clickables.some((c) =>
        c.scene === 'CharacterSelectScene' && c.label === toLabel)).toBe(true);
      current = order[(order.indexOf(current) + 1) % order.length];
    }
  }

  await clickWhere(page, 'a dinosaur card', (c) =>
    c.scene === 'CharacterSelectScene' && speciesLabel.test(c.label) && /^panel:card-/.test(c.name));
  const toggleAfter = (await gameSnapshot(page)).clickables.find((c) =>
    c.scene === 'CharacterSelectScene' && /^BIOME:/.test(c.label));
  expect(toggleAfter, 'toggle still present after species pick').toBeTruthy();
  expect(toggleAfter!.label).toBe(`BIOME: ${BIOME_NAME[biome]} ↔`);

  await clickWhere(page, 'START RUN', (c) =>
    c.scene === 'CharacterSelectScene' && c.label === 'START RUN');
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(500);
}

async function firstCombat(page: Page): Promise<{ id: string; tier: string }> {
  const node = (await gameSnapshot(page)).clickables.find((c) =>
    c.scene === 'MapScene' && c.parentName === '0-0');
  expect(node, 'a depth-1 node is reachable').toBeTruthy();
  await clickWhere(page, 'first map node', (c) =>
    c.scene === 'MapScene' && c.parentName === node!.parentName);
  await waitForScene(page, 'CombatScene', 20_000);
  return liveEnemy(page);
}

for (const [biome, seed] of [
  [BiomeType.COASTAL_WETLANDS, 'ps-content-choice-coastal'],
  [BiomeType.FERN_PRAIRIES, 'ps-content-choice-fern'],
  [BiomeType.VOLCANIC_HIGHLANDS, 'ps-content-choice-volcanic']
] as const) {
  test(`biome choice: ${biome} persists, appears on the map and picks an eligible enemy`, async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await chooseAndStart(page, seed, biome, /DEINONYCHUS/);

    // Saved choice, seed and deterministic map are captured at the guarded Start.
    const run = (await saved(page)).currentRun;
    expect(run.biome, 'saved biome matches the choice').toBe(biome);
    expect(run.seed, '?seed= is preserved').toBe(seed);
    expect(run.mapNodes, 'map was generated once').toEqual(generateMapLayout(`${seed}:map`));

    // Canvas header shows the full name and the contrasting foreground only.
    expect(await header(page)).toEqual(HEADER[biome]);
    await capture(page, `ps-content-map-${biome}-1280x720.png`, testInfo.outputDir);

    const first = await firstCombat(page);
    expect(first.tier, 'first enemy is basic').toBe('basic');
    expect(FIRST_BASICS[biome], `${biome} first enemy in eligible pool`).toContain(first.id);
    console.log(`${biome}: first enemy ${first.id}`);

    // Reload and Continue must restore the same seed, map, choice and fight.
    await page.reload();
    await waitForScene(page, 'MenuScene');
    const continued = (await saved(page)).currentRun;
    expect(continued.seed).toBe(seed);
    expect(continued.biome).toBe(biome);
    expect(continued.mapNodes).toEqual(run.mapNodes);
    await clickWhere(page, 'CONTINUE RUN', (c) =>
      c.scene === 'MenuScene' && c.label.includes('CONTINUE RUN'));
    await waitForScene(page, 'MapScene', 20_000);
    expect(await header(page), 'accent and full name survive resume').toEqual(HEADER[biome]);
    expect(await firstCombat(page), 'same mid-fight pick after reload').toEqual(first);

    const unexpected = errors.filter((error) => !error.includes('Unable to decode audio data'));
    expect(unexpected, `page errors: ${unexpected.join(' | ')}`).toEqual([]);
  });
}

test('biome choice resets to Coastal on a fresh selection entry', async ({ page }) => {
  await chooseAndStart(page, 'ps-content-choice-reset', BiomeType.FERN_PRAIRIES, /DEINONYCHUS/);
  expect((await saved(page)).currentRun.biome).toBe(BiomeType.FERN_PRAIRIES);
  // Returning through the real menu path re-enters the same scene instance.
  await clickWhere(page, 'Back to Menu', (c) =>
    c.scene === 'MapScene' && /BACK TO MENU/i.test(c.label));
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(500);
  await clickWhere(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN'));
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);
  const toggle = (await gameSnapshot(page)).clickables.find((c) => /^BIOME:/.test(c.label));
  expect(toggle!.label).toBe('BIOME: Coastal Wetlands ↔');
});
