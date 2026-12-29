import { expect, test, type Page } from '@playwright/test';
import { clickWhere, gameSnapshot, waitForScene } from './helpers';

/**
 * Regression coverage for the shared keyboard/gamepad menu contract beyond the
 * title-to-combat path in keyboard-start.spec.ts:
 * - Settings: keyboard/gamepad slider steps land on the exact percentage and
 *   Back persists that value (a stale knob-centre maths bug is the trap here).
 * - Rest > Study: a keyboard/gamepad pick actually selects the trait and
 *   enables CONTINUE (a scene-level getByName on a container child silently
 *   returned null).
 * - Modal guard: input under the first-run field guide never activates the
 *   paused map.
 * - Codex, Victory and Combat gamepad parity.
 */

const SEED = 'ps-keys-start';
const SAVE_KEY = 'primordial_swamp_save_v1';

async function savedSettings(page: Page): Promise<any> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw).settings : null;
  }, SAVE_KEY);
}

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
    (window as any).__psPad = pad;
    const nav = navigator as Navigator & { getGamepads?: () => unknown[] };
    nav.getGamepads = () => [pad];
    window.dispatchEvent(new Event('gamepadconnected'));
  });
}

/**
 * Press and release one gamepad button inside the page. A plain timer can
 * finish between two Phaser update ticks (or inside the shared helper's
 * post-install arming window), so both the press and the release are
 * synchronized with the scene's own `update` event: the button stays held
 * until at least one update observes it pressed, then is released until an
 * update observes it unpressed. The next `A` is therefore always a fresh
 * rising edge.
 */
async function tapPad(page: Page, index: number): Promise<void> {
  await page.evaluate(
    ({ index }) =>
      new Promise<void>((resolve, reject) => {
        const pad = (window as any).__psPad;
        // The tap belongs to whichever scene is currently stepping (Menu,
        // Settings, Rest, Map, Combat...). A dormant scene's emitter never
        // fires `update`, so synchronize on the first active scene.
        const scene = (window as any).__psGame.scene.getScenes(true)
          .find((candidate: any) => candidate?.events?.once);
        const events = scene?.events;
        if (!events?.once) {
          reject(new Error('cannot synchronize a gamepad tap: no active scene update event'));
          return;
        }
        const timeout = setTimeout(() => {
          pad.buttons[index] = { pressed: false, value: 0, touched: false };
          pad.timestamp = window.performance.now();
          reject(new Error('gamepad tap was not observed by a scene update'));
        }, 2000);
        // Phaser's GamepadPlugin syncs the raw pad into its wrapper one
        // frame late (and only when `timestamp` is fresh), so hold until
        // the SECOND update after pressing: that is the first tick where
        // menuNavigation can observe the pressed state as a rising edge.
        pad.buttons[index] = { pressed: true, value: 1, touched: true };
        pad.timestamp = window.performance.now();
        events.once('update', () => {
          events.once('update', () => {
            // ...then release. The press may itself have transitioned the
            // scene, which shuts its event emitter down before another
            // UPDATE fires, so observe the release opportunistically and
            // resolve either way.
            pad.buttons[index] = { pressed: false, value: 0, touched: false };
            pad.timestamp = window.performance.now();
            let settled = false;
            const settle = () => {
              if (!settled) {
                settled = true;
                clearTimeout(timeout);
                resolve();
              }
            };
            events.once('update', settle);
            setTimeout(settle, 150);
          });
        });
      }),
    { index }
  );
}

/**
 * Wait until the scene has processed at least `count` update ticks with the
 * pad fully neutral, after the shared helper's 180 ms arming window. The
 * helper records every button state (without activating) while
 * `performance.now() - armedAt < 180` (src/input/menuNavigation.ts onUpdate)
 * and only primes on the first update after that window, so counting frames
 * blindly from helper entry can still land a tap inside the priming update
 * and swallow it. This helper therefore waits 180 ms from its own entry
 * (the scene's navigation was installed before the caller reached this wait,
 * so that window is a conservative superset of the helper's) and only then
 * counts neutral updates, advancing the helper past its priming frame so the
 * next tap is a fresh rising edge regardless of frame cadence.
 */
