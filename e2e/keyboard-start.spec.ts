import { expect, test, type Page, type TestInfo } from '@playwright/test';
import {
  combatSnapshot,
  dismissHowTo,
  gameSnapshot,
  waitForScene
} from './helpers';
import { resolveArtifactDir } from './artifactDir';
import { mkdirSync } from 'node:fs';

const SEED = 'ps-keys-start';

/**
 * Captures follow the sibling-spec convention: Playwright's per-test
 * `outputDir` (under test-results/) by default, `PS_ARTIFACT_DIR` to collect
 * deliberate evidence. Never a hardcoded /home/... path, which is unreadable
 * on CI runners and other machines.
 */
async function shoot(page: Page, dir: string, name: string): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const path = `${dir}/${name}.png`;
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

/**
 * Press and release one gamepad button inside the page. A plain timer can
 * finish between two Phaser update ticks (or inside the shared helper's
 * post-install arming window), so both the press and the release are
 * synchronized with the scene's own `update` event: the button stays held
 * until at least one update observes it pressed, then is released until an
 * update observes it unpressed. The next `A` is therefore always a fresh
 * rising edge. The shared helper auto-repeats a held direction every 220ms,
 * so holding past that would step twice; synchronizing on updates keeps the
 * hold at about one frame instead of round-tripping between press/release.
 */
async function tapPad(page: Page, index: number): Promise<void> {
  await page.evaluate(
    ({ index }) =>
      new Promise<void>((resolve, reject) => {
        const pad = (window as Window & { __psPad: { buttons: Array<{ pressed: boolean; value: number; touched: boolean }>; timestamp?: number } }).__psPad;
        // The tap belongs to whichever scene is currently stepping. A dormant
        // scene's emitter never fires `update`, so synchronize on the first
        // active scene.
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
 * The list wraps, so a bounded walk always reaches every enabled item and a
 * single missed step just comes round again instead of failing the run.
 */
async function focusItem(page: Page, id: string, pad: boolean): Promise<void> {
  for (let i = 0; i < 16; i++) {
    if ((await focusedId(page)) === id) return;
    if (pad) await tapPad(page, 13);
    else await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(120);
  }
  throw new Error(`could not focus ${id}; focused ${await focusedId(page)}`);
}

async function reachCombat(page: Page, captureDir: string): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(900);
  await shoot(page, captureDir, `01-title`);

  // TITLE -> SELECT (Enter / gamepad A)
  await page.keyboard.press('Enter');
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(1000);
  await shoot(page, captureDir, `02-select`);

  // Confirm the initially focused species card first, then walk the real
  // focus list to START and confirm that.
  await page.keyboard.press('Enter');
  await focusItem(page, 'species-start', false);
  await page.keyboard.press('Enter');

  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(500);
  await shoot(page, captureDir, `03-map`);

  // MAP -> COMBAT: the first reachable map node is focused on entry.
  await page.keyboard.press('Enter');
  await waitForScene(page, 'CombatScene');
  await expect.poll(async () => (await combatSnapshot(page)).turn).toBeGreaterThan(0);
  await shoot(page, captureDir, `04-combat-turn-1`);
}

/** Per-test capture directory: PS_ARTIFACT_DIR or Playwright's outputDir. */
function artifactDir(testInfo: TestInfo): string {
  return resolveArtifactDir(testInfo.outputDir);
}

/**
 * The card's measured focus list was ankylosaurus, pteranodon, next, biome,
 * start: a second Enter on the chosen card did nothing and a premature Enter
 * silently flipped the biome. A pick must park focus on START RUN so the very
 * next confirm starts the expedition with the biome the player chose.
 */
test('a species pick parks focus on START RUN; the next Enter starts the run without changing biome', async ({ page }) => {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(900);
  await page.keyboard.press('Enter');
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(1000);

  // First Enter picks the focused species card.
  await page.keyboard.press('Enter');
  await expect.poll(() => focusedId(page)).toBe('species-start');
  const biomeBefore = (await gameSnapshot(page)).clickables
    .filter((c) => c.scene === 'CharacterSelectScene' && /^BIOME:/.test(c.label))
    .map((c) => c.label);
  expect(biomeBefore).toContain('BIOME: Coastal Wetlands ↔');

  // The next Enter commits START RUN, with no intervening biome step.
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await gameSnapshot(page)).scenes)
    .toContain('HowToScene');
  const run = await page.evaluate((key) => {
    const save = JSON.parse(localStorage.getItem(key) ?? 'null');
    return save?.currentRun ?? null;
  }, 'primordial_swamp_save_v1');
  expect(run?.biome ?? run?.selectedBiome).toBe('coastal_wetlands');
});

/**
 * Auto-repeat is a distinct keydown with `repeat: true`. Holding a confirm key
 * after a pick must not start the run: only a second, fresh press may commit.
 */
test('held Enter or Space after a pick does not start the run', async ({ page }) => {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(900);
  await page.keyboard.press('Enter');
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(1000);

  await page.keyboard.press('Enter');
  await expect.poll(() => focusedId(page)).toBe('species-start');
  // Phaser forwards native keydowns to `keydown-ENTER`/`keydown-SPACE`, so
  // synthetic repeats with the proper keyCode exercise the same path.
  const sendRepeat = async (key: string, keyCode: number): Promise<void> => {
    await page.evaluate(
      ({ key, keyCode }) => {
        window.dispatchEvent(new KeyboardEvent('keydown', {
          key, code: key, keyCode, which: keyCode, repeat: true, bubbles: true
        }));
      },
      { key, keyCode }
    );
  };
  await sendRepeat('Enter', 13);
  await sendRepeat(' ', 32);
  await expect.poll(() => focusedId(page)).toBe('species-start');
  const scenes = (await gameSnapshot(page)).scenes;
  expect(scenes, 'a held confirm key must not start the run').not.toContain('HowToScene');

  // A fresh keyup/keydown pair still commits.
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await gameSnapshot(page)).scenes).toContain('HowToScene');
});

test('keyboard only: title -> species -> map -> first combat turn', async ({ page }, testInfo) => {
  await reachCombat(page, artifactDir(testInfo));
  const scenes = (await gameSnapshot(page)).scenes;
  expect(scenes).toContain('CombatScene');
  const state = await combatSnapshot(page);
  expect(state.turn, 'a combat turn actually started').toBeGreaterThan(0);
});

test('gamepad only: title -> species -> map -> first combat turn', async ({ page }) => {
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