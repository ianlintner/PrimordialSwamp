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

/**
 * Read the persisted save, waiting until a current run has been committed.
 * Node commits and vitals are written around scene transitions, so callers
 * that assert on currentRun must not race the write.
 */
async function savedRun(page: Page): Promise<any> {
  let save: any = null;
  await expect
    .poll(
      async () => {
        save = await page.evaluate(() => {
          const raw = localStorage.getItem('primordial_swamp_save_v1');
          return raw ? JSON.parse(raw) : null;
        });
        return Boolean(save?.currentRun);
      },
      { timeout: 15_000, message: 'a current run should be persisted in localStorage' }
    )
    .toBe(true);
  return save;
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

/** Rest sites need a choice; these traversal tests take the free rest. */
async function resolveRest(page: Page): Promise<void> {
  // A node click starts RestScene on the next Phaser frame, so one immediate
  // snapshot can miss it. Poll and take the free rest whenever it appears.
  await expect
    .poll(
      async () => {
        const scenes = (await gameSnapshot(page)).scenes;
        if (!scenes.includes('RestScene')) return true;
        await clickWhere(page, 'REST', (c) => c.scene === 'RestScene' && c.name === 'rest_rest');
        await waitForScene(page, 'MapScene', 20_000);
        return true;
      },
      { timeout: 20_000, message: 'a rest site should resolve back to MapScene' }
    )
    .toBe(true);
}

/** Clear one node through real canvas clicks (only enemy HP is shortened). */
async function clearOneNode(page: Page, column: number): Promise<void> {
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(400);

  await clickWhere(page, `available node in column ${column}`, (candidate) =>
    candidate.scene === 'MapScene' && candidate.parentName.startsWith(`${column}-`)
  );
  await page.waitForTimeout(500);
  await resolveRest(page);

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

/**
 * Walk available map nodes until one of `types` is available, leaving the game
 * on MapScene. Node ids/types are read from the persisted map rather than the
 * canvas render order, so unseeded map generation cannot route the test into
 * the boss or strand it on a rest screen.
 */
async function findAvailableNode(page: Page, types: string[]): Promise<string> {
  for (let attempt = 0; attempt < 12; attempt++) {
    await waitForScene(page, 'MapScene');
    const run = await savedRun(page);
    const available: any[] = (run.currentRun.mapNodes ?? []).flat().filter(
      (node: any) => node.available && !node.visited
    );
    const match = available.find((node: any) => types.includes(node.type));
    if (match) return match.id;

    // No wanted node is reachable yet: take a non-boss node to advance the map.
    const next = available.find((node: any) => node.type !== 'boss');
    if (!next) throw new Error(`no available non-boss node before ${types.join('/')}`);
    await clickWhere(page, `node ${next.id}`, (candidate) =>
      candidate.scene === 'MapScene' && candidate.parentName === next.id
    );
    // Let Phaser start the destination scene before checking for RestScene.
    await page.waitForTimeout(500);
    // Rest nodes open RestScene and need a choice before the map returns.
    await resolveRest(page);
    await waitForScene(page, 'MapScene', 20_000);
  }
  throw new Error(`no ${types.join('/')} node found on the remaining map`);
}

/** Click nodes in later columns until a non-boss combat encounter opens. */
async function enterCombat(page: Page): Promise<void> {
  const nodeId = await findAvailableNode(page, ['combat', 'elite']);
  await clickWhere(page, `combat node ${nodeId}`, (candidate) =>
    candidate.scene === 'MapScene' && candidate.parentName === nodeId
  );
  await waitForScene(page, 'CombatScene', 20_000);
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

test('resume: committed boss visit awards exactly one victory after Continue', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await startSeededRun(page);
  const seeded = await savedRun(page);
  expect(seeded?.currentRun).toBeTruthy();

  // Local fixture: rewrite a seeded save into the finished-map shape, marking
  // every column committed including the boss. This is a synthetic fixture,
  // not a fought boss; it exercises the real load -> MapScene -> goToVictory
  // path and asserts the resulting progress is recorded exactly once.
  await page.evaluate(() => {
    const key = 'primordial_swamp_save_v1';
    const save = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!save?.currentRun) throw new Error('no saved run to fixture');
    save.currentRun.mapNodes = Array.from({ length: 5 }, (_, column) => [
      {
        id: `${column}-0`, type: column === 4 ? 'boss' : 'combat',
        visited: true, available: false, connections: column < 4 ? [`${column + 1}-0`] : []
      }
    ]);
    save.currentRun.nodesVisited = ['0-0', '1-0', '2-0', '3-0', '4-0'];
    save.currentRun.depth = 5;
    save.currentRun.currentNodeId = '4-0';
    save.metaProgress.statistics.deepestDepth = 5;
    localStorage.setItem(key, JSON.stringify(save));
  });

  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'CONTINUE RUN', (candidate) =>
    candidate.scene === 'MenuScene' && candidate.label === 'CONTINUE RUN'
  );
  await waitForScene(page, 'VictoryScene', 20_000);
  await page.waitForTimeout(900);

  const after = await page.evaluate(() => {
    const raw = localStorage.getItem('primordial_swamp_save_v1');
    const save = raw ? JSON.parse(raw) : null;
    return {
      victories: save?.metaProgress?.victories,
      unlocked: save?.metaProgress?.unlockedDinosaurs ?? [],
      run: save?.currentRun
    };
  });
  expect(after.victories).toBe(1);
  expect(after.run).toBeNull();
  expect(after.unlocked).toContain('spinosaurus');
  expect(after.unlocked).toContain('tyrannosaurus');
  expect(after.unlocked).not.toContain('therizinosaurus');

  const unexpectedErrors = pageErrors.filter(
    (error) => !error.includes('Unable to decode audio data')
  );
  expect(unexpectedErrors, `page errors: ${unexpectedErrors.join(' | ')}`).toEqual([]);
});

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

    // The enemy's defend choice is a seeded roll: a defending enemy deals no
    // damage, so this test used to survive ~20% of runs. Use the scene's
    // one-shot seam so the enemy always attacks after the real click below;
    // damage is still computed and floored by the game itself.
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

  // A real TRY AGAIN click must offer a fresh character, not restart the dead run.
  await clickWhere(page, 'TRY AGAIN', (candidate) =>
    candidate.scene === 'GameOverScene' && candidate.label.includes('TRY AGAIN')
  );
  await waitForScene(page, 'CharacterSelectScene', 20_000);

  const unexpectedErrors = pageErrors.filter(
    (error) => !error.includes('Unable to decode audio data')
  );
  expect(unexpectedErrors, `page errors: ${unexpectedErrors.join(' | ')}`).toEqual([]);
});

