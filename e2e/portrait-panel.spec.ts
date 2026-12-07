import { expect, test } from '@playwright/test';
import { gameSnapshot, waitForScene } from './helpers';

/**
 * PS-BAR shell regression: at 390x844 with the rotate prompt dismissed, the
 * companion panel must give an upright, readable START control that advances
 * the real game exactly once. Rotating away must drop its callbacks so no
 * stale panel can intercept taps after the device returns to portrait.
 */
const SEED = 'ps-bar-shell';
const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };

async function boot(page: any, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.evaluate(() => sessionStorage.setItem('ps-portrait-continue-dismissed', '1'));
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(700);
}

test('portrait action panel is readable, tappable and advances once [phone]', async ({ page }) => {
  await boot(page, PORTRAIT);

  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await expect(panel, 'portrait panel is visible after dismiss').toBeVisible();
  await expect(panel.locator('[data-role="decision"]')).toContainText(/expedition|swamp/i);

  const metrics = await page.evaluate(() => {
    const decision = document.querySelector('[data-role="decision"]') as HTMLElement;
    const button = document.querySelector('[data-action="start"]') as HTMLButtonElement;
    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    const b = button.getBoundingClientRect();
    const c = canvas.getBoundingClientRect();
    const overlaps =
      b.left < c.right && b.right > c.left && b.top < c.bottom && b.bottom > c.top;
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return {
      fontSize: parseFloat(getComputedStyle(decision).fontSize),
      width: b.width,
      height: b.height,
      overlaps,
      topmost: hit === button ? 'BUTTON' : hit?.tagName ?? '',
      canvasBottom: c.bottom
    };
  });
  expect(metrics.fontSize, 'decision label >= 16 CSS px').toBeGreaterThanOrEqual(16);
  expect(metrics.width, 'Start width >= 44').toBeGreaterThanOrEqual(44);
  expect(metrics.height, 'Start height >= 44').toBeGreaterThanOrEqual(44);
  expect(metrics.overlaps, 'Start does not overlap the Phaser canvas').toBe(false);
  expect(metrics.topmost, 'Start is the topmost element at its centre').toBe('BUTTON');
  expect(metrics.canvasBottom, 'panel sits in unused space below the canvas').toBeLessThan(844);

  // Count real scene transitions: one tap must reach species selection once.
  await page.evaluate(() => {
    (window as any).__psTransitions = 0;
    const game = (window as any).__psGame;
    game.scene
      .getScene('CharacterSelectScene')
      .events.on('create', () => {
        (window as any).__psTransitions++;
      });
  });
  const button = panel.locator('[data-action="start"]');
  const box = (await button.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await waitForScene(page, 'CharacterSelectScene');
  await expect.poll(async () => page.evaluate(() => (window as any).__psTransitions)).toBe(1);
});

test('rotation clears portrait actions and returning does not replay them [phone]', async ({
  page
}) => {
  await boot(page, PORTRAIT);
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await expect(panel).toBeVisible();

  await page.setViewportSize(LANDSCAPE);
  await expect(panel, 'landscape hides the portrait panel').toBeHidden();
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene ?? null)).toBeNull();
  await expect
    .poll(async () => (await gameSnapshot(page)).scenes)
    .toContain('MenuScene');

  await page.setViewportSize(PORTRAIT);
  await expect(panel, 'panel returns on portrait').toBeVisible();
  await page.evaluate(() => {
    (window as any).__psReturnTransitions = 0;
    const game = (window as any).__psGame;
    game.scene
      .getScene('CharacterSelectScene')
      .events.on('create', () => {
        (window as any).__psReturnTransitions++;
      });
  });
  const button = panel.locator('[data-action="start"]');
  const box = (await button.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await waitForScene(page, 'CharacterSelectScene');
  // The species panel must be freshly bound to the new scene (the feature's
  // portrait selection requirement); what matters here is that no MenuScene
  // callback survives the transition and the species scene is created once.
  expect(
    await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene ?? null),
    'species panel is freshly bound to the scene that actually owns the actions'
  ).toBe('CharacterSelectScene');
  expect(
    await page.evaluate(() => (window as any).__psReturnTransitions),
    'one tap after rotation starts the species scene exactly once'
  ).toBe(1);
});
