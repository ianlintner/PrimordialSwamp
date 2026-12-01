import { expect, test, type Page } from '@playwright/test';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, readFileSync } from 'node:fs';
import { clickWhere, dismissHowTo, gameSnapshot, waitForScene } from './helpers';

const traits = JSON.parse(readFileSync('src/data/traits.json', 'utf8')) as { id: string; name: string }[];
const SEED = 'ps-fun-3-traits';
const ARTIFACT_DIR =
  process.env.PS_ARTIFACT_DIR || join(homedir(), 'lab/artifacts/primordial-swamp/ps-fun-3');

async function savedTraits(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('primordial_swamp_save_v1');
    return raw ? (JSON.parse(raw).currentRun?.traits ?? []) : [];
  });
}

async function offerIds(page: Page): Promise<string[]> {
  const snapshot = await gameSnapshot(page);
  return snapshot.clickables
    .filter((c) => c.scene === 'RewardsScene' && c.name.startsWith('traitOffer_'))
    .map((c) => c.name.replace('traitOffer_', ''));
}

test('trait offer: win a fight, pick a trait, see it on the map and in the next combat', async ({ page }) => {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'START NEW RUN', (c) => c.scene === 'MenuScene' && c.label.includes('START NEW RUN'));
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);
  await clickWhere(page, 'a dinosaur card', (c) =>
    c.scene === 'CharacterSelectScene' && !['BACK', 'START RUN'].includes(c.label)
  );
  await clickWhere(page, 'START RUN', (c) => c.scene === 'CharacterSelectScene' && c.label === 'START RUN');
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(700);

  // Fight 1: the harness only lowers enemy HP; the winning ATTACK is a real click.
  await clickWhere(page, 'first available map node', (c) => c.scene === 'MapScene' && /^0-/.test(c.parentName));
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    scene.enemy.hp = 1;
    scene.updateCombatUI();
  });
  await clickWhere(page, 'ATTACK', (c) => c.scene === 'CombatScene' && c.parentName === 'btn_attack');
  await waitForScene(page, 'RewardsScene', 15_000);
  await page.waitForTimeout(900); // fade-in tween

  // Three trait cards, each an interactive object named traitOffer_<id>.
  const offers = await offerIds(page);
  expect(offers).toHaveLength(3);
  expect(new Set(offers).size).toBe(3);
  expect(await savedTraits(page)).toEqual([]);

  mkdirSync(ARTIFACT_DIR, { recursive: true });
  await page.screenshot({ path: join(ARTIFACT_DIR, 'ps-fun-trait-offer-1280.png') });

  const picked = offers[0];
  await clickWhere(page, `trait card ${picked}`, (c) => c.scene === 'RewardsScene' && c.name === `traitOffer_${picked}`);
  await expect.poll(() => savedTraits(page)).toEqual([picked]);
  // Picking disables every card, so a second pick is impossible.
  expect(await offerIds(page)).toEqual([]);
  expect((await gameSnapshot(page)).clickables.some((c) => c.label.includes('CONTINUE EXPEDITION'))).toBe(true);

  await clickWhere(page, 'CONTINUE EXPEDITION', (c) =>
    c.scene === 'RewardsScene' && c.label.includes('CONTINUE EXPEDITION')
  );
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(600);

  // The Map HUD lists the owned trait by name.
  const hud = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    return scene.children.list.find((o: any) => o.name === 'traitsHudText')?.text ?? '';
  });
  const traitName = traits.find((t) => t.id === picked)!.name;
  expect(hud.length).toBeGreaterThan(0);
  expect(hud).not.toBe('None yet');
  expect(hud.toLowerCase().replace(/[^a-z]/g, '')).toContain(
    traitName.toLowerCase().replace(/[^a-z]/g, '')
  );

  // Next combat: try the column-1 nodes until one opens a fight.
  const column = await (async () => {
    const snap = await gameSnapshot(page);
    return snap.clickables.filter((c) => c.scene === 'MapScene' && /^1-/.test(c.parentName));
  })();
  expect(column.length).toBeGreaterThan(0);
  let inCombat = false;
  for (const node of column) {
    await clickWhere(page, `node ${node.parentName}`, (c) => c.scene === 'MapScene' && c.parentName === node.parentName);
    await page.waitForTimeout(700);
    if ((await gameSnapshot(page)).scenes.includes('CombatScene')) {
      inCombat = true;
      break;
    }
  }
  expect(inCombat, 'a column-1 node should open a combat').toBe(true);

  const combatTraits = await page.evaluate(
    () => (window as any).__psGame.scene.getScene('CombatScene').player.traits as string[]
  );
  expect(combatTraits).toContain(picked);
});