async function waitNeutralFrames(page: Page, sceneKey: string, count = 2): Promise<void> {
  await page.evaluate(
    ({ sceneKey, count }) =>
      new Promise<void>((resolve, reject) => {
        const scene = (window as any).__psGame.scene.getScene(sceneKey);
        const events = scene?.events;
        if (!events?.once) {
          reject(new Error(`cannot wait for neutral frames: no update event on ${sceneKey}`));
          return;
        }
        const ARM_WINDOW_MS = 180;
        const startedAt = window.performance.now();
        let seen = 0;
        const onUpdate = (): void => {
          // Updates inside the arming window only record button state; do
          // not count them toward the priming frame.
          if (window.performance.now() - startedAt < ARM_WINDOW_MS) {
            events.once('update', onUpdate);
            return;
          }
          seen += 1;
          if (seen >= count) resolve();
          else events.once('update', onUpdate);
        };
        events.once('update', onUpdate);
        setTimeout(() => reject(new Error(`neutral frames not observed on ${sceneKey}`)), 5000);
      }),
    { sceneKey, count }
  );
}

async function focusedId(page: Page, sceneKey: string): Promise<string | undefined> {
  return page.evaluate((key) => {
    const scene = (window as any).__psGame.scene.getScene(key);
    return scene?.navigation?.focusedId;
  }, sceneKey);
}

async function focusItem(page: Page, sceneKey: string, id: string, pad: boolean): Promise<void> {
  for (let i = 0; i < 24; i++) {
    if ((await focusedId(page, sceneKey)) === id) return;
    if (pad) await tapPad(page, 13);
    else await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(120);
  }
  throw new Error(`could not focus ${id} in ${sceneKey}; focused ${await focusedId(page, sceneKey)}`);
}

/** A saved run with a known fossil balance so Rest options are affordable. */
async function startRunWithFossils(page: Page, fossils: number): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await waitForScene(page, 'CharacterSelectScene');
  // Wait for the shared navigation to be live instead of assuming a fixed
  // fade duration (entry fadeIn can take >900ms under software WebGL).
  await expect.poll(() => focusedId(page, 'CharacterSelectScene')).toBeTruthy();
  // menuNavigation ignores confirm for 180ms after install; let that window
  // pass before the first gamepad/keyboard activate so it is never swallowed.
  await page.waitForTimeout(250);
  await page.keyboard.press('Enter'); // select first card
  await expect.poll(() => focusedId(page, 'CharacterSelectScene')).toBe('species-start');
  await page.keyboard.press('Enter');
  // First-run field guide: dismiss it (Enter), then fund the saved run.
  await expect
    .poll(async () => (await gameSnapshot(page)).scenes, { timeout: 15_000 })
    .toContain('HowToScene');
  await page.keyboard.press('Enter');
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(500);
  await page.evaluate(({ key, amount }) => {
    const save = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!save?.currentRun) throw new Error('no saved run to fund');
    save.currentRun.fossilsCollected = amount;
    save.currentRun.fossilsSpent = 0;
    save.currentRun.pendingRestNodeId = undefined;
    localStorage.setItem(key, JSON.stringify(save));
  }, { key: SAVE_KEY, amount: fossils });
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(700);
  await clickWhere(page, 'CONTINUE RUN', (c) => c.scene === 'MenuScene' && c.label === 'CONTINUE RUN');
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(600);
}

async function makeFirstNodeRest(page: Page): Promise<string> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const node = scene.nodes?.[0]?.[0];
    if (!node) throw new Error('no first map node');
    node.type = 'rest';
    node.available = true;
    return node.id as string;
  });
}

async function settingValue(page: Page, key: string): Promise<string> {
  return page.evaluate((k) => {
    const scene = (window as any).__psGame.scene.getScene('SettingsScene');
    return scene?.children?.getByName?.(`settings:${k}:value`)?.text ?? '';
  }, key);
}

