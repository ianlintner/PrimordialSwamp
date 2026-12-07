import { expect, test, type Page } from '@playwright/test';
import { clickWhere, dismissHowTo, gameSnapshot, waitForScene } from './helpers';

const SEED = 'ps-bar-animation-frames';
const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 720, portrait: false },
  { name: 'portrait', width: 390, height: 844, portrait: true },
];

const FRAME_WARNING = /Frame .* not found in texture/;
const GPU_DRIVER_PERF_ERROR =
  /Automatic fallback to software WebGL|GPU stall due to ReadPixels|GL Driver Message|SwiftShader/i;

async function bootToCombat(
  page: Page,
  viewport: { width: number; height: number; portrait: boolean }
) {
  const warnings: string[] = [];
  const errors: string[] = [];
  page.on('console', (message) => {
    if (FRAME_WARNING.test(message.text())) warnings.push(message.text());
    if (message.type() === 'error' && !GPU_DRIVER_PERF_ERROR.test(message.text())) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(String(error)));

  await page.addInitScript(() => sessionStorage.setItem('ps-portrait-continue-dismissed', '1'));
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(700);

  if (viewport.portrait) {
    await page.locator('[data-action="start"]').click();
  } else {
    await clickWhere(page, 'START NEW RUN', (c) =>
      c.scene === 'MenuScene' && c.label.includes('START NEW RUN')
    );
  }
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(700);
  if (viewport.portrait) {
    await page.locator('[data-action^="species_"]').first().click();
    await page.locator('[data-action="start"]').click();
  } else {
    await clickWhere(page, 'a dinosaur card', (c) =>
      c.scene === 'CharacterSelectScene' && !['BACK', 'START RUN'].includes(c.label)
    );
    await clickWhere(page, 'START RUN', (c) =>
      c.scene === 'CharacterSelectScene' && c.label === 'START RUN'
    );
  }
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(500);

  const mapWarnings = warnings.length;
  if (viewport.portrait) {
    await page.locator('[data-action^="node_"]').first().click();
  } else {
    await clickWhere(page, 'first available map node', (c) =>
      c.scene === 'MapScene' && /^0-/.test(c.parentName)
    );
  }
  await expect
    .poll(async () => (await gameSnapshot(page)).scenes, { timeout: 15_000 })
    .toContain('CombatScene');
  await page.waitForTimeout(500);

  return { warnings, errors, mapWarnings };
}

for (const viewport of VIEWPORTS) {
  test(`boot and reach combat at ${viewport.name} emits no missing-frame warnings`, async ({ page }) => {
    const { warnings, errors, mapWarnings } = await bootToCombat(page, viewport);
    console.log(
      `frame_warnings viewport=${viewport.name} map=${mapWarnings} total=${warnings.length}`
    );
    expect(errors, `console/page errors: ${errors.join(' | ')}`).toEqual([]);
    expect(warnings, `missing-frame warnings: ${warnings.slice(0, 5).join(' | ')}`).toEqual([]);
  });
}
