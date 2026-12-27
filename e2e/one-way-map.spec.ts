import { expect, test, type Page } from '@playwright/test';
import { clickWhere, dismissHowTo, gameSnapshot, waitForScene } from './helpers';

/**
 * Card PS "decide whether stops you walked past can still be entered".
 *
 * The rule: once a stop is taken, the other stops in that column and every
 * earlier column go dark and cannot be selected by mouse, touch or keyboard;
 * in portrait they leave the list. Depth never goes down. These are the
 * cases unit tests cannot reach: they need Phaser's real scene lifecycle
 * across runs, scenes and reloads.
 */
const SEED = 'ps-one-way-stops';

async function pickSpeciesAndStart(page: Page): Promise<void> {
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);
  await clickWhere(page, 'a dinosaur card', (candidate) =>
    candidate.scene === 'CharacterSelectScene' && /^panel:card-/.test(candidate.name)
  );
  await clickWhere(page, 'START RUN', (candidate) =>
    candidate.scene === 'CharacterSelectScene' && /START RUN/.test(candidate.label)
  );
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(600);
}

test('a taken column goes dark for good and depth never decreases', async ({ page }) => {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'START NEW RUN', (candidate) =>
    candidate.scene === 'MenuScene' && candidate.label.includes('START NEW RUN')
  );
  await pickSpeciesAndStart(page);

  // Column 0 always holds the first stop; make it a fossil so the visit is a
  // synchronous, non-deferred commit that unlocks column 1 at once.
  const firstId = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const node = scene.nodes?.[0]?.[0];
    if (!node) return null;
    node.type = 'resource';
    return node.id as string;
  });
  expect(firstId, 'first stop exists').toBe('0-0');
  await clickWhere(page, 'first stop', (c) => c.scene === 'MapScene' && c.parentName === firstId);
  await page.waitForTimeout(700);

  const afterFirst = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const nodes = scene.nodes as any[][];
    return {
      depth: scene.currentColumn,
      taken: { available: nodes[0][0].available, visited: nodes[0][0].visited },
      lit: (nodes[1] ?? []).filter((n: any) => n.available && !n.visited).map((n: any) => n.id as string)
    };
  });
  expect(afterFirst.taken.visited).toBe(true);
  expect(afterFirst.taken.available).toBe(false);
  expect(afterFirst.lit.length, 'column 1 offers its stops').toBeGreaterThan(0);
  expect(afterFirst.depth).toBe(1);

  // Take one of column 1's stops (fossil, so it commits immediately).
  const columnOne = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const lit = ((scene.nodes as any[][])[1] ?? []).filter((n: any) => n.available && !n.visited);
    lit.forEach((n: any) => { n.type = 'resource'; });
    return lit.map((n: any) => n.id as string);
  });
  expect(columnOne.length).toBeGreaterThan(0);
  await clickWhere(page, 'column 1 stop', (c) =>
    c.scene === 'MapScene' && c.parentName === columnOne[0]
  );
  await page.waitForTimeout(700);

  const afterSecond = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const nodes = scene.nodes as any[][];
    return {
      depth: scene.currentColumn,
      savedDepth: JSON.parse(localStorage.getItem('primordial_swamp_save_v1') ?? 'null')
        ?.currentRun?.depth,
      columnOne: (nodes[1] ?? []).map((n: any) => ({ id: n.id as string, available: n.available, visited: n.visited }))
    };
  });
  expect(afterSecond.depth, 'depth only moves forward').toBeGreaterThanOrEqual(afterFirst.depth);
  expect(afterSecond.savedDepth, 'the committed depth is persisted').toBe(2);
  for (const stop of afterSecond.columnOne) {
    if (stop.id !== columnOne[0]) {
      expect(stop.available, `${stop.id} stays dark once ${columnOne[0]} is taken`).toBe(false);
    }
  }

  // A stale activation (keyboard index or retained portrait callback) of the
  // sibling is refused by the shared gate, and depth does not move.
  const refused = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const before = scene.currentColumn;
    for (const stop of (scene.nodes as any[][])[1] ?? []) {
      if (stop.available || stop.visited) continue;
      scene.selectNode(stop);
    }
    return { before, after: scene.currentColumn };
  });
  expect(refused.after).toBe(refused.before);
  expect(refused.after).toBe(2);
});