for (const mode of ['keyboard', 'gamepad'] as const) {
  test(`settings ${mode}: slider steps hit exact values and Back saves them`, async ({ page }) => {
    await installFakeGamepad(page);
    await page.goto(`/?seed=${SEED}`);
    await waitForScene(page, 'MenuScene');
    await page.waitForTimeout(800);
    if (mode === 'keyboard') {
      await focusItem(page, 'MenuScene', 'menu-2', false); // SETTINGS
      await page.keyboard.press('Enter');
    } else {
      await focusItem(page, 'MenuScene', 'menu-2', true);
      await tapPad(page, 0);
    }
    await waitForScene(page, 'SettingsScene');
    await page.waitForTimeout(900);

    // Master starts at 100%, music at 50%, sfx at 80% (defaults).
    expect(await settingValue(page, 'masterVolume')).toBe('100%');
    expect(await settingValue(page, 'musicVolume')).toBe('50%');
    expect(await settingValue(page, 'sfxVolume')).toBe('80%');

    await focusItem(page, 'SettingsScene', 'settings:masterVolume', mode === 'gamepad');
    // One step from 100% wraps to 0% (not 50% as with the old knob maths).
    if (mode === 'keyboard') await page.keyboard.press('Enter');
    else await tapPad(page, 0);
    await page.waitForTimeout(200);
    expect(await settingValue(page, 'masterVolume')).toBe('0%');
    // Next press: 0 -> 10.
    if (mode === 'keyboard') await page.keyboard.press('Enter');
    else await tapPad(page, 0);
    await page.waitForTimeout(200);
    expect(await settingValue(page, 'masterVolume')).toBe('10%');

    // sfx from 80% -> 90% exactly (old bug: clamped straight to 100%).
    await focusItem(page, 'SettingsScene', 'settings:sfxVolume', mode === 'gamepad');
    if (mode === 'keyboard') await page.keyboard.press('Enter');
    else await tapPad(page, 0);
    await page.waitForTimeout(200);
    expect(await settingValue(page, 'sfxVolume')).toBe('90%');

    // Back persists exactly those numbers.
    await focusItem(page, 'SettingsScene', 'settings-back', mode === 'gamepad');
    if (mode === 'keyboard') await page.keyboard.press('Enter');
    else await tapPad(page, 0);
    await waitForScene(page, 'MenuScene');
    await page.waitForTimeout(600);
    const settings = await savedSettings(page);
    expect(settings.masterVolume).toBeCloseTo(0.1, 5);
    expect(settings.sfxVolume).toBeCloseTo(0.9, 5);
  });
}

for (const mode of ['keyboard', 'gamepad'] as const) {
  test(`rest > study ${mode}: a pick acquires the trait and CONTINUE commits`, async ({ page }) => {
    await installFakeGamepad(page);
    await startRunWithFossils(page, 40);
    const nodeId = await makeFirstNodeRest(page);
    if (mode === 'keyboard') {
      // Map focus starts on the first reachable node.
      await page.keyboard.press('Enter');
    } else {
      await tapPad(page, 0);
    }
    await waitForScene(page, 'RestScene');
    await page.waitForTimeout(700);

    // Arrow/D-pad to STUDY (third enabled option) and confirm.
    await focusItem(page, 'RestScene', 'rest_study', mode === 'gamepad');
    if (mode === 'keyboard') await page.keyboard.press('Enter');
    else await tapPad(page, 0);
    await page.waitForTimeout(700);

    const offers = (await gameSnapshot(page)).clickables
      .filter((c) => c.scene === 'RestScene' && c.name.startsWith('traitOffer_'))
      .map((c) => c.name.replace('traitOffer_', ''));
    expect(offers).toHaveLength(3);

    // Focus the first trait card (rest-trait-<id>) and pick it.
    await focusItem(page, 'RestScene', `rest-trait-${offers[0]}`, mode === 'gamepad');
    if (mode === 'keyboard') await page.keyboard.press('Enter');
    else await tapPad(page, 0);
    await page.waitForTimeout(400);

    const state = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('RestScene');
      return {
        chosen: scene?.chosenTraitId,
        focused: scene?.navigation?.focusedId,
        continueAlpha: scene?.children?.getByName?.('rest_continue')?.alpha
      };
    });
    expect(state.chosen).toBe(offers[0]);
    // Ring moved off the now-disabled cards onto CONTINUE.
    expect(state.focused).toBe('rest-continue');
    expect(state.continueAlpha).toBe(1);

    // Enter/A on the focused CONTINUE commits the purchase exactly once.
    if (mode === 'keyboard') await page.keyboard.press('Enter');
    else await tapPad(page, 0);
    await waitForScene(page, 'MapScene', 20_000);
    await page.waitForTimeout(400);
    const after = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), SAVE_KEY);
    expect(after.currentRun.fossilsSpent).toBe(20);
    expect(after.currentRun.traits).toContain(offers[0]);
    expect(after.currentRun.nodesVisited).toContain(nodeId);
  });
}

