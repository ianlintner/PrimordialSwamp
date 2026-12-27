/**
 * Layout-bounds regression spec (epic PS-LOOK).
 *
 * At 1280x720 every visible Text / Rectangle / Image of a scene must sit
 * inside the canvas, and objects that belong to a panel must sit inside that
 * panel. The scan reads real Phaser display objects via `window.__psGame`
 * (see `layoutOffenders` in e2e/helpers.ts; the pure maths is in
 * e2e/layoutBounds.ts and unit-tested by test/e2e/layoutBounds.test.ts).
 *
 * Panel mechanism (keep it this simple):
 *   1. Name the panel's background rectangle `panel:<id>`; its world bounds
 *      are the panel bounds.
 *   2. Mark members with `obj.setData('panel', '<id>')`. Children of a
 *      container inherit the nearest ancestor's `panel` data, so tagging a
 *      card container covers everything in it.
 *   3. `setData('panelExempt', true)` limits an object to the canvas check
 *      (use for drop shadows only).
 * A member that names a panel with no `panel:<id>` object fails the spec.
 *
 * Offenders are reported by scene, type, name and text with per-edge pixels.
 *
 * CodexScene was added by PS-LOOK 3/5; CombatScene by PS-LOOK 4/5 (pairwise
 * widget non-overlap, log containment/trimming, elite and boss art).
 * MapScene was added by PS-LOOK 2/5 (fresh run, mid-run traits, edge depths).
 */
import { expect, test, type Page } from '@playwright/test';
import {
  assertTextInsidePanel,
  capture,
  clickWhere,
  dismissHowTo,
  formatOffenders,
  gameSnapshot,
  layoutOffenders,
  waitForScene
} from './helpers';

const SEED = 'ps-look-layout';
const UNLOCKABLE_SPECIES = [
  'deinonychus', 'ankylosaurus', 'pteranodon', 'tyrannosaurus', 'spinosaurus', 'pachycephalosaurus',
  'utahraptor', 'carnotaurus', 'parasaurolophus', 'troodon', 'baryonyx', 'compsognathus'
];

async function expectNoOffenders(page: Page, sceneKeys: string[]): Promise<void> {
  const offenders = await layoutOffenders(page, sceneKeys);
  // Compare the formatted report so a failure prints one readable line per offender.
  expect(formatOffenders(offenders), `${offenders.length} layout offender(s)`).toBe('');
}

async function openMenu(page: Page): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1500); // entrance tweens settle
}

async function openCharacterSelect(page: Page): Promise<void> {
  await openMenu(page);
  await clickWhere(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN')
  );
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(1500);
}

/** Advance the species pager `steps` times, waiting for the card tween each hop. */
async function nextSpeciesPage(page: Page, steps = 1): Promise<void> {
  for (let i = 0; i < steps; i++) {
    await clickWhere(page, 'NEXT', (c) =>
      c.scene === 'CharacterSelectScene' && c.parentName === 'pageNext' && /NEXT/.test(c.label)
    );
    await page.waitForTimeout(350);
  }
}

async function openMap(page: Page): Promise<void> {
  await openCharacterSelect(page);
  await clickWhere(page, 'a dinosaur card', (c) =>
    c.scene === 'CharacterSelectScene' && c.name.startsWith('panel:card-')
  );
  await clickWhere(page, 'START RUN', (c) =>
    c.scene === 'CharacterSelectScene' && c.label === 'START RUN'
  );
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(700);
}

/** Load a saved run with a long trait list without playing eight fights. */
async function openMapWithTraits(page: Page, traitIds: string[]): Promise<void> {
  await openMap(page);
  await page.evaluate((ids) => {
    const key = 'primordial_swamp_save_v1';
    const raw = localStorage.getItem(key);
    if (!raw) throw new Error('no saved run to extend');
    const save = JSON.parse(raw);
    const run = save.currentRun;
    run.traits = ids;
    run.depth = 3;
    run.fossilsCollected = 27;
    const first = run.mapNodes[0]?.[0];
    if (first) {
      run.currentNodeId = first.id;
      run.nodesVisited = [first.id];
    }
    localStorage.setItem(key, JSON.stringify(save));
  }, traitIds);
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'CONTINUE RUN', (c) =>
    c.scene === 'MenuScene' && c.label === 'CONTINUE RUN'
  );
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(700);
}

/**
 * Persist `reducedMotion = true` into the current save and reload into the
 * run's map. Throws a clear message if the save shape is missing instead of
 * a cryptic "Cannot set properties of undefined" deep inside evaluate().
 */
async function persistReducedMotionAndReload(page: Page): Promise<void> {
  await page.evaluate(() => {
    const key = 'primordial_swamp_save_v1';
    const raw = localStorage.getItem(key);
    if (!raw) throw new Error('no saved run to attach reducedMotion to');
    const save = JSON.parse(raw);
    if (!save.settings || typeof save.settings !== 'object') {
      throw new Error('save.settings is missing — save schema changed?');
    }
    if (!save.settings.accessibility || typeof save.settings.accessibility !== 'object') {
      throw new Error('save.settings.accessibility is missing — save schema changed?');
    }
    save.settings.accessibility.reducedMotion = true;
    localStorage.setItem(key, JSON.stringify(save));
  });
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'CONTINUE RUN', (c) => c.scene === 'MenuScene' && c.label === 'CONTINUE RUN');
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(700);
}

/** A fresh save has three starters; unlock the rest so every card shows its kit. */
async function unlockAllSpecies(page: Page): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await page.evaluate((ids) => {
    const key = 'primordial_swamp_save_v1';
    const raw = localStorage.getItem(key);
    const save = raw ? JSON.parse(raw) : { currentRun: null, settings: {} };
    save.metaProgress = { ...(save.metaProgress ?? {}), unlockedDinosaurs: ids };
    localStorage.setItem(key, JSON.stringify(save));
  }, UNLOCKABLE_SPECIES);
}

/** Seed codex unlocks before the game boots, then open the Codex from the menu. */
async function openCodex(page: Page, unlockedIds: string[] = []): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await page.evaluate((ids) => {
    const key = 'primordial_swamp_save_v1';
    const raw = localStorage.getItem(key);
    const save = raw ? JSON.parse(raw) : { currentRun: null, settings: {} };
    save.metaProgress = { ...(save.metaProgress ?? {}), codexEntries: ids };
    localStorage.setItem(key, JSON.stringify(save));
  }, unlockedIds);
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(600);
  await clickWhere(page, 'CODEX', (c) =>
    c.scene === 'MenuScene' && c.label.includes('CODEX')
  );
  await waitForScene(page, 'CodexScene');
  await page.waitForTimeout(500);
}

