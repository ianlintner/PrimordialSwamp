import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { capture, clickWhere, gameSnapshot, tapWhere, waitForScene } from './helpers';
import { resolveArtifactDir } from './artifactDir';

/**
 * PS-BAR species-selection and field-guide slice. All progression is ordinary
 * touch/mouse/keyboard input; `window.__ps*` objects are read-only probes used
 * only to locate canvas controls or assert the resulting scene/state.
 */
const SEED = 'ps-bar-selection-help-1';
const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };
const DESKTOP = { width: 1280, height: 720 };

function artifactDir(testInfo: TestInfo): string {
  return resolveArtifactDir(testInfo.outputDir);
}

async function freshMenu(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  if (viewport.width <= 600 && viewport.height > viewport.width) {
    const keepPortrait = page.locator('#rotate-overlay').getByRole('button', { name: 'CONTINUE IN PORTRAIT' });
    if (await keepPortrait.isVisible()) await keepPortrait.click();
    await expect(page.locator('#rotate-overlay')).toBeHidden();
  }
  await page.waitForTimeout(700);
}

async function openSpecies(page: Page): Promise<void> {
  await clickWhere(page, 'START NEW RUN', (candidate) =>
    candidate.scene === 'MenuScene' && candidate.label.includes('START NEW RUN')
  );
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(700);
}

interface PanelMetrics {
  decision: { text: string; fontSize: number };
  content: { scrollHeight: number; clientHeight: number; maxHeight: string; fontSize: number; overflowY: string; text: string };
  actions: Array<{ id: string; label: string; enabled: boolean; selected: string | null; w: number; h: number; top: number; bottom: number }>;
}

async function panelMetrics(page: Page): Promise<PanelMetrics> {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="ps-portrait-panel"]') as HTMLElement;
    const decision = panel.querySelector('[data-role="decision"]') as HTMLElement;
    const content = panel.querySelector('[data-role="content"]') as HTMLElement;
    const actions = Array.from(panel.querySelectorAll('button[data-action]')) as HTMLButtonElement[];
    return {
      decision: {
        text: decision?.textContent ?? '',
        fontSize: parseFloat(getComputedStyle(decision).fontSize)
      },
      content: {
        scrollHeight: content?.scrollHeight ?? 0,
        clientHeight: content?.clientHeight ?? 0,
        maxHeight: getComputedStyle(content).maxHeight,
        fontSize: parseFloat(getComputedStyle(content).fontSize),
        overflowY: getComputedStyle(content).overflowY,
        text: content?.textContent ?? ''
      },
      actions: actions.map((button) => {
        const r = button.getBoundingClientRect();
        return {
          id: button.dataset.action ?? '',
          label: button.textContent ?? '',
          enabled: !button.disabled,
          selected: button.dataset.selected ?? null,
          w: Math.round(r.width),
          h: Math.round(r.height),
          top: r.top,
          bottom: r.bottom
        };
      })
    };
  });
}

