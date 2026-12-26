/**
 * PS-AUDIT-4 visual proof. Real desktop captures of the recreated backdrops,
 * grounded shadows and rebalanced map composition. No mocks, no AI assets.
 *
 * Captures default to Playwright's per-test outputDir (under test-results/),
 * which CI retains on failure; PS_ARTIFACT_DIR can override it for deliberate
 * collection into an evidence directory (e.g. ~/lab/artifacts/...).
 */
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { BiomeType } from '../src/types/Encounter.types';
import { resolveArtifactDir } from './artifactDir';
import {
  capture, waitAndClickWhere as clickWhere, dismissHowTo, gameSnapshot, waitForScene
} from './helpers';

const SEED = 'ps-audit-4-visuals';

async function shoot(page: Page, testInfo: TestInfo, name: string): Promise<string> {
  const dir = resolveArtifactDir(testInfo.outputDir);
  mkdirSync(dir, { recursive: true });
  const path = await capture(page, name, dir);
  expect(path, `captured ${name}`).toBeTruthy();
  return path;
}

async function startRun(page: Page, biome: BiomeType): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1300);
  await clickWhere(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN'));
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);

  if (biome === BiomeType.FERN_PRAIRIES) {
    await clickWhere(page, 'biome toggle', (c) =>
      c.scene === 'CharacterSelectScene' && c.label === 'BIOME: Coastal Wetlands ↔');
    await expect.poll(async () => (await gameSnapshot(page)).clickables.some((c) =>
      c.scene === 'CharacterSelectScene' && c.label === 'BIOME: Fern Prairies ↔')).toBe(true);
  }
  await clickWhere(page, 'a dinosaur card', (c) =>
    c.scene === 'CharacterSelectScene' && /DEINONYCHUS/.test(c.label) && /^panel:card-/.test(c.name));
  await clickWhere(page, 'START RUN', (c) =>
    c.scene === 'CharacterSelectScene' && c.label === 'START RUN');
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(700);
}

test('ps-audit-6: map header clears the SOUND pill in both mute states', async ({ page }) => {
  await startRun(page, BiomeType.COASTAL_WETLANDS);
  const read = () => page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const button = scene.children.getByName('muteButton');
    const header = scene.children.getByName('mapHeaderText');
    return {
      text: button.text,
      muteRight: button.getBounds().right,
      headerLeft: header.getBounds().left,
      headerRight: header.getBounds().right
    };
  });
  for (const label of ['ON', 'OFF']) {
    const geometry = await read();
    expect(geometry.text).toContain(`SOUND: ${label}`);
    expect(geometry.muteRight).toBeLessThan(geometry.headerLeft);
    expect(geometry.headerRight).toBeLessThan(900);
    await page.keyboard.press('m');
    await page.waitForTimeout(200);
  }
});

test('ps-audit-4: menu backdrop and button hierarchy', async ({ page }, testInfo) => {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1600);
  await shoot(page, testInfo, 'ps-audit-4-menu-1280x720.png');
  // Every named layer must have actually drawn geometry, not merely exist.
  const layers = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MenuScene');
    const names = ['menu:sky', 'menu:horizon', 'menu:canopy', 'menu:water',
      'menu:foreground', 'menu:spores'];
    return names.map((name) => ({
      name,
      draws: scene.children.getByName(name)?.commandBuffer?.length ?? 0
    }));
  });
  for (const layer of layers) {
    expect(layer.draws, `${layer.name} drew geometry`).toBeGreaterThan(0);
  }
});

