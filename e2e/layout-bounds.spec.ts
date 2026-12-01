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
 * Scenes still to be added by their owning tickets:
 *   MapScene -> PS-LOOK 2/5, CodexScene -> PS-LOOK 3/5, CombatScene -> PS-LOOK 4/5.
 */
import { expect, test, type Page } from '@playwright/test';
import {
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