async function tapPanel(page: Page, id: string): Promise<void> {
  const button = page.locator(`[data-testid="ps-portrait-panel"] [data-action="${id}"]`);
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  const box = (await button.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

test('portrait species panel is readable, selects a dinosaur, and starts once [phone]', async ({ page }, testInfo: TestInfo) => {
  const dir = artifactDir(testInfo);
  mkdirSync(dir, { recursive: true });
  await freshMenu(page, PORTRAIT);
  await openSpecies(page);

  const initial = await panelMetrics(page);
  expect(initial.decision.fontSize).toBeGreaterThanOrEqual(16);
  expect(initial.decision.text).toContain('Coastal Wetlands');
  expect(initial.decision.text.length).toBeGreaterThan(10);
  expect(initial.actions.find((a) => a.id === 'start')?.enabled, 'Start disabled before selection').toBe(false);
  expect(initial.actions.find((a) => a.id === 'biome_toggle')?.enabled, 'Biome toggle enabled on entry').toBe(true);
  expect(initial.actions.find((a) => a.id === 'biome_toggle')?.label).toBe('WETLANDS ↔');
  expect(initial.actions.find((a) => a.id === 'back')?.enabled).toBe(true);
  for (const action of initial.actions) {
    expect(action.w, `${action.id} width >= 44`).toBeGreaterThanOrEqual(44);
    expect(action.h, `${action.id} height >= 44`).toBeGreaterThanOrEqual(44);
  }
  const species = initial.actions.filter((a) => a.id.startsWith('species_'));
  expect(species.length).toBeGreaterThan(1);
  expect(initial.actions[species.length]?.id, 'pager follows the species').toBe('page_prev');
  expect(initial.actions[species.length + 1]?.id, 'toggle follows the pager').toBe('biome_toggle');
  await capture(page, 'ps-bar-species-before-390x844.png', dir);

  // Toggling by stable id must change the full name in the decision, never
  // clear the species selection, and be togglable back.
  await tapPanel(page, 'biome_toggle');
  await expect.poll(async () => (await panelMetrics(page)).decision.text).toContain('Fern Prairies');
  const toggled = await panelMetrics(page);
  expect(toggled.actions.find((a) => a.id === 'biome_toggle')?.label).toBe('PRAIRIE ↔');
  expect(toggled.decision.fontSize).toBeGreaterThanOrEqual(16);
  await tapPanel(page, 'biome_toggle');
  await expect.poll(async () => (await panelMetrics(page)).decision.text).toContain('Volcanic Highlands');
  const volcanic = await panelMetrics(page);
  expect(volcanic.actions.find((a) => a.id === 'biome_toggle')?.label).toBe('VOLCANIC ↔');
  expect(volcanic.decision.fontSize).toBeGreaterThanOrEqual(16);
  await capture(page, 'ps-identity-portrait-kit-volcanic-phone.png', artifactDir(testInfo));
  await tapPanel(page, 'biome_toggle');
  await expect.poll(async () => (await panelMetrics(page)).decision.text).toContain('Coastal Wetlands');

  const firstSpecies = species[0];
  await tapPanel(page, firstSpecies.id);
  await expect
    .poll(async () => (await panelMetrics(page)).actions.find((a) => a.id === firstSpecies.id)?.selected)
    .toBe('true');
  const selected = await panelMetrics(page);
  expect(selected.decision.fontSize).toBeGreaterThanOrEqual(16);
  expect(selected.content.fontSize, 'species copy >= 16 CSS px').toBeGreaterThanOrEqual(16);
  expect(selected.content.text).toMatch(/ROLE|HP|ATK|DEF|SPD|STA/);
  expect(selected.actions.find((a) => a.id === 'start')?.enabled, 'Start enabled after selection').toBe(true);
  const selectedMarker = selected.actions.find((a) => a.id === firstSpecies.id);
  expect(selectedMarker?.label, 'non-color-only selected marker').toContain('✓');
  for (const action of selected.actions) {
    expect(action.top >= 0 && action.bottom <= 844, `${action.id} stays reachable in the 844px viewport after selection`).toBe(true);
  }
  await capture(page, 'ps-bar-species-selected-390x844.png', dir);

  // Rapid real taps at the canvas START RUN control must start exactly once;
  // extra taps land on the next scene and must not create a second run. Locate
  // the control from the read-only Phaser probe and map it through the live
  // canvas bounds (no hard-coded viewport point).
  const startTarget = (await gameSnapshot(page)).clickables.find(
    (candidate) => candidate.scene === 'CharacterSelectScene' && candidate.label.includes('START RUN')
  );
  expect(startTarget, 'START RUN canvas control is visible').toBeTruthy();
  const canvasBox = (await page.locator('canvas').first().boundingBox())!;
  const startX = canvasBox.x + (startTarget!.x / 1280) * canvasBox.width;
  const startY = canvasBox.y + (startTarget!.y / 720) * canvasBox.height;
  await page.touchscreen.tap(startX, startY);
  // Human tap cadence (~250ms): rapid but not same-frame. Each tap is a real
  // touch input; extra taps after the first land on the next scene and must not
  // create a second run or double-advance the guide.
  await page.waitForTimeout(250);
  await page.touchscreen.tap(startX, startY);
  await page.waitForTimeout(250);
  await page.touchscreen.tap(startX, startY);
  // Extra taps land on the next scene's own CONTINUE control and legitimately
  // advance to the map; what must NOT happen is a second run or a duplicate
  // scene transition from the single START RUN action.
  await waitForScene(page, 'MapScene');
  const activeKeys = (await gameSnapshot(page)).scenes;
  expect(activeKeys).toContain('MapScene');
  expect(activeKeys).not.toContain('CharacterSelectScene');
  // The game writes its state through startNewRun(); read the resulting save
  // rather than injecting or editing state. totalRuns increments once per run.
  const save = await page.evaluate(() => {
    const raw = localStorage.getItem('primordial_swamp_save_v1');
    return raw ? JSON.parse(raw) : null;
  });
  expect(save?.currentRun?.dinosaur).toBe(firstSpecies.id.replace('species_', ''));
  expect(save?.metaProgress?.totalRuns).toBe(1);
});

test('portrait biome toggle saves Fern and starts the run with it [phone]', async ({ page }, testInfo: TestInfo) => {
  const dir = artifactDir(testInfo);
  mkdirSync(dir, { recursive: true });
  await freshMenu(page, PORTRAIT);
  await openSpecies(page);
  await tapPanel(page, 'biome_toggle');
  await expect.poll(async () => (await panelMetrics(page)).decision.text).toContain('Fern Prairies');
  await tapPanel(page, (await panelMetrics(page)).actions.find((a) => a.id.startsWith('species_'))!.id);
  expect((await panelMetrics(page)).decision.text).toContain('Fern Prairies');
  await capture(page, 'ps-content-fern-selection-390x844.png', dir);
  await tapPanel(page, 'start');
  await waitForScene(page, 'HowToScene');
  await tapPanel(page, 'continue');
  await waitForScene(page, 'MapScene');
  const save = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('primordial_swamp_save_v1') ?? '{}'));
  expect(save.currentRun.biome, 'saved choice came from the portrait toggle').toBe('fern_prairies');
  const header = await page.evaluate(() => {
    const text = (window as any).__psGame.scene.getScene('MapScene')?.children?.getByName('mapHeaderText');
    return { text: text?.text, color: text?.style?.color };
  });
  expect(header.text).toBe('EXPEDITION · Fern Prairies');
  expect(header.color).toBe('#FFC15E');
  const decision = (await panelMetrics(page)).decision.text;
  expect(decision).toContain('Fern Prairies');
  expect(decision).not.toMatch(/Swamp|next biome|biome exit/i);
});

