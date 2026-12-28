import { expect, test, type Page } from '@playwright/test';
import {
  capture,
  clickWhere,
  combatSnapshot,
  dismissHowTo,
  formatOffenders,
  gameSnapshot,
  layoutOffenders,
  tapWhere,
  waitForScene
} from './helpers';

/**
 * PS-LOOK 5/5: the game keeps a fixed 1280x720 design canvas under Phaser's
 * FIT scale mode. A phone must therefore be tested at both phone extremes:
 * 390x844 (portrait strip + rotate prompt) and 844x390 (landscape play).
 *
 * Titles carry [phone] so the config's phone project owns them and the desktop
 * project (which must stay at 1280x720) ignores them.
 */

const SEED = 'ps-look-phone';
const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };
const ROTATE_OVERLAY = '#rotate-overlay';
const MIN_TOUCH_CSS_PX = 44;

interface TouchTarget {
  scene: string;
  name: string;
  parentName: string;
  label: string;
  cssWidth: number;
  cssHeight: number;
}

async function openGame(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1300); // entrance tweens settle; alpha >= 0.9
}

/** Effective tap size in CSS pixels of every interactive object in active scenes. */
async function touchTargets(page: Page): Promise<TouchTarget[]> {
  return page.evaluate(() => {
    const game = (window as any).__psGame;
    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    if (!game || !canvas) throw new Error('game/canvas unavailable');
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(
      rect.width / game.scale.gameSize.width,
      rect.height / game.scale.gameSize.height
    );

    const out: TouchTarget[] = [];
    const walk = (objects: any[], sceneKey: string, inheritedParent: string): void => {
      for (const obj of objects ?? []) {
        if (!obj) continue;
        if (Array.isArray(obj.list) && obj.list.length) {
          walk(obj.list, sceneKey, obj.name || inheritedParent);
        }
        if (!obj.input?.enabled || obj.visible === false) continue;
        const hit = obj.input.hitArea;
        if (!hit) continue;
        const width = hit.width ?? (typeof hit.radius === 'number' ? hit.radius * 2 : 0);
        const height = hit.height ?? (typeof hit.radius === 'number' ? hit.radius * 2 : 0);
        if (!(width > 0) || !(height > 0)) continue;
        let label = typeof obj.text === 'string' ? obj.text : '';
        if (!label && Array.isArray(obj.parentContainer?.list)) {
          label =
            obj.parentContainer.list.find(
              (child: any) => typeof child?.text === 'string' && child.text.trim()
            )?.text ?? '';
        }
        out.push({
          scene: sceneKey,
          name: typeof obj.name === 'string' ? obj.name : '',
          parentName: obj.parentContainer?.name || inheritedParent || '',
          label: String(label).replace(/\s+/g, ' ').trim(),
          cssWidth: Math.round(width * scale * 10) / 10,
          cssHeight: Math.round(height * scale * 10) / 10
        });
      }
    };
    for (const scene of game.scene.getScenes(true) as any[]) {
      walk(scene.children?.list ?? [], scene.scene.key, '');
    }
    return out;
  });
}

/** Gaps between the FIT canvas and each viewport edge, in CSS px. */
async function canvasGaps(
  page: Page
): Promise<{ left: number; right: number; top: number; bottom: number }> {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement | null;
    if (!canvas) throw new Error('canvas unavailable');
    const rect = canvas.getBoundingClientRect();
    return {
      left: rect.left,
      right: window.innerWidth - rect.right,
      top: rect.top,
      bottom: window.innerHeight - rect.bottom
    };
  });
}

/**
 * The canvas must be centred in exactly one place. Centring in both CSS (flex)
 * and Phaser (CENTER_BOTH margins) offsets it and leaves asymmetric gaps.
 *
 * PS-AUDIT-5: portrait is the exception — the stage is top-docked so the
 * companion panel gets the remaining ~600px, and only horizontal centring
 * applies. Landscape/desktop keep strict two-axis centring.
 */
async function expectCanvasCentred(
  page: Page,
  where: string,
  mode: 'centred' | 'top-docked' = 'centred'
): Promise<void> {
  const g = await canvasGaps(page);
  expect(
    Math.abs(g.left - g.right),
    `${where}: canvas horizontally centred (left=${g.left.toFixed(1)}, right=${g.right.toFixed(1)})`
  ).toBeLessThanOrEqual(1);
  if (mode === 'top-docked') {
    expect(
      g.top,
      `${where}: canvas top-docked, no empty top band (top=${g.top.toFixed(1)})`
    ).toBeLessThanOrEqual(24);
  } else {
    expect(
      Math.abs(g.top - g.bottom),
      `${where}: canvas vertically centred (top=${g.top.toFixed(1)}, bottom=${g.bottom.toFixed(1)})`
    ).toBeLessThanOrEqual(1);
  }
}

/** Primary actions only: decorative hit areas (e.g. the how-to backdrop) are not touch targets. */
const PRIMARY = /START|CODEX|SETTINGS|BACK|ATTACK|DEFEND|ABILITY|FLEE|CONTINUE|REMOVE|TRAIN|STUDY|REST|BIOME|PREV|NEXT|node|^0-|^1-/i;

async function expectPrimaryTouchTargets(page: Page, where: string): Promise<number> {
  const all = await touchTargets(page);
  const primary = all.filter((t) =>
    PRIMARY.test(`${t.label} ${t.name} ${t.parentName}`)
  );
  expect(primary.length, `${where}: primary touch targets found`).toBeGreaterThan(0);
  for (const target of primary) {
    expect(
      Math.min(target.cssWidth, target.cssHeight),
      `${where}: ${target.scene}/${target.label || target.name || target.parentName} tap size`
    ).toBeGreaterThanOrEqual(MIN_TOUCH_CSS_PX);
  }
  return primary.length;
}

