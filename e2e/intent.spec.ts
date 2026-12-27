import { expect, test } from '@playwright/test';
import { generateMapLayout } from '../src/utils/mapLayout';
import { capture, clickWhere, dismissHowTo, gameSnapshot, waitForScene } from './helpers';

const BOSS_SEED = 'ps-identity-apex-loop';
const SAVE_KEY = 'primordial_swamp_save_v1';

function bossFixture(): Record<string, unknown> {
  const mapNodes = generateMapLayout(BOSS_SEED);
  for (const column of mapNodes) {
    for (const node of column) node.data.enemy = 'tyrannosaurus_boss';
  }
  return {
    currentRun: {
      seed: BOSS_SEED, dinosaur: 'deinonychus', currentNodeId: '0-0', nodesVisited: [],
      mapNodes, health: 100, stamina: 100, traits: [], inventory: [],
      biome: 'coastal_wetlands', depth: 0, fossilsCollected: 0, combatsWon: 0,
      startTime: 0, maxHpBonus: 0, maxStaminaBonus: 0, fossilsSpent: 0,
    },
    metaProgress: {
      unlockedSpecies: ['deinonychus'], totalRuns: 0, totalWins: 0,
      bestDepth: 0, achievements: [], codexEntries: [], seenSpecies: [],
    },
    settings: {
      volume: 1, musicVolume: 0.5, sfxVolume: 0.8, masterVolume: 1, muted: false,
      accessibility: {
        highContrast: false, colorBlindMode: 'none', textSize: 1,
        screenReader: false, reducedMotion: false, autoAdvanceText: false,
      },
      graphics: {
        particleEffects: true, screenShake: true, flashEffects: true, pixelPerfect: true,
      },
      controls: { keyBindings: {}, gamepadEnabled: true, touchControls: false },
      onboarding: { howToSeen: true },
    },
  };
}

async function apexState(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    const s = scene as any;
    return {
      active: !!s?.scene?.isActive(),
      hp: s?.enemy?.hp ?? 0,
      maxHp: s?.enemy?.maxHp ?? 0,
      playerHp: s?.player?.hp ?? 0,
      turn: s?.turn ?? 0,
      intent: s?.intent ?? '',
      label: (s?.children?.list ?? []).find((o: any) => o?.name === 'enemyIntentText')?.text ?? '',
      phase2: s?.bossPhase?.bossPhase2 === true,
      pending: s?.bossPhase?.pendingFirstApex === true,
      banner: (s?.children?.list ?? []).some((o: any) => o?.name === 'bossPhaseBanner'),
      notch: (s?.children?.list ?? []).some((o: any) => o?.name === 'bossPhaseNotch'),
      enemyStatuses: (s?.enemy?.statusEffects ?? []).map((e: any) => e.type),
      playerStatuses: (s?.player?.statusEffects ?? []).map((e: any) => e.type),
      canAct: s?.playerCanAct === true,
      defending: s?.playerDefending === true,
      turnsSinceApex: s?.bossPhase?.turnsSinceApex ?? -1,
      enemyStunned: (s?.enemy?.statusEffects ?? []).some((e: any) => e.type === 'stunned')
    };
  });
}

