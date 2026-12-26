import { expect, test, type Page } from '@playwright/test';
import { capture, dismissHowTo, gameSnapshot, waitForScene } from './helpers';

/**
 * PS-BAR portrait map regression. Real touch only: the panel must expose the
 * live expedition state and a 44px-class button per available route, and a
 * single tap must run the same selectNode path once. Rotation must drop stale
 * callbacks and restore fresh actions on return to portrait.
 */
const SEED = 'ps-bar-portrait-map';
const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };
const DESKTOP = { width: 1280, height: 720 };

async function boot(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.evaluate(() => sessionStorage.setItem('ps-portrait-continue-dismissed', '1'));
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(600);
}

async function reachMap(page: Page): Promise<void> {
  await page.locator('[data-action="start"]').tap();
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(500);
  await page.locator('[data-action^="species_"]').first().tap();
  await page.locator('[data-action="start"]').tap();
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(500);
}

async function panelMetrics(page: Page): Promise<{
  fontSize: number; decisions: string; buttons: Array<{ id: string; label: string; width: number; height: number; overlapsCanvas: boolean; inViewport: boolean; reachable: boolean; centerX: number; centerY: number }>;
}> {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="ps-portrait-panel"]') as HTMLElement;
    const decision = panel.querySelector('[data-role="decision"]') as HTMLElement;
    const canvas = document.querySelector('canvas')!.getBoundingClientRect();
    const buttons = [...panel.querySelectorAll('button[data-action]')].map((el) => {
      const button = el as HTMLButtonElement;
      const b = button.getBoundingClientRect();
      const inViewport = b.top >= 0 && b.bottom <= window.innerHeight && b.left >= 0 && b.right <= window.innerWidth;
      // A button is reachable only if its whole rect survives every clipping
      // ancestor (overflow != visible); scroll containers must not hide it.
      let reach: DOMRect = b;
      for (let node: HTMLElement | null = button.parentElement; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
          const clip = node.getBoundingClientRect();
          reach = new DOMRect(
            Math.max(reach.left, clip.left),
            Math.max(reach.top, clip.top),
            Math.min(reach.right, clip.right) - Math.max(reach.left, clip.left),
            Math.min(reach.bottom, clip.bottom) - Math.max(reach.top, clip.top)
          );
        }
      }
      const reachable = inViewport && reach.width >= b.width - 0.5 && reach.height >= b.height - 0.5;
      return {
        id: button.dataset.action ?? '',
        label: button.textContent ?? '',
        width: b.width,
        height: b.height,
        overlapsCanvas: b.left < canvas.right && b.right > canvas.left && b.top < canvas.bottom && b.bottom > canvas.top,
        inViewport,
        reachable,
        centerX: b.left + b.width / 2,
        centerY: b.top + b.height / 2
      };
    });
    return {
      fontSize: parseFloat(getComputedStyle(decision).fontSize),
      decisions: decision.textContent ?? '',
      buttons
    };
  });
}

test('portrait map panel is readable and tap advances the real node once [phone]', async ({ page }) => {
  await boot(page, PORTRAIT);
  await reachMap(page);

  const capturePath = await capture(page, 'ps-bar-portrait-map-before.png');
  console.log(`capture=${capturePath}`);

  const metrics = await panelMetrics(page);
  expect(metrics.fontSize).toBeGreaterThanOrEqual(16);
  expect(metrics.decisions).toMatch(/Depth 1\/5/);
  expect(metrics.decisions).toContain('Coastal Wetlands');
  expect(metrics.decisions).not.toMatch(/Swamp|next biome|biome exit/i);
  expect(metrics.decisions).toMatch(/HP \d+\/\d+/);
  expect(metrics.decisions).toMatch(/fossils/i);
  expect(metrics.buttons.length).toBeGreaterThanOrEqual(2);
  expect(metrics.buttons.map((button) => button.id)).toContain('back');
  for (const button of metrics.buttons) {
    expect(button.width, `${button.id} width >= 44`).toBeGreaterThanOrEqual(44);
    expect(button.height, `${button.id} height >= 44`).toBeGreaterThanOrEqual(44);
    expect(button.overlapsCanvas, `${button.id} clear of canvas`).toBe(false);
    expect(button.inViewport, `${button.id} inside initial viewport`).toBe(true);
    expect(button.reachable, `${button.id} not clipped by an overflow ancestor`).toBe(true);
  }

  const nodeButton = metrics.buttons.find((button) => button.id.startsWith('node_'));
  expect(nodeButton, 'an available route button exists').toBeDefined();
  expect(nodeButton!.label).toMatch(/column/i);

  // Count real scene transitions; a single real touch must run one node path.
  await page.evaluate(() => {
    (window as any).__psMapNodeTransitions = 0;
    const game = (window as any).__psGame;
    for (const key of ['CombatScene', 'RestScene', 'ResourceScene', 'EventScene']) {
      game.scene.getScene(key)?.events.on('create', () => { (window as any).__psMapNodeTransitions++; });
    }
  });
  await page.touchscreen.tap(nodeButton!.centerX, nodeButton!.centerY);

  await expect.poll(async () => page.evaluate(() => (window as any).__psMapNodeTransitions), { timeout: 10_000 })
    .toBe(1);
  const after = await gameSnapshot(page);
  expect(after.scenes.some((key) => key !== 'MapScene' && key !== 'HowToScene')).toBe(true);
  const afterPath = await capture(page, 'ps-bar-portrait-map-after.png');
  console.log(`capture=${afterPath}`);
});

