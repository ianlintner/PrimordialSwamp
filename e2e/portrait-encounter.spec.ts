import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import {
  capture,
  combatSnapshot,
  dismissHowTo,
  gameSnapshot,
  tapWhere,
  waitForScene
} from './helpers';
import { resolveArtifactDir } from './artifactDir';

/**
 * PS-BAR encounter slice: at 390x844 the active portrait panel must mirror the
 * live combat decision (intent, HP/stamina, costs, enabled actions and turn),
 * let a real tap change vitals/turn, prevent a disabled action from firing and
 * carry a picked trait into the run before Continue returns to the map.
 * All progression is ordinary input — no HP edits or mock state.
 */
const SEED = 'ps-bar-encounter-2';
const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };
const DESKTOP = { width: 1280, height: 720 };

/** Default artifacts go into Playwright's per-test outputDir; PS_ARTIFACT_DIR still wins. */
function artifactDir(testInfo: TestInfo): string {
  return resolveArtifactDir(testInfo.outputDir);
}

async function boot(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.evaluate(() => sessionStorage.setItem('ps-portrait-continue-dismissed', '1'));
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(700);
}

async function startRunToMap(page: Page): Promise<void> {
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  const start = panel.locator('[data-action="start"]');
  await expect(start).toBeVisible();
  const box = (await start.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);
  // Selection is applied only after the scene's camera fade/tweens settle;
  // a tap delivered while they run is ignored. Observe real state and re-tap
  // a card when needed instead of trusting a fixed sleep on a busy CI runner.
  const startEnabled = () =>
    page.evaluate(() => {
      const scene = (window as any).__psGame?.scene?.getScene('CharacterSelectScene');
      const button = scene?.children?.getByName('startButton');
      return button?.getData('enabled') === true;
    });
  const card = (c: { scene: string; label: string }) =>
    c.scene === 'CharacterSelectScene' && !['BACK', 'START RUN'].includes(c.label);
  for (let attempt = 0; attempt < 10 && !(await startEnabled()); attempt++) {
    await tapWhere(page, 'a dinosaur card', card);
    await page.waitForTimeout(250);
  }
  await expect.poll(startEnabled, { timeout: 5_000, message: 'card selection enables START RUN' }).toBe(true);
  const startRun = (c: { scene: string; label: string }) =>
    c.scene === 'CharacterSelectScene' && c.label === 'START RUN';
  await expect
    .poll(async () => (await gameSnapshot(page)).clickables.some(startRun), {
      timeout: 10_000,
      message: 'card selection exposes a clickable START RUN'
    })
    .toBe(true);
  await tapWhere(page, 'START RUN', startRun);
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(600);
}

async function enterFirstFight(page: Page): Promise<void> {
  await tapWhere(page, 'first available map node', (c) => c.scene === 'MapScene' && /^0-/.test(c.parentName));
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(600);
}

