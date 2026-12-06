import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  capture,
  clickWhere,
  damageNumbers,
  dismissHowTo,
  waitForScene
} from './helpers';

const SEED = 'ps-feel-4-damage';
const ARTIFACT_DIR =
  process.env.PS_ARTIFACT_DIR || join(homedir(), 'lab/artifacts/primordial-swamp/ps-feel-4');

async function enterCombat(page: Page): Promise<void> {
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
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(400);

  await clickWhere(page, 'first available combat node', (candidate) =>
    candidate.scene === 'MapScene' && /^0-/.test(candidate.parentName)
  );
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(500);
}

test('feel: a combat attack spawns a non-interactive damageNumber above the target', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await enterCombat(page);
  expect(await damageNumbers(page)).toEqual([]);

  // Keep the target alive so the number is not cut short by a victory fade.
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    scene.enemy.hp = scene.enemy.maxHp;
    scene.updateCombatUI();
  });

  await clickWhere(page, 'ATTACK', (candidate) =>
    candidate.scene === 'CombatScene' && candidate.parentName === 'btn_attack'
  );

  await expect
    .poll(async () => (await damageNumbers(page)).filter((n) => n.alpha > 0.5), {
      timeout: 5_000,
      message: 'a visible damageNumber should appear after the attack'
    })
    .not.toEqual([]);

  const numbers = await damageNumbers(page);
  const number = numbers[0];
  expect(number.text).toMatch(/^-\d+$/);
  expect(number.interactive, 'floating text must never intercept clicks').toBe(false);
  expect(number.y, 'floating text stays above the action buttons').toBeLessThan(500);

  // Freeze the display while capturing so the artifact reliably shows the
  // number; the tween resumes afterwards and destroys it as usual.
  await page.evaluate(() => {
    (window as any).__psGame.scene.getScene('CombatScene').tweens.pauseAll();
  });
  mkdirSync(ARTIFACT_DIR, { recursive: true });
  const capturePath = await capture(page, 'ps-feel-damage-number-1280.png', ARTIFACT_DIR);
  console.log(`capture=${capturePath}`);
  await page.evaluate(() => {
    (window as any).__psGame.scene.getScene('CombatScene').tweens.resumeAll();
  });

  expect(pageErrors).toEqual([]);
});