test('portrait species pages keep three starters, full page number and 44px pager targets [phone]', async ({ page }, testInfo: TestInfo) => {
  const dir = artifactDir(testInfo);
  mkdirSync(dir, { recursive: true });
  await freshMenu(page, PORTRAIT);
  await openSpecies(page);
  let metrics = await panelMetrics(page);
  expect(metrics.decision.text).toContain('Page 1/5');
  const species = metrics.actions.filter((a) => a.id.startsWith('species_'));
  expect(species.map((a) => a.id)).toEqual(['species_deinonychus', 'species_ankylosaurus', 'species_pteranodon']);
  expect(species.every((a) => a.enabled), 'all three starters selectable').toBe(true);
  expect(metrics.actions.find((a) => a.id === 'page_prev')?.enabled, 'PREV disabled on first page').toBe(false);
  expect(metrics.actions.find((a) => a.id === 'page_next')?.enabled).toBe(true);
  for (const action of metrics.actions) {
    expect(action.w).toBeGreaterThanOrEqual(44);
    expect(action.h).toBeGreaterThanOrEqual(44);
  }
  await capture(page, 'ps-content-page1-390x844.png', dir);

  await tapPanel(page, 'page_next');
  await expect.poll(async () => (await panelMetrics(page)).decision.text).toContain('Page 2/5');
  metrics = await panelMetrics(page);
  expect(metrics.decision.text).toContain('Coastal Wetlands');
  for (const id of ['page_prev', 'page_next', 'biome_toggle']) {
    const action = metrics.actions.find((a) => a.id === id)!;
    expect(action.w, `${id} width >= 44`).toBeGreaterThanOrEqual(44);
    expect(action.h, `${id} height >= 44`).toBeGreaterThanOrEqual(44);
  }
  await capture(page, 'ps-content-page2-390x844.png', dir);

  for (let n = 3; n <= 5; n++) {
    await tapPanel(page, 'page_next');
    await expect.poll(async () => (await panelMetrics(page)).decision.text).toContain(`Page ${n}/5`);
  }
  metrics = await panelMetrics(page);
  expect(metrics.actions.find((a) => a.id === 'page_next')?.enabled, 'NEXT disabled on final page').toBe(false);
  expect(metrics.actions.filter((a) => a.id.startsWith('species_'))).toHaveLength(1);
  expect(metrics.actions.find((a) => a.id === 'start')?.enabled, 'stale selection cleared on paging').toBe(false);
  await capture(page, 'ps-content-page5-390x844.png', dir);
});