async function tapPanelAction(page: Page, id: string): Promise<void> {
  const button = page.locator(`[data-testid="ps-portrait-panel"] [data-action="${id}"]`);
  await expect(button, `panel action ${id} exists`).toHaveCount(1);
  await expect(button, `panel action ${id} is enabled`).toBeEnabled();
  const box = (await button.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

interface PanelMetrics {
  text: string;
  fontSize: number;
  actions: Array<{ id: string; label: string; enabled: boolean; w: number; h: number; top: number; left: number; right: number; bottom: number }>;
}

async function panelMetrics(page: Page): Promise<PanelMetrics> {
  return page.evaluate(() => {
    const decision = document.querySelector('[data-role="decision"]') as HTMLElement;
    const buttons = Array.from(document.querySelectorAll('button[data-action]')) as HTMLButtonElement[];
    const canvas = document.querySelector('canvas')!.getBoundingClientRect();
    return {
      text: decision?.textContent ?? '',
      fontSize: parseFloat(getComputedStyle(decision).fontSize),
      actions: buttons.map((b) => {
        const r = b.getBoundingClientRect();
        return {
          id: b.dataset.action ?? '',
          label: b.textContent ?? '',
          enabled: !b.disabled,
          w: Math.round(r.width),
          h: Math.round(r.height),
          top: r.top,
          left: r.left,
          right: r.right,
          bottom: r.bottom
        };
      }),
      canvasBottom: canvas.bottom
    } as PanelMetrics & { canvasBottom: number };
  });
}

function expectReadableAndTappable(
  metrics: PanelMetrics & { canvasBottom: number },
  requireAllVisible = false
): void {
  expect(metrics.fontSize, 'decision text >= 16 CSS px').toBeGreaterThanOrEqual(16);
  expect(metrics.text.length, 'decision text is non-empty').toBeGreaterThan(10);
  expect(metrics.actions.length).toBeGreaterThanOrEqual(2);
  for (const action of metrics.actions) {
    expect(action.w, `${action.id} width >= 44`).toBeGreaterThanOrEqual(44);
    expect(action.h, `${action.id} height >= 44`).toBeGreaterThanOrEqual(44);
    expect(action.top, `${action.id} sits below the canvas`).toBeGreaterThan(metrics.canvasBottom);
    if (requireAllVisible) {
      expect(action.bottom, `${action.id} is fully visible without scrolling`).toBeLessThanOrEqual(844);
    }
  }
  for (let i = 0; i < metrics.actions.length; i++) {
    for (let j = i + 1; j < metrics.actions.length; j++) {
      const a = metrics.actions[i];
      const b = metrics.actions[j];
      const overlap = a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      expect(overlap, `${a.id} and ${b.id} do not overlap`).toBe(false);
    }
  }
}

test('portrait combat panel shows live intent/vitals and a real attack changes vitals and turn [phone]', async ({
  page
}, testInfo: TestInfo) => {
  const dir = artifactDir(testInfo);
  mkdirSync(dir, { recursive: true });
  await boot(page, PORTRAIT);
  await startRunToMap(page);
  await enterFirstFight(page);

  const before = await panelMetrics(page) as PanelMetrics & { canvasBottom: number };
  expectReadableAndTappable(before, true);
  expect(before.text, 'intent is mirrored').toMatch(/intent/i);
  expect(before.text, 'player HP is mirrored').toMatch(/\d+\/\d+\s*HP/i);
  expect(before.text, 'stamina is mirrored').toMatch(/STA/i);
  expect(before.text, 'turn is mirrored').toMatch(/\bT\d+\b|turn\s*\d+/i);
  expect(before.actions.map((a) => a.id)).toEqual(
    expect.arrayContaining(['attack', 'defend', 'ability', 'flee'])
  );
  expect(before.actions.find((a) => a.id === 'attack')?.label, 'cost is shown').toMatch(/STA/i);

  await capture(page, 'ps-bar-combat-before-390x844.png', dir);
  const beforeCombat = await combatSnapshot(page);
  const beforeEnabled = (await panelMetrics(page)).actions.find((a) => a.id === 'attack')?.enabled;

  if (beforeEnabled && beforeCombat.playerStamina >= 10) {
    await tapPanelAction(page, 'attack');
    await expect
      .poll(async () => (await combatSnapshot(page)).turn, { timeout: 8_000 })
      .toBeGreaterThan(beforeCombat.turn);
    await expect
      .poll(async () => (await panelMetrics(page)).text, { timeout: 8_000 })
      .toMatch(/\bT[2-9]\b|turn\s*[2-9]/i);
    const afterCombat = await combatSnapshot(page);
    expect(afterCombat.enemyHp, 'attack reduces enemy HP').toBeLessThan(beforeCombat.enemyHp);
    expect(afterCombat.playerStamina, 'attack spends stamina').toBeLessThan(beforeCombat.playerStamina);
    expectReadableAndTappable(await panelMetrics(page) as PanelMetrics & { canvasBottom: number }, true);
    await capture(page, 'ps-bar-combat-after-390x844.png', dir);
  } else {
    // Not enough stamina: the ability/attack must be disabled and a tap on the
    // disabled DOM button cannot fire a second action.
    const attack = page.locator('[data-testid="ps-portrait-panel"] [data-action="attack"]');
    await expect(attack).toBeDisabled();
    const combatBefore = await combatSnapshot(page);
    await attack.dispatchEvent('click');
    await page.waitForTimeout(700);
    expect(await combatSnapshot(page)).toEqual(combatBefore);
  }
});

test('portrait combat disabled actions cannot double-fire [phone]', async ({ page }) => {
  // Install the virtual clock only AFTER reaching CombatScene. Installing it
  // before navigation freezes Phaser's camera fade and tween clock, so card
  // selection never registers and START RUN stays disabled (CI saw this as
  // "No clickable START RUN"). Once in combat, driving RAF and
  // `time.delayedCall` from the virtual clock makes the enemy-turn unlock
  // deterministic: the second trusted touch can be held across the unlock
  // without racing a ~1.17s CDP round-trip.
  await boot(page, PORTRAIT);
  await startRunToMap(page);
  await enterFirstFight(page);
  await page.clock.install();

  const snapshot = await combatSnapshot(page);
  expect(snapshot.active).toBe(true);
  const attack = page.locator('[data-testid="ps-portrait-panel"] [data-action="attack"]');
  await expect(attack).toBeVisible();

  // Source-backed player-action count: one successful action per committed
  // turn lock, independent of stamina/turn allowances or scene transitions.
  const readActionCount = () => page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return scene?.playerActionCount ?? null;
  });
  const readGestureHistory = (): Promise<Array<{ seq: number; action: string }>> =>
    page.evaluate(
      () => (window as any).__psPortraitPanel?.blockedGestureHistory ?? ([] as Array<{ seq: number; action: string }>)
    );
  const readCanAct = () => page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return scene?.playerCanAct ?? null;
  });

  // Pre-create the CDP session and read every stable handle BEFORE the first
  // action, so no control round-trip can consume the lock window later.
  const cdp = await page.context().newCDPSession(page);
  const box = await attack.boundingBox();
  expect(box, 'attack has a tappable box before the transition').not.toBeNull();
  const x = box!.x + box!.width / 2;
  const y = box!.y + box!.height / 2;
  const countBefore = await readActionCount();
  expect(countBefore, 'combat exposes a player-action count').not.toBeNull();
  expect(await readCanAct(), 'player can act before the first touch').toBe(true);

  // Pause the game clock while the player is still enabled. The first real
  // touch must naturally enter the existing lock (not be assigned one).
  const virtualNow = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(virtualNow + 1000);

  // A real touch starts one attack and holds the lock. With the clock paused
  // the enemy turn's 500ms delayedCall cannot fire, so the lock stays held.
  await page.touchscreen.tap(x, y);
  await expect(attack).toBeDisabled();
  const lockedCount = await readActionCount();
  expect(lockedCount, 'exactly one player action committed').toBe(countBefore! + 1);
  expect(await readCanAct(), 'first touch locked the player').toBe(false);

  // A forced DOM click on the locked button stays inert.
  await attack.dispatchEvent('click');
  expect(await readActionCount(), 'disabled DOM click did not fire').toBe(lockedCount);

  // Press again with explicit touch events while the lock is held. The panel's
  // start-phase probe proves this gesture began on a disabled action. The
  // finger stays down while we advance the clock through the enemy turn.
  const historyBefore = await readGestureHistory();
  const lastSeqBefore = historyBefore.reduce((max, entry) => Math.max(max, entry.seq), -1);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y }]
  });
  // Fresh per-gesture identity: this exact touchStart must record exactly one
  // NEW history entry (a sequence strictly later than any prior observation),
  // not reuse a stale 'attack' already present from an earlier gesture.
  const historyAfter = await readGestureHistory();
  const newEntries = historyAfter.filter((entry) => entry.seq > lastSeqBefore);
  expect(newEntries.length, 'the second gesture began while locked').toBe(1);
  expect(newEntries[0].action, 'the new gesture began on the attack action').toBe('attack');

  // Advance the virtual clock through the enemy turn's 500ms delayedCall while
  // the finger is still held. This deterministically re-enables the panel
  // (real production unlock) before the browser dispatches the click on
  // touchEnd — the exact race CI found, now under test control.
  await page.clock.runFor(2000);
  expect(await readCanAct(), 'enemy turn re-enabled the player while finger held').toBe(true);

  // Release the finger. The click that follows must be consumed by the
  // start-phase latch: the gesture began while disabled, so no second action.
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
  expect(await readActionCount(), 'no extra player action fired').toBe(lockedCount);

  // Restore the real clock and prove subsequent ordinary enabled input works.
  await page.clock.resume();

  // The lock must release and the panel re-enable, or the touch path is dead.
  // If the first attack ended the fight, the panel is legitimately bound to
  // rewards; observed scene state (not a timing guess) decides which gate applies.
  const stillInCombat = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return scene?.scene.isActive() === true;
  });
  if (stillInCombat) {
    await expect
      .poll(async () => page.evaluate(() => {
        const scene = (window as any).__psGame.scene.getScene('CombatScene');
        return scene?.playerCanAct === true;
      }), { timeout: 8_000 })
      .toBe(true);
    await expect(attack).toBeEnabled({ timeout: 8_000 });
    const enabled = (await panelMetrics(page)).actions.filter((a) => !a.enabled);
    expect(enabled, 'all combat actions re-enabled after the lock').toEqual([]);

    // A subsequent ordinary enabled tap must commit a real second action,
    // proving the touch path is alive after the held-through-unlock gesture.
    const beforeSecond = await readActionCount();
    await page.touchscreen.tap(x, y);
    await expect
      .poll(async () => (await readActionCount()), { timeout: 8_000 })
      .toBe(beforeSecond! + 1);
  } else {
    // The fight resolved to a terminal scene; accept either outcome a real
    // attack can produce (victory → rewards, or a lethal counter → game over).
    await expect
      .poll(async () => (await gameSnapshot(page)).scenes, { timeout: 8_000 })
      .toEqual(expect.arrayContaining([expect.stringMatching(/^(RewardsScene|GameOverScene)$/)]));
  }
});