/** Real scene integration: one braced apex opens a one-turn EXPOSED window. */
test('apex boss: 50% crossing telegraphs an apex and bracing exposes the boss', async ({ page }) => {
  await page.addInitScript(
    ({ key, save }) => localStorage.setItem(key, JSON.stringify(save)),
    { key: SAVE_KEY, save: bossFixture() }
  );
  await page.goto(`/?seed=${BOSS_SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1300);
  await page.evaluate(() => {
    const game = (window as any).__psGame;
    for (const scene of game.scene.getScenes(true) as any[]) scene.scene.stop();
    game.scene.start('CombatScene', {
      dinosaur: 'deinonychus', nodeType: 'boss', nodeId: '4-0',
      traits: [], enemy: 'tyrannosaurus_boss', depth: 5,
    });
  });
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(300);

  // Genuine depth-5 boss. Soak it to just above 50% so a real player strike
  // (not a direct HP mutation) is what crosses the threshold.
  const pre = await page.evaluate(() => {
    const s = (window as any).__psGame.scene.getScene('CombatScene') as any;
    if (s.enemy.id !== 'tyrannosaurus_boss' || s.depth !== 5) {
      throw new Error(`expected depth-5 tyrannosaurus, got ${s.enemy.id} at depth ${s.depth}`);
    }
    s.enemy.hp = Math.floor(s.enemy.maxHp * 0.5) + 6;
    return { hp: s.enemy.hp, maxHp: s.enemy.maxHp, telegraphed: s.intent };
  });
  await clickWhere(page, 'ATTACK', (c) =>
    c.scene === 'CombatScene' && c.parentName === 'btn_attack'
  );
  await expect.poll(async () => (await apexState(page)).phase2, { timeout: 15_000 }).toBe(true);
  const crossed = await apexState(page);
  expect(crossed.maxHp).toBe(pre.maxHp);
  expect(crossed.hp).toBeLessThanOrEqual(Math.floor(pre.maxHp * 0.5));
  expect(crossed.pending).toBe(true);
  expect(crossed.intent, 'crossing 50% must not overwrite the live telegraph').toBe(pre.telegraphed);
  const banner = await apexState(page);
  expect(banner.phase2).toBe(true);
  expect(banner.banner).toBe(true);
  expect(banner.notch).toBe(true);
  // (Capture below is taken once the apex itself is telegraphed.)

  // Let the already-telegraphed move execute; the next telegraph is the apex.
  await clickWhere(page, 'DEFEND', (c) =>
    c.scene === 'CombatScene' && c.parentName === 'btn_defend'
  );
  await expect.poll(async () => (await apexState(page)).intent === 'apex', { timeout: 15_000 }).toBe(true);
  const announced = await apexState(page);
  expect(announced.label).toMatch(/^INTENT: APEX · CRUSH ROAR ~\d+$/);
  expect(announced.pending).toBe(false);
  // The enemy turn's delayedCall(500) fires the apex execution. Freeze the
  // game loop deterministically before the screenshot: `game.pause()` sets
  // `Game.isPaused`, and `Game.step` returns before `scene.update` (and its
  // Clock) while paused — so the pending delayedCall cannot fire and the
  // capture records the APEX telegraph frame, not the frame after the apex
  // already landed. (`loop.sleep()` would NOT do this: an already-queued rAF
  // still runs `TimeStep.step` → `Game.step`.) While paused, assert the state
  // the screenshot is supposed to show, then resume.
  await page.evaluate(() => (window as any).__psGame.pause());
  try {
    const frozen = await apexState(page);
    expect(frozen.intent).toBe('apex');
    expect(frozen.label).toMatch(/^INTENT: APEX · CRUSH ROAR ~\d+$/);
    expect(frozen.enemyStatuses).not.toContain('exposed');
    expect(frozen.playerStatuses).not.toContain('bleeding');
    await capture(page, 'identity-04-boss-phase2-desktop.png');
    expect((await apexState(page)).intent).toBe('apex');
  } finally {
    await page.evaluate(() => (window as any).__psGame.resume());
  }

  // Brace the executed apex: EXPOSED must survive the player's next action.
  await clickWhere(page, 'DEFEND', (c) =>
    c.scene === 'CombatScene' && c.parentName === 'btn_defend'
  );
  await expect.poll(
    async () => (await apexState(page)).enemyStatuses.includes('exposed'),
    { timeout: 15_000 }
  ).toBe(true);
  const exposed = await apexState(page);
  expect(exposed.playerStatuses).not.toContain('bleeding');
  const beforeStrike = exposed.hp;
  await clickWhere(page, 'ATTACK', (c) =>
    c.scene === 'CombatScene' && c.parentName === 'btn_attack'
  );
  await expect.poll(
    async () => {
      const state = await apexState(page);
      return !state.enemyStatuses.includes('exposed') && state.intent !== 'apex';
    },
    { timeout: 15_000 }
  ).toBe(true);
  expect((await apexState(page)).hp).toBeLessThan(beforeStrike);
  const afterPunish = await apexState(page);
  expect(afterPunish.enemyStatuses, 'EXPOSED ticks off at the boss\'s next turn').not.toContain('exposed');
});

const SEED = 'ps-fun-2-intent';
type Intent = 'attack' | 'heavy' | 'defend' | 'rest' | 'apex';

interface IntentState {
  active: boolean;
  label: string;
  visible: boolean;
  intent: Intent | null;
  playerHp: number;
  enemyHp: number;
  turn: number;
  enemyDefending: boolean;
  playerCanAct: boolean;
}

/** Read the telegraph straight off the Phaser Text named `enemyIntentText`. */
async function intentState(page: import('@playwright/test').Page): Promise<IntentState> {
  return page.evaluate(() => {
    const game = (window as any).__psGame;
    const scene = game.scene.getScene('CombatScene');
    const text = (scene?.children?.list ?? []).find(
      (obj: any) => obj?.name === 'enemyIntentText'
    );
    return {
      active: !!scene?.scene?.isActive(),
      label: typeof text?.text === 'string' ? text.text : '',
      visible: text?.visible === true,
      intent: scene?.intent ?? null,
      playerHp: scene?.player?.hp ?? 0,
      enemyHp: scene?.enemy?.hp ?? 0,
      turn: scene?.turn ?? 0,
      enemyDefending: scene?.enemyDefending === true,
      playerCanAct: scene?.playerCanAct === true
    };
  });
}

function intentFromLabel(label: string): Intent {
  if (label.startsWith('INTENT: APEX')) return 'apex';
  if (label.startsWith('INTENT: HEAVY')) return 'heavy';
  if (label.startsWith('INTENT: ATTACK')) return 'attack';
  if (label.startsWith('INTENT: DEFEND')) return 'defend';
  if (label.startsWith('INTENT: REST')) return 'rest';
  throw new Error(`Unrecognised intent label: ${label}`);
}

test('enemy intent: telegraph is visible and the enemy executes exactly what it shows', async ({ page }) => {
  // Enter combat with real clicks only — no scene.start shortcuts.
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN')
  );
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);
  await clickWhere(page, 'a dinosaur card', (c) =>
    c.scene === 'CharacterSelectScene' && !['BACK', 'START RUN'].includes(c.label)
  );
  await clickWhere(page, 'START RUN', (c) =>
    c.scene === 'CharacterSelectScene' && c.label === 'START RUN'
  );
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(700);
  await clickWhere(page, 'first available map node', (c) =>
    c.scene === 'MapScene' && /^0-/.test(c.parentName)
  );
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(600);

  const before = await intentState(page);
  expect(before.active, 'CombatScene should be active').toBe(true);
  expect(before.visible, 'enemyIntentText should be visible').toBe(true);
  expect(before.label, 'intent label should be present').toMatch(/^INTENT:/);

  // The label, not a private field, is the source of truth for this assertion.
  const shown = intentFromLabel(before.label);
  expect(before.intent, 'internal state should match the telegraph').toBe(shown);
  if (shown === 'attack' || shown === 'heavy') {
    expect(before.label).toMatch(/^INTENT: (ATTACK|HEAVY) ~\d+$/);
  }

  const capturePath = await capture(page, 'ps-fun-intent-1280.png');
  console.log(`capture=${capturePath}`);

  // DEFEND is a real canvas click. It never kills the enemy, so the enemy
  // always gets to execute the move we just read.
  await clickWhere(page, 'DEFEND', (c) =>
    c.scene === 'CombatScene' && c.parentName === 'btn_defend'
  );
  // `turn` increments at the START of enemyTurn(); wait until control has
  // actually come back to the player, which only happens after the action.
  await expect
    .poll(
      async () => {
        const state = await intentState(page);
        return state.turn > before.turn && state.playerCanAct;
      },
      {
        timeout: 15_000,
        message: 'enemy should execute the telegraphed action and hand back control'
      }
    )
    .toBe(true);

  const after = await intentState(page);
  if (shown === 'attack' || shown === 'heavy') {
    expect(after.playerHp, `${before.label} should damage the player`).toBeLessThan(before.playerHp);
    expect(after.enemyHp, `${before.label} should not damage the enemy`).toBe(before.enemyHp);
  } else if (shown === 'defend') {
    expect(after.playerHp, 'DEFEND telegraph should not damage the player').toBe(before.playerHp);
    expect(after.enemyHp).toBe(before.enemyHp);
    expect(after.enemyDefending, 'enemy should be defending until its next turn').toBe(true);
  } else if (shown === 'rest') {
    expect(after.playerHp, 'REST telegraph should not damage the player').toBe(before.playerHp);
    expect(after.enemyHp, 'REST telegraph should heal the enemy').toBeGreaterThanOrEqual(before.enemyHp);
  } else {
    // Apex is a boss-only telegraph. Bracing halves the rolled hit; it does
    // not nullify it (the reward is the EXPOSED punish window).
    expect(shown, 'known intent kinds only').toBe('apex');
    expect(after.playerHp, 'braced APEX still deals some damage').toBeLessThan(before.playerHp);
    expect(after.enemyHp, 'APEX telegraph should not heal the enemy').toBeLessThanOrEqual(before.enemyHp);
  }

  // A new telegraph is posted immediately after the action, and HEAVY never repeats.
  expect(after.label, 'next intent should be telegraphed').toMatch(/^INTENT:/);
  if (shown === 'heavy') {
    expect(after.label, 'heavy must never repeat').not.toMatch(/^INTENT: HEAVY/);
  }

  // Sanity: the clickable DEFEND control belongs to the live combat scene.
  expect((await gameSnapshot(page)).scenes).toContain('CombatScene');
});
