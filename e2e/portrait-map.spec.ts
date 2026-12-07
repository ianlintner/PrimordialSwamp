import { expect, test, type Page } from '@playwright/test';
import { capture, dismissHowTo, gameSnapshot, waitForScene } from './helpers';

/**
 * PS-BAR portrait map regression. Real touch only: the panel must expose the
 * live expedition state and a 44px-class button per available route, and a
 * single tap must run the same selectNode path once. Rotation must drop stale
 * callbacks and restore fresh actions on return to portrait.
 */
const SEED = 'ps-bar-portrait-map';
const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };
const DESKTOP = { width: 1280, height: 720 };

async function boot(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.evaluate(() => sessionStorage.setItem('ps-portrait-continue-dismissed', '1'));
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(600);
}

async function reachMap(page: Page): Promise<void> {
  await page.locator('[data-action="start"]').tap();
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(500);
  await page.locator('[data-action^="species_"]').first().tap();
  await page.locator('[data-action="start"]').tap();
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(500);
}

async function panelMetrics(page: Page): Promise<{
  fontSize: number; decisions: string; buttons: Array<{ id: string; label: string; width: number; height: number; overlapsCanvas: boolean; inViewport: boolean }>;
}> {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="ps-portrait-panel"]') as HTMLElement;
    const decision = panel.querySelector('[data-role="decision"]') as HTMLElement;
    const canvas = document.querySelector('canvas')!.getBoundingClientRect();
    const buttons = [...panel.querySelectorAll('button[data-action]')].map((el) => {
      const button = el as HTMLButtonElement;
      const b = button.getBoundingClientRect();
      return {
        id: button.dataset.action ?? '',
        label: button.textContent ?? '',
        width: b.width,
        height: b.height,
        overlapsCanvas: b.left < canvas.right && b.right > canvas.left && b.top < canvas.bottom && b.bottom > canvas.top,
        inViewport: b.top >= 0 && b.bottom <= window.innerHeight && b.left >= 0 && b.right <= window.innerWidth
      };
    });
    return {
      fontSize: parseFloat(getComputedStyle(decision).fontSize),
      decisions: decision.textContent ?? '',
      buttons
    };
  });
}

test('portrait map panel is readable and tap advances the real node once [phone]', async ({ page }) => {
  await boot(page, PORTRAIT);
  await reachMap(page);

  const capturePath = await capture(page, 'ps-bar-portrait-map-before.png');
  console.log(`capture=${capturePath}`);

  const metrics = await panelMetrics(page);
  expect(metrics.fontSize).toBeGreaterThanOrEqual(16);
  expect(metrics.decisions).toMatch(/Depth 1\/5/);
  expect(metrics.decisions).toMatch(/HP \d+\/\d+/);
  expect(metrics.decisions).toMatch(/fossils/i);
  expect(metrics.buttons.length).toBeGreaterThanOrEqual(2);
  expect(metrics.buttons.map((button) => button.id)).toContain('back');
  for (const button of metrics.buttons) {
    expect(button.width, `${button.id} width >= 44`).toBeGreaterThanOrEqual(44);
    expect(button.height, `${button.id} height >= 44`).toBeGreaterThanOrEqual(44);
    expect(button.overlapsCanvas, `${button.id} clear of canvas`).toBe(false);
  }

  const nodeButton = metrics.buttons.find((button) => button.id.startsWith('node_'));
  expect(nodeButton, 'an available route button exists').toBeDefined();
  expect(nodeButton!.label).toMatch(/column/i);

  // Count real scene transitions; a single real touch must run one node path.
  await page.evaluate(() => {
    (window as any).__psMapNodeTransitions = 0;
    const game = (window as any).__psGame;
    for (const key of ['CombatScene', 'RestScene', 'ResourceScene', 'EventScene']) {
      game.scene.getScene(key)?.events.on('create', () => { (window as any).__psMapNodeTransitions++; });
    }
  });
  const nodeAction = page.locator('[data-action^="node_"]').first();
  await nodeAction.tap();

  await expect.poll(async () => page.evaluate(() => (window as any).__psMapNodeTransitions), { timeout: 10_000 })
    .toBe(1);
  const after = await gameSnapshot(page);
  expect(after.scenes.some((key) => key !== 'MapScene' && key !== 'HowToScene')).toBe(true);
  const afterPath = await capture(page, 'ps-bar-portrait-map-after.png');
  console.log(`capture=${afterPath}`);
});

test('portrait map panel survives rotation without stale actions [phone]', async ({ page }) => {
  await boot(page, PORTRAIT);
  await reachMap(page);
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await expect(panel).toBeVisible();

  await page.setViewportSize(LANDSCAPE);
  await expect(panel, 'landscape hides the panel').toBeHidden();
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene ?? null)).toBeNull();

  await page.setViewportSize(DESKTOP);
  await expect(panel, 'desktop hides the panel').toBeHidden();
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene ?? null)).toBeNull();

  await page.setViewportSize(PORTRAIT);
  await expect(panel, 'portrait restores the panel').toBeVisible();
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene)).toBe('MapScene');
  const metrics = await panelMetrics(page);
  expect(metrics.buttons.map((button) => button.id)).toContain('back');
  expect(metrics.buttons.some((button) => button.id.startsWith('node_'))).toBe(true);
  expect(metrics.decisions).toMatch(/Depth 1\/5/);
});
