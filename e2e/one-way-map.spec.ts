import { expect, test, type Page } from '@playwright/test';
import { clickWhere, dismissHowTo, waitForScene } from './helpers';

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

async function reachMap(page: Page, seed: string): Promise<void> {
  await page.goto(`/?seed=${seed}`);
  await waitForScene(page, 'MenuScene');
  await page.evaluate(() => sessionStorage.setItem('ps-portrait-continue-dismissed', '1'));
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(700);
  await page.locator('[data-action="start"]').tap();
  await waitForScene(page, 'CharacterSelectScene');
  await pickSpeciesAndStart(page);
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(600);
}

/**
 * Tap a species and wait until START RUN is actually enabled before tapping
 * it: a tap that lands mid-panel-rebuild is dropped and leaves START disabled.
 */
async function pickSpeciesAndStart(page: Page): Promise<void> {
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  const start = panel.locator('[data-action="start"]');
  const species = panel.locator('[data-action^="species_"]');
  await expect
    .poll(async () => species.count(), { timeout: 10_000, message: 'species buttons are listed' })
    .toBeGreaterThan(0);
  // A tap that lands while the panel is being rebuilt is dropped, so keep
  // tapping until the species is really selected (START RUN unlocks).
  for (let attempt = 0; attempt < 4 && !(await start.isEnabled()); attempt++) {
    await species.first().tap();
    await page.waitForTimeout(400);
  }
  await expect(start, 'START RUN unlocks after a species pick').toBeEnabled({ timeout: 10_000 });
  await start.tap();
}

/** Make the given map stops fossils so a tap commits synchronously. */
async function makeFossils(page: Page, ids: string[]): Promise<void> {
  await page.evaluate((wanted) => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    for (const column of (scene.nodes as any[][]) ?? []) {
      for (const node of column ?? []) {
        if (wanted.includes(node.id)) node.type = 'resource';
      }
    }
  }, ids);
}

async function litIds(page: Page, column: number): Promise<string[]> {
  return page.evaluate((col) => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    return ((scene.nodes as any[][])[col] ?? [])
      .filter((n: any) => n.available && !n.visited)
      .map((n: any) => n.id as string);
  }, column);
}

async function takeStop(page: Page, id: string): Promise<void> {
  await page.locator(`[data-action="node_${id}"]`).tap();
  await page.waitForTimeout(700);
  await waitForScene(page, 'MapScene');
}

/** The depth the HUD shows. `currentColumn` counts from 0. */
async function hudDepth(page: Page): Promise<number> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    return scene.currentColumn + 1;
  });
}

/** Every stop that can never be entered again is drawn far darker than the ones ahead. */
async function expectClosedStopsDark(page: Page): Promise<void> {
  const looks = await page.evaluate(() => {
    const nodes = (window as any).__psGame.scene.getScene('MapScene').nodes as any[][];
    const frontier = nodes.findIndex((column) => column.some((n) => n.available && !n.visited));
    const shown = (stops: any[]) => stops.filter((n) => !n.visited && !n.available).map((n) => n.visual.alpha as number);
    return { closed: shown(nodes.slice(0, frontier + 1).flat()), ahead: shown(nodes.slice(frontier + 1).flat()) };
  });
  expect(looks.closed.length, 'some stops are closed').toBeGreaterThan(0);
  expect(looks.ahead.length, 'some stops are still ahead').toBeGreaterThan(0);
  expect(2 * Math.max(...looks.closed), 'closed stops are far darker than the ones ahead').toBeLessThan(Math.min(...looks.ahead));
}

async function backToMenu(page: Page): Promise<void> {
  await clickWhere(page, 'BACK TO MENU', (candidate) =>
    candidate.scene === 'MapScene' && candidate.label.includes('BACK TO MENU')
  );
  await waitForScene(page, 'MenuScene', 20_000);
  await page.waitForTimeout(700);
}

