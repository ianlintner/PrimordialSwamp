import { expect, test } from '@playwright/test';
import { capture, clickWhere, dismissHowTo, gameSnapshot, waitForScene } from './helpers';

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
  } else {
    expect(after.playerHp, 'REST telegraph should not damage the player').toBe(before.playerHp);
    expect(after.enemyHp, 'REST telegraph should heal the enemy').toBeGreaterThanOrEqual(before.enemyHp);
  }

  // A new telegraph is posted immediately after the action, and HEAVY never repeats.
  expect(after.label, 'next intent should be telegraphed').toMatch(/^INTENT:/);
  if (shown === 'heavy') {
    expect(after.label, 'heavy must never repeat').not.toMatch(/^INTENT: HEAVY/);
  }

  // Sanity: the clickable DEFEND control belongs to the live combat scene.
  expect((await gameSnapshot(page)).scenes).toContain('CombatScene');
});