test('portrait rewards show trait effects and Continue returns to the map with the trait persisted [phone]', async ({
  page
}, testInfo: TestInfo) => {
  const dir = artifactDir(testInfo);
  mkdirSync(dir, { recursive: true });
  await boot(page, PORTRAIT);
  await startRunToMap(page);
  await enterFirstFight(page);

  // Win with ordinary panel taps. Defend when stamina is low, attack otherwise;
  // no HP/stamina edits and no forced scene transitions.
  let outcome: 'RewardsScene' | 'GameOverScene' | null = null;
  for (let step = 0; step < 60; step++) {
    const scenes = (await gameSnapshot(page)).scenes;
    if (scenes.includes('RewardsScene')) { outcome = 'RewardsScene'; break; }
    if (scenes.includes('GameOverScene')) { outcome = 'GameOverScene'; break; }
    const combat = await combatSnapshot(page);
    const id = combat.playerStamina >= 10 ? 'attack' : 'defend';
    const button = page.locator(`[data-testid="ps-portrait-panel"] [data-action="${id}"]`);
    try {
      await expect(button).toBeEnabled({ timeout: 6_000 });
      const box = (await button.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    } catch {
      // The fight may have ended during the wait; the next loop reads scenes.
    }
    await page.waitForTimeout(300);
  }
  expect(outcome, 'a first fight resolved normally').toBe('RewardsScene');
  await page.waitForTimeout(700);

  const rewards = await panelMetrics(page) as PanelMetrics & { canvasBottom: number };
  expectReadableAndTappable(rewards);
  expect(rewards.text, 'earned rewards are named').toMatch(/fossil|reward/i);
  expect(rewards.actions.some((a) => a.id.startsWith('trait_')), 'trait choices are listed').toBe(true);
  expect(rewards.actions.find((a) => a.id === 'continue')).toBeTruthy();

  await capture(page, 'ps-bar-rewards-390x844.png', dir);

  const traitActions = rewards.actions.filter((a) => a.id.startsWith('trait_'));
  const traitLabel = traitActions[0].label;
  expect(traitLabel, 'trait name/effect is readable').toMatch(/\w/);
  await tapPanelAction(page, traitActions[0].id);

  const saved = await page.evaluate(() => {
    const raw = localStorage.getItem('primordial_swamp_save_v1');
    return raw ? (JSON.parse(raw).currentRun?.traits ?? []) : [];
  });
  expect(saved.length, 'picked trait persists').toBe(1);

  // Reward text + three trait cards can overflow the scrollable panel; bring
  // the real Continue button into view exactly as a thumb would.
  const continueButton = page.locator('[data-testid="ps-portrait-panel"] [data-action="continue"]');
  await continueButton.scrollIntoViewIfNeeded();
  await expect(continueButton).toBeVisible();
  await expect(continueButton).toBeEnabled();
  const contBox = (await continueButton.boundingBox())!;
  await page.touchscreen.tap(contBox.x + contBox.width / 2, contBox.y + contBox.height / 2);
  await waitForScene(page, 'MapScene');
  const boundAfterContinue = await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene ?? null);
  expect(boundAfterContinue ?? '').not.toMatch(/Combat|Rewards/);
  await capture(page, 'ps-bar-rewards-continue-map-390x844.png', dir);
});