test('portrait actions stay inside 360x740 with >=44px tap targets [phone]', async ({ page }, testInfo: TestInfo) => {
  const dir = artifactDir(testInfo);
  mkdirSync(dir, { recursive: true });
  await freshMenu(page, { width: 360, height: 740 });
  await openSpecies(page);
  const metrics = await panelMetrics(page);
  expect(metrics.decision.fontSize).toBeGreaterThanOrEqual(16);
  for (const action of metrics.actions) {
    expect(action.w, `${action.id} width >= 44`).toBeGreaterThanOrEqual(44);
    expect(action.h, `${action.id} height >= 44`).toBeGreaterThanOrEqual(44);
    expect(action.top, `${action.id} top inside viewport`).toBeGreaterThanOrEqual(0);
    expect(action.bottom, `${action.id} bottom inside viewport`).toBeLessThanOrEqual(740);
  }
  await capture(page, 'ps-content-360x740-selection.png', dir);
});

test('portrait panel Start starts exactly one run by real touch [phone]', async ({ page }) => {
  await freshMenu(page, PORTRAIT);
  await openSpecies(page);
  await tapPanel(page, (await panelMetrics(page)).actions.find((a) => a.id.startsWith('species_'))!.id);
  const before = (await panelMetrics(page)).actions.find((a) => a.id === 'start');
  expect(before?.enabled, 'Start enabled after selection').toBe(true);
  await tapPanel(page, 'start');
  await waitForScene(page, 'HowToScene');
  await tapPanel(page, 'continue');
  await waitForScene(page, 'MapScene');
  const save = await page.evaluate(() => {
    const raw = localStorage.getItem('primordial_swamp_save_v1');
    return raw ? JSON.parse(raw) : null;
  });
  expect(save?.metaProgress?.totalRuns, 'panel Start creates one run').toBe(1);
});

