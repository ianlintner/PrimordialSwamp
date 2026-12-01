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
 * CodexScene was added by PS-LOOK 3/5; CombatScene -> PS-LOOK 4/5.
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

test('layout: CharacterSelectScene stays clean with a card selected', async ({ page }) => {
  await openCharacterSelect(page);
  await clickWhere(page, 'a dinosaur card', (c) =>
    c.scene === 'CharacterSelectScene' && c.name.startsWith('panel:card-')
  );
  await page.waitForTimeout(600);
  await expectNoOffenders(page, ['CharacterSelectScene']);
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