test('a taken column goes dark for good and depth never decreases [phone]', async ({ page }) => {
  await reachMap(page, SEED);

  // Column 0 always holds the first stop; make it a fossil so the visit is a
  // synchronous, non-deferred commit that unlocks column 1 at once.
  await makeFossils(page, ['0-0']);
  const firstButtons = page.locator('[data-testid="ps-portrait-panel"] button[data-action^="node_"]');
  await expect(firstButtons.first()).toBeVisible({ timeout: 10_000 });
  await takeStop(page, '0-0');

  const offered = await litIds(page, 1);
  expect(offered.length, 'column 1 offers its stops').toBeGreaterThan(0);
  await expect.poll(async () => firstButtons.count(), { timeout: 10_000 }).toBe(offered.length);

  await makeFossils(page, offered);
  await takeStop(page, offered[0]);

  // The sibling stops in the taken column leave the portrait list ...
  const labels = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="ps-portrait-panel"] button[data-action^="node_"]')]
      .map((el) => (el as HTMLElement).dataset.action ?? '')
  );
  for (const id of offered) {
    expect(labels, `${id} is gone once column 1 is taken`).not.toContain(`node_${id}`);
  }
  // ... and stay dark in the map model, with depth moving only forward.
  const state = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const nodes = scene.nodes as any[][];
    const save = JSON.parse(localStorage.getItem('primordial_swamp_save_v1') ?? 'null');
    return {
      depth: scene.currentColumn + 1,
      savedDepth: save?.currentRun?.depth,
      columnOne: (nodes[1] ?? []).map((n: any) => ({ id: n.id as string, available: n.available, visited: n.visited }))
    };
  });
  expect(state.depth, 'depth is 2 after taking a column-1 stop').toBe(2);
  expect(state.savedDepth, 'the committed depth is persisted').toBe(2);
  for (const stop of state.columnOne) {
    if (stop.id !== offered[0]) {
      expect(stop.available, `${stop.id} stays dark once ${offered[0]} is taken`).toBe(false);
    }
  }

  await expectClosedStopsDark(page);

  // A stale activation (a retained handler or an old keyboard index) of the
  // sibling is refused by the shared gate, and depth does not move.
  const refused = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const before = scene.currentColumn;
    for (const stop of ((scene.nodes as any[][])[1] ?? [])) {
      if (stop.available || stop.visited) continue;
      scene.selectNode(stop);
    }
    return { before, after: scene.currentColumn };
  });
  expect(refused.after, 'a passed stop does not move depth').toBe(refused.before);

  // Reload: the closed column stays closed and depth never steps back.
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(600);
  // The portrait panel's menu binding offers START only; the saved run is
  // resumed through the canvas CONTINUE RUN button, which a real tap reaches.
  await clickWhere(page, 'CONTINUE RUN', (candidate) =>
    candidate.scene === 'MenuScene' && candidate.label.includes('CONTINUE RUN')
  );
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(600);
  const resumed = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const nodes = scene.nodes as any[][];
    return {
      depth: scene.currentColumn + 1,
      savedDepth: JSON.parse(localStorage.getItem('primordial_swamp_save_v1') ?? 'null')?.currentRun?.depth,
      alreadyVisited: (nodes[1] ?? []).filter((n: any) => n.visited).map((n: any) => n.id as string),
      litBehind: [] as string[]
    };
  });
  expect(resumed.depth, 'depth never steps back after a reload').toBe(2);
  expect(resumed.savedDepth).toBe(2);
  expect(resumed.alreadyVisited).toEqual([offered[0]]);
  await expectClosedStopsDark(page);
});

test('the unchosen stops leave the portrait list after a pick [phone]', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await reachMap(page, `${SEED}-portrait`);

  await makeFossils(page, ['0-0']);
  await takeStop(page, '0-0');

  const offered = await litIds(page, 1);
  expect(offered.length, 'column 1 offers both of its stops').toBeGreaterThanOrEqual(2);
  const buttons = page.locator('[data-testid="ps-portrait-panel"] button[data-action^="node_"]');
  await expect.poll(async () => buttons.count(), { timeout: 10_000 }).toBe(offered.length);

  await makeFossils(page, offered);
  await takeStop(page, offered[0]);

  const labels = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="ps-portrait-panel"] button[data-action^="node_"]')]
      .map((el) => (el as HTMLElement).dataset.action ?? '')
  );
  for (const id of offered) {
    expect(labels, `${id} left the portrait list once column 1 was taken`).not.toContain(`node_${id}`);
  }
  expect(await hudDepth(page), 'taking a column-1 stop reaches depth 2').toBe(2);
});

test('a second run in the same page can enter its first stop [phone]', async ({ page }) => {
  await reachMap(page, `${SEED}-second`);

  // Push the reused scene to depth 2 the way a real run would: a fossil first
  // stop, then a column-1 stop.
  await makeFossils(page, ['0-0']);
  await takeStop(page, '0-0');
  const offered = await litIds(page, 1);
  expect(offered.length, 'column 1 has a lit stop').toBeGreaterThan(0);
  await makeFossils(page, offered);
  await takeStop(page, offered[0]);

  // Back to the menu through the real button, then a fresh run without a page
  // reload: Phaser hands back the same MapScene instance.
  await backToMenu(page);
  await page.locator('[data-action="start"]').tap();
  await waitForScene(page, 'CharacterSelectScene');
  await pickSpeciesAndStart(page);
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene', 20_000);
  await page.waitForTimeout(600);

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

  await makeFossils(page, ['0-0']);
  await takeStop(page, '0-0');
  await expect
    .poll(async () => page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('MapScene');
      return {
        visited: scene.nodes?.[0]?.[0]?.visited === true,
        // The HUD's one-based depth: taking the run's first (column 0) stop
        // leaves the frontier at column 0, shown as Depth 1/5.
        depth: scene.currentColumn + 1
      };
    }), { timeout: 15_000, message: 'the second run can take its first stop' })
    .toEqual({ visited: true, depth: 1 });
});
