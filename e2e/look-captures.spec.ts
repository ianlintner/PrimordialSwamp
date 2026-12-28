import { expect, test, type Page } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';
import { clickWhere, dismissHowTo, waitForScene, capture as captureHelper } from './helpers';

/**
 * PS-LOOK 5/5 visual gate: nine scenes at three viewports, 27 named PNGs.
 * Desktop cases belong to the `chromium` project; both phone sizes belong to
 * the `phone` project and are tagged [phone] in their titles.
 *
 * PS_CAPTURE_DIR overrides the output directory (CI keeps the repo-relative
 * default so the files can be uploaded as artifacts).
 */

const LOOK_DIR = process.env.PS_CAPTURE_DIR || 'test-results/captures/look';
const SEED = 'ps-look-captures';
const SCENES = [
  'Menu',
  'CharacterSelect',
  'Map',
  'HowTo',
  'Combat',
  'Rewards',
  'Rest',
  'Settings',
  'Codex'
] as const;

type SceneName = (typeof SCENES)[number];
type Size = { label: string; width: number; height: number; phone: boolean };

const SIZES: Size[] = [
  { label: '1280x720', width: 1280, height: 720, phone: false },
  { label: '390x844', width: 390, height: 844, phone: true },
  { label: '844x390', width: 844, height: 390, phone: true }
];

async function openGame(page: Page, size: Size): Promise<void> {
  mkdirSync(LOOK_DIR, { recursive: true });
  await page.setViewportSize({ width: size.width, height: size.height });
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1300);

  if (size.phone && size.label === '390x844') {
    const dismiss = page.locator('#ps-continue-portrait');
    if (await dismiss.isVisible()) await dismiss.click();
  }
}

async function shoot(page: Page, scene: SceneName, size: Size): Promise<void> {
  await page.waitForTimeout(800); // entrance tweens / alpha fade-in
  const path = await captureHelper(page, `${scene}-${size.label}.png`, LOOK_DIR);
  expect(existsSync(path), `capture ${scene}-${size.label}.png exists`).toBe(true);
}

/** Start a scene directly with the same data the real transitions pass. */
async function goToScene(page: Page, key: string, data?: Record<string, unknown>): Promise<void> {
  await page.evaluate(
    ({ key, data }) => {
      const game = (window as any).__psGame;
      for (const scene of game.scene.getScenes(true) as any[]) scene.scene.stop();
      game.scene.start(key, data);
    },
    { key, data }
  );
  await waitForScene(page, key);
}

async function reachMap(page: Page, size: Size): Promise<void> {
  // CharacterSelect is already active: real clicks from there into the map,
  // like the other specs.
  await page.waitForTimeout(900);
  await shoot(page, 'CharacterSelect', size);

  await clickWhere(page, 'a dinosaur card', (c) => c.scene === 'CharacterSelectScene' && /^panel:card-/.test(c.name));
  await clickWhere(page, 'START RUN', (c) => c.scene === 'CharacterSelectScene' && /START RUN/.test(c.label));
  await expect
    .poll(async () => {
      const scenes = await page.evaluate(() =>
        (window as any).__psGame.scene.getScenes(true).map((s: any) => s.scene.key)
      );
      return scenes.includes('MapScene') || scenes.includes('HowToScene');
    })
    .toBe(true);
  await dismissHowTo(page);
}

async function captureAll(page: Page, size: Size): Promise<void> {
  await openGame(page, size);

  await shoot(page, 'Menu', size);

  await goToScene(page, 'SettingsScene');
  await shoot(page, 'Settings', size);

  await goToScene(page, 'CodexScene');
  await shoot(page, 'Codex', size);

  await goToScene(page, 'CharacterSelectScene');
  await reachMap(page, size);
  await shoot(page, 'Map', size);

  // Field guide on top of the map (the real first-run transition).
  await page.evaluate(() => {
    (window as any).__psGame.scene.start('HowToScene', { returnScene: 'MapScene' });
  });
  await waitForScene(page, 'HowToScene');
  await shoot(page, 'HowTo', size);
  await dismissHowTo(page);
  await page.waitForTimeout(400); // let the HowTo shutdown queue settle

  // Rest site: force the first node to a rest type, as e2e/rest.spec.ts does.
  // MapScene is already active with a real run after the guide dismissal.
  const restNode = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const node = scene.nodes?.[0]?.[0];
    if (!node) return null;
    node.type = 'rest';
    node.available = true;
    return node.id as string;
  });
  expect(restNode, 'first map node available for the rest capture').toBeTruthy();
  await clickWhere(page, 'rest node', (c) => c.scene === 'MapScene' && c.parentName === restNode);
  await waitForScene(page, 'RestScene');
  await shoot(page, 'Rest', size);

  await goToScene(page, 'RewardsScene', {
    dinosaur: 'deinonychus',
    nodeId: '0-0',
    enemyName: 'Coastal Raptor',
    fossilsEarned: 12,
    experienceGained: 8,
    combatTurns: 4
  });
  await waitForScene(page, 'RewardsScene');
  await shoot(page, 'Rewards', size);

  await goToScene(page, 'MapScene', { dinosaur: 'deinonychus' });
  // The rest capture mutated the persisted first stop to a rest node; restore
  // a still-available stop to combat for this capture, as the rest capture
  // does in reverse. Taking a fresh look at the live map also respects the
  // one-way rule: only an unvisited, lit stop is chosen.
  const combatNodeId = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const node = scene.nodes?.flat().find((n: any) => n.available && !n.visited);
    if (!node) return null;
    node.type = 'combat';
    node.data = { enemy: 'random' };
    return node.id as string;
  });
  expect(combatNodeId, 'an unvisited stop is still available for the combat capture').toBeTruthy();
  await clickWhere(page, 'available map node', (c) => c.scene === 'MapScene' && c.parentName === combatNodeId);
  await waitForScene(page, 'CombatScene');
  await shoot(page, 'Combat', size);

  for (const scene of SCENES) {
    expect(
      existsSync(`${LOOK_DIR}/${scene}-${size.label}.png`),
      `all ${SCENES.length} captures written for ${size.label}`
    ).toBe(true);
  }
}

test('capture all nine scenes at 1280x720', async ({ page }) => {
  await captureAll(page, SIZES[0]);
});

test('capture all nine scenes at 390x844 [phone]', async ({ page }) => {
  await captureAll(page, SIZES[1]);
});

test('capture all nine scenes at 844x390 [phone]', async ({ page }) => {
  await captureAll(page, SIZES[2]);
});