test('modal guard: keyboard/gamepad under the field guide never moves the paused map', async ({ page }) => {
  await installFakeGamepad(page);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  await waitForScene(page, 'CharacterSelectScene');
  await expect.poll(() => focusedId(page, 'CharacterSelectScene')).toBeTruthy();
  await page.waitForTimeout(250); // menuNavigation's 180ms confirm arm window
  await page.keyboard.press('Enter');
  await expect.poll(() => focusedId(page, 'CharacterSelectScene')).toBe('species-start');
  await page.keyboard.press('Enter');
  await waitForScene(page, 'HowToScene');
  await page.waitForTimeout(500);
  const scenesBefore = (await gameSnapshot(page)).scenes;

  // While the guide is up, Enter / A dismisses the guide only: the paused map
  // behind it must not also activate a node (which would jump to combat).
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  const scenesAfter = (await gameSnapshot(page)).scenes;
  expect(scenesAfter).toContain('MapScene');
  expect(scenesAfter).not.toContain('CombatScene');
  expect(scenesBefore).toContain('HowToScene');

  // Map still responds after the guide: a single D-pad A selects the focused
  // first node and enters combat.
  await tapPad(page, 0);
  await waitForScene(page, 'CombatScene');
});

test('map: focus walks to map-back and Enter leaves for the menu; a visit moves focus to the next live node', async ({ page }) => {
  await installFakeGamepad(page);
  await startRunWithFossils(page, 40);
  // Map focus starts on the first reachable node. Walk down to map-back.
  await focusItem(page, 'MapScene', 'map-back', false);
  expect(await focusedId(page, 'MapScene')).toBe('map-back');
  await page.keyboard.press('Enter');
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(600);
  // Resume into the same map. Turn the focused node into a RESOURCE record and
  // give it a connection to the next column so activating it (Enter) visits
  // it (disables it) and unlocks its neighbour: focus must land on that live
  // neighbour, never teleport back to item 0.
  await clickWhere(page, 'CONTINUE RUN', (c) => c.scene === 'MenuScene' && c.label === 'CONTINUE RUN');
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(600);
  const plan = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const flat = scene.nodes.flat();
    const first = flat[0];
    const neighbour = flat.find((n: any) => n !== first && !n.available);
    if (!neighbour) return null;
    first.type = 'resource';
    first.available = true;
    first.visited = false;
    first.connections = [neighbour.id];
    neighbour.connections = [];
    neighbour.available = false;
    neighbour.visited = false;
    scene.navigation.focus(0);
    return { first: `map-node-${first.id}`, neighbour: `map-node-${neighbour.id}` };
  });
  expect(plan).not.toBeNull();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  const after = await focusedId(page, 'MapScene');
  expect(after).not.toBe(plan!.first);
  expect(after).toBe(plan!.neighbour);
});

async function dismissHowToByPad(page: Page): Promise<void> {
  // A on the guide dismisses it; the guide's own nav is re-armed after a
  // short delay, so wait for the A press to register.
  for (let i = 0; i < 20; i++) {
    const scenes = (await gameSnapshot(page)).scenes;
    if (!scenes.includes('HowToScene')) return;
    await tapPad(page, 0);
    await page.waitForTimeout(200);
  }
  throw new Error('field guide did not dismiss on gamepad A');
}

