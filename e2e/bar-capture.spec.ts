import { test } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/**
 * Native before/after capture. PS_CAPTURE_DIR overrides the repo-relative
 * default so local runs can collect durable artifacts outside the worktree.
 */
const OUT = process.env.PS_CAPTURE_DIR || 'test-results/ps-bar-captures';
const SEED = 'ps-bar-shell';

test('capture portrait title after dismiss [phone]', async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/?seed=${SEED}`);
  await page.evaluate(() =>
    sessionStorage.setItem('ps-portrait-continue-dismissed', '1')
  );
  await page.reload();
  await page.waitForFunction(() => (window as any).__psGame?.scene?.getScenes?.(true)?.length > 0);
  await page.waitForTimeout(1600);
  await page.screenshot({ path: `${OUT}/title-390x844.png` });
  const button = page.locator('[data-action="start"]');
  await button.waitFor({ state: 'visible' });
  await page.screenshot({ path: `${OUT}/panel-390x844.png` });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/title-844x390.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  const box = (await button.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() =>
    (window as any).__psGame?.scene?.getScenes?.(true)?.some(
      (s: any) => s.scene.key === 'CharacterSelectScene'
    )
  );
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/after-start-390x844.png` });
});