test('portrait prompt is crisp, dismissible, remembered and never blocks taps [phone]', async ({
  page
}) => {
  await openGame(page, PORTRAIT);

  const overlay = page.locator(ROTATE_OVERLAY);
  await expect(overlay, 'portrait shows the rotate prompt').toBeVisible();
  await expect(overlay, 'prompt names the problem').toContainText(/ROTATE|LANDSCAPE/i);
  await expect(
    overlay.locator('#ps-fullscreen-button'),
    'fullscreen control is offered where supported'
  ).toBeVisible();
  const overlayBox = await overlay.boundingBox();
  expect(overlayBox, 'prompt covers the viewport').not.toBeNull();
  expect(overlayBox!.width).toBeGreaterThanOrEqual(PORTRAIT.width - 1);
  expect(overlayBox!.height).toBeGreaterThanOrEqual(PORTRAIT.height - 1);
  await capture(page, 'portrait-prompt-390x844.png');

  // The prompt must not be a decorative trap: both controls work.
  await overlay.locator('#ps-continue-portrait').click();
  await expect(overlay, 'dismiss hides the prompt').toBeHidden();
  const hitTest = await page.evaluate((selector) => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const el = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return { tag: el?.tagName ?? '', overlayVisible: getComputedStyle(document.querySelector(selector)!).display };
  }, ROTATE_OVERLAY);
  expect(hitTest.tag, 'dismissed overlay does not intercept the canvas').toBe('CANVAS');
  expect(hitTest.overlayVisible).toBe('none');
  await expectCanvasCentred(page, 'portrait', 'top-docked');

  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(2000); // reload entrance tweens settle; alpha >= 0.9
  await expect(overlay, 'dismissal survives a reload in the same session').toBeHidden();

  // Portrait play is by real touch events, not mouse clicks.
  await tapWhere(page, 'START NEW RUN', (c) => c.scene === 'MenuScene' && /START NEW RUN/.test(c.label));
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900); // entrance tweens raise alpha above 0.9
  await tapWhere(page, 'a dinosaur card', (c) => c.scene === 'CharacterSelectScene' && /^panel:card-/.test(c.name));
  await tapWhere(page, 'START RUN', (c) => c.scene === 'CharacterSelectScene' && /START RUN/.test(c.label));
  await expect
    .poll(async () => {
      const scenes = (await gameSnapshot(page)).scenes;
      return scenes.includes('MapScene') || scenes.includes('HowToScene');
    }, { timeout: 15_000 })
    .toBe(true);
  await dismissHowTo(page);
  await tapWhere(page, 'first map node', (c) => c.scene === 'MapScene' && /^0-/.test(c.parentName));
  await waitForScene(page, 'CombatScene');
  expect((await combatSnapshot(page)).active, 'portrait tap started combat').toBe(true);
});

test('portrait play top-docks the stage at both phone sizes [phone]', async ({ page }) => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 740 }]) {
    await page.setViewportSize(viewport);
    await page.goto(`/?seed=${SEED}`);
    await waitForScene(page, 'MenuScene');
    await page.evaluate(() => sessionStorage.setItem('ps-portrait-continue-dismissed', '1'));
    await page.reload();
    await waitForScene(page, 'MenuScene');
    await page.waitForTimeout(700);
    await expectCanvasCentred(page, `${viewport.width}x${viewport.height} portrait`, 'top-docked');
    const bottomGap = (await canvasGaps(page)).bottom;
    expect(bottomGap, 'reclaimed space below the stage for the portrait panel')
      .toBeGreaterThan(viewport.height * 0.55);
  }
});

test('portrait combat has one touch deck: canvas HUD hidden, structured panel readable [phone]', async ({ page }) => {
  await page.setViewportSize(PORTRAIT);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.evaluate(() => sessionStorage.setItem('ps-portrait-continue-dismissed', '1'));
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(700);
  await tapWhere(page, 'START NEW RUN', (c) => c.scene === 'MenuScene' && /START NEW RUN/.test(c.label));
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(1300); // entrance tweens settle; alpha >= 0.9
  await tapWhere(page, 'a dinosaur card', (c) => c.scene === 'CharacterSelectScene' && /^panel:card-/.test(c.name));
  await page.waitForTimeout(1300); // entrance tweens settle; alpha >= 0.9
  await tapWhere(page, 'START RUN', (c) => c.scene === 'CharacterSelectScene' && /START RUN/.test(c.label));
  await expect.poll(async () => {
    const scenes = (await gameSnapshot(page)).scenes;
    return scenes.includes('MapScene') || scenes.includes('HowToScene');
  }, { timeout: 15_000 }).toBe(true);
  await dismissHowTo(page);
  await tapWhere(page, 'first map node', (c) => c.scene === 'MapScene' && /^0-/.test(c.parentName));
  await waitForScene(page, 'CombatScene');

  const hud = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    const names = ['btn_attack', 'btn_defend', 'btn_ability', 'btn_flee', 'turnPill', 'turnText'];
    const visible = (name: string) => scene.children.getByName(name)?.visible !== false;
    return {
      visible: names.filter(visible),
      hints: scene.children.list.filter((o: any) => o.name === 'keyboardHint' && o.visible !== false).length,
      stage: ['playerSprite', 'enemySprite', 'enemyHealthPanel', 'playerStaminaPanel']
        .filter((name) => !!scene.children.getByName(name))
    };
  });
  expect(hud.visible, 'no duplicated desktop action/turn HUD on the canvas').toEqual([]);
  expect(hud.hints, 'no keyboard hints on the canvas').toBe(0);
  expect(hud.stage.length, 'battle stage art and vitals remain visible').toBe(4);

  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await expect(panel.locator('[data-role="readout"]')).toBeVisible();
  await expect(panel.locator('[data-role="readout"]')).toContainText(/ENEMY INTENT/i);
  await expect(panel.locator('.ps-portrait-vital')).toHaveCount(3);
  await expect(panel.locator('[data-role="combat-log"]')).not.toBeEmpty();
  for (const id of ['attack', 'defend', 'ability', 'flee']) {
    const button = panel.locator(`[data-action="${id}"]`);
    await expect(button.locator('.ps-action-label')).toBeVisible();
    await expect(button.locator('.ps-action-sub')).toBeVisible();
    const box = (await button.boundingBox())!;
    expect(box.height, `${id} touch height >= 44`).toBeGreaterThanOrEqual(44);
  }
  const colors = await panel.locator('button[data-action]').evaluateAll((buttons) =>
    Object.fromEntries(buttons.map((b) => [
      b.dataset.action,
      getComputedStyle(b).borderTopColor
    ]))
  );
  expect(new Set(Object.values(colors)).size, 'distinct semantic accents').toBeGreaterThanOrEqual(4);

  // Rotation back to landscape must restore the desktop canvas HUD at once.
  await page.setViewportSize(LANDSCAPE);
  await expect(panel, 'panel clears on rotation').toBeHidden();
  await expect.poll(async () => page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return scene.children.getByName('btn_attack')?.visible === true;
  })).toBe(true);
});

