import { expect, test, type Page } from '@playwright/test';
import { capture, clickWhere, combatSnapshot, gameSnapshot, waitForScene } from './helpers';

const SEED = 'ps-play-5-onboarding';
const GPU_DRIVER_PERF_ERROR =
  /Automatic fallback to software WebGL|GPU stall due to ReadPixels|GL Driver Message|SwiftShader/i;

async function sceneTexts(page: Page, sceneKey: string): Promise<string[]> {
  return page.evaluate((key) => {
    const scene = (window as any).__psGame.scene.getScene(key);
    const texts: string[] = [];
    const collect = (objects: any[]): void => {
      for (const obj of objects) {
        if (typeof obj?.text === 'string' && obj.text.trim()) texts.push(obj.text);
        if (Array.isArray(obj?.list)) collect(obj.list);
      }
    };
    collect(scene?.children?.list ?? []);
    return texts;
  }, sceneKey);
}

async function combatLog(page: Page): Promise<string> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    const objects = scene?.children?.list ?? [];
    const found = objects.find((obj: any) => obj?.name === 'combatLogText');
    return typeof found?.text === 'string' ? found.text : '';
  });
}

async function startFreshRun(page: Page): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);

  await clickWhere(page, 'START NEW RUN', (candidate) =>
    candidate.scene === 'MenuScene' && candidate.label.includes('START NEW RUN')
  );
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);

  await clickWhere(page, 'a dinosaur card', (candidate) =>
    candidate.scene === 'CharacterSelectScene' &&
    !['BACK', 'START RUN'].includes(candidate.label)
  );
  await clickWhere(page, 'START RUN', (candidate) =>
    candidate.scene === 'CharacterSelectScene' && candidate.label === 'START RUN'
  );
  await waitForScene(page, 'HowToScene');
}

test('onboarding: first-run guide, persistence, legend spacing and combat hotkeys', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedResponses: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !GPU_DRIVER_PERF_ERROR.test(message.text())) {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  page.on('response', (response) => {
    if (response.status() >= 400) {
      failedResponses.push(`${response.status()} ${new URL(response.url()).pathname}`);
    }
  });

  // 1. Fresh profile: the guide appears over the first map.
  await startFreshRun(page);
  await page.waitForTimeout(400);
  const guide = await sceneTexts(page, 'HowToScene');
  expect(guide).toContain('HOW TO PLAY');
  expect(guide.some((text) => text.includes('Cross 5 depths and defeat the boss'))).toBe(true);
  expect(guide.some((text) => text.includes('ATTACK costs 10 stamina'))).toBe(true);
  expect(guide.some((text) => text.includes('FLEE is not allowed against a boss'))).toBe(true);
  const howToCapture = await capture(page, 'ps-play-howto-1280.png');
  console.log(`capture=${howToCapture}`);

  // 2. Enter dismisses it and the legend/hint no longer overlap.
  await page.keyboard.press('Enter');
  await waitForScene(page, 'MapScene', 10_000);
  await page.waitForTimeout(500);
  const overlap = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const found: Record<string, any> = {};
    const collect = (objects: any[]): void => {
      for (const obj of objects) {
        if (typeof obj?.name === 'string' && obj.name) found[obj.name] = obj;
        if (Array.isArray(obj?.list)) collect(obj.list);
      }
    };
    collect(scene?.children?.list ?? []);
    const boss = found.legendBossText?.getBounds();
    const hint = found.mapHintText?.getBounds();
    if (!boss || !hint) return 'missing';
    return !(boss.right < hint.left || hint.right < boss.left ||
             boss.bottom < hint.top || hint.bottom < boss.top);
  });
  expect(overlap, 'Boss legend row and map hint must not overlap').toBe(false);
  const mapCapture = await capture(page, 'ps-play-map-legend-1280.png');
  console.log(`capture=${mapCapture}`);

  // 3. Persisted across a reload + CONTINUE RUN.
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'CONTINUE RUN', (candidate) =>
    candidate.scene === 'MenuScene' && candidate.label === 'CONTINUE RUN'
  );
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(500);
  expect((await gameSnapshot(page)).scenes).not.toContain('HowToScene');

  // 4. Reopenable from the map's '?' button.
  await clickWhere(page, 'map help button', (candidate) =>
    candidate.scene === 'MapScene' && candidate.name === 'howtoButton'
  );
  await waitForScene(page, 'HowToScene');
  await page.keyboard.press('Enter');
  await waitForScene(page, 'MapScene', 10_000);

  // 5. Combat: key 1 runs the same ATTACK handler as the button.
  let inCombat = false;
  for (const column of [0, 1, 2, 3, 4]) {
    await waitForScene(page, 'MapScene');
    await page.waitForTimeout(400);
    await clickWhere(page, `available node in column ${column}`, (candidate) =>
      candidate.scene === 'MapScene' && candidate.parentName.startsWith(`${column}-`)
    );
    await page.waitForTimeout(500);
    if ((await gameSnapshot(page)).scenes.includes('CombatScene')) {
      inCombat = true;
      break;
    }
  }
  expect(inCombat, 'expected to reach a combat encounter').toBe(true);
  await page.waitForTimeout(500);

  const before = await combatSnapshot(page);
  expect(before.active).toBe(true);
  expect(await combatLog(page)).not.toContain('You attack for');

  // Freeze the scene clock so the enemy's delayed turn cannot re-enable the
  // action guard between the two real key presses below. On a slow CI runner
  // the 500 ms enemy turn used to finish first, making a second attack legal.
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    scene.time.paused = true;
  });

  await page.keyboard.press('1');
  await expect
    .poll(async () => await combatLog(page), { timeout: 5_000 })
    .toMatch(/\[T\d+\] You attack for \d+ damage!/);
  const pressed = await combatSnapshot(page);
  expect(pressed.playerStamina).toBe(before.playerStamina - 10);

  // A second press during the enemy turn must not take another action.
  await page.keyboard.press('1');
  await page.waitForTimeout(150);
  const attackLines = (await combatLog(page)).match(/You attack for/g) ?? [];
  expect(attackLines.length).toBe(1);
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    scene.time.paused = false;
  });

  expect(consoleErrors, `console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
  expect(pageErrors, `page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  expect(failedResponses, `failed responses: ${failedResponses.join(' | ')}`).toEqual([]);
});