test('portrait field guide scrolls by real touch and Continue resumes the map [phone]', async ({ page }, testInfo: TestInfo) => {
  const dir = artifactDir(testInfo);
  mkdirSync(dir, { recursive: true });
  await freshMenu(page, PORTRAIT);
  await openSpecies(page);
  await tapPanel(page, (await panelMetrics(page)).actions.find((a) => a.id.startsWith('species_'))!.id);
  await clickWhere(page, 'START RUN', (candidate) =>
    candidate.scene === 'CharacterSelectScene' && candidate.label.includes('START RUN')
  );
  await waitForScene(page, 'HowToScene');
  await page.waitForTimeout(400);

  const bound = await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene ?? null);
  expect(bound, 'guide owns the panel').toBe('HowToScene');
  let metrics = await panelMetrics(page);
  expect(metrics.decision.fontSize).toBeGreaterThanOrEqual(16);
  expect(metrics.content.fontSize, 'guide copy >= 16 CSS px').toBeGreaterThanOrEqual(16);
  expect(metrics.content.overflowY).toBe('auto');
  expect(metrics.content.text).toMatch(/GOAL.*MAP.*COMBAT.*LOSING/s);
  expect(metrics.content.text).toContain('ATTACK costs 10 stamina');
  expect(metrics.content.text).toContain('FLEE is not allowed against a boss');
  const continueAction = metrics.actions.find((a) => a.id === 'continue');
  expect(continueAction?.label).toBe('CONTINUE');
  expect(continueAction?.w).toBeGreaterThanOrEqual(44);
  expect(continueAction?.h).toBeGreaterThanOrEqual(44);
  await capture(page, 'ps-bar-help-before-scroll-390x844.png', dir);

  if (metrics.content.scrollHeight > metrics.content.clientHeight) {
    const contentBox = (await page.locator('[data-role="content"]').boundingBox())!;
    const x = contentBox.x + contentBox.width / 2;
    // Real touch is the required producer. `Input.dispatchTouchEvent` drives
    // Chromium's own touch scrolling, proven by a positive control on a plain
    // overflow scroller; `synthesizeScrollGesture(sourceType=touch)` is inert
    // in this headless build and is deliberately not used here.
    const touchChain = await page.evaluate(() => {
      const out = [];
      let node: HTMLElement | null = document.querySelector('[data-role="content"]');
      while (node && node !== document.body) {
        const cs = getComputedStyle(node);
        out.push({
          role: node.dataset?.role,
          display: cs.display,
          touchAction: cs.touchAction,
          overflowY: cs.overflowY,
          scrollTop: node.scrollTop,
          scrollHeight: node.scrollHeight,
          clientHeight: node.clientHeight,
          rect: node.getBoundingClientRect().toJSON()
        });
        node = node.parentElement;
      }
      return out;
    });
    console.log('TOUCH_CHAIN', JSON.stringify(touchChain));

    const cdp = await page.context().newCDPSession(page);
    // PS-AUDIT-5: the stage is top-docked now, so the guide body sits higher
    // than the old fixed y=700. Start inside its actual visible intersection.
    const gestureY = Math.min(700, Math.floor(contentBox.y + contentBox.height - 24));
    expect(gestureY, 'gesture starts inside the guide body').toBeGreaterThan(contentBox.y);
    expect(gestureY, 'gesture starts inside the guide body').toBeLessThan(contentBox.y + contentBox.height);
    const sendTouch = (type: 'touchStart' | 'touchEnd' | 'touchMove', yPos: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y: yPos, id: 1, radiusX: 2, radiusY: 2 }]
      });
    const swipe = async () => {
      await sendTouch('touchStart', gestureY);
      for (let i = 1; i <= 12; i++) {
        await sendTouch('touchMove', gestureY - i * 30);
        await page.waitForTimeout(16);
      }
      await sendTouch('touchEnd', gestureY - 360);
      await page.waitForTimeout(200);
    };

    // First swipe: the guide body must scroll, without dismissing the modal.
    await swipe();
    const first = await page.evaluate(() => ({
      host: (document.querySelector('[data-testid="ps-portrait-panel"]') as HTMLElement).scrollTop,
      body: (document.querySelector('[data-role="content"]') as HTMLElement).scrollTop
    }));
    expect(
      first.body > 0,
      `real touch scroll must move the guide body, got ${JSON.stringify(first)}`
    ).toBe(true);
    expect((await gameSnapshot(page)).scenes, 'scroll did not dismiss guide').toContain('HowToScene');

    // Repeat swipes until the final LOSING section is fully readable above the
    // pinned footer; prove the scroll is repeatable and never dismisses modal.
    const losingVisible = () => page.evaluate(() => {
      const sections = Array.from(document.querySelectorAll('[data-role="content-section"]')) as HTMLElement[];
      const losing = sections.find((s) => s.textContent?.includes('LOSING'));
      if (!losing) return false;
      const actions = document.querySelector('.ps-portrait-actions') as HTMLElement;
      const footerTop = actions.getBoundingClientRect().top;
      const r = losing.getBoundingClientRect();
      // The full LOSING section must fit in the readable area above the pinned
      // footer, not merely intersect the viewport behind it.
      return r.top >= 0 && r.bottom <= footerTop;
    });
    let visible = await losingVisible();
    for (let attempt = 0; attempt < 5 && !visible; attempt++) {
      await swipe();
      visible = await losingVisible();
    }
    expect(visible, 'LOSING copy must be fully readable after real-touch scroll').toBe(true);
    expect((await gameSnapshot(page)).scenes, 'repeated scroll did not dismiss guide').toContain('HowToScene');
    await capture(page, 'ps-bar-help-after-scroll-390x844.png', dir);
  } else {
    throw new Error(`guide content missing/overflow: exists=${metrics.content.text.length > 0} scrollHeight=${metrics.content.scrollHeight} clientHeight=${metrics.content.clientHeight} maxHeight=${metrics.content.maxHeight}`);
  }

  await tapPanel(page, 'continue');
  await waitForScene(page, 'MapScene');
  await expect.poll(async () => (await gameSnapshot(page)).scenes).toContain('MapScene');
  expect((await gameSnapshot(page)).scenes).not.toContain('HowToScene');

  // Reopen from the map's ordinary help button and dismiss again.
  await tapWhere(page, 'map help button', (candidate) =>
    candidate.scene === 'MapScene' && candidate.name === 'howtoButton'
  );
  await waitForScene(page, 'HowToScene');
  expect(await page.evaluate(() => (window as any).__psPortraitPanel?.boundScene ?? null)).toBe('HowToScene');
  await tapPanel(page, 'continue');
  await waitForScene(page, 'MapScene');
});