test('landscape 844x390 is full-bleed, tap-sized and clipped-free [phone]', async ({ page }) => {
  await openGame(page, LANDSCAPE);
  await expect(page.locator(ROTATE_OVERLAY), 'landscape hides the rotate prompt').toBeHidden();

  const geometry = await page.evaluate(() => {
    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    return {
      canvasWidth: rect.width,
      canvasHeight: rect.height,
      left: rect.left,
      top: rect.top,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight
    };
  });
  const fill = Math.max(
    geometry.canvasWidth / geometry.viewportWidth,
    geometry.canvasHeight / geometry.viewportHeight
  );
  expect(fill, `landscape canvas fills >= 90% of a viewport axis (got ${fill.toFixed(3)})`).toBeGreaterThanOrEqual(0.9);
  expect(geometry.left, 'canvas is not cut off on the left').toBeGreaterThanOrEqual(-1);
  expect(geometry.top, 'canvas is not cut off on the top').toBeGreaterThanOrEqual(-1);
  expect(geometry.left + geometry.canvasWidth, 'canvas is not cut off on the right').toBeLessThanOrEqual(geometry.viewportWidth + 1);
  expect(geometry.top + geometry.canvasHeight, 'canvas is not cut off on the bottom').toBeLessThanOrEqual(geometry.viewportHeight + 1);
  expect(geometry.scrollWidth, 'no horizontal page scroll').toBeLessThanOrEqual(geometry.viewportWidth + 1);
  expect(geometry.scrollHeight, 'no vertical page scroll').toBeLessThanOrEqual(geometry.viewportHeight + 1);
  await expectCanvasCentred(page, 'landscape');

  expect(await expectPrimaryTouchTargets(page, 'landscape Menu')).toBeGreaterThan(0);
  expect(formatOffenders(await layoutOffenders(page, ['MenuScene'])), 'Menu buttons inside canvas').toBe('');

  await clickWhere(page, 'START NEW RUN', (c) => c.scene === 'MenuScene' && /START NEW RUN/.test(c.label));
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900); // entrance tweens raise alpha above 0.9
  await expect(await expectPrimaryTouchTargets(page, 'landscape CharacterSelect')).toBeGreaterThan(0);
  const biomeToggle = (await touchTargets(page)).find((target) =>
    target.scene === 'CharacterSelectScene' && /BIOME:/i.test(target.label) && target.name === 'biomeToggle'
  );
  expect(biomeToggle, 'landscape 844x390 exposes the BIOME toggle').toBeDefined();
  expect(Math.min(biomeToggle!.cssWidth, biomeToggle!.cssHeight), 'BIOME toggle >= 44 CSS px').toBeGreaterThanOrEqual(MIN_TOUCH_CSS_PX);

  // Page 2: both pager arrows are enabled and must keep >=44 CSS px hit areas.
  await clickWhere(page, 'NEXT', (c) =>
    c.scene === 'CharacterSelectScene' && c.parentName === 'pageNext' && /NEXT/.test(c.label)
  );
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (window as any).__psGame.scene
              .getScene("CharacterSelectScene")
              .pageText?.text ?? "",
        ),
      { message: "NEXT advanced to page 2" },
    )
    .toMatch(/Page 2\//);
  const targets = await touchTargets(page);
  for (const id of ['pagePrev', 'pageNext']) {
    const target = targets.find((t) => t.scene === 'CharacterSelectScene' && (t.name === id || t.parentName === id));
    expect(target, `landscape page 2 exposes ${id}`).toBeDefined();
    expect(Math.min(target!.cssWidth, target!.cssHeight), `${id} >= 44 CSS px`).toBeGreaterThanOrEqual(MIN_TOUCH_CSS_PX);
  }
  expect(formatOffenders(await layoutOffenders(page, ['CharacterSelectScene'])), 'CharacterSelect page 2 inside canvas').toBe('');
  expect(formatOffenders(await layoutOffenders(page, ['CharacterSelectScene'])), 'CharacterSelect buttons inside canvas').toBe('');

  // Page 2 is wholly locked on a fresh save; return to page 1 to pick a starter.
  await clickWhere(page, 'PREV', (c) =>
    c.scene === 'CharacterSelectScene' && c.parentName === 'pagePrev' && /PREV/.test(c.label)
  );
  await page.waitForTimeout(1300); // page turn fades settle; alpha >= 0.9
  await clickWhere(page, 'a dinosaur card', (c) => c.scene === 'CharacterSelectScene' && /^panel:card-/.test(c.name));
  await clickWhere(page, 'START RUN', (c) => c.scene === 'CharacterSelectScene' && /START RUN/.test(c.label));
  await expect
    .poll(async () => {
      const scenes = (await gameSnapshot(page)).scenes;
      return scenes.includes('MapScene') || scenes.includes('HowToScene');
    }, { timeout: 15_000 })
    .toBe(true);
  await dismissHowTo(page);
  await page.waitForTimeout(900);
  await expect(await expectPrimaryTouchTargets(page, 'landscape Map')).toBeGreaterThan(0);
  expect(formatOffenders(await layoutOffenders(page, ['MapScene'])), 'Map nodes inside canvas').toBe('');

  await tapWhere(page, 'first map node', (c) => c.scene === 'MapScene' && /^0-/.test(c.parentName));
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(900);
  await expect(await expectPrimaryTouchTargets(page, 'landscape Combat')).toBeGreaterThan(0);
  expect(formatOffenders(await layoutOffenders(page, ['CombatScene'])), 'Combat buttons inside canvas').toBe('');
});

/**
 * PS-PHONE-READ: a phone held sideways at 750x342 used to draw the 1280x720
 * stage at ~0.475 scale, leaving nearly every text object under 12 CSS px.
 * The compact-landscape shell docks the HTML companion panel beside a narrowed
 * canvas and suppresses Phaser text, so every line a player must read is
 * upright and >= 12 CSS px. This walks the whole decision path and fails on
 * any player-visible text below that floor, whether from Phaser or the DOM:
 *
 *  - Phaser: fontSize x world scale (every ancestor container) x canvas scale,
 *    for every visible scene — including a paused parent drawn under a modal;
 *  - DOM: computed font size, whether the text is inside the viewport (after
 *    scrolling it into view), not hard-clipped, and not occluded by another
 *    element (elementFromPoint at the text's own centre must be the text's
 *    element or a descendant/ancestor of it).
 *
 * Being on screen matters as much as size: every deck action in a scene must
 * be reachable inside the viewport or a scrollable container.
 */
const COMPACT_LANDSCAPE = { width: 750, height: 342 };
const MIN_TEXT_CSS_PX = 12;

interface TinyText {
  source: "phaser" | "dom";
  scene: string;
  text: string;
  cssPx: number;
}