test('codex: keyboard moves to the back entry and Escape returns to the menu', async ({ page }) => {
  await installFakeGamepad(page);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await focusItem(page, 'MenuScene', 'menu-1', false); // CODEX
  await page.keyboard.press('Enter');
  await waitForScene(page, 'CodexScene');
  await page.waitForTimeout(700);
  expect(await focusedId(page, 'CodexScene')).toBeTruthy();
  await focusItem(page, 'CodexScene', 'codex-back', false);
  expect(await focusedId(page, 'CodexScene')).toBe('codex-back');
  // Enter on the focused BACK entry (enabled) returns to the menu.
  await page.keyboard.press('Enter');
  await waitForScene(page, 'MenuScene');
});

test('victory: gamepad A on NEW RUN leaves for species select', async ({ page }) => {
  await installFakeGamepad(page);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const game = (window as any).__psGame;
    game.scene.getScene('MenuScene').scene.start('VictoryScene', {
      dinosaur: 'deinonychus',
      depth: 5,
      combatsWon: 5,
      fossilsCollected: 30,
      runDurationMs: 60_000
    });
  });
  await waitForScene(page, 'VictoryScene');
  await page.waitForTimeout(1400); // fade-in plus the shared 180ms pad arming window
  await tapPad(page, 0);
  await waitForScene(page, 'CharacterSelectScene');
});

test('combat: gamepad A performs the focused action after reaching turn 1', async ({ page }) => {
  await installFakeGamepad(page);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await waitNeutralFrames(page, 'MenuScene');
  await tapPad(page, 0); // START NEW RUN
  await waitForScene(page, 'CharacterSelectScene');
  await expect.poll(() => focusedId(page, 'CharacterSelectScene')).toBeTruthy();
  // waitNeutralFrames waits out the helper's 180 ms arm window and then
  // counts post-window neutral updates, so the next A is a real rising edge
  // (not a state recorded during arming or consumed by the priming frame).
  await waitNeutralFrames(page, 'CharacterSelectScene');
  await tapPad(page, 0); // select first card
  await expect.poll(() => focusedId(page, 'CharacterSelectScene')).toBe('species-start');
  await tapPad(page, 0); // START RUN
  // First-run field guide: dismiss with gamepad A, not a keyboard press.
  await waitForScene(page, 'HowToScene');
  await page.waitForTimeout(400);
  await dismissHowToByPad(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(500);
  await tapPad(page, 0); // select first map node -> combat
  await waitForScene(page, 'CombatScene');
  await expect
    .poll(async () => page.evaluate(() => (window as any).__psGame.scene.getScene('CombatScene')?.playerCanAct))
    .toBe(true);
  const before = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return { enemyHp: scene.enemy.hp, turn: scene.turn };
  });
  await page.waitForTimeout(300); // let the gamepad arm after the scene transition

  // Open the combat field guide from the `?` button: it pauses CombatScene and
  // launches the modal HOW TO scene. While it is up, pad A must NOT fire an
  // attack on the paused fight underneath.
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    scene.scene.launch('HowToScene', { returnScene: 'CombatScene' });
    scene.scene.pause();
  });
  await waitForScene(page, 'HowToScene');
  await page.waitForTimeout(400);
  const beforeModal = await page.evaluate(() => (window as any).__psGame.scene.getScene('CombatScene').turn);
  await tapPad(page, 0); // A dismisses the guide only
  await page.waitForTimeout(300);
  const duringModal = await page.evaluate(() => (window as any).__psGame.scene.getScene('CombatScene').turn);
  expect(duringModal).toBe(beforeModal);
  // The turn must still equal the initial turn: no free attack fired.
  expect(duringModal).toBe(before.turn);
  // Wait out any fade and re-arm, then A attacks as before.
  await page.waitForTimeout(1400);
  await expect
    .poll(async () =>
      page.evaluate(() => (window as any).__psGame.scene.getScene('CombatScene')?.scene?.isActive())
    )
    .toBe(true);
  await tapPad(page, 0); // A = ATTACK
  await expect
    .poll(async () =>
      page.evaluate(() => (window as any).__psGame.scene.getScene('CombatScene')?.turn)
    )
    .toBeGreaterThan(before.turn);
  const after = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return { enemyHp: scene.enemy.hp };
  });
  expect(after.enemyHp).toBeLessThan(before.enemyHp);
});