test('portrait deck signature ability can be tapped and enters cooldown [phone]', async ({ page }) => {
  await boot(page, PORTRAIT);
  await startRunToMap(page);
  await enterFirstFight(page);
  const dir = artifactDir(test.info());

  const before = await panelMetrics(page);
  const ability = before.actions.find((a) => a.id === 'ability');
  expect(ability, 'ability action exists').toBeTruthy();
  // The deck shows the species signature ability (not a generic ABILITY label)
  // and its stamina cost while ready.
  const kit = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return { species: scene.playerDinosaur, shortLabel: scene.kit.ability.shortLabel, cost: scene.kit.ability.staminaCost };
  });
  expect(ability!.label).toContain(kit.shortLabel);
  expect(ability!.label).toMatch(/STA/);

  if (!ability!.enabled) {
    // Not enough stamina for the signature ability on turn 1: the disabled
    // button must not fire.
    const combatBefore = await combatSnapshot(page);
    await page.locator('[data-testid="ps-portrait-panel"] [data-action="ability"]').dispatchEvent('click');
    await page.waitForTimeout(600);
    expect(await combatSnapshot(page)).toEqual(combatBefore);
    return;
  }

  const beforeCombat = await combatSnapshot(page);
  const kitStats = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return { cooldown: scene.kit.ability.cooldown };
  });
  expect(kitStats.cooldown, 'signature ability has a real cooldown').toBeGreaterThanOrEqual(2);
  await tapPanelAction(page, 'ability');
  // The signature ability can end the fight outright; either outcome proves
  // the tap fired through the real portrait deck. The panel re-renders on the
  // turn transition, so wait for the enemy turn to end (the canvas buttons are
  // refreshed) before reading the cooldown, instead of racing the refresh.
  type AfterState = { turn: number; canAct: boolean; panelLabel: string; canvasLabel: string; cooldown: number };
  // expect.poll() resolves to nothing, so the polled value is kept here.
  let afterState: null | 'victory' | AfterState = null;
  await expect
    .poll(async () => {
      const scenes = (await gameSnapshot(page)).scenes;
      if (scenes.includes('RewardsScene') || !scenes.includes('CombatScene')) return (afterState = 'victory');
      const state: AfterState = await page.evaluate(() => {
        const scene = (window as any).__psGame.scene.getScene('CombatScene');
        const panel = document.querySelector('[data-testid="ps-portrait-panel"] [data-action="ability"]');
        const btn = scene.children.getByName('btn_ability');
        return {
          turn: scene.turn,
          canAct: scene.playerCanAct === true || scene.playerCanAct === 1,
          panelLabel: panel?.textContent ?? '',
          canvasLabel: btn?.getData('label')?.text ?? '',
          cooldown: scene.player.abilityCooldown
        };
      });
      return (afterState = state.turn > 1 && state.canAct ? state : null);
    }, { timeout: 10_000 })
    .not.toBe(null);
  if ((afterState as unknown) === 'victory') {
    await capture(page, 'ps-bar-combat-ability-used-390x844.png', dir);
    return;
  }
  const spent = await combatSnapshot(page);
  expect(spent.playerStamina, 'ability spends stamina').toBeLessThan(beforeCombat.playerStamina);
  const state = afterState as unknown as AfterState;
  // The enemy turn has ended and the player can act again: the cooldown has
  // ticked exactly once from the kit value, so both the deck and the canvas
  // must show that exact number.
  const expectedCooldown = kitStats.cooldown - 1;
  expect(state.cooldown, 'cooldown ticked once after the enemy turn').toBe(expectedCooldown);
  expect(state.cooldown).toBeGreaterThan(0);
  expect(state.panelLabel, 'deck cooldown label is exact').toBe(`CD: ${expectedCooldown}`);
  expect(state.panelLabel).not.toMatch(/CD:\s*Open/);
  expect(state.canvasLabel, 'canvas label shows the same cooldown').toBe(
    `${kit.shortLabel} (${expectedCooldown})`
  );
  expect((await panelMetrics(page)).fontSize, 'decision text stays >= 16 CSS px').toBeGreaterThanOrEqual(16);
  await capture(page, 'ps-bar-combat-ability-used-390x844.png', dir);
});

test('landscape and desktop keep the canvas-only path without a portrait panel [phone]', async ({ page }) => {
  await boot(page, LANDSCAPE);
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await expect(panel, 'landscape hides the panel').toBeHidden();
  // The shell keeps the menu binding in memory but CSS hides the panel; the
  // requirement here is that no combat/reward actions leak into landscape.
  const boundInLandscape = await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene ?? null);
  expect(boundInLandscape ?? '').not.toMatch(/Combat|Rewards/);

  await boot(page, DESKTOP);
  await expect(panel, 'desktop hides the panel').toBeHidden();
  await tapWhere(page, 'START NEW RUN', (c) => c.scene === 'MenuScene' && c.label.includes('START NEW RUN'));
  await waitForScene(page, 'CharacterSelectScene');
});