/** Scroll every deck action into view, then measure all player-visible text. */
async function visibleTextSizes(
  page: Page,
): Promise<{ tiny: TinyText[]; checked: number }> {
  return page.evaluate(() => {
    const game = (window as any).__psGame;
    const canvas = document.querySelector("canvas") as HTMLCanvasElement | null;
    if (!game || !canvas) throw new Error("game/canvas unavailable");
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(
      rect.width / game.scale.gameSize.width,
      rect.height / game.scale.gameSize.height,
    );
    const tiny: TinyText[] = [];
    let checked = 0;

    const walk = (objects: any[], sceneKey: string, parentScaleX: number, parentScaleY: number): void => {
      for (const obj of objects ?? []) {
        if (!obj) continue;
        // World scale is the product of every ancestor's scale, not the text
        // object's local scale: a text inside a scaled container renders at the
        // product of both. Walking containers with their own scale is required
        // for the floor to be meaningful.
        const worldScaleX = parentScaleX * (obj.scaleX ?? 1);
        const worldScaleY = parentScaleY * (obj.scaleY ?? 1);
        if (Array.isArray(obj.list) && obj.list.length)
          walk(obj.list, sceneKey, worldScaleX, worldScaleY);
        if (obj.visible === false || obj.alpha === 0) continue;
        if (typeof obj.text !== "string" || !obj.text.trim()) continue;
        // A text hidden by an invisible ancestor container is not on screen.
        let hidden = false;
        for (let p = obj.parentContainer; p; p = p.parentContainer) {
          if (p.visible === false || p.alpha === 0) { hidden = true; break; }
        }
        if (hidden) continue;
        const fontSize = parseFloat(obj.style?.fontSize) || 16;
        const cssPx = fontSize * Math.abs(worldScaleY) * scale;
        checked++;
        if (cssPx < 12) {
          tiny.push({
            source: "phaser",
            scene: sceneKey,
            text: obj.text.replace(/\s+/g, " ").trim().slice(0, 60),
            cssPx: Math.round(cssPx * 10) / 10,
          });
        }
      }
    };
    // A modal guide pauses its parent instead of stopping it; that parent is
    // still painting through the translucent backdrop and must meet the floor.
    for (const scene of game.scene.scenes as any[]) {
      if (!scene.scene?.isVisible?.()) continue;
      walk(scene.children?.list ?? [], scene.scene.key, 1, 1);
    }

    // The HTML deck is the readable source of truth in compact landscape.
    // Every piece of DOM text that a player can scroll to is checked:
    //  - computed font size >= 12 CSS px;
    //  - not display:none / visibility:hidden (or inside such an ancestor);
    //  - not hard-clipped by a fixed-size hidden box;
    //  - not covered by another element (elementsFromPoint at the line's
    //    centre must reach the text's own element through no foreign box);
    //  - reachable: the deck is the scrollport, so the candidate is probed
    //    with the deck (and any inner scroll box) scrolled just far enough
    //    to bring it in; a line the deck cannot bring in is offscreen.
    const panel = document.querySelector(
      '[data-testid="ps-portrait-panel"]',
    ) as HTMLElement | null;
    const panelShown = !!panel && getComputedStyle(panel).display !== "none";
    if (panel && panelShown) {
      const candidates: Array<{ el: HTMLElement; text: string }> = [];
      for (const el of panel.querySelectorAll("*") as NodeListOf<HTMLElement>) {
        // Text is measured on the element that directly holds the text node.
        // A button whose label is split across sibling spans ("✓ DEINO") is
        // measured on the spans: each span's own text must be readable, and
        // a sibling span covering it is paint over the text.
        const own = Array.from(el.childNodes)
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent ?? "")
          .join("")
          .trim();
        if (!own) continue;
        let hidden = false;
        for (let node: HTMLElement | null = el; node && node !== panel; node = node.parentElement) {
          const ns = getComputedStyle(node);
          if (ns.display === "none" || ns.visibility === "hidden") { hidden = true; break; }
        }
        if (hidden) continue;
        candidates.push({ el, text: own });
      }

      const scrollers = [panel, ...panel.querySelectorAll("*")].filter((n) =>
        /(auto|scroll)/.test(getComputedStyle(n as HTMLElement).overflowY),
      ) as HTMLElement[];
      const savedScroll = scrollers.map((n) => n.scrollTop);

      // The actual painted line boxes of a DOM text node: the range's client
      // rects, which are the wrapped line geometry rather than the element box.
      const lineRects = (el: HTMLElement): DOMRect[] => {
        const out: DOMRect[] = [];
        for (const node of Array.from(el.childNodes)) {
          if (node.nodeType !== Node.TEXT_NODE || !(node.textContent ?? "").trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const r of Array.from(range.getClientRects())) {
            if (r.width > 0 && r.height > 0) out.push(r);
          }
        }
        if (!out.length) out.push(el.getBoundingClientRect());
        return out;
      };

      for (const { el, text } of candidates) {
        // Reveal: reset the scroll boxes, then scroll the deck so the
        // element's top edge sits at the top of the deck, clamped to the
        // deck's scroll limits. Inner scroll boxes get their own offset.
        for (const n of scrollers) n.scrollTop = 0;
        const pr0 = panel.getBoundingClientRect();
        const er0 = el.getBoundingClientRect();
        const maxScroll = Math.max(0, panel.scrollHeight - panel.clientHeight);
        panel.scrollTop = Math.max(0, Math.min(maxScroll, panel.scrollTop + (er0.top - pr0.top) - 4));
        for (let node: HTMLElement | null = el.parentElement; node && node !== panel; node = node.parentElement) {
          const st = getComputedStyle(node);
          if (!/(auto|scroll)/.test(st.overflowY)) continue;
          const nr = node.getBoundingClientRect();
          const er = el.getBoundingClientRect();
          const innerMax = Math.max(0, node.scrollHeight - node.clientHeight);
          if (er.top < nr.top) node.scrollTop = Math.max(0, node.scrollTop - (nr.top - er.top + 4));
          else if (er.bottom > nr.bottom) node.scrollTop = Math.min(innerMax, node.scrollTop + (er.bottom - nr.bottom + 4));
        }

        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        let clipped = rect.width === 0 || rect.height === 0;
        for (let parent = el.parentElement; parent && parent !== panel; parent = parent.parentElement) {
          const ps = getComputedStyle(parent);
          const pr = parent.getBoundingClientRect();
          if ((ps.overflowY === "hidden" || ps.overflowY === "clip") && parent.scrollHeight <= parent.clientHeight + 1) {
            if (rect.bottom <= pr.top || rect.top >= pr.bottom) clipped = true;
          }
          if ((ps.overflowX === "hidden" || ps.overflowX === "clip") && parent.scrollWidth <= parent.clientWidth + 1) {
            if (rect.right <= pr.left || rect.left >= pr.right) clipped = true;
          }
        }

        // Visible area = viewport ∩ the deck's scrollport ∩ every fixed
        // clipping ancestor. Scroll boxes were scrolled above, so any line
        // still outside is either cut by a fixed copy window or beyond what
        // the deck can scroll to.
        const lineVisible = lineRects(el);
        let occluded = false;
        let offscreen = false;
        const deckRect = panel.getBoundingClientRect();
        for (const line of lineVisible) {
          let segs: DOMRect[] = [line];
          const clipList: DOMRect[] = [
            new DOMRect(0, 0, window.innerWidth, window.innerHeight),
            new DOMRect(deckRect.left, deckRect.top, deckRect.width, deckRect.height),
          ];
          for (let parent = el.parentElement; parent && parent !== panel; parent = parent.parentElement) {
            const ps = getComputedStyle(parent);
            if ((ps.overflowY === "hidden" || ps.overflowY === "clip") && parent.scrollHeight <= parent.clientHeight + 1) {
              clipList.push(parent.getBoundingClientRect());
            }
          }
          for (const clip of clipList) {
            const next: DOMRect[] = [];
            for (const seg of segs) {
              const top = Math.max(seg.top, clip.top);
              const bottom = Math.min(seg.bottom, clip.bottom);
              const left = Math.max(seg.left, clip.left);
              const right = Math.min(seg.right, clip.right);
              if (right > left + 0.5 && bottom > top + 0.5) next.push(new DOMRect(left, top, right - left, bottom - top));
            }
            segs = next;
          }
          if (!segs.length) { offscreen = true; continue; }
          for (const seg of segs) {
            // The element that owns the point on the line must be the text's
            // own element, a descendant holding part of its text, or an
            // ancestor it paints inside. Any other element on top (a sibling
            // span/icon in the same button, a pinned bar, an overlay) means
            // the text is painted over.
            const x1 = seg.left + Math.min(seg.width * 0.1, 12);
            const x2 = Math.min(seg.right, rect.right) - 6;
            const xs = [x1 + (Math.max(x1, x2) - x1) / 2, x1, Math.max(x1, x2)];
            const y = seg.top + Math.min(seg.height / 2, 8);
            let hitOwn = false;
            let foreign = false;
            for (const cx of xs) {
              if (cx < 0 || cx >= window.innerWidth || y < 0 || y >= window.innerHeight) continue;
              const surface = document.elementFromPoint(cx, y);
              if (!surface) continue;
              // Climb from the hit element towards the root: the first
              // ancestor-or-self that is el (or contains el) is the box the
              // player is looking at. If that box IS el or an ancestor of el
              // (not a sibling/overlay), the text is on top at this point.
              let node: Element | null = surface;
              while (node && !(node === el || node.contains(el))) node = node.parentElement;
              if (node && (node === el || node.contains(el))) hitOwn = true;
              else foreign = true;
            }
            if (!hitOwn || foreign) occluded = true;
          }
        }
        // Horizontal escape of the viewport is never reachable by scrolling.
        const escaped = rect.right <= 0 || rect.left >= window.innerWidth + 1;
        const cssPx = parseFloat(style.fontSize);
        checked++;
        if (cssPx < 12 || clipped || occluded || escaped || offscreen) {
          tiny.push({
            source: "dom",
            scene: panel.dataset.boundScene ?? "panel",
            text: `${clipped ? "[CLIPPED] " : ""}${occluded ? "[OCCLUDED] " : ""}${escaped || offscreen ? "[OFFSCREEN] " : ""}${text.replace(/\s+/g, " ").slice(0, 60)}`,
            cssPx: Math.round(cssPx * 10) / 10,
          });
        }
      }
      scrollers.forEach((n, i) => { n.scrollTop = savedScroll[i]; });
    }
    return { tiny, checked };
  });
}