test('the unchosen stops leave the portrait list after a pick [phone]', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/?seed=${SEED}-portrait`);
  await waitForScene(page, 'MenuScene');
  await page.evaluate(() => sessionStorage.setItem('ps-portrait-continue-dismissed', '1'));
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(600);

  await page.locator('[data-action="start"]').tap();
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(500);
  await page.locator('[data-action^="species_"]').first().tap();
  await page.locator('[data-action="start"]').tap();
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(600);

  // Make the lit column-0 stop a fossil so the first tap commits at once and
  // column 1 lights up with its two stops.
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const node = (scene.nodes as any[][])[0]?.[0];
    if (node) node.type = 'resource';
  });
  await page.locator('[data-action="node_0-0"]').tap();
  await page.waitForTimeout(700);
  await waitForScene(page, 'MapScene');

  const offered = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const lit = ((scene.nodes as any[][])[1] ?? []).filter((n: any) => n.available && !n.visited);
    lit.forEach((n: any) => { n.type = 'resource'; });
    return lit.map((n: any) => n.id as string);
  });
  expect(offered.length, 'column 1 offers both of its stops').toBeGreaterThanOrEqual(2);
  const buttons = page.locator('[data-testid="ps-portrait-panel"] button[data-action^="node_"]');
  await expect.poll(async () => buttons.count(), { timeout: 10_000 }).toBe(offered.length);

  await page.locator(`[data-action="node_${offered[0]}"]`).tap();
  await page.waitForTimeout(700);
  await waitForScene(page, 'MapScene');

  const labels = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="ps-portrait-panel"] button[data-action^="node_"]')]
      .map((el) => (el as HTMLElement).dataset.action ?? '')
  );
  for (const id of offered) {
    expect(labels, `${id} left the portrait list once column 1 was taken`).not.toContain(`node_${id}`);
  }
  const closed = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    return {
      depth: scene.currentColumn,
      sibling: ((scene.nodes as any[][])[1] ?? []).find((n: any) => n.id !== undefined && n.id !== null)
    };
  });
  expect(closed.depth).toBe(2);
});

test('a second run in the same page can enter its first stop', async ({ page }) => {
  await page.goto(`/?seed=${SEED}-second`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'START NEW RUN', (candidate) =>
    candidate.scene === 'MenuScene' && candidate.label.includes('START NEW RUN')
  );
  await pickSpeciesAndStart(page);

  // Push the reused scene to depth 2+ the way a real second column would:
  // take the first fossil stop, then a column-1 stop.
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const node = (scene.nodes as any[][])[0]?.[0];
    if (node) node.type = 'resource';
  });
  await clickWhere(page, 'first stop', (c) => c.scene === 'MapScene' && c.parentName === '0-0');
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const lit = ((scene.nodes as any[][])[1] ?? []).filter((n: any) => n.available && !n.visited);
    lit.forEach((n: any) => { n.type = 'resource'; });
  });
  const nextId = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    return ((scene.nodes as any[][])[1] ?? []).find((n: any) => n.available && !n.visited)?.id ?? null;
  });
  expect(nextId, 'column 1 has a lit stop').toBeTruthy();
  await clickWhere(page, 'column 1 stop', (c) =>
    c.scene === 'MapScene' && c.parentName === nextId
  );
  await page.waitForTimeout(700);

  // Back to the menu through the real button, then a fresh run without a
  // page reload: Phaser hands back the same MapScene instance.
  await clickWhere(page, 'BACK TO MENU', (c) =>
    c.scene === 'MapScene' && c.label.includes('BACK TO MENU')
  );
  await waitForScene(page, 'MenuScene', 20_000);
  await page.waitForTimeout(800);
  await clickWhere(page, 'START NEW RUN', (candidate) =>
    candidate.scene === 'MenuScene' && candidate.label.includes('START NEW RUN')
  );
  await pickSpeciesAndStart(page);

  const fresh = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    return {
      depth: scene.currentColumn,
      lit: ((scene.nodes as any[][])[0] ?? [])
        .filter((n: any) => n.available && !n.visited)
        .map((n: any) => n.id as string)
    };
  });
  expect(fresh.depth, 'a new run starts at its first column').toBe(0);
  expect(fresh.lit, 'the first stop is lit').toContain('0-0');

  const before = (await gameSnapshot(page)).scenes;
  expect(before).toContain('MapScene');
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const node = (scene.nodes as any[][])[0]?.[0];
    if (node) node.type = 'resource';
  });
  await clickWhere(page, 'first stop of the second run', (c) =>
    c.scene === 'MapScene' && c.parentName === '0-0'
  );
  await expect
    .poll(async () => page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('MapScene');
      return { visited: scene.nodes?.[0]?.[0]?.visited === true, depth: scene.currentColumn };
    }), { timeout: 15_000, message: 'the second run can take its first stop' })
    .toEqual({ visited: true, depth: 1 });
});