test('layout: MapScene keeps the sidebar, nodes and hint inside the canvas', async ({ page }) => {
  await openMap(page);
  const nodes = (await gameSnapshot(page)).clickables.filter(
    (c) => c.scene === 'MapScene' && /^\d-\d$/.test(c.parentName)
  );
  expect(nodes.length, 'interactive map nodes').toBeGreaterThan(0);
  await expectNoOffenders(page, ['MapScene']);
});

test('layout: MapScene sidebar sections contain their own text', async ({ page }) => {
  await openMap(page);
  await expectNoOffenders(page, ['MapScene']);
  await assertTextInsidePanel(page, 'MapScene', 'statusPanel', [
    'statusHeaderText',
    'dinoNameText',
    'hpText',
    'staText',
    'depthText',
    'fossilText'
  ]);
  await assertTextInsidePanel(page, 'MapScene', 'legendPanel', [
    'legendHeaderText',
    'legendBossText',
    'mapHintText'
  ]);
  await assertTextInsidePanel(page, 'MapScene', 'traitsPanel', [
    'traitsHeaderText',
    'traitsHudText'
  ]);
});

test('layout: MapScene truncates a long trait list inside its panel', async ({ page }) => {
  const ids = [
    'thick_hide', 'sharp_claws', 'endurance', 'vitality', 'swift_reflexes',
    'camouflage', 'herbivore', 'regeneration', 'ambush', 'survival_instinct'
  ];
  await openMapWithTraits(page, ids);
  await capture(page, 'after-map-traits-1280.png');
  const hud = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const collect = (list: any[]): any => {
      for (const o of list) {
        if (o?.name === 'traitsHudText') return o;
        if (Array.isArray(o?.list)) {
          const found = collect(o.list);
          if (found) return found;
        }
      }
      return null;
    };
    const text = collect(scene?.children?.list ?? []);
    return { text: text?.text ?? '', bounds: text?.getBounds?.()?.toJSON?.() ?? null };
  });
  expect(hud.text).toContain('+');
  expect(hud.text).toContain('more');
  expect(hud.text.split('\n').length).toBeLessThanOrEqual(5);
  await expectNoOffenders(page, ['MapScene']);
  await assertTextInsidePanel(page, 'MapScene', 'traitsPanel', [
    'traitsHeaderText',
    'traitsHudText'
  ]);
});

test('layout: MapScene connection graphics render between background and nodes', async ({ page }) => {
  await openMap(page);
  const layering = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const result = { background: -1, connections: -1, highlight: -1, nodes: -1, pathCommands: 0, highlightCommands: 0 };
    const walk = (list: any[]): void => {
      for (const o of list) {
        if (o?.name === 'mapBackground') result.background = o.depth;
        if (o?.name === 'connectionGraphics') {
          result.connections = o.depth;
          result.pathCommands = o.commandBuffer?.length ?? 0;
        }
        if (o?.name === 'reachableEdges') {
          result.highlight = o.depth;
          result.highlightCommands = o.commandBuffer?.length ?? 0;
        }
        if (/^\d-\d$/.test(String(o?.name ?? ''))) result.nodes = o.depth;
        if (Array.isArray(o?.list)) walk(o.list);
      }
    };
    walk(scene?.children?.list ?? []);
    return result;
  });
  expect(layering.background, 'background depth').toBe(0);
  expect(layering.connections, 'connection graphics depth').toBe(1);
  expect(layering.highlight, 'reachable edge graphics depth').toBe(1);
  expect(layering.nodes, 'node container depth').toBe(2);
  expect(layering.pathCommands, 'paths are drawn').toBeGreaterThan(0);
  expect(layering.highlightCommands, 'reachable paths are drawn').toBeGreaterThan(0);
});

test('layout: MenuScene stays inside the canvas', async ({ page }) => {
  await openMenu(page);
  await expectNoOffenders(page, ['MenuScene']);
});

test('layout: CharacterSelectScene cards keep every stat inside their card', async ({ page }) => {
  await openCharacterSelect(page);
  const cards = (await gameSnapshot(page)).clickables.filter(
    (c) => c.scene === 'CharacterSelectScene' && c.name.startsWith('panel:card-')
  );
  expect(cards.length, 'every dinosaur card is on screen and clickable').toBeGreaterThanOrEqual(3);
  await expectNoOffenders(page, ['CharacterSelectScene']);
  await capture(page, 'after-character-select-dinoart.png');
});

test('layout: CharacterSelectScene biome toggle is centered at 640,118 and 360x52', async ({ page }) => {
  await openCharacterSelect(page);
  const toggle = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    const bg = scene.children.list
      .flatMap((child: any) => Array.isArray(child.list) ? child.list : [child])
      .find((child: any) => child.name === 'biomeToggle');
    if (!bg) return null;
    const bounds = bg.getBounds();
    const label = scene.children.list
      .flatMap((child: any) => Array.isArray(child.list) ? child.list : [child])
      .find((child: any) => child.name === 'biomeToggleLabel');
    return { x: bounds.centerX, y: bounds.centerY, w: bounds.width, h: bounds.height, text: label?.text };
  });
  expect(toggle, 'the canvas toggle exists').toBeTruthy();
  expect(toggle!.x).toBeCloseTo(640, 0);
  expect(toggle!.y).toBeCloseTo(118, 0);
  expect(toggle!.w).toBeCloseTo(360, 0);
  expect(toggle!.h).toBeCloseTo(52, 0);
  expect(toggle!.text).toBe('BIOME: Coastal Wetlands ↔');
  await expectNoOffenders(page, ['CharacterSelectScene']);
});

/** Read-only bounds probe for the header and biome toggle. */
async function headerBounds(page: Page): Promise<{
  header: { name: string; text: string; top: number; bottom: number }[];
  toggleTop: number;
}> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    const out = { header: [] as { name: string; text: string; top: number; bottom: number }[], toggleTop: -1 };
    const walk = (objects: any[]): void => {
      for (const object of objects ?? []) {
        if (object?.name === 'titleMain' || object?.name === 'unlockBanner' || object?.name === 'titleShadow') {
          const box = object.getBounds();
          out.header.push({
            name: object.name,
            text: object.text ?? '',
            top: box.top,
            bottom: box.bottom
          });
        }
        if (object?.name === 'biomeToggle' && object?.type === 'Rectangle') {
          out.toggleTop = object.getBounds().top;
        }
        if (Array.isArray(object?.list)) walk(object.list);
      }
    };
    walk(scene?.children?.list ?? []);
    return out;
  });
}