async function expectReadable(page: Page, where: string): Promise<void> {
  const { tiny, checked } = await visibleTextSizes(page);
  expect(checked, `${where}: readable text was measured`).toBeGreaterThan(0);
  expect(
    tiny,
    `${where}: no visible text under ${MIN_TEXT_CSS_PX} CSS px (fontSize x world scale x canvas scale), clipped, occluded or offscreen`,
  ).toEqual([]);
}

/** Pick the first unlocked species from the HTML deck, waiting out entry fades. */
async function selectSpeciesFromDeck(page: Page): Promise<void> {
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            !(window as any).__psGame.scene.getScene("CharacterSelectScene")
              .cameras.main.fadeEffect?.isRunning,
        ),
      { message: "species scene fade-in completed" },
    )
    .toBe(true);
  const species = panel.locator('button[data-action^="species_"]');
  for (let i = 0; i < await species.count(); i++) {
    if (await species.nth(i).isEnabled()) {
      await species.nth(i).click();
      break;
    }
  }
  await expect
    .poll(async () => panel.locator('[data-action="start"]').isEnabled(), {
      timeout: 5_000,
      message: "selecting a species enables START RUN",
    })
    .toBe(true);
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            !(window as any).__psGame.scene.getScene("CharacterSelectScene")
              .cameras.main.fadeEffect?.isRunning,
        ),
      { message: "species scene fade-in completed before START" },
    )
    .toBe(true);
}

async function expectPanelBound(page: Page, scene: string): Promise<void> {
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await expect(panel, "compact landscape shows the HTML deck").toBeVisible();
  await expect
    .poll(
      async () =>
        page.evaluate(
          () => (window as any).__psPortraitPanel?.boundScene ?? null,
        ),
      { message: `HTML deck is bound to ${scene}` },
    )
    .toBe(scene);
}

test("compact landscape 750x342 keeps every decision readable [phone]", async ({
  page,
}) => {
  await page.setViewportSize(COMPACT_LANDSCAPE);
  await page.goto("/?seed=ps-phone-readable");
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(900);

  const panel = page.locator('[data-testid="ps-portrait-panel"]');

  // Title: the deck carries the start command at 16+ CSS px.
  await expectPanelBound(page, "MenuScene");
  await expect(panel.locator('[data-action="start"]')).toBeVisible();
  await expectReadable(page, "title");
  await panel.locator('[data-action="start"]').click();

  // Species: pick an unlocked starter, then start the run.
  await waitForScene(page, "CharacterSelectScene");
  // Scene entry fades the camera in; input is ignored until it finishes.
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            !(window as any).__psGame.scene.getScene("CharacterSelectScene")
              .cameras.main.fadeEffect?.isRunning,
        ),
      { message: "species scene fade-in completed" },
    )
    .toBe(true);
  await expectPanelBound(page, "CharacterSelectScene");
  const species = panel.locator('button[data-action^="species_"]');
  const speciesCount = await species.count();
  let selected = false;
  for (let i = 0; i < speciesCount; i++) {
    if (await species.nth(i).isEnabled()) {
      await species.nth(i).click();
      selected = true;
      break;
    }
  }
  expect(selected, "an unlocked species is selectable from the HTML deck").toBe(
    true,
  );
  await expectReadable(page, "species");
  await expect
    .poll(async () => panel.locator('[data-action="start"]').isEnabled(), {
      timeout: 5_000,
      message: "selecting a species enables START RUN",
    })
    .toBe(true);
  // The species selection pulse is a tween, but Start also rejects clicks
  // while a camera fade is in flight, so let the entry transition settle.
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            !(window as any).__psGame.scene.getScene("CharacterSelectScene")
              .cameras.main.fadeEffect?.isRunning,
        ),
      { message: "species scene fade-in completed" },
    )
    .toBe(true);
  await panel.locator('[data-action="start"]').click();

  // Field guide: the first-run modal has its own readable binding.
  await expect
    .poll(async () => (await gameSnapshot(page)).scenes, { timeout: 15_000 })
    .toContain("HowToScene");
  await expectPanelBound(page, "HowToScene");
  await expect(panel.locator('[data-role="content"]')).toContainText(
    /GOAL|MAP|COMBAT/i,
  );
  await expectReadable(page, "guide");
  await panel.locator('[data-action="continue"]').click();

  // Map: routes and vitals come from the same live scene binding.
  await waitForScene(page, "MapScene");
  await expectPanelBound(page, "MapScene");
  await expectReadable(page, "map");
  await panel.locator('button[data-action^="node_"]').first().click();

  // Combat: intent, vitals and all four actions stay readable.
  await waitForScene(page, "CombatScene");
  await expectPanelBound(page, "CombatScene");
  await expect(panel.locator('[data-role="readout"]')).toContainText(
    /ENEMY INTENT/i,
  );
  for (const id of ["attack", "defend", "ability", "flee"]) {
    await expect(panel.locator(`[data-action="${id}"]`)).toBeVisible();
  }
  await expectReadable(page, "combat");

  // Rewards: jump through the real scene entry with representative data, the
  // same way the capture suite reaches it. The panel must rebind immediately.
  await page.evaluate(() => {
    const game = (window as any).__psGame;
    const activeKeys = (game.scene.getScenes(true) as any[]).map(
      (scene: any) => scene.scene.key,
    );
    for (const key of activeKeys) game.scene.stop(key);
    game.scene.start("RewardsScene", {
      dinosaur: "deinonychus",
      nodeId: "0-0",
      enemyName: "Coastal Raptor",
      fossilsEarned: 12,
      experienceGained: 8,
      combatTurns: 4,
    });
  });
  await waitForScene(page, "RewardsScene");
  await expectPanelBound(page, "RewardsScene");
  await expect(panel.locator('[data-action="continue"]')).toBeVisible();
  await expectReadable(page, "rewards");

  // Rotating back to a normal landscape restores the canvas text and clears
  // the side deck, so desktop-sized phones keep the original full-stage UI.
  await page.setViewportSize(LANDSCAPE);
  await expect(
    panel,
    "side deck clears outside compact landscape",
  ).toBeHidden();
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const scene = (window as any).__psGame.scene.getScene("RewardsScene");
          return scene.children.list.some(
            (o: any) =>
              typeof o.text === "string" &&
              o.text.trim() &&
              o.visible !== false,
          );
        }),
      { message: "canvas text is restored" },
    )
    .toBe(true);
});

