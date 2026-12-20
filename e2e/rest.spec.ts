import { expect, test, type Page } from '@playwright/test';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { capture, clickWhere, dismissHowTo, gameSnapshot, waitForScene } from './helpers';

const SEED = 'ps-fun-4-rest';
const SAVE_KEY = 'primordial_swamp_save_v1';
const ARTIFACT_DIR =
  process.env.PS_ARTIFACT_DIR || join(homedir(), 'lab/artifacts/primordial-swamp/ps-fun-4');

async function savedRun(page: Page): Promise<any> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, SAVE_KEY);
}

async function startRun(page: Page): Promise<void> {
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
}

/** Give the run a known fossil balance, then (re)enter through CONTINUE RUN. */
async function resumeWithFossils(page: Page, fossils: number): Promise<void> {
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
  await page.waitForTimeout(800);
  await clickWhere(page, 'CONTINUE RUN', (c) => c.scene === 'MenuScene' && c.label === 'CONTINUE RUN');
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(700);
}

/** Node types are not seeded; force column 0's first node to a rest site. */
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

async function mapMaxStamina(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as any).__psGame.scene.getScene('MapScene').playerMaxStamina as number
  );
}

async function restOptions(page: Page): Promise<string[]> {
  return (await gameSnapshot(page)).clickables
    .filter((c) => c.scene === 'RestScene' && c.name.startsWith('rest_'))
    .map((c) => c.name);
}

test('rest site TRAIN spends 15 fossils, raises max stamina by 10 and survives reload', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await startRun(page);
  await resumeWithFossils(page, 40);
  const nodeId = await makeFirstNodeRest(page);
  const maxStaminaBefore = await mapMaxStamina(page);

  await clickWhere(page, `rest node ${nodeId}`, (c) => c.scene === 'MapScene' && c.parentName === nodeId);
  await waitForScene(page, 'RestScene');
  await page.waitForTimeout(500);

  expect(await restOptions(page)).toEqual(
    expect.arrayContaining(['rest_rest', 'rest_train', 'rest_study'])
  );
  const hud = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('RestScene');
    return scene.children.list.find((o: any) => o.name === 'restFossilBalance')?.text ?? '';
  });
  expect(hud).toContain('40');

  mkdirSync(ARTIFACT_DIR, { recursive: true });
  await page.screenshot({ path: join(ARTIFACT_DIR, 'ps-fun-rest-1280.png') });
  await capture(page, 'ps-fun-rest-1280.png');

  await clickWhere(page, 'TRAIN', (c) => c.scene === 'RestScene' && c.name === 'rest_train');
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(500);

  const after = await savedRun(page);
  expect(after.currentRun.fossilsCollected).toBe(40);
  expect(after.currentRun.fossilsSpent).toBe(15);
  expect(after.currentRun.maxStaminaBonus).toBe(10);
  expect(after.currentRun.nodesVisited).toContain(nodeId);
  expect(after.currentRun.pendingRestNodeId).toBeUndefined();
  expect(await mapMaxStamina(page)).toBe(maxStaminaBefore + 10);

  // Fresh load: the bonus and the spent balance must come from the save.
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'CONTINUE RUN', (c) => c.scene === 'MenuScene' && c.label === 'CONTINUE RUN');
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(500);

  const reloaded = await savedRun(page);
  expect(reloaded.currentRun.maxStaminaBonus).toBe(10);
  expect(reloaded.currentRun.fossilsSpent).toBe(15);
  expect(await mapMaxStamina(page)).toBe(maxStaminaBefore + 10);

  const unexpectedErrors = pageErrors.filter((error) => !error.includes('Unable to decode audio data'));
  expect(unexpectedErrors, `page errors: ${unexpectedErrors.join(' | ')}`).toEqual([]);
});

test('reloading on the rest panel replays the choice; REST heals and refills stamina', async ({ page }) => {
  await startRun(page);
  await resumeWithFossils(page, 40);
  const nodeId = await makeFirstNodeRest(page);

  // Wound the saved run so the free REST heal is observable.
  await page.evaluate((key) => {
    const save = JSON.parse(localStorage.getItem(key) ?? 'null');
    save.currentRun.health = 5;
    save.currentRun.stamina = 1;
    localStorage.setItem(key, JSON.stringify(save));
  }, SAVE_KEY);
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'CONTINUE RUN', (c) => c.scene === 'MenuScene' && c.label === 'CONTINUE RUN');
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(500);
  const maxStats = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    return { maxHp: scene.playerMaxHealth, maxStamina: scene.playerMaxStamina };
  });
  await makeFirstNodeRest(page);

  await clickWhere(page, `rest node ${nodeId}`, (c) => c.scene === 'MapScene' && c.parentName === nodeId);
  await waitForScene(page, 'RestScene');
  await page.waitForTimeout(400);

  // Mid-panel reload: pending node persists, but the node is NOT committed.
  const mid = await savedRun(page);
  expect(mid.currentRun.pendingRestNodeId).toBe(nodeId);
  expect(mid.currentRun.nodesVisited).not.toContain(nodeId);

  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'CONTINUE RUN', (c) => c.scene === 'MenuScene' && c.label === 'CONTINUE RUN');
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(500);
  await makeFirstNodeRest(page);
  await clickWhere(page, `rest node ${nodeId}`, (c) => c.scene === 'MapScene' && c.parentName === nodeId);
  await waitForScene(page, 'RestScene');
  await page.waitForTimeout(400);
  expect(await restOptions(page)).toContain('rest_rest');

  await clickWhere(page, 'REST', (c) => c.scene === 'RestScene' && c.name === 'rest_rest');
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(400);

  const after = await savedRun(page);
  expect(after.currentRun.nodesVisited).toContain(nodeId);
  expect(after.currentRun.fossilsSpent).toBe(0);
  expect(after.currentRun.health).toBe(
    Math.min(maxStats.maxHp, 5 + Math.ceil(maxStats.maxHp * 0.3))
  );
  expect(after.currentRun.stamina).toBe(maxStats.maxStamina);
});