async function expectHeaderClearance(page: Page, where: string): Promise<void> {
  const { header, toggleTop } = await headerBounds(page);
  expect(header.length, `${where}: header text found`).toBeGreaterThan(0);
  expect(toggleTop, `${where}: biome toggle found`).toBeGreaterThan(0);
  for (const entry of header) {
    expect(toggleTop - entry.bottom, `${where}: ${entry.name} clears the toggle by >=16px`).toBeGreaterThanOrEqual(16);
  }
}

test('layout: CharacterSelectScene header clears the biome toggle on normal entry', async ({ page }) => {
  await openCharacterSelect(page);
  await expectHeaderClearance(page, 'normal entry');
  await expectNoOffenders(page, ['CharacterSelectScene']);
});

test('layout: CharacterSelectScene unlock banner clears the biome toggle', async ({ page }) => {
  await page.goto(`/?seed=${SEED}`);
  await page.evaluate(() => sessionStorage.setItem(
    'primordial_swamp_unlock_banner',
    'Unlocked: Spinosaurus, Tyrannosaurus Rex, Utahraptor, Pachycephalosaurus, Ankylosaurus'
  ));
  await waitForScene(page, 'MenuScene');
  await clickWhere(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN')
  );
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(300);
  const { header } = await headerBounds(page);
  expect(header.some((entry) => entry.name === 'unlockBanner'), 'unlock banner rendered').toBe(true);
  await expectHeaderClearance(page, 'unlock entry');
  await expectNoOffenders(page, ['CharacterSelectScene']);
});

test('layout: CharacterSelectScene longest unlock banner still clears the biome toggle', async ({ page }) => {
  await page.goto(`/?seed=${SEED}`);
  // Every gated species in one banner: the longest legal banner. It must stay
  // inside the header strip above the toggle; `validateStoredBanner` accepts
  // only canonical names, so this is also the widest message reachable.
  const bannerText = 'Unlocked: Tyrannosaurus Rex, Spinosaurus, Pachycephalosaurus, Utahraptor, ' +
    'Therizinosaurus, Carnotaurus, Parasaurolophus, Troodon, Baryonyx, Compsognathus';
  await page.evaluate((msg) => sessionStorage.setItem('primordial_swamp_unlock_banner', msg), bannerText);
  await waitForScene(page, 'MenuScene');
  await clickWhere(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN')
  );
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(300);
  const { header, toggleTop } = await headerBounds(page);
  const banner = header.find((entry) => entry.name === 'unlockBanner');
  expect(banner, 'banner rendered').toBeTruthy();
  // The longest legal banner (all gated names) must fit on one line: with a
  // 1200px wordWrap no valid `Unlocked: ...` message can wrap, so the banner's
  // single-line bottom edge is the real worst case and must clear the toggle.
  const lines = banner!.text.split('\n').length;
  expect(lines, `longest banner stays single-line (${lines} line(s))`).toBe(1);
  expect(toggleTop - banner!.bottom, 'banner clears the toggle by >=16px').toBeGreaterThanOrEqual(16);
  await expectNoOffenders(page, ['CharacterSelectScene']);
});

test('layout: CharacterSelectScene leaves a gap between stat rows and the description', async ({ page }) => {
  await openCharacterSelect(page);
  const gaps = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    const result: { card: string; statsBottom: number; descTop: number }[] = [];
    for (const card of scene.children.list as any[]) {
      if (card.type !== 'Container' || !String(card.getData?.('panel')).startsWith('card-')) continue;
      const rows: any[] = [];
      let description: any = null;
      const walk = (list: any[]): void => {
        for (const o of list) {
          if (Array.isArray(o.list)) walk(o.list);
          if (typeof o.name === 'string' && o.name.startsWith('statBar')) rows.push(o);
          if (typeof o.text === 'string' && o.style?.fontSize === '12px' && o.text.length > 60) description = o;
        }
      };
      walk(card.list);
      result.push({
        card: card.getData('panel'),
        statsBottom: Math.max(...rows.map((o) => o.getBounds().bottom)),
        descTop: description ? description.getBounds().top : -1
      });
    }
    return result;
  });
  expect(gaps.length).toBeGreaterThanOrEqual(3);
  for (const g of gaps) {
    expect(g.descTop, `${g.card}: description found`).toBeGreaterThan(0);
    expect(g.descTop - g.statsBottom, `${g.card}: gap below stat bars`).toBeGreaterThanOrEqual(8);
  }
});

test('layout: CharacterSelectScene descriptions keep bottom padding inside every card on every page', async ({ page }) => {
  await openCharacterSelect(page);
  // Probe every page, not just the default starter page: pages 2-5 hold the
  // locked cards (14px wrapped unlock requirements) that prompted the audit.
  const pageCount = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    return scene?.pageCount ?? 0;
  });
  expect(pageCount, 'page count reported').toBeGreaterThan(0);

  const allCards: string[] = [];
  for (let p = 0; p < pageCount; p++) {
    if (p > 0) await nextSpeciesPage(page);
    const gaps = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
      const out: { card: string; locked: boolean; padding: number }[] = [];
      for (const card of scene.children.list as any[]) {
        if (card.type !== 'Container' || !String(card.getData?.('panel')).startsWith('card-')) continue;
        const panel = card.list.find((o: any) => o.name === `panel:${card.getData('panel')}`);
        const description = card.list.find((o: any) =>
          typeof o.name === 'string' && o.name.startsWith('description:')
        );
        if (!panel || !description) continue;
        const bg = card.list.find((o: any) => o.input?.enabled);
        out.push({
          card: card.getData('panel'),
          locked: !bg,
          padding: panel.getBounds().bottom - description.getBounds().bottom
        });
      }
      return out;
    });
    expect(gaps.length, `page ${p + 1} has cards with named descriptions`).toBeGreaterThanOrEqual(1);
    for (const gap of gaps) {
      expect(gap.padding, `${gap.card} (${gap.locked ? 'locked' : 'selectable'}): bottom padding`).toBeGreaterThanOrEqual(8);
      allCards.push(`${gap.card}:${gap.locked ? 'locked' : 'selectable'}`);
    }
  }
  // Sanity: the sweep must have visited a locked card (the overflow class this
  // test exists to catch) and a selectable one, not just the 3 starters.
  expect(allCards.some((id) => id.endsWith(':locked')), `swept a locked card across ${allCards.join(', ')}`).toBe(true);
  expect(allCards.some((id) => id.endsWith(':selectable')), 'swept a selectable card').toBe(true);
});