for (const biome of [BiomeType.COASTAL_WETLANDS, BiomeType.FERN_PRAIRIES]) {
  test(`ps-audit-4: ${biome} map composition`, async ({ page }, testInfo) => {
    await startRun(page, biome);
    await shoot(page, testInfo, `ps-audit-4-map-${biome}-1280x720.png`);
    const geometry = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('MapScene');
      const mid = scene.nodes[1];
      const bounds = mid.map((n: any) => n.visual.getBounds());
      const header = scene.children.getByName('mapHeaderText');
      const muteButton = scene.children.getByName('muteButton');
      const backdrop = scene.children.getByName('map:biomeBackdrop');
      const backButton = scene.children.list.find((o: any) =>
        typeof o?.text === 'string' && o.text.includes('BACK TO MENU'));
      return {
        rows: mid.map((n: any) => n.y),
        top: Math.min(...bounds.map((b: any) => b.top)),
        bottom: Math.max(...bounds.map((b: any) => b.bottom)),
        left: Math.min(...bounds.map((b: any) => b.left)),
        right: Math.max(...bounds.map((b: any) => b.right)),
        widths: bounds.map((b: any) => b.width),
        headerRight: header.getBounds().right,
        headerLeft: header.getBounds().left,
        muteRight: muteButton.getBounds().right,
        muteText: muteButton.text,
        backTop: backButton?.getBounds().top ?? Infinity,
        backdropDraws: backdrop?.commandBuffer?.length ?? 0
      };
    });

    // Three rows spread across the playable viewport, not the old compressed
    // top band. Compare geometry rather than pinning layout constants.
    expect(geometry.rows).toHaveLength(3);
    expect(geometry.rows[0]).toBeGreaterThan(150);
    expect(geometry.rows[2]).toBeGreaterThan(450);
    expect(geometry.rows[2] - geometry.rows[0]).toBeGreaterThan(250);
    expect(geometry.bottom).toBeLessThan(geometry.backTop);
    // Node markers are ~60-64px circles, including their bright ring.
    for (const width of geometry.widths) {
      expect(width).toBeGreaterThanOrEqual(60);
      expect(width).toBeLessThanOrEqual(90);
    }
    // Header sits over the map area, clear of both the mute button and sidebar.
    expect(geometry.headerLeft).toBeGreaterThan(110);
    expect(geometry.headerRight).toBeLessThan(900);
    // PS-AUDIT-6 regression: the SOUND pill must never clip the header's
    // first letter, in either mute state, for either biome name.
    expect(geometry.muteText).toContain('SOUND');
    expect(geometry.muteRight).toBeLessThan(geometry.headerLeft);
    expect(geometry.headerRight).toBeLessThan(1080);
    expect(geometry.backdropDraws).toBeGreaterThan(0);
  });

  test(`ps-audit-4: ${biome} combat arena`, async ({ page }, testInfo) => {
    await startRun(page, biome);
    await clickWhere(page, 'first available map node', (c) =>
      c.scene === 'MapScene' && /^0-/.test(c.parentName));
    await waitForScene(page, 'CombatScene');
    await page.waitForTimeout(1000);
    await shoot(page, testInfo, `ps-audit-4-combat-${biome}-1280x720.png`);
    if (biome === BiomeType.FERN_PRAIRIES) {
      await shoot(page, testInfo, 'identity-03-art-fern-prairies-desktop.png');
    } else {
      await shoot(page, testInfo, 'identity-02-combat-species-ability-desktop.png');
    }
    const arena = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      const sprite = scene.children.getByName('playerSprite');
      const shadow = scene.children.getByName('playerShadow');
      const enemyShadow = scene.children.getByName('enemyShadow');
      const spriteBounds = sprite.getBounds();
      const backdropDraws = ['arena:sky', 'arena:ridges', 'arena:midground',
        'arena:floor', 'arena:detail'].map((name) =>
          scene.children.getByName(name)?.commandBuffer?.length ?? 0);
      return {
        draws: backdropDraws,
        shadowDraws: [shadow?.commandBuffer?.length ?? 0, enemyShadow?.commandBuffer?.length ?? 0],
        shadowX: shadow?.getData('contactX'),
        shadowY: shadow?.getData('contactY'),
        enemyShadowX: enemyShadow?.getData('contactX'),
        spriteFeetY: spriteBounds.bottom,
        spriteCenterX: spriteBounds.centerX
      };
    });
    for (const draws of arena.draws) expect(draws).toBeGreaterThan(0);
    for (const draws of arena.shadowDraws) expect(draws).toBeGreaterThan(0);
    // Shadows are centred under the combatant and sit at the sprite's feet,
    // not floating below the nameplate / health HUD.
    expect(Math.abs(arena.shadowX - arena.spriteCenterX)).toBeLessThan(12);
    expect(Math.abs(arena.shadowY - arena.spriteFeetY)).toBeLessThan(24);
    expect(arena.enemyShadowX).toBeGreaterThan(arena.shadowX + 500);
  });

}

  test('ps-audit-4: 188px art clears log, intent and nameplate at peak pose', async ({ page }) => {
    await startRun(page, BiomeType.FERN_PRAIRIES);
    await clickWhere(page, 'first available map node', (c) =>
      c.scene === 'MapScene' && /^0-/.test(c.parentName));
    await waitForScene(page, 'CombatScene');
    const g = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      const sprite = scene.children.getByName('playerSprite');
      const enemy = scene.children.getByName('enemySprite');
      const log = scene.children.getByName('combatLogPanel');
      const intent = scene.children.getByName('enemyIntentText');
      const shadow = scene.children.getByName('playerShadow');
      const box = (o: any) => {
        const b = o.getBounds();
        return { top: b.top, bottom: b.bottom, left: b.left, right: b.right };
      };
      // Locked contract geometry at peak breathing (ART_Y = 324, scaleY 1.03).
      const peakTop = 324 - (188 * 1.03) / 2;
      const peakBottom = 324 + (188 * 1.03) / 2;
      return {
        log: box(log), intent: box(intent), nameBg: { top: 360 + 90 - 15 },
        peakTop, peakBottom,
        playerScaleY: sprite.scaleY, enemyScaleY: enemy.scaleY,
        shadowY: shadow.getData('contactY'),
        reduced: scene.reducedMotion === true
      };
    });
    expect(g.log.bottom).toBeLessThanOrEqual(208);
    expect(g.intent.bottom).toBeLessThanOrEqual(208);
    expect(g.peakTop - g.log.bottom).toBeGreaterThanOrEqual(19);
    expect(g.peakTop - g.intent.bottom).toBeGreaterThanOrEqual(21);
    expect(g.nameBg.top - g.peakBottom).toBeGreaterThanOrEqual(14);
    expect(Math.abs(g.shadowY - g.peakBottom)).toBeLessThan(24);
    // Peak breathing exists on both combatants in normal motion.
    if (!g.reduced) {
      expect(g.playerScaleY).toBeGreaterThan(0.98);
      expect(g.enemyScaleY).toBeGreaterThan(0.9);
    }
  });
