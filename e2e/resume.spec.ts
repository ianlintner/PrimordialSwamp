import { expect, test, type Page } from '@playwright/test';
import { capture, clickWhere, dismissHowTo, gameSnapshot, waitForScene } from './helpers';

const SEED = 'ps-play-4-resume';

interface MapHud {
  depth: string;
  hp: string;
  fossils: string;
}

/** Read the visible MapScene HUD, not just the persisted save. */
async function mapHud(page: Page): Promise<MapHud> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const texts: Record<string, string> = {};
    const collect = (objects: any[]): void => {
      for (const obj of objects) {
        if (typeof obj?.name === 'string' && obj.name && typeof obj.text === 'string') {
          texts[obj.name] = obj.text;
        }
        if (Array.isArray(obj?.list)) collect(obj.list);
      }
    };
    collect(scene?.children?.list ?? []);
    return {
      depth: texts.depthText ?? '',
      hp: texts.hpText ?? '',
      fossils: texts.fossilText ?? ''
    };
  });
}

async function savedRun(page: Page): Promise<any> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('primordial_swamp_save_v1');
    return raw ? JSON.parse(raw) : null;
  });
}

async function startSeededRun(page: Page): Promise<void> {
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
  await page.waitForTimeout(700);
}

/** Clear one node through real canvas clicks (only enemy HP is shortened). */
async function clearOneNode(page: Page, column: number): Promise<void> {
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(400);

  await clickWhere(page, `available node in column ${column}`, (candidate) =>
    candidate.scene === 'MapScene' && candidate.parentName.startsWith(`${column}-`)
  );
  await page.waitForTimeout(500);

  const scenes = (await gameSnapshot(page)).scenes;
  if (!scenes.includes('CombatScene')) return;

  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    if (!scene?.scene?.isActive()) throw new Error('CombatScene is not active');
    scene.enemy.hp = 1;
    scene.updateCombatUI();
  });
  await clickWhere(page, 'ATTACK', (candidate) =>
    candidate.scene === 'CombatScene' && candidate.parentName === 'btn_attack'
  );

  await finishCombat(page);
}

/** Click nodes in later columns until a combat encounter opens. */
async function enterCombat(page: Page): Promise<void> {
  // Map node types use unseeded Math.random; the column-4 boss is always a fight.
  for (const column of [1, 2, 3, 4]) {
    await waitForScene(page, 'MapScene');
    await page.waitForTimeout(400);
    await clickWhere(page, `available node in column ${column}`, (candidate) =>
      candidate.scene === 'MapScene' && candidate.parentName.startsWith(`${column}-`)
    );
    await page.waitForTimeout(500);
    if ((await gameSnapshot(page)).scenes.includes('CombatScene')) return;
  }
  throw new Error('could not reach a combat encounter');
}

async function finishCombat(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const scenes = (await gameSnapshot(page)).scenes;
      return scenes.includes('RewardsScene') || scenes.includes('VictoryScene');
    }, { timeout: 15_000, message: 'combat should resolve to RewardsScene or VictoryScene' })
    .toBe(true);

  if ((await gameSnapshot(page)).scenes.includes('RewardsScene')) {
    await page.waitForTimeout(700);
    await clickWhere(page, 'CONTINUE EXPEDITION', (candidate) =>
      candidate.scene === 'RewardsScene' && candidate.label.includes('CONTINUE EXPEDITION')
    );
  }
}