test('layout: every unlocked CharacterSelectScene card fits the four-line kit budget', async ({ page }) => {
  await unlockAllSpecies(page);
  await openCharacterSelect(page);
  const pageCount = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    return scene?.pageCount ?? 0;
  });
  expect(pageCount, 'page count reported').toBeGreaterThan(0);

  const unlocked: Array<{ card: string; lines: number }> = [];
  let lockedCount = 0;
  for (let p = 0; p < pageCount; p++) {
    if (p > 0) await nextSpeciesPage(page);
    const rows = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
      const out: Array<{ card: string; lines: number; locked: boolean }> = [];
      for (const card of scene.children.list as any[]) {
        if (card.type !== 'Container' || !String(card.getData?.('panel')).startsWith('card-')) continue;
        const bg = card.list.find((o: any) => o.input?.enabled);
        const description = card.list.find((o: any) =>
          typeof o.name === 'string' && o.name.startsWith('description:')
        );
        if (!description) continue;
        const wrapped = typeof description.getWrappedText === 'function'
          ? description.getWrappedText()
          : String(description.text).split('\n');
        out.push({ card: card.getData('panel'), lines: wrapped.length, locked: !bg });
      }
      return { page: scene.getActivePage?.() ?? -1, out };
    });
    for (const row of rows.out) {
      if (row.locked) lockedCount++;
      else unlocked.push({ card: row.card, lines: row.lines });
    }
    console.log(`page ${p} (scene page ${rows.page}): ${rows.out.map((r) => `${r.card}=${r.lines}${r.locked ? '(locked)' : ''}`).join(' ')}`);
  }

  // 12 unlocked species plus the one gated species: every card was swept.
  expect(lockedCount, 'locked cards swept alongside the unlocked ones').toBeGreaterThanOrEqual(1);
  expect(unlocked.length, `swept ${unlocked.map((r) => r.card).join(', ')}`).toBeGreaterThanOrEqual(12);
  for (const row of unlocked) {
    expect(row.lines, `${row.card}: kit copy wraps to <= 4 lines`).toBeGreaterThan(0);
    expect(row.lines, `${row.card}: kit copy wraps to <= 4 lines`).toBeLessThanOrEqual(4);
  }
});

test('layout: CharacterSelectScene stays clean with a card selected', async ({ page }) => {
  await openCharacterSelect(page);
  await clickWhere(page, 'a dinosaur card', (c) =>
    c.scene === 'CharacterSelectScene' && c.name.startsWith('panel:card-')
  );
  await page.waitForTimeout(600);
  await expectNoOffenders(page, ['CharacterSelectScene']);

  // Selecting a card must not grow its copy out of the card or move its neighbours' copy.
  const measure = () => page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    return (scene.children.list as any[])
      .filter((card) => card.type === 'Container' && String(card.getData?.('panel')).startsWith('card-'))
      .filter((card) => card.list.some((o: any) => o.input?.enabled))
      .map((card) => {
        const text = card.list.find((o: any) => String(o.name).startsWith('description:'));
        const panel = card.list.find((o: any) => o.input?.enabled);
        return {
          card: card.getData('panel') as string,
          lines: text.getWrappedText().length as number,
          y: text.y as number,
          padding: (panel.height / 2 - (text.y + text.height)) as number
        };
      });
  });
  const before = await measure();
  expect(before.length).toBeGreaterThanOrEqual(2);
  for (const { card } of before) {
    await clickWhere(page, card, (c) => c.scene === 'CharacterSelectScene' && c.name === `panel:${card}`);
    await page.waitForTimeout(500);
    for (const [index, row] of (await measure()).entries()) {
      expect(row.lines, `${row.card} with ${card} selected: lines`).toBeLessThanOrEqual(4);
      expect(row.padding, `${row.card} with ${card} selected: bottom padding`).toBeGreaterThanOrEqual(8);
      expect(row.y, `${row.card} with ${card} selected: copy stays put`).toBe(before[index].y);
    }
  }
});

test('layout: SettingsScene panels contain labels, sliders, toggles and readouts', async ({ page }) => {
  await openMenu(page);
  await clickWhere(page, 'SETTINGS', (c) =>
    c.scene === 'MenuScene' && c.label.includes('SETTINGS')
  );
  await waitForScene(page, 'SettingsScene');
  await page.waitForTimeout(800);
  await expectNoOffenders(page, ['SettingsScene']);

  const texts = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('SettingsScene');
    return (scene.children.list as any[])
      .map((o) => (typeof o.text === 'string' ? o.text : ''))
      .filter(Boolean);
  });
  expect(texts.join('|')).not.toMatch(/coming soon/i);

  const names = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('SettingsScene');
    const out: string[] = [];
    const walk = (objects: any[]): void => {
      for (const object of objects ?? []) {
        if (typeof object?.name === 'string' && object.name.startsWith('settings:')) out.push(object.name);
        if (Array.isArray(object?.list)) walk(object.list);
      }
    };
    walk(scene?.children?.list ?? []);
    return out;
  });
  for (const control of ['masterVolume', 'musicVolume', 'sfxVolume', 'muted', 'highContrast', 'reducedMotion']) {
    expect(names, `${control} has a descriptive accessible name`).toContain(`settings:${control}`);
  }
});

test('layout: HowToScene overlay panel contains its copy', async ({ page }) => {
  await openCharacterSelect(page);
  await clickWhere(page, 'a dinosaur card', (c) =>
    c.scene === 'CharacterSelectScene' && c.name.startsWith('panel:card-')
  );
  await clickWhere(page, 'START RUN', (c) =>
    c.scene === 'CharacterSelectScene' && c.label === 'START RUN'
  );
  await waitForScene(page, 'HowToScene');
  await page.waitForTimeout(600);
  await expectNoOffenders(page, ['HowToScene']);
  await dismissHowTo(page);
});