test('portrait map title carries the live biome accent and boss finale legend [phone]', async ({ page }) => {
  await boot(page, PORTRAIT);
  await reachMap(page);
  const view = await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="ps-portrait-panel"]') as HTMLElement;
    const title = panel.querySelector('[data-role="title"]') as HTMLElement;
    const content = panel.querySelector('[data-role="content"]') as HTMLElement;
    return { title: title.textContent, color: title.style.color, legend: content.textContent ?? '' };
  });
  expect(view.title).toBe('EXPEDITION MAP');
  expect(view.color).toBe('rgb(89, 217, 202)');
  expect(view.legend).toContain('Boss = expedition finale');
  expect(view.legend).not.toMatch(/biome exit|next biome|next area/i);
});

test('map actions are reachable without scrolling on small phones [phone]', async ({ page }) => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 740 }]) {
    await boot(page, viewport);
    await reachMap(page);
    await capture(page, `ps-content-map-${viewport.width}x${viewport.height}.png`);
    const metrics = await panelMetrics(page);
    expect(metrics.buttons.length, `${viewport.width} action count`).toBeGreaterThanOrEqual(2);
    for (const button of metrics.buttons) {
      expect(button.inViewport, `${viewport.width}: ${button.id} in initial viewport`).toBe(true);
      expect(button.reachable, `${viewport.width}: ${button.id} not clipped`).toBe(true);
      expect(button.height, `${viewport.width}: ${button.id} height`).toBeGreaterThanOrEqual(44);
    }
    const scroll = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="ps-portrait-panel"]') as HTMLElement;
      return { host: panel.scrollTop, body: document.scrollingElement?.scrollTop ?? 0 };
    });
    expect(scroll.host, 'host did not scroll').toBe(0);
    expect(scroll.body, 'document did not scroll').toBe(0);
  }
});

test('tapping Back to Menu from the initial viewport returns to MenuScene [phone]', async ({ page }) => {
  await boot(page, PORTRAIT);
  await reachMap(page);
  const metrics = await panelMetrics(page);
  const back = metrics.buttons.find((button) => button.id === 'back');
  expect(back, 'Back to Menu exists').toBeDefined();
  expect(back!.inViewport, 'Back to Menu in initial viewport').toBe(true);
  expect(back!.reachable, 'Back to Menu not clipped').toBe(true);
  await page.touchscreen.tap(back!.centerX, back!.centerY);
  await waitForScene(page, 'MenuScene');
});

test('portrait map panel survives rotation without stale actions [phone]', async ({ page }) => {
  await boot(page, PORTRAIT);
  await reachMap(page);
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await expect(panel).toBeVisible();

  await page.setViewportSize(LANDSCAPE);
  await expect(panel, 'landscape hides the panel').toBeHidden();
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene ?? null)).toBeNull();

  await page.setViewportSize(DESKTOP);
  await expect(panel, 'desktop hides the panel').toBeHidden();
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene ?? null)).toBeNull();

  await page.setViewportSize(PORTRAIT);
  await expect(panel, 'portrait restores the panel').toBeVisible();
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene)).toBe('MapScene');
  const metrics = await panelMetrics(page);
  expect(metrics.buttons.map((button) => button.id)).toContain('back');
  expect(metrics.buttons.some((button) => button.id.startsWith('node_'))).toBe(true);
  expect(metrics.decisions).toMatch(/Depth 1\/5/);
});

test('the panel says what a fossil or event node did [phone]', async ({ page }) => {
  await boot(page, { width: 390, height: 664 });
  await reachMap(page);
  const decision = page.locator('[data-testid="ps-portrait-panel"] [data-role="decision"]');
  // Fixed rolls are scoped to the visit: leaving a stub on window breaks
  // Phaser text initialization in the next scene (see review finding).
  const visitNextAs = async (type: string, roll: number): Promise<void> => {
    await page.evaluate(({ nodeType, fixedRoll }) => {
      const map = (window as any).__psGame.scene.getScene('MapScene');
      map.nodes.flat().find((n: any) => n.available && !n.visited).type = nodeType;
      (window as any).__psRealRandom = Math.random;
      Math.random = () => fixedRoll;
    }, { nodeType: type, fixedRoll: roll });
    try {
      await page.locator('[data-action^="node_"]').first().tap();
    } finally {
      await page.evaluate(() => { Math.random = (window as any).__psRealRandom; });
    }
  };
  const hp = async (): Promise<number> =>
    page.evaluate(() => (window as any).__psGame.scene.getScene('MapScene').playerHealth as number);

  // HP is 3, so the storm's 5 damage is clamped to a real loss of 2.
  await page.evaluate(() => {
    (window as any).__psGame.scene.getScene('MapScene').playerHealth = 3;
  });
  await visitNextAs('event', 0.5); // the storm
  await expect(decision).toContainText('A sudden storm! Lose 2 HP.');
  await expect(decision).toContainText('HP 1/');
  expect(await hp(), 'the storm clamps at 1 HP and the panel agrees').toBe(1);
  // The canvas banner is gone by now; the panel still explains the lost HP.
  await page.waitForTimeout(4500);
  await expect(decision).toContainText('A sudden storm! Lose 2 HP.');

  // At full HP the plants heal nothing; the announcement says so.
  await page.evaluate(() => {
    const map = (window as any).__psGame.scene.getScene('MapScene');
    map.playerHealth = map.playerMaxHealth;
  });
  await visitNextAs('event', 0.9); // medicinal plants
  await expect(decision).toContainText('You discover medicinal plants. HP unchanged.');
  expect(await hp(), 'plants do not exceed max HP').toBe(
    await page.evaluate(() => (window as any).__psGame.scene.getScene('MapScene').playerMaxHealth as number)
  );

  await visitNextAs('resource', 0.5); // fossil site: 7 fossils
  await expect(decision).toContainText('Found 7 fossil fragments!');
  await expect(decision, 'the total includes the fossils just found').toContainText('· 7 fossils.');
  await capture(page, 'ps-map-outcome-390x664.png');
});
