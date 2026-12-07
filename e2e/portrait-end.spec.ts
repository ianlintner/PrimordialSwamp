import { expect, test, type Page } from '@playwright/test';
import { capture, waitForScene } from './helpers';

/**
 * PS-BAR portrait end-screen regression. The terminal scenes normally require
 * a full run; here the real scene manager starts them with the exact payload
 * CombatScene/MapScene use, so the test covers the real binding, the real
 * transition handlers and real touch — without injecting combat state.
 */
const SEED = 'ps-bar-portrait-end';

async function boot(page: Page): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.evaluate(() => sessionStorage.setItem('ps-portrait-continue-dismissed', '1'));
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(500);
}

async function openEndScene(page: Page, key: 'GameOverScene' | 'VictoryScene'): Promise<void> {
  await page.evaluate((sceneKey) => {
    const game = (window as any).__psGame;
    const payload = sceneKey === 'GameOverScene'
      ? {
          enemyName: 'Velociraptor', depth: 3, combatsWon: 2,
          fossilsCollected: 14, turnsInCombat: 5, runDuration: 204000
        }
      : {
          dinosaur: 'deinonychus', depth: 5, combatsWon: 4,
          fossilsCollected: 22, runDurationMs: 312000
        };
    game.scene.getScene('MenuScene').scene.start(sceneKey, payload);
  }, key);
  await waitForScene(page, key);
  await page.waitForTimeout(600);
}

async function panelMetrics(page: Page): Promise<{
  fontSize: number; decision: string; actions: Array<{ id: string; width: number; height: number }>;
}> {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="ps-portrait-panel"]') as HTMLElement;
    const decision = panel.querySelector('[data-role="decision"]') as HTMLElement;
    return {
      fontSize: parseFloat(getComputedStyle(decision).fontSize),
      decision: decision.textContent ?? '',
      actions: [...panel.querySelectorAll('button[data-action]')].map((el) => {
        const b = el.getBoundingClientRect();
        return { id: (el as HTMLElement).dataset.action ?? '', width: b.width, height: b.height };
      })
    };
  });
}

test('portrait defeat screen shows exact summary and tap restarts once [phone]', async ({ page }) => {
  await boot(page);
  await openEndScene(page, 'GameOverScene');

  const path = await capture(page, 'ps-bar-portrait-defeat.png');
  console.log(`capture=${path}`);

  const metrics = await panelMetrics(page);
  expect(metrics.fontSize).toBeGreaterThanOrEqual(16);
  expect(metrics.decision).toMatch(/expedition failed/i);
  expect(metrics.decision).toMatch(/defeated by velociraptor/i);
  expect(metrics.decision).toMatch(/Depth 3\/5/);
  expect(metrics.decision).toMatch(/2 combats won/i);
  expect(metrics.decision).toMatch(/14 fossils/i);
  expect(metrics.decision).toMatch(/3:24/);
  expect(metrics.actions.map((action) => action.id)).toEqual(['try_again', 'menu']);
  for (const action of metrics.actions) {
    expect(action.width).toBeGreaterThanOrEqual(44);
    expect(action.height).toBeGreaterThanOrEqual(44);
  }

  await page.locator('[data-action="try_again"]').tap();
  await waitForScene(page, 'CharacterSelectScene');
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene)).toBe('CharacterSelectScene');
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.blockedGestureHistory.length ?? 0)).toBe(0);
});

test('portrait victory screen shows exact summary and menu tap returns home once [phone]', async ({ page }) => {
  await boot(page);
  await openEndScene(page, 'VictoryScene');

  const path = await capture(page, 'ps-bar-portrait-victory.png');
  console.log(`capture=${path}`);

  const metrics = await panelMetrics(page);
  expect(metrics.fontSize).toBeGreaterThanOrEqual(16);
  expect(metrics.decision).toMatch(/expedition complete/i);
  expect(metrics.decision).toMatch(/deinonychus/i);
  expect(metrics.decision).toMatch(/Depth 5\/5/);
  expect(metrics.decision).toMatch(/4 combats won/i);
  expect(metrics.decision).toMatch(/22 fossils/i);
  expect(metrics.decision).toMatch(/5:12/);
  expect(metrics.actions.map((action) => action.id)).toEqual(['new_run', 'menu']);

  await page.locator('[data-action="menu"]').tap();
  await waitForScene(page, 'MenuScene');
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene)).toBe('MenuScene');
});

test('end-screen panel clears on rotation and restores fresh actions [phone]', async ({ page }) => {
  await boot(page);
  await openEndScene(page, 'GameOverScene');
  const panel = page.locator('[data-testid="ps-portrait-panel"]');

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(panel).toBeHidden();
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene ?? null)).toBeNull();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).toBeVisible();
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene)).toBe('GameOverScene');
  expect((await panelMetrics(page)).actions.map((action) => action.id)).toEqual(['try_again', 'menu']);
});
