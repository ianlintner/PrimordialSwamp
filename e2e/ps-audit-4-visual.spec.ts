/**
 * PS-AUDIT-4 visual proof. Real desktop captures of the recreated backdrops,
 * grounded shadows and rebalanced map composition. No mocks, no AI assets.
 */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BiomeType } from '../src/types/Encounter.types';
import {
  capture, waitAndClickWhere as clickWhere, dismissHowTo, gameSnapshot, waitForScene
} from './helpers';

const DIR = process.env.PS_AUDIT_DIR ||
  join(process.env.HOME ?? '/home/lane',
    'lab/artifacts/game-audits-2026-12/primordial-swamp');
const SEED = 'ps-audit-4-visuals';

async function shoot(page: Page, name: string): Promise<string> {
  mkdirSync(DIR, { recursive: true });
  const path = await capture(page, name, DIR);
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

test('ps-audit-4: menu backdrop and button hierarchy', async ({ page }) => {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1600);
  await shoot(page, 'ps-audit-4-menu-1280x720.png');
  // All named layers of the new backdrop are present in the live scene.
  const names = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MenuScene');
    return (scene.children.list as any[]).map((o) => o.name).filter(Boolean);
  });
  for (const layer of ['menu:sky', 'menu:horizon', 'menu:canopy', 'menu:water', 'menu:foreground']) {
    expect(names, `${layer} is drawn`).toContain(layer);
  }
});

for (const biome of [BiomeType.COASTAL_WETLANDS, BiomeType.FERN_PRAIRIES]) {
  test(`ps-audit-4: ${biome} map composition`, async ({ page }) => {
    await startRun(page, biome);
    await shoot(page, `ps-audit-4-map-${biome}-1280x720.png`);
    const geometry = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('MapScene');
      const node = scene.nodes[1][0].visual;
      const header = scene.children.getByName('mapHeaderText');
      return {
        rows: scene.nodes[1].map((n: any) => n.y),
        nodeBounds: (() => {
          const b = node.getBounds();
          return { top: b.top, bottom: b.bottom, left: b.left, right: b.right };
        })(),
        headerRight: header.getBounds().right
      };
    });
    expect(geometry.rows).toEqual([190, 350, 510]);
    expect(geometry.headerRight).toBeLessThan(900);
  });

  test(`ps-audit-4: ${biome} combat arena`, async ({ page }) => {
    await startRun(page, biome);
    await clickWhere(page, 'first available map node', (c) =>
      c.scene === 'MapScene' && /^0-/.test(c.parentName));
    await waitForScene(page, 'CombatScene');
    await page.waitForTimeout(1000);
    await shoot(page, `ps-audit-4-combat-${biome}-1280x720.png`);
    const shadows = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      for (const name of ['playerShadow', 'enemyShadow']) {
        const o = scene.children.getByName(name);
        if (!o || !o.commandBuffer?.length) throw new Error(`${name} was not drawn`);
      }
      return true;
    });
    expect(shadows).toBe(true);
  });
}