test('portrait-to-landscape-to-portrait rebinds cleanly at desktop and phone [phone]', async ({ page }, testInfo: TestInfo) => {
  const dir = artifactDir(testInfo);
  mkdirSync(dir, { recursive: true });
  await freshMenu(page, DESKTOP);
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await expect(panel).toBeHidden();
  await clickWhere(page, 'START NEW RUN', (candidate) =>
    candidate.scene === 'MenuScene' && candidate.label.includes('START NEW RUN')
  );
  await waitForScene(page, 'CharacterSelectScene');
  await capture(page, 'ps-bar-species-desktop-1280x720.png', dir);

  await page.setViewportSize(LANDSCAPE);
  await page.waitForTimeout(500);
  await expect(panel).toBeHidden();
  await capture(page, 'ps-bar-species-landscape-844x390.png', dir);

  await page.setViewportSize(PORTRAIT);
  await page.waitForTimeout(500);
  await expect(panel).toBeVisible();
  await expect
    .poll(async () => page.evaluate(() => (window as any).__psPortraitPanel?.boundScene ?? null))
    .toBe('CharacterSelectScene');
  const metrics = await panelMetrics(page);
  expect(metrics.decision.fontSize).toBeGreaterThanOrEqual(16);
  for (const action of metrics.actions) {
    expect(action.w).toBeGreaterThanOrEqual(44);
    expect(action.h).toBeGreaterThanOrEqual(44);
  }
  await capture(page, 'ps-bar-species-returned-390x844.png', dir);
});