test('layout: CodexScene first page keeps locked rows and art inside panels', async ({ page }) => {
  await openCodex(page);
  await expectNoOffenders(page, ['CodexScene']);
  await assertTextInsidePanel(page, 'CodexScene', 'codex-list', [
    'codexPrev', 'codexPageLabel', 'codexNext'
  ]);
  await assertTextInsidePanel(page, 'CodexScene', 'codex-details', [
    'codexNameText', 'codexLockedText', 'codexLockedHintText', 'codexHintText'
  ]);
  const label = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CodexScene');
    return scene.children.getByName('codexPageLabel')?.text ?? '';
  });
  expect(label).toBe('PAGE 1/5');
  const codexView = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CodexScene');
    const panelBounds = (name: string) => {
      const b = scene.children.getByName(name)?.getBounds?.();
      return b ? { top: b.top, bottom: b.bottom } : null;
    };
    const rows: string[] = [];
    const walk = (objects: any[]): void => {
      for (const obj of objects ?? []) {
        if (obj?.getData?.('panel') === 'codex-list' && typeof obj?.text === 'string' && obj.text.trim()) {
          rows.push(obj.text.trim());
        }
        if (Array.isArray(obj?.list)) walk(obj.list);
      }
    };
    walk(scene?.children?.list ?? []);
    return {
      listPanel: panelBounds('panel:codex-list'),
      detailsPanel: panelBounds('panel:codex-details'),
      rows,
      detailsName: scene.children.getByName('codexNameText')?.text ?? ''
    };
  });
  for (const [name, panel] of Object.entries({ list: codexView.listPanel, details: codexView.detailsPanel })) {
    expect(panel, `${name} panel bounds`).not.toBeNull();
    expect(panel!.top, `${name} panel top >= 130`).toBeGreaterThanOrEqual(130);
    expect(panel!.bottom, `${name} panel bottom <= 630`).toBeLessThanOrEqual(630);
  }
  const lockedRows = codexView.rows.filter((text) => text.includes('[LOCKED]'));
  expect(lockedRows.length, 'locked rows exist').toBeGreaterThan(0);
  expect(lockedRows.every((text) => text === '??? [LOCKED]'), `locked rows hide names: ${lockedRows.join('|')}`).toBe(true);
  expect(codexView.detailsName).toBe('UNKNOWN SPECIES');
  await capture(page, 'codex-first-page-locked.png');
});

test('layout: CodexScene last page stays inside panels', async ({ page }) => {
  await openCodex(page);
  for (let i = 0; i < 4; i++) {
    await clickWhere(page, 'next codex page', (c) =>
      c.scene === 'CodexScene' && c.name === 'codexNext'
    );
    await page.waitForTimeout(120);
  }
  const label = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CodexScene');
    return scene.children.getByName('codexPageLabel')?.text ?? '';
  });
  expect(label).toBe('PAGE 5/5');
  await expectNoOffenders(page, ['CodexScene']);
  await assertTextInsidePanel(page, 'CodexScene', 'codex-list', [
    'codexPrev', 'codexPageLabel', 'codexNext'
  ]);
  await capture(page, 'codex-last-page.png');
});

test('layout: CodexScene unlocked selection shows stats inside its panel', async ({ page }) => {
  await openCodex(page, ['compsognathus_pack']);
  await expectNoOffenders(page, ['CodexScene']);
  await assertTextInsidePanel(page, 'CodexScene', 'codex-details', [
    'codexNameText', 'codexNotesHeaderText', 'codexFactText',
    'codexStat0', 'codexStat1', 'codexStat2', 'codexStat3'
  ]);
  const details = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CodexScene');
    return {
      name: scene.children.getByName('codexNameText')?.text ?? '',
      fact: scene.children.getByName('codexFactText')?.text ?? ''
    };
  });
  expect(details.name).toContain('COMPSOGNATHUS');
  expect(details.fact.length).toBeGreaterThan(20);
  await capture(page, 'codex-unlocked-selection.png');
});

// ---------------------------------------------------------------------------
// CombatScene (PS-LOOK 4/5)
// ---------------------------------------------------------------------------

/** Widgets that must never overlap one another (pairwise rectangle test). */
const COMBAT_WIDGETS = [
  'playerSprite', 'enemySprite', 'enemyIntentText', 'vsSeparator',
  'combatLogPanel', 'playerHealthPanel', 'enemyHealthPanel', 'playerStaminaPanel',
  'btn_attack', 'btn_defend', 'btn_ability', 'btn_flee', 'turnText'
] as const;

interface NamedBox { left: number; top: number; right: number; bottom: number; how: string }

/**
 * World bounds for each named CombatScene object, via getBounds(). A species
 * art container measures through its children; if nothing in it reports
 * bounds (a bare Graphics, which has no getBounds in Phaser) the declared
 * container size is used, and a bare Graphics falls back to the 140 px art
 * box centred on its position so the old silhouette is still measurable.
 */
async function combatBounds(page: Page, names: readonly string[]): Promise<Record<string, NamedBox | null>> {
  return page.evaluate((wanted) => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    const found: Record<string, any> = {};
    const walk = (list: any[]): void => {
      for (const o of list ?? []) {
        if (typeof o?.name === 'string' && wanted.includes(o.name) && !found[o.name]) found[o.name] = o;
        if (Array.isArray(o?.list)) walk(o.list);
      }
    };
    walk(scene?.children?.list ?? []);
    const out: Record<string, any> = {};
    for (const name of wanted) {
      const o = found[name];
      if (!o) { out[name] = null; continue; }
      const b = typeof o.getBounds === 'function' ? o.getBounds() : null;
      if (b && b.width > 0 && b.height > 0) {
        out[name] = { left: b.left, top: b.top, right: b.right, bottom: b.bottom, how: 'getBounds' };
        continue;
      }
      const w = Math.abs((o.width || 140) * (o.scaleX ?? 1));
      const h = Math.abs((o.height || 140) * (o.scaleY ?? 1));
      out[name] = {
        left: o.x - w / 2, top: o.y - h / 2, right: o.x + w / 2, bottom: o.y + h / 2,
        how: o.width ? 'declared size' : 'nominal 140px art box'
      };
    }
    return out;
  }, names as string[]);
}

const fmt = (b: NamedBox): string =>
  `[${Math.round(b.left)},${Math.round(b.top)} -> ${Math.round(b.right)},${Math.round(b.bottom)}] (${b.how})`;

function intersects(a: NamedBox, b: NamedBox): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** The single geometry assertion that failed on main: log text over the player art. */
async function expectLogClearOfPlayer(page: Page): Promise<void> {
  const b = await combatBounds(page, ['combatLogText', 'playerSprite']);
  expect(b.combatLogText, 'combatLogText exists').not.toBeNull();
  expect(b.playerSprite, 'playerSprite exists').not.toBeNull();
  expect(
    intersects(b.combatLogText!, b.playerSprite!),
    `combatLogText ${fmt(b.combatLogText!)} overlaps playerSprite ${fmt(b.playerSprite!)}`
  ).toBe(false);
}