/**
 * Regression: compact landscape must never suppress canvas text on scenes the
 * HTML deck does not bind. Codex, Settings and Rest have no getPortraitBinding;
 * hiding their text would leave a blank, unplayable screen. The stale deck is
 * also cleared so another scene's commands cannot be replayed from them.
 */
test("compact landscape keeps unbound scenes playable [phone]", async ({
  page,
}) => {
  await page.setViewportSize(COMPACT_LANDSCAPE);
  await page.goto("/?seed=ps-phone-unbound");
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(900);

  for (const sceneKey of ["CodexScene", "SettingsScene"]) {
    await page.evaluate((key: string) => {
      const game = (window as any).__psGame;
      for (const active of game.scene.getScenes(true) as any[]) {
        game.scene.stop(active.scene.key);
      }
      game.scene.start(key, { dinosaur: "deinonychus", returnScene: "MenuScene" });
    }, sceneKey);
    await waitForScene(page, sceneKey);
    await page.waitForTimeout(500);

    const state = await page.evaluate(() => {
      const game = (window as any).__psGame;
      const active = game.scene.getScenes(true) as any[];
      let visibleTexts = 0;
      const walk = (objects: any[]): void => {
        for (const object of objects ?? []) {
          if (!object) continue;
          if (Array.isArray(object.list) && object.list.length) walk(object.list);
          if (
            typeof object.text === "string" &&
            object.text.trim() &&
            object.visible !== false
          ) {
            visibleTexts++;
          }
        }
      };
      for (const scene of active) walk(scene.children?.list ?? []);
      return {
        active: active.map((scene) => scene.scene.key),
        visibleTexts,
        bound: (window as any).__psPortraitPanel?.boundScene ?? null,
        deckVisible:
          getComputedStyle(
            document.querySelector('[data-testid="ps-portrait-panel"]')!,
          ).display !== "none",
      };
    });
    expect(state.active, `${sceneKey} is running`).toContain(sceneKey);
    expect(
      state.visibleTexts,
      `${sceneKey} keeps its canvas text (no blank dead end)`,
    ).toBeGreaterThan(0);
    expect(state.bound, `${sceneKey} does not inherit a stale deck`).toBeNull();
    expect(state.deckVisible, `${sceneKey} hides the side deck`).toBe(false);
  }
});

/**
 * Regression: RestScene immediately redirects to the map. Its CREATE must not
 * leave the previous scene's binding/visibility suppression behind: the scene
 * that actually ends up active must own the deck and readable text.
 */
test("compact landscape rebinds after a redirecting scene [phone]", async ({
  page,
}) => {
  await page.setViewportSize(COMPACT_LANDSCAPE);
  await page.goto("/?seed=ps-phone-redirect");
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(900);

  await page.evaluate(() => {
    const game = (window as any).__psGame;
    for (const active of game.scene.getScenes(true) as any[]) {
      game.scene.stop(active.scene.key);
    }
    game.scene.start("RestScene", {
      dinosaur: "deinonychus",
      returnScene: "MenuScene",
    });
  });
  // A fresh run opens the field guide first; an existing run goes to the map.
  await expect
    .poll(
      async () => (await gameSnapshot(page)).scenes,
      { message: "RestScene redirects to a bound scene" },
    )
    .toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^(MapScene|HowToScene)$/),
      ]),
    );
  const bound = await page.evaluate(
    () => (window as any).__psPortraitPanel?.boundScene ?? null,
  );
  expect(bound, "deck rebinds to the scene that actually started").toMatch(
    /^(MapScene|HowToScene)$/,
  );
  await expectReadable(page, "scene after RestScene redirect");
});

/**
 * Regression: the suppression wrapper must not overwrite scene-owned
 * visibility. A text the scene explicitly hides while compact must stay hidden
 * after rotating back out to a normal landscape viewport, and one it shows
 * must come back visible.
 */
test("compact landscape restores scene-owned text visibility [phone]", async ({
  page,
}) => {
  await page.setViewportSize(COMPACT_LANDSCAPE);
  await page.goto("/?seed=ps-phone-visibility");
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(900);

  const probes = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene("MenuScene");
    const texts = scene.children.list.filter(
      (o: any) => typeof o.text === "string" && o.text.trim(),
    );
    if (texts.length < 2) throw new Error("need two menu texts for the probe");
    const [hideProbe, showProbe] = texts;
    hideProbe.name = "psHideProbe";
    showProbe.name = "psShowProbe";
    // Scene-owned changes while the deck is active. The wrapper must remember
    // them, not the effective suppressed visibility.
    hideProbe.setVisible(false);
    showProbe.setVisible(true);
    return [hideProbe.name, showProbe.name];
  });

  // Let POST_STEP re-apply suppression after the scene-owned changes.
  await page.waitForTimeout(300);
  await page.setViewportSize(LANDSCAPE);
  await page.waitForTimeout(300);
  const restored = await page.evaluate((names: string[]) => {
    const scene = (window as any).__psGame.scene.getScene("MenuScene");
    return names.map((name) => {
      const text = scene.children.getByName(name);
      return !!text && text.visible;
    });
  }, probes);
  expect(restored, "scene-owned visibility is preserved on rotate-out").toEqual([
    false,
    true,
  ]);
});

/**
 * The floor must hold through a real combat resolution and trait pick, not
 * just a synthetic scene jump. Drive the fight from the HTML deck, then check
 * the rewards deck and the trait it offers before continuing.
 */
