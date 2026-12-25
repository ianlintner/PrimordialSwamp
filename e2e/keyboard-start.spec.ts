import { expect, test, type Page } from '@playwright/test';
import {
  combatSnapshot,
  dismissHowTo,
  gameSnapshot,
  waitForScene
} from './helpers';
import { mkdirSync } from 'node:fs';

const SEED = 'ps-keys-start';
const ARTIFACTS = '/home/lane/lab/artifacts/primordial-swamp/ps-keys-start';

/** Screenshot to the card's artifact directory. */
async function shoot(page: Page, name: string): Promise<string> {
  mkdirSync(ARTIFACTS, { recursive: true });
  const path = `${ARTIFACTS}/${name}.png`;
  await page.screenshot({ path });
  return path;
}

/** Install a deterministic fake gamepad before Phaser boots. */
async function installFakeGamepad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const pad = {
      id: 'PS Test Pad',
      index: 0,
      connected: true,
      mapping: 'standard',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      vibrationActuator: null
    };
    (window as Window & { __psPad: typeof pad }).__psPad = pad;
    const nav = navigator as Navigator & { getGamepads?: () => unknown[] };
    nav.getGamepads = () => [pad];
    window.dispatchEvent(new Event('gamepadconnected'));
  });
}

async function setPad(page: Page, index: number, pressed: boolean): Promise<void> {
  await page.evaluate(
    ({ index, pressed }) => {
      const pad = (window as Window & { __psPad: { buttons: Array<{ pressed: boolean; value: number }> } }).__psPad;
      pad.buttons[index] = { pressed, value: pressed ? 1 : 0, touched: pressed };
    },
    { index, pressed }
  );
}

/** Hold a pad button for two update ticks, then release it. */
async function tapPad(page: Page, index: number): Promise<void> {
  await setPad(page, index, true);
  await page.waitForTimeout(120);
  await setPad(page, index, false);
  await page.waitForTimeout(120);
}

/** Read the live shared navigation's focused item id (debug introspection). */
async function focusedId(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    return scene?.navigation?.focusedId;
  });
}

/**
 * Press Down (or D-pad down) until the shared helper focuses `id`. Navigation
 * skips disabled items and the item order depends on the current page, so a
 * hardcoded press count silently focuses the wrong control after data changes.
 */
async function focusItem(page: Page, id: string, pad: boolean): Promise<void> {
  for (let i = 0; i < 16; i++) {
    if ((await focusedId(page)) === id) return;
    if (pad) await tapPad(page, 13);
    else await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(pad ? 260 : 120);
  }
  throw new Error(`could not focus ${id}; focused ${await focusedId(page)}`);
}

async function reachCombat(page: Page, captureDir: string): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(900);
  await shoot(page, `01-title`);

  // TITLE -> SELECT (Enter / gamepad A)
  await page.keyboard.press('Enter');
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(1000);
  await shoot(page, `02-select`);

  // Confirm the initially focused species card first, then walk the real
  // focus list to START and confirm that.
  await page.keyboard.press('Enter');
  await focusItem(page, 'species-start', false);
  await page.keyboard.press('Enter');

  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(500);
  await shoot(page, `03-map`);

  // MAP -> COMBAT: the first reachable map node is focused on entry.
  await page.keyboard.press('Enter');
  await waitForScene(page, 'CombatScene');
  await expect.poll(async () => (await combatSnapshot(page)).turn).toBeGreaterThan(0);
  await shoot(page, `04-combat-turn-1`);
}

test('keyboard only: title -> species -> map -> first combat turn', async ({ page }) => {
  mkdirSync(ARTIFACTS, { recursive: true });
  await reachCombat(page, ARTIFACTS);
  const scenes = (await gameSnapshot(page)).scenes;
  expect(scenes).toContain('CombatScene');
  const state = await combatSnapshot(page);
  expect(state.turn, 'a combat turn actually started').toBeGreaterThan(0);
});

test('gamepad only: title -> species -> map -> first combat turn', async ({ page }) => {
  mkdirSync(ARTIFACTS, { recursive: true });
  await installFakeGamepad(page);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(900);

  // A on START NEW RUN.
  await tapPad(page, 0);
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(1000);

  // A on the focused first card, then D-pad down to START RUN and A again.
  await tapPad(page, 0);
  await focusItem(page, 'species-start', true);
  await tapPad(page, 0);

  // First-run field guide: dismiss with gamepad A, not a keyboard press.
  await expect.poll(async () => (await gameSnapshot(page)).scenes).toContain('HowToScene');
  await tapPad(page, 0);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(500);
  await tapPad(page, 0); // A selects the focused first map node
  await waitForScene(page, 'CombatScene');
  await expect.poll(async () => (await combatSnapshot(page)).turn).toBeGreaterThan(0);
});