async function expectCombatLayoutClean(page: Page): Promise<void> {
  await expectLogClearOfPlayer(page);
  await expectNoOffenders(page, ['CombatScene']);

  const b = await combatBounds(page, [...COMBAT_WIDGETS, 'combatLogText']);
  const missing = [...COMBAT_WIDGETS, 'combatLogText'].filter((n) => !b[n]);
  expect(missing, 'named combat widgets exist').toEqual([]);

  const overlaps: string[] = [];
  for (let i = 0; i < COMBAT_WIDGETS.length; i++) {
    for (let j = i + 1; j < COMBAT_WIDGETS.length; j++) {
      const [na, nb] = [COMBAT_WIDGETS[i], COMBAT_WIDGETS[j]];
      if (intersects(b[na]!, b[nb]!)) overlaps.push(`${na} ${fmt(b[na]!)} x ${nb} ${fmt(b[nb]!)}`);
    }
  }
  expect(overlaps.join('\n'), `${overlaps.length} overlapping combat widget pair(s)`).toBe('');

  const log = b.combatLogText!;
  const panel = b.combatLogPanel!;
  expect(
    log.left >= panel.left && log.top >= panel.top && log.right <= panel.right && log.bottom <= panel.bottom,
    `combatLogText ${fmt(log)} is contained in combatLogPanel ${fmt(panel)}`
  ).toBe(true);
}

async function openCombat(page: Page): Promise<void> {
  await openMap(page);
  await clickWhere(page, 'first available map node', (c) =>
    c.scene === 'MapScene' && /^0-/.test(c.parentName)
  );
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(800); // fade-in and first log line
}

async function art(page: Page): Promise<{ player: number; enemy: number }> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return {
      player: scene.children.getByName('playerSprite')?.alpha ?? -1,
      enemy: scene.children.getByName('enemySprite')?.alpha ?? -1
    };
  });
}

test('layout: CombatScene turn 1 keeps art, log, bars and buttons apart', async ({ page }) => {
  await openCombat(page);
  await capture(page, 'combat-turn1-1280.png');
  await expectCombatLayoutClean(page);
  expect(await art(page), 'combat art is fully opaque at rest').toEqual({ player: 1, enemy: 1 });
});

test('layout: CombatScene trims a full combat log inside its panel', async ({ page }) => {
  await openCombat(page);
  await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    const long =
      'The enemy lunges out of the reeds, snapping at your flank with a mouthful of serrated teeth!';
    for (let i = 0; i < 14; i++) {
      scene.addLog(i % 2 === 0 ? `${long} (#${i})` : `Short entry ${i}`);
    }
  });
  await page.waitForTimeout(200);
  await capture(page, 'combat-full-log-1280.png');
  await expectCombatLayoutClean(page);
  const text = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return scene.children.getByName('combatLogText')?.text ?? '';
  });
  expect(text.trim().length, 'at least one log line remains').toBeGreaterThan(0);
  expect(text, 'the newest entry is kept').toContain('Short entry 13');
});

for (const [nodeType, enemy] of [['elite', 'allosaurus'], ['boss', 'tyrannosaurus_boss']] as const) {
  test(`layout: CombatScene ${nodeType} combat (${enemy}) keeps widgets apart`, async ({ page }) => {
    await openCombat(page);
    // Layout-only seam: restart the live scene on an elite/boss encounter.
    await page.evaluate(({ enemy, nodeType }) => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      scene.scene.restart({ dinosaur: 'deinonychus', enemy, nodeType, nodeId: '4-0', traits: [] });
    }, { enemy, nodeType });
    await page.waitForTimeout(900);
    const id = await page.evaluate(() => (window as any).__psGame.scene.getScene('CombatScene').enemy?.id);
    expect(id).toBe(enemy);
    await capture(page, `combat-${nodeType}-1280.png`);
    await expectCombatLayoutClean(page);
    expect(await art(page)).toEqual({ player: 1, enemy: 1 });
  });
}

test('layout: CombatScene art stays put and opaque under reducedMotion', async ({ page }) => {
  await openCombat(page);
  // Movement is allowed to live on the outer sprite OR the child posture
  // pivot (lean/sway), so both must be counted everywhere.
  const countTweens = (): Promise<{ player: number; enemy: number; enemyPivot: number }> =>
    page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      const targets = (o: any) => [o, o?.getData?.('posturePivot')].filter(Boolean);
      const count = (name: string): number => {
        const o = scene.children.getByName(name);
        return targets(o).reduce((n, t) => n + scene.tweens.getTweensOf(t).length, 0);
      };
      const enemy = scene.children.getByName('enemySprite');
      return {
        player: count('playerSprite'),
        enemy: count('enemySprite'),
        enemyPivot: enemy?.getData?.('posturePivot')
          ? scene.tweens.getTweensOf(enemy.getData('posturePivot')).length : 0
      };
    });
  const idle = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    const o = (name: string) => scene.children.getByName(name);
    const count = (name: string): number => {
      const s = o(name);
      const pivot = s?.getData?.('posturePivot');
      return scene.tweens.getTweensOf(s).length + (pivot ? scene.tweens.getTweensOf(pivot).length : 0);
    };
    // Put the enemy on a lean intent so breathing + lean are both live.
    scene.intent = 'heavy';
    scene.applyIntentPosture();
    return { player: count('playerSprite'), enemy: count('enemySprite') };
  });
  expect(idle.player, 'idle breathing tween with motion allowed').toBeGreaterThan(0);
  expect(idle.enemy, 'idle breathing + lean tweens with motion allowed').toBeGreaterThan(0);

  // Persist reducedMotion, reload, and replay the same (uncommitted) fight.
  await persistReducedMotionAndReload(page);
  await clickWhere(page, 'first available map node', (c) =>
    c.scene === 'MapScene' && /^0-/.test(c.parentName)
  );
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(800);
  expect(await countTweens(), 'no movement tweens on sprite or pivot under reducedMotion')
    .toEqual({ player: 0, enemy: 0, enemyPivot: 0 });
  // Every intent keeps the reduced-motion pose: no scale change, no pivot
  // offset, and no tween is created when the posture is (re)applied.
  const frozen = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    const enemy = scene.children.getByName('enemySprite');
    const pivot = enemy.getData('posturePivot');
    const out: Record<string, any> = {};
    for (const intent of ['attack', 'heavy', 'apex', 'defend', 'rest']) {
      scene.intent = intent;
      scene.applyIntentPosture();
      out[intent] = {
        scaleX: enemy.scaleX, scaleY: enemy.scaleY,
        pivotX: pivot?.x ?? 0,
        tweens: scene.tweens.getTweensOf(enemy).length
          + (pivot ? scene.tweens.getTweensOf(pivot).length : 0)
      };
    }
    scene.intent = 'attack';
    scene.applyIntentPosture();
    return out;
  });
  for (const [intent, s] of Object.entries(frozen)) {
    expect(s.scaleY, `${intent} reduced scaleY`).toBe(1);
    expect(s.scaleX, `${intent} reduced keeps left-facing`).toBeLessThan(0);
    expect(s.pivotX, `${intent} reduced pivot`).toBe(0);
    expect(s.tweens, `${intent} reduced tweens`).toBe(0);
  }

  await page.keyboard.press('1');
  const samples = await page.evaluate(async () => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    const out: { px: number; ex: number; pa: number; ea: number; shake: boolean; turn: number }[] = [];
    for (let i = 0; i < 30; i++) {
      const p = scene.children.getByName('playerSprite');
      const e = scene.children.getByName('enemySprite');
      out.push({
        px: p.x, ex: e.x, pa: p.alpha, ea: e.alpha,
        shake: scene.cameras.main.shakeEffect.isRunning, turn: scene.turn
      });
      await new Promise((r) => setTimeout(r, 40));
    }
    return out;
  });
  expect(samples.every((s) => s.px === 250 && s.ex === 1030), 'art never moves').toBe(true);
  expect(samples.every((s) => s.pa === 1 && s.ea === 1), 'art never fades').toBe(true);
  expect(samples.some((s) => s.shake), 'no camera shake').toBe(false);
  expect(samples[samples.length - 1].turn, 'turn still resolves').toBeGreaterThan(1);
  await expectCombatLayoutClean(page);
});
/** PS-CONTENT 6/6: stable pages, locked cards and pager bounds on the canvas. */
async function selectPage(page: Page, target: number): Promise<void> {
  const current = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    return scene?.getActivePage?.() ?? 0;
  });
  for (let n = current; n < target; n++) {
    await clickWhere(page, 'NEXT', (c) =>
      c.scene === 'CharacterSelectScene' && c.parentName === 'pageNext' && /NEXT/.test(c.label)
    );
    await page.waitForTimeout(350);
  }
  for (let n = current; n > target; n--) {
    await clickWhere(page, 'PREV', (c) =>
      c.scene === 'CharacterSelectScene' && c.parentName === 'pagePrev' && /PREV/.test(c.label)
    );
    await page.waitForTimeout(350);
  }
}

test('layout: CharacterSelectScene shows five stable pages with disabled end arrows', async ({ page }) => {
  await openCharacterSelect(page);
  const cards = () => (window as any).__psGame.scene.getScene('CharacterSelectScene');
  for (let n = 0; n < 5; n++) {
    await selectPage(page, n);
    const state = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
      const ids: string[] = [];
      for (const child of scene.children.list as any[]) {
        if (Array.isArray(child.list)) {
          for (const inner of child.list) {
            if (typeof inner.name === 'string' && inner.name.startsWith('panel:card-')) ids.push(inner.name);
          }
        }
      }
      const prev = scene.children.getByName('pagePrev');
      const next = scene.children.getByName('pageNext');
      const label = scene.children.getByName('pageLabel');
      return {
        page: scene.getActivePage(),
        ids,
        prevEnabled: prev?.getData('enabled'),
        nextEnabled: next?.getData('enabled'),
        label: label?.text
      };
    });
    void cards;
    expect(state.page, 'active page').toBe(n);
    expect(state.label).toBe(`Page ${n + 1}/5`);
    expect(state.ids).toHaveLength(n === 4 ? 1 : 3);
    expect(state.prevEnabled).toBe(n > 0);
    expect(state.nextEnabled).toBe(n < 4);
    if (n === 3) {
      // Page 4 is wholly locked on a fresh save: no card accepts input.
      const interactive = await page.evaluate(() => {
        const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
        const out: string[] = [];
        for (const child of scene.children.list as any[]) {
          if (!Array.isArray(child.list)) continue;
          const bg = child.list.find((c: any) => c.input?.enabled);
          const panel = child.list.find((c: any) => typeof c.name === 'string' && c.name.startsWith('panel:card-'));
          if (bg && panel) out.push(panel.name);
        }
        return out;
      });
      expect(interactive, 'wholly locked page exposes no selectable card').toEqual([]);
      const nav = await page.evaluate(() => {
        const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
        return {
          back: Boolean(scene.children.getByName('back')),
          start: Boolean(scene.children.getByName('startButton'))
        };
      });
      expect(nav.back, 'Back reachable').toBe(true);
      expect(nav.start, 'Start reachable').toBe(true);
    }
    await expectNoOffenders(page, ['CharacterSelectScene']);
  }
  // Final card is centered on the 1280px canvas.
  const last = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    let card: any = null;
    for (const child of scene.children.list as any[]) {
      if (Array.isArray(child.list)) {
        card = child.list.find((inner: any) => inner.name === 'panel:card-compsognathus') ?? card;
      }
    }
    return card ? { x: card.x + (card.parentContainer?.x ?? 0), y: card.y + (card.parentContainer?.y ?? 0) } : null;
  });
  expect(last?.x, 'last card centered').toBeCloseTo(640, 0);
  await capture(page, 'content-page5-1280x720.png');
});

test('layout: all three starter actions are interactive on page 1', async ({ page }) => {
  await openCharacterSelect(page);
  const ids = (await gameSnapshot(page)).clickables
    .filter((c) => c.scene === 'CharacterSelectScene' && c.name.startsWith('panel:card-'))
    .map((c) => c.name);
  expect(ids).toContain('panel:card-deinonychus');
  expect(ids).toContain('panel:card-ankylosaurus');
  expect(ids).toContain('panel:card-pteranodon');
  await expectNoOffenders(page, ['CharacterSelectScene']);
  await capture(page, 'content-starters-1280x720.png');
});

/**
 * Shared posture sweep. Runs in whichever accessibility mode the scene is in
 * (motion allowed or reducedMotion persisted) and returns every reading the
 * caller asserts on. Re-applying `applyIntentPosture()` is idempotent: it
 * stops the previous posture/breath tweens before starting new ones.
 */
async function sweepPostures(page: Page): Promise<any> {
  await page.waitForTimeout(300);
  return page.evaluate(async () => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    const get = (name: string) => scene.children.getByName(name);
    // Normalise the enemy to the breathing 'attack' intent so the "tweens
    // exist" probe does not depend on whichever intent the seeded fight
    // happened to roll (defend is a deliberate static crouch with 0 tweens).
    scene.intent = 'attack';
    scene.applyIntentPosture();
    await new Promise((resolve) => setTimeout(resolve, 60));
    const box = (o: any) => {
      const b = o.getBounds();
      return { top: b.top, bottom: b.bottom, left: b.left, right: b.right };
    };
    const enemy = get('enemySprite');
    const player = get('playerSprite');
    const pivot = enemy.getData('posturePivot');
    const tweenCount = (o: any): number => {
      const p = o?.getData?.('posturePivot');
      return scene.tweens.getTweensOf(o).length + (p ? scene.tweens.getTweensOf(p).length : 0);
    };
    const reading = {
      reduced: scene.reducedMotion === true,
      player: box(player), enemy: box(enemy),
      playerShadowY: get('playerShadow').getData('contactY'),
      enemyShadowY: get('enemyShadow').getData('contactY'),
      log: box(get('combatLogPanel')),
      intent: box(get('enemyIntentText')),
      playerName: box(get('playerNameBg')),
      enemyName: box(get('enemyNameBg')),
      facing: { player: player.scaleX, enemy: enemy.scaleX },
      pivotX: pivot?.x ?? 0,
      playerTweens: tweenCount(player),
      enemyTweens: tweenCount(enemy),
    };
    const poses: Record<string, any> = {};
    for (const intent of ['attack', 'heavy', 'apex', 'defend', 'rest']) {
      scene.intent = intent;
      scene.applyIntentPosture();
      // Give the live tween enough time to move off its start value so a
      // lean/sway assertion cannot pass at 0 simply because time stood still.
      await new Promise((resolve) => setTimeout(resolve, 260));
      const b = enemy.getBounds();
      const live = {
        scaleY: enemy.scaleY,
        facing: enemy.scaleX,
        top: b.top, bottom: b.bottom,
        pivotX: enemy.getData('posturePivot')?.x ?? 0,
        tweens: tweenCount(enemy),
      };
      // Peak breathing is the contract's scaleY = 1.03; pin it, remeasure,
      // then restore the live scale so the next intent starts clean.
      enemy.setScale(enemy.scaleX, 1.03);
      const peak = enemy.getBounds();
      enemy.setScale(enemy.scaleX, live.scaleY);
      poses[intent] = { ...live, peakTop: peak.top, peakBottom: peak.bottom };
    }
    scene.intent = 'attack';
    scene.applyIntentPosture();
    return { reading, poses };
  });
}

for (const reduced of [false, true]) {
  test(`layout: peak breathing and intent postures keep art inside HUD corridor${reduced ? ' (reducedMotion)' : ''}`, async ({ page }) => {
    await openCombat(page);
    if (reduced) {
      // Flip the persisted accessibility setting, reload and resume the run.
      await persistReducedMotionAndReload(page);
      await clickWhere(page, 'first available map node', (c) =>
        c.scene === 'MapScene' && /^0-/.test(c.parentName)
      );
      await waitForScene(page, 'CombatScene');
    }
    const { reading: initial, poses } = await sweepPostures(page);
    expect(initial.reduced, 'accessibility mode matches this test pass').toBe(reduced);
    for (const [intent, box] of Object.entries<any>(poses)) {
      expect(box.facing, `${intent} keeps left-facing enemy`).toBeLessThan(0);
      // Real bounds, not recomputed constants, clear every locked HUD edge.
      expect(box.peakTop, `${intent} peak clears log`).toBeGreaterThan(initial.log.bottom);
      expect(box.peakTop, `${intent} peak clears intent`).toBeGreaterThan(initial.intent.bottom);
      expect(box.peakBottom, `${intent} peak clears nameplate`).toBeLessThan(initial.enemyName.top);
      expect(box.top, `${intent} live top`).toBeGreaterThanOrEqual(208);
      expect(box.bottom, `${intent} live bottom`).toBeLessThanOrEqual(435);
      if (reduced) {
        expect(box.scaleY, `${intent} reduced scaleY`).toBe(1);
        expect(box.pivotX, `${intent} reduced pose`).toBe(0);
        expect(box.tweens, `${intent} no tweens`).toBe(0);
      } else {
        // Defend is a static crouch; every other intent breathes (one tween
        // on the sprite) and heavy/apex/rest add one pivot tween.
        const expectedTweens = intent === 'defend' ? 0 : (intent === 'heavy' || intent === 'apex' || intent === 'rest') ? 2 : 1;
        expect(box.tweens, `${intent} live tweens`).toBe(expectedTweens);
        expect(box.scaleY, `${intent} crouch or breathing`).toBeGreaterThanOrEqual(0.94);
        expect(box.scaleY, `${intent} never exceeds peak`).toBeLessThanOrEqual(1.03);
        // The pivot must actually have started moving by the time we sampled:
        // > 0 after a quarter second separates "tween exists" from "cue works".
        if (intent === 'heavy' || intent === 'apex') {
          expect(box.pivotX, `${intent} forward lean moved`).toBeGreaterThan(0);
        } else if (intent === 'rest') {
          expect(box.pivotX, 'rest sway moved').toBeGreaterThan(0);
        } else {
          expect(box.pivotX, `${intent} stays upright`).toBe(0);
        }
      }
    }
    // Shadow anchor: each contact point sits within 7px of its sprite's feet,
    // and both art boxes clear both nameplates.
    expect(Math.abs(initial.playerShadowY - initial.player.bottom)).toBeLessThanOrEqual(7);
    expect(Math.abs(initial.enemyShadowY - initial.enemy.bottom)).toBeLessThanOrEqual(7);
    expect(initial.playerName.top - initial.player.bottom).toBeGreaterThanOrEqual(0);
    expect(initial.enemyName.top - initial.enemy.bottom).toBeGreaterThanOrEqual(0);
    expect(initial.facing.enemy, 'enemy faces the player').toBeLessThan(0);
    expect(initial.facing.player, 'player faces the enemy').toBeGreaterThan(0);
    if (!reduced) {
      expect(initial.playerTweens, 'player idle breathing exists').toBeGreaterThan(0);
      expect(initial.enemyTweens, 'enemy posture tweens exist').toBeGreaterThan(0);
    } else {
      expect(initial.playerTweens, 'player has no tweens under reducedMotion').toBe(0);
      expect(initial.enemyTweens, 'enemy has no tweens under reducedMotion').toBe(0);
    }
  });
}