test('rest site STUDY opens a 1-of-3 seeded trait offer and commits the node', async ({ page }) => {
  await startRun(page);
  await resumeWithFossils(page, 40);
  const nodeId = await makeFirstNodeRest(page);

  await clickWhere(page, `rest node ${nodeId}`, (c) => c.scene === 'MapScene' && c.parentName === nodeId);
  await waitForScene(page, 'RestScene');
  await page.waitForTimeout(400);
  await clickWhere(page, 'STUDY', (c) => c.scene === 'RestScene' && c.name === 'rest_study');
  await page.waitForTimeout(700);

  const offers = (await gameSnapshot(page)).clickables
    .filter((c) => c.scene === 'RestScene' && c.name.startsWith('traitOffer_'))
    .map((c) => c.name.replace('traitOffer_', ''));
  expect(offers).toHaveLength(3);
  expect(new Set(offers).size).toBe(3);

  // The study view owns the y=70 heading slot: the Rest Site heading must be
  // gone so the two gold titles do not render stacked on top of each other.
  const headings = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('RestScene');
    return scene.children.list
      .filter((o: any) => o.type === 'Text' && o.y === 70)
      .map((o: any) => o.text);
  });
  expect(headings).toEqual(['🔥 STUDY FOSSILS']);

  // The purchase is committed only at CONTINUE; a reload here would reopen
  // the choice panel with the balance untouched.
  expect((await savedRun(page)).currentRun.fossilsSpent).toBe(0);
  await clickWhere(page, `trait card ${offers[0]}`, (c) =>
    c.scene === 'RestScene' && c.name === `traitOffer_${offers[0]}`
  );

  await clickWhere(page, 'CONTINUE', (c) => c.scene === 'RestScene' && c.name === 'rest_continue');
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(400);

  const after = await savedRun(page);
  expect(after.currentRun.fossilsCollected).toBe(40);
  expect(after.currentRun.fossilsSpent).toBe(20);
  expect(after.currentRun.nodesVisited).toContain(nodeId);
  expect(after.currentRun.traits).toContain(offers[0]);
});

async function restPrice(page: Page, name: string): Promise<string> {
  return page.evaluate((objectName) => {
    const scene = (window as any).__psGame.scene.getScene('RestScene');
    return scene?.children?.getByName?.(objectName)?.text ?? '';
  }, name);
}

test('rest site unaffordable options state the exact cost and current balance', async ({ page }) => {
  await startRun(page);
  await resumeWithFossils(page, 4);
  const nodeId = await makeFirstNodeRest(page);
  await clickWhere(page, `rest node ${nodeId}`, (c) => c.scene === 'MapScene' && c.parentName === nodeId);
  await waitForScene(page, 'RestScene');
  await page.waitForTimeout(400);

  expect(await restPrice(page, 'rest_train_price')).toBe('NEED 15 FOSSILS (HAVE 4)');
  expect(await restPrice(page, 'rest_study_price')).toBe('NEED 20 FOSSILS (HAVE 4)');
  expect(await restOptions(page)).toEqual(['rest_rest']);
});

test('rest STUDY CONTINUE double-tap charges fossils exactly once', async ({ page }) => {
  await startRun(page);
  await resumeWithFossils(page, 40);
  const nodeId = await makeFirstNodeRest(page);

  await clickWhere(page, `rest node ${nodeId}`, (c) => c.scene === 'MapScene' && c.parentName === nodeId);
  await waitForScene(page, 'RestScene');
  await page.waitForTimeout(400);
  await clickWhere(page, 'STUDY', (c) => c.scene === 'RestScene' && c.name === 'rest_study');
  await page.waitForTimeout(500);
  const offers = (await gameSnapshot(page)).clickables
    .filter((c) => c.scene === 'RestScene' && c.name.startsWith('traitOffer_'))
    .map((c) => c.name.replace('traitOffer_', ''));
  expect(offers).toHaveLength(3);
  await clickWhere(page, `trait card ${offers[0]}`, (c) =>
    c.scene === 'RestScene' && c.name === `traitOffer_${offers[0]}`
  );

  const continueTarget = (await gameSnapshot(page)).clickables.find(
    (c) => c.scene === 'RestScene' && c.name === 'rest_continue'
  );
  expect(continueTarget, 'CONTINUE should be clickable after choosing a trait').toBeDefined();
  const box = await page.locator('canvas').first().boundingBox();
  if (!box) throw new Error('Canvas bounding box unavailable');
  const x = box.x + (continueTarget!.x / 1280) * box.width;
  const y = box.y + (continueTarget!.y / 720) * box.height;
  // Two taps inside the fade window: the second one must be ignored.
  await page.mouse.click(x, y);
  await page.mouse.click(x, y);

  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(400);
  const after = await savedRun(page);
  expect(after.currentRun.fossilsCollected).toBe(40);
  expect(after.currentRun.fossilsSpent).toBe(20);
  expect(after.currentRun.traits).toEqual([offers[0]]);
  expect(after.currentRun.nodesVisited).toContain(nodeId);
});