test("compact landscape stays readable through a real combat win and trait pick [phone]", async ({
  page,
}) => {
  await page.setViewportSize(COMPACT_LANDSCAPE);
  await page.goto("/?seed=ps-phone-real-combat");
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(900);
  const panel = page.locator('[data-testid="ps-portrait-panel"]');

  // Walk to combat through the deck, exactly as a phone player would.
  await expectPanelBound(page, "MenuScene");
  await panel.locator('[data-action="start"]').click();
  await waitForScene(page, "CharacterSelectScene");
  await expectPanelBound(page, "CharacterSelectScene");
  await selectSpeciesFromDeck(page);
  await panel.locator('[data-action="start"]').click();
  await expect
    .poll(async () => (await gameSnapshot(page)).scenes, { timeout: 15_000 })
    .toContain("HowToScene");
  await expectPanelBound(page, "HowToScene");
  await panel.locator('[data-action="continue"]').click();
  await waitForScene(page, "MapScene");
  await expectPanelBound(page, "MapScene");
  await panel.locator('button[data-action^="node_"]').first().click();
  await waitForScene(page, "CombatScene");
  await expectPanelBound(page, "CombatScene");

  // All four actions must be on screen when combat opens, not merely
  // reachable after scrolling the deck.
  for (const id of ["attack", "defend", "ability", "flee"]) {
    const action = panel.locator(`[data-action="${id}"]`);
    await expect(action).toBeVisible();
    const box = await action.boundingBox();
    expect(box, `${id} has a layout box`).not.toBeNull();
    expect(box!.y + box!.height, `${id} is on screen`).toBeLessThanOrEqual(
      COMPACT_LANDSCAPE.height,
    );
  }
  await expectReadable(page, "combat entry");

  // Fight for real from the deck until the battle resolves. The fight can end
  // between the scene check and the action probe: the deck then rebinds to
  // RewardsScene and the attack button no longer exists, so every probe is
  // bounded and the loop re-checks the scene instead of waiting on a locator
  // that will never resolve.
  let resolved = false;
  for (let turn = 0; turn < 80; turn++) {
    const scenes = (await gameSnapshot(page)).scenes;
    if (scenes.includes("RewardsScene") || scenes.includes("GameOverScene")) {
      resolved = true;
      break;
    }
    if (!scenes.includes("CombatScene")) {
      // A transition is in flight; give the settlement animation a moment.
      await page.waitForTimeout(500);
      continue;
    }
    const attack = panel.locator('[data-action="attack"]');
    const defend = panel.locator('[data-action="defend"]');
    const attackEnabled = await attack.isEnabled({ timeout: 1_000 }).catch(() => false);
    const action = attackEnabled ? attack : defend;
    const enabled = await action.isEnabled({ timeout: 1_000 }).catch(() => false);
    if (!enabled) break;
    await action.click({ timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(900);
  }
  // Enemy death plays a short settlement animation before RewardsScene opens;
  // wait for the transition instead of requiring it inside the turn loop.
  await expect
    .poll(
      async () =>
        (await gameSnapshot(page)).scenes.some(
          (s) => s === "RewardsScene" || s === "GameOverScene",
        ),
      { timeout: 15_000, message: "combat resolves into rewards or game over" },
    )
    .toBe(true);
  expect(resolved || (await gameSnapshot(page)).scenes.some((s) =>
    s === "RewardsScene" || s === "GameOverScene"), "combat resolved from the HTML deck").toBe(true);
  if (!(await gameSnapshot(page)).scenes.includes("RewardsScene")) return;

  await expectPanelBound(page, "RewardsScene");
  await expectReadable(page, "rewards after a real win");
  // Pick a real trait offer, then verify the deck still meets the floor with
  // the chosen trait reflected in the live binding.
  const traits = panel.locator('button[data-action^="trait_"]');
  const traitCount = await traits.count();
  expect(traitCount, "rewards offers traits").toBeGreaterThan(0);
  for (let i = 0; i < traitCount; i++) {
    if (await traits.nth(i).isEnabled()) {
      await traits.nth(i).click();
      break;
    }
  }
  await expectReadable(page, "rewards after trait pick");
  await panel.locator('[data-action="continue"]').click();
  await waitForScene(page, "MapScene");
  await expectReadable(page, "map after rewards");
});

/**
 * A valid Rest Site must be playable from the deck, including its separate
 * STUDY FOSSILS trait offer. The old test only covered the invalid redirect.
 */
test("compact landscape keeps a real Rest Site readable [phone]", async ({
  page,
}) => {
  await page.setViewportSize(COMPACT_LANDSCAPE);
  await page.goto("/?seed=ps-phone-rest");
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(900);
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await panel.locator('[data-action="start"]').click();
  await waitForScene(page, "CharacterSelectScene");
  await selectSpeciesFromDeck(page);
  await panel.locator('[data-action="start"]').click();
  await expect
    .poll(async () => (await gameSnapshot(page)).scenes, { timeout: 15_000 })
    .toContain("HowToScene");
  await panel.locator('[data-action="continue"]').click();
  await waitForScene(page, "MapScene");

  // Force the first node to a rest site. The run starts with no fossils, so
  // REST is the enabled choice; STUDY is still present and readable.
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene("MapScene");
    const node = scene.nodes?.[0]?.[0];
    if (!node) throw new Error("no first map node");
    node.type = "rest";
    node.available = true;
  });
  await panel.locator('button[data-action^="node_"]').first().click();
  await waitForScene(page, "RestScene");
  await expectPanelBound(page, "RestScene");
  await expectReadable(page, "rest site choices");
  for (const id of ["rest_rest", "rest_train", "rest_study"]) {
    await expect(panel.locator(`[data-action="${id}"]`)).toBeVisible();
  }
  await panel.locator('[data-action="rest_rest"]').click();
  await waitForScene(page, "MapScene", 20_000);
  await expectReadable(page, "map after rest");
});

/**
 * Regression: the SOUND toggle must repaint its label after a tap. At 923be2c
 * the label was captured when the binding was built, so two taps flipped the
 * persisted mute while the deck still read "SOUND: ON". The canvas pill is
 * suppressed in compact landscape, so the deck label is the only state the
 * player sees.
 */
test("compact landscape sound toggle repaints its label after each tap [phone]", async ({
  page,
}) => {
  await page.setViewportSize(COMPACT_LANDSCAPE);
  await page.goto("/?seed=ps-phone-sound");
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(900);
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await expectPanelBound(page, "MenuScene");

  const sound = panel.locator('[data-action="sound"]');
  await expect(sound).toBeVisible();
  const readMuted = (): Promise<boolean> =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("primordial_swamp_save_v1") ?? "{}")?.settings?.muted ?? false,
    );
  const before = await readMuted();
  await expect(sound).toContainText(before ? /SOUND: OFF/i : /SOUND: ON/i);

  await sound.click();
  await expect(sound).toContainText(before ? /SOUND: ON/i : /SOUND: OFF/i);
  expect(await readMuted(), "a tap flips the persisted mute").toBe(!before);

  await sound.click();
  await expect(sound).toContainText(before ? /SOUND: OFF/i : /SOUND: ON/i);
  await expectReadable(page, "menu after sound toggles");
});

/**
 * Regression: the Rest Site's separate STUDY FOSSILS trait offer must be
 * readable and playable from the deck. The old test only reached the invalid
 * redirect and never opened the offer.
 */