/** Clear non-combat nodes until a combat/elite/boss node is available. */
async function findNextCombatNode(page: Page): Promise<string> {
  return findAvailableNode(page, ['combat', 'elite', 'boss']);
}

test('a fight starts from the run HP/stamina instead of full dinosaur stats', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await startSeededRun(page);
  // Column 0 is always a combat node. Starting there keeps the first fight
  // deterministic even when later columns roll no reachable non-boss fight.
  await clickWhere(page, 'first combat node 0-0', (candidate) =>
    candidate.scene === 'MapScene' && candidate.parentName === '0-0'
  );
  await waitForScene(page, 'CombatScene', 20_000);

  // Win the first fight with a deliberately wounded player; the run save must
  // keep those vitals rather than restoring the dinosaur's base stats.
  const wounded = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    if (!scene?.scene?.isActive()) throw new Error('CombatScene is not active');
    const hp = Math.max(1, Math.floor(scene.player.maxHp / 3));
    const stamina = Math.max(1, Math.floor(scene.player.maxStamina / 3));
    scene.player.hp = hp;
    scene.player.stamina = stamina;
    scene.enemy.hp = 1;
    scene.updateCombatUI();
    return { hp, stamina, maxHp: scene.player.maxHp };
  });
  expect(wounded.hp).toBeLessThan(wounded.maxHp);

  await clickWhere(page, 'ATTACK', (candidate) =>
    candidate.scene === 'CombatScene' && candidate.parentName === 'btn_attack'
  );
  await finishCombat(page);

  const afterFirstFight = await savedRun(page);
  expect(afterFirstFight.currentRun.health).toBe(wounded.hp);
  // The ATTACK click spends stamina, so only HP is expected to be unchanged.
  expect(afterFirstFight.currentRun.stamina).toBeLessThan(wounded.stamina);
  expect(afterFirstFight.currentRun.stamina).toBeGreaterThan(0);

  const nextCombatId = await findNextCombatNode(page);

  // Set a distinct, known value on the persisted run and re-enter through the
  // real CONTINUE RUN path, so the next combat cannot pass on stale full stats.
  const carriedHp = Math.max(1, Math.floor(wounded.maxHp / 4));
  const carriedStamina = 7;
  await page.evaluate(({ hp, stamina }) => {
    const key = 'primordial_swamp_save_v1';
    const save = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!save?.currentRun) throw new Error('no saved run to update');
    save.currentRun.health = hp;
    save.currentRun.stamina = stamina;
    localStorage.setItem(key, JSON.stringify(save));
  }, { hp: carriedHp, stamina: carriedStamina });

  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'CONTINUE RUN', (candidate) =>
    candidate.scene === 'MenuScene' && candidate.label === 'CONTINUE RUN'
  );
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(700);

  await clickWhere(page, `next combat node ${nextCombatId}`, (candidate) =>
    candidate.scene === 'MapScene' && candidate.parentName === nextCombatId
  );
  await waitForScene(page, 'CombatScene', 20_000);

  const carried = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return {
      hp: scene.player.hp,
      maxHp: scene.player.maxHp,
      stamina: scene.player.stamina,
      maxStamina: scene.player.maxStamina
    };
  });
  expect(carried.hp).toBe(carriedHp);
  expect(carried.stamina).toBe(carriedStamina);
  expect(carried.hp).toBeLessThan(carried.maxHp);
  expect(carried.stamina).toBeLessThan(carried.maxStamina);

  const unexpectedErrors = pageErrors.filter(
    (error) => !error.includes('Unable to decode audio data')
  );
  expect(unexpectedErrors, `page errors: ${unexpectedErrors.join(' | ')}`).toEqual([]);
});