test('resume: reload shows CONTINUE RUN and the saved map, depth and HP', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await startSeededRun(page);
  await clearOneNode(page, 0);
  await clearOneNode(page, 1);

  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(600);
  const before = await mapHud(page);
  const saved = await savedRun(page);
  expect(saved?.currentRun?.nodesVisited?.length).toBeGreaterThanOrEqual(2);
  expect(saved?.currentRun?.depth).toBeGreaterThanOrEqual(2);
  expect(before.depth).toBe(`Depth ${saved.currentRun.depth}/5`);
  expect(Number(before.hp.split('/')[0])).toBe(saved.currentRun.health);

  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);

  const labels = (await gameSnapshot(page)).clickables
    .filter((candidate) => candidate.scene === 'MenuScene')
    .map((candidate) => candidate.label);
  expect(labels).toContain('CONTINUE RUN');

  await clickWhere(page, 'CONTINUE RUN', (candidate) =>
    candidate.scene === 'MenuScene' && candidate.label === 'CONTINUE RUN'
  );
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(700);

  const after = await mapHud(page);
  expect(after.depth).toBe(before.depth);
  expect(after.hp).toBe(before.hp);
  expect(after.fossils).toBe(before.fossils);

  const unexpectedErrors = pageErrors.filter(
    (error) => !error.includes('Unable to decode audio data')
  );
  expect(unexpectedErrors, `page errors: ${unexpectedErrors.join(' | ')}`).toEqual([]);
});

test('reload mid-combat replays the fight instead of skipping it', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await startSeededRun(page);
  await clearOneNode(page, 0);
  await enterCombat(page);

  const mid = await savedRun(page);
  const visitedBefore = mid.currentRun.nodesVisited.length;
  const combatNodeIds = mid.currentRun.mapNodes
    .flat()
    .filter((node: any) => node.available && !node.visited)
    .map((node: any) => node.id);
  expect(combatNodeIds.length).toBeGreaterThan(0);

  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'CONTINUE RUN', (candidate) =>
    candidate.scene === 'MenuScene' && candidate.label === 'CONTINUE RUN'
  );
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(700);

  // The unfinished fight was not consumed: still unvisited and still playable.
  const after = await savedRun(page);
  expect(after.currentRun.nodesVisited.length).toBe(visitedBefore);
  const stillPlayable = after.currentRun.mapNodes
    .flat()
    .filter((node: any) => node.available && !node.visited)
    .map((node: any) => node.id);
  expect(stillPlayable).toEqual(combatNodeIds);

  const unexpectedErrors = pageErrors.filter(
    (error) => !error.includes('Unable to decode audio data')
  );
  expect(unexpectedErrors, `page errors: ${unexpectedErrors.join(' | ')}`).toEqual([]);
});

test('game over reports real depth and combats won after play', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await startSeededRun(page);
  await clearOneNode(page, 0);

  // Find a second combat: shorten player HP so one real DEFEND click ends the run.
  await enterCombat(page);
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    if (!scene?.scene?.isActive()) throw new Error('CombatScene is not active');
    scene.player.hp = 1;

    // The enemy's defend choice is an unseeded Math.random() roll: a defending
    // enemy deals no damage, so this test used to survive ~20% of runs. Use the
    // scene's one-shot seam so the enemy always attacks after the real click
    // below; damage is still computed and floored by the game itself.
    scene.forceNextEnemyAttack = true;
    scene.updateCombatUI();
  });
  await clickWhere(page, 'DEFEND', (candidate) =>
    candidate.scene === 'CombatScene' && candidate.parentName === 'btn_defend'
  );

  await waitForScene(page, 'GameOverScene', 20_000);
  await page.waitForTimeout(1100); // camera fade-in

  const text = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('GameOverScene');
    return (scene?.children?.list ?? [])
      .filter((obj: any) => typeof obj.text === 'string')
      .map((obj: any) => obj.text)
      .join(' | ');
  });
  expect(text).toContain('EXPEDITION FAILED');
  expect(text).toContain('Depth Reached');
  expect(text).toMatch(/Level [1-5]/);
  expect(text).toContain('Combats Won');
  expect(text).not.toContain('Level 0');
  expect(text).toMatch(/Combats Won \| [1-9]/);

  const capturePath = await capture(page, 'ps-play-gameover-stats-1280.png');
  console.log(`capture=${capturePath}`);

  const unexpectedErrors = pageErrors.filter(
    (error) => !error.includes('Unable to decode audio data')
  );
  expect(unexpectedErrors, `page errors: ${unexpectedErrors.join(' | ')}`).toEqual([]);
});