test("compact landscape study-fossils offer is readable and pickable [phone]", async ({
  page,
}) => {
  await page.setViewportSize(COMPACT_LANDSCAPE);
  await page.goto("/?seed=ps-phone-study");
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(900);
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await panel.locator('[data-action="start"]').click();
  await waitForScene(page, "CharacterSelectScene");
  await selectSpeciesFromDeck(page);
  await panel.locator('[data-action="start"]').click();
  await expect
    .poll(async () => (await gameSnapshot(page)).scenes, { timeout: 15_000 })
    .toContain("HowToScene");
  await panel.locator('[data-action="continue"]').click();
  await waitForScene(page, "MapScene");

  // Fund the saved run, reload and continue, so the Rest Site's spendable
  // fossil balance covers STUDY FOSSILS (the scene reads GameStateManager).
  await page.evaluate(() => {
    const key = "primordial_swamp_save_v1";
    const save = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!save?.currentRun) throw new Error("no saved run to fund");
    save.currentRun.fossilsCollected = 40;
    save.currentRun.fossilsSpent = 0;
    save.currentRun.pendingRestNodeId = undefined;
    localStorage.setItem(key, JSON.stringify(save));
  });
  await page.reload();
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(700);
  await expectPanelBound(page, "MenuScene");
  await panel.locator('[data-action="continue"]').click();
  await waitForScene(page, "MapScene", 20_000);
  await expectPanelBound(page, "MapScene");
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene("MapScene");
    const node = scene.nodes?.[0]?.[0];
    if (!node) throw new Error("no first map node");
    node.type = "rest";
    node.available = true;
  });
  await panel.locator('button[data-action^="node_"]').first().click();
  await waitForScene(page, "RestScene");
  await expectPanelBound(page, "RestScene");
  await expectReadable(page, "rest site with study offer");

  const study = panel.locator('[data-action="rest_study"]');
  await expect(study).toBeVisible();
  await expect(study).toBeEnabled();
  await study.click();
  await expect(panel.locator('[data-role="title"]')).toContainText(/STUDY FOSSILS/i);
  // The study offer rebuilds the canvas navigation, which draws its keyboard
  // hint text a tick later; wait for the next rendered frame so the audit
  // measures what is on screen after suppression has run.
  await page.waitForTimeout(120);
  await expectReadable(page, "study trait offer");

  const traits = panel.locator('button[data-action^="trait_"]');
  await expect(traits.first()).toBeVisible();
  await traits.first().click();
  await expect(panel.locator('[data-action="continue"]')).toBeEnabled();
  await panel.locator('[data-action="continue"]').click();
  await waitForScene(page, "MapScene", 20_000);
  await expectReadable(page, "map after study");
});

/**
 * Rotating while the field guide is open must not expose the paused parent's
 * tiny canvas copy through the translucent backdrop.
 */
test("compact landscape guide resize keeps the paused scene suppressed [phone]", async ({
  page,
}) => {
  await page.setViewportSize(COMPACT_LANDSCAPE);
  await page.goto("/?seed=ps-phone-guide-resize");
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(900);
  const panel = page.locator('[data-testid="ps-portrait-panel"]');
  await panel.locator('[data-action="start"]').click();
  await waitForScene(page, "CharacterSelectScene");
  await selectSpeciesFromDeck(page);
  await panel.locator('[data-action="start"]').click();
  await expect
    .poll(async () => (await gameSnapshot(page)).scenes, { timeout: 15_000 })
    .toContain("HowToScene");
  await expectPanelBound(page, "HowToScene");
  await expectReadable(page, "guide before resize");

  // Resize within compact landscape while the guide is open.
  await page.setViewportSize({ width: 740, height: 340 });
  await page.waitForTimeout(300);
  await expectPanelBound(page, "HowToScene");
  await expectReadable(page, "guide after resize");

  // Rotate out and back: the guide's own text must be restored afterwards.
  await page.setViewportSize(LANDSCAPE);
  await page.waitForTimeout(300);
  await page.setViewportSize(COMPACT_LANDSCAPE);
  await page.waitForTimeout(300);
  await expectReadable(page, "guide after rotate round-trip");
});

/**
 * Regression: with a saved run the menu must still expose every command and
 * the overwrite warning in compact landscape. At 728b6a0 the deck showed only
 * START NEW RUN while CONTINUE RUN, CODEX and SETTINGS were unlabeled boxes
 * and the warning disappeared with the suppressed canvas copy.
 */
test("compact landscape saved-run menu keeps every command readable [phone]", async ({
  page,
}) => {
  await page.setViewportSize(COMPACT_LANDSCAPE);
  await page.goto("/?seed=ps-phone-saved-menu");
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(900);
  const panel = page.locator('[data-testid="ps-portrait-panel"]');

  // Play far enough to persist a run: title -> species -> map.
  await panel.locator('[data-action="start"]').click();
  await waitForScene(page, "CharacterSelectScene");
  await selectSpeciesFromDeck(page);
  await panel.locator('[data-action="start"]').click();
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const raw = localStorage.getItem("primordial_swamp_save_v1");
          return Boolean(raw && JSON.parse(raw)?.currentRun);
        }),
      { timeout: 20_000, message: "a run is persisted in localStorage" },
    )
    .toBe(true);
  // A fresh run opens the field guide first; its deck action closes it.
  await expect
    .poll(async () => (await gameSnapshot(page)).scenes, { timeout: 15_000 })
    .toContain("HowToScene");
  await expectPanelBound(page, "HowToScene");
  await panel.locator('[data-action="continue"]').click();
  await waitForScene(page, "MapScene");

  // Back to the title with the run still saved.
  await page.goto("/?seed=ps-phone-saved-menu");
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(900);
  await expectPanelBound(page, "MenuScene");

  // Every command is a labeled, enabled control in the deck.
  for (const [id, label] of [
    ["continue", /CONTINUE RUN/i],
    ["start", /START NEW RUN/i],
    ["codex", /CODEX/i],
    ["settings", /SETTINGS/i],
  ] as const) {
    const action = panel.locator(`[data-action="${id}"]`);
    await expect(action, `saved-run menu carries ${id}`).toBeVisible();
    await expect(action).toBeEnabled();
    await expect(action).toContainText(label);
  }
  // The overwrite warning lives in the deck decision, not only the canvas.
  await expect(panel).toContainText(/overwrites/i);
  await expectReadable(page, "saved-run menu");
});

/**
 * Regression: compact mode must never shrink the canvas to a sliver. At
 * 320x300 the 300px deck would leave a 20x11px canvas; portraitShell gates
 * compact mode on a usable canvas width so the full-stage layout stays.
 */
test("narrow landscape below the usable width keeps the full-stage canvas [phone]", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 300 });
  await page.goto("/?seed=ps-phone-too-narrow");
  await waitForScene(page, "MenuScene");
  await page.waitForTimeout(600);

  const state = await page.evaluate(() => {
    const canvas = document.querySelector("canvas")!.getBoundingClientRect();
    const panel = document.querySelector('[data-testid="ps-portrait-panel"]') as HTMLElement;
    return {
      compactDeck: document.body.dataset.psCompactDeck ?? "false",
      panelDisplay: getComputedStyle(panel).display,
      canvasWidth: Math.round(canvas.width),
      canvasHeight: Math.round(canvas.height),
    };
  });
  expect(state.compactDeck, "compact mode is disabled without a usable canvas width").toBe("false");
  expect(state.panelDisplay, "the side deck is not shown").toBe("none");
  // The full 1280x720 stage still fits the viewport width (320x180), not 20px.
  expect(state.canvasWidth).toBeGreaterThanOrEqual(300);
  expect(state.canvasHeight).toBeGreaterThanOrEqual(150);
});
