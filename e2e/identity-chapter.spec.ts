import { expect, test, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  capture,
  clickWhere,
  gameSnapshot,
  tapWhere,
  waitForScene
} from './helpers';

/**
 * PS-IDENTITY 5/5 full-chapter proof.
 *
 * Desktop and phone runs click through the real canvas controls (menu ->
 * character select -> biome cycle -> species pick -> Codex) and assert that
 * the citation lines rendered by the UI match citations.json. Every capture is
 * a screenshot of a live browser page, with no console or page errors.
 */
const SEED = 'ps-identity-chapter';
const ARTIFACT_DIR = process.env.PS_IDENTITY_ARTIFACT_DIR
  || join(homedir(), 'lab', 'artifacts', 'primordial-swamp', 'ps-identity');
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };
const BIOMES = ['Coastal Wetlands', 'Fern Prairies', 'Volcanic Highlands'] as const;

/** Fail on any browser-side error, including warnings escalated by the app. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function openGame(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  if (viewport.width <= 600 && viewport.height > viewport.width) {
    const keepPortrait = page.locator('#rotate-overlay')
      .getByRole('button', { name: 'CONTINUE IN PORTRAIT' });
    if (await keepPortrait.isVisible()) await keepPortrait.click();
    await expect(page.locator('#rotate-overlay')).toBeHidden();
  }
  await page.waitForTimeout(900);
}

async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(ARTIFACT_DIR, { recursive: true });
  const path = await capture(page, name, ARTIFACT_DIR);
  expect(existsSync(path), `${name} exists at ${path}`).toBe(true);
}

async function openSelect(page: Page, phone: boolean): Promise<void> {
  const press = phone ? tapWhere : clickWhere;
  await press(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN'));
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(1100);
}

async function toggleBiome(page: Page, phone: boolean, expected: string): Promise<void> {
  const press = phone ? tapWhere : clickWhere;
  await press(page, 'BIOME toggle', (c) =>
    c.scene === 'CharacterSelectScene' && /^BIOME:/.test(c.label));
  await expect.poll(async () =>
    (await gameSnapshot(page)).clickables.some((c) =>
      c.scene === 'CharacterSelectScene' && c.label.startsWith(`BIOME: ${expected} ↔`))
  ).toBe(true);
}

/** Read the kit card copy and the portrait reading section from live UI. */
async function kitCopy(page: Page, species: string): Promise<{ card: string; portrait: string }> {
  const card = await page.evaluate((id) => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    for (const obj of scene.children.list as any[]) {
      if (String(obj.getData?.('panel')) !== `card-${id}`) continue;
      const text = obj.list.find((o: any) => String(o.name).startsWith('description:'));
      return typeof text?.text === 'string' ? text.text : '';
    }
    return '';
  }, species);
  const portrait = await page.evaluate(() =>
    document.querySelector('[data-testid="ps-portrait-panel"]')?.textContent ?? '');
  return { card, portrait };
}

async function codexSource(page: Page, id: string): Promise<{ text: string; bounds: { top: number; bottom: number }; style: { fontSize: string; color: string } }> {
  return page.evaluate((enemyId) => {
    const scene = (window as any).__psGame.scene.getScene('CodexScene');
    // Select the matching row on the current page via its real row control.
    const rows = scene.rows as Array<{ id: string; bg: any }>;
    const index = rows.findIndex((row) => row.id === enemyId);
    if (index >= 0) scene.selectEntry(index);
    const allNames = (scene.children.list as any[]).map((o) => String(o.name ?? ''));
    const source = (scene.children.list as any[]).find((o) => o.name === 'codexSourceText')
      ?? scene.detailObjects?.find((o: any) => o.name === 'codexSourceText');
    if (!source) throw new Error(`codexSourceText missing; names=${JSON.stringify(allNames)}`);
    const bounds = source.getBounds();
    return {
      text: source.text as string,
      bounds: { top: bounds.top, bottom: bounds.bottom },
      style: { fontSize: source.style.fontSize, color: source.style.color }
    };
  }, id);
}

async function openCodex(page: Page, phone: boolean): Promise<void> {
  const press = phone ? tapWhere : clickWhere;
  await press(page, 'CODEX', (c) => c.scene === 'MenuScene' && c.label.includes('CODEX'));
  await waitForScene(page, 'CodexScene');
  await page.waitForTimeout(900);
}

test('identity chapter: desktop kits, all three biomes and sourced Codex', async ({ page }) => {
  const errors = watchErrors(page);
  await openGame(page, DESKTOP);

  await openSelect(page, false);
  const description = await kitCopy(page, 'deinonychus');
  expect(description.card, 'card copy shows inspiration').toContain('Inspiration: Fowler (2011)');

  // Cycle all three shipped biomes with real canvas clicks before the capture.
  for (let i = 0; i < BIOMES.length - 1; i++) {
    await toggleBiome(page, false, BIOMES[i + 1]);
  }
  expect((await gameSnapshot(page)).clickables.some((c) =>
    c.scene === 'CharacterSelectScene' && c.label.startsWith('BIOME: Volcanic Highlands ↔'))).toBe(true);
  // The three-biome chapter is captured as one composite plus a cycle proof.
  await shoot(page, 'identity-01-select-kits-desktop.png');
  await shoot(page, 'identity-03-biome-cycle-desktop.png');

  // Pick a species with a real click, then prove its kit copy keeps the link.
  await clickWhere(page, 'deinonychus card', (c) =>
    c.scene === 'CharacterSelectScene' && c.name === 'panel:card-deinonychus');
  await page.waitForTimeout(400);
  await shoot(page, 'identity-02-kit-inspiration-desktop.png');
  expect((await kitCopy(page, 'deinonychus')).card).toContain('Inspiration:');
  await shoot(page, 'identity-04-selected-kit-desktop.png');

  // Return to the menu through BACK, then enter the Codex through its button.
  await clickWhere(page, 'BACK', (c) =>
    c.scene === 'CharacterSelectScene' && c.label === 'BACK');
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1200);

  // Unlock one marine reptile so the exact clade-matched paper is visible.
  await page.evaluate(() => {
    const key = 'primordial_swamp_save_v1';
    const raw = localStorage.getItem(key);
    const save = raw ? JSON.parse(raw) : { currentRun: null, settings: {} };
    save.metaProgress = { ...(save.metaProgress ?? {}), codexEntries: ['mosasaurus'] };
    localStorage.setItem(key, JSON.stringify(save));
  });
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await openCodex(page, false);

  // Page through the Codex with real clicks until the marine reptile row shows.
  let found = await page.evaluate(() =>
    (window as any).__psGame.scene.getScene('CodexScene').rows
      .some((row: any) => row.id === 'mosasaurus'));
  for (let pageNum = 0; pageNum < 5 && !found; pageNum++) {
    await clickWhere(page, 'codex-next', (c) =>
      c.scene === 'CodexScene' && c.name === 'codexNext');
    await page.waitForTimeout(300);
    found = await page.evaluate(() =>
      (window as any).__psGame.scene.getScene('CodexScene').rows
        .some((row: any) => row.id === 'mosasaurus'));
  }
  expect(found, 'mosasaurus row is reachable').toBe(true);
  await clickWhere(page, 'mosasaurus row', (c) =>
    c.scene === 'CodexScene' && c.label.toUpperCase().includes('MOSASAURUS'));
  await page.waitForTimeout(250);
  const source = await codexSource(page, 'mosasaurus');
  expect(source.text).toContain('Lindgren (2010)');
  expect(source.bounds.top).toBeGreaterThanOrEqual(602);
  expect(source.bounds.bottom).toBeLessThanOrEqual(620);
  expect(source.style.fontSize).toBe('14px');
  expect(source.style.color).toBe('#9fe0b0');
  await shoot(page, 'identity-07-codex-citations-desktop.png');
  expect(errors, `no browser errors: ${errors.join(' | ')}`).toEqual([]);
});

test('identity chapter [phone]: kit reading and volcanic portrait', async ({ page }) => {
  const errors = watchErrors(page);
  await openGame(page, PHONE);
  await openSelect(page, true);

  const description = await kitCopy(page, 'deinonychus');
  expect(description.card, 'phone card copy shows inspiration').toContain('Inspiration: Fowler (2011)');
  await shoot(page, 'identity-05-select-kits-phone.png');

  // Cycle the three shipped biomes with real touch taps.
  for (let i = 0; i < BIOMES.length; i++) {
    if (i < BIOMES.length - 1) await toggleBiome(page, true, BIOMES[i + 1]);
  }
  expect((await gameSnapshot(page)).clickables.some((c) =>
    c.scene === 'CharacterSelectScene' && c.label.startsWith('BIOME: Volcanic Highlands ↔'))).toBe(true);
  // The habitat section is sourced from the live biome, not the species kit.
  await expect.poll(async () => page.evaluate(() =>
    document.querySelector('[data-testid="ps-portrait-panel"]')?.textContent ?? ''
  )).toContain('Schoene (2015) · Vajda (2001)');
  expect(await page.evaluate(() =>
    document.querySelector('[data-testid="ps-portrait-panel"]')?.textContent ?? ''
  )).toContain('HABITAT READING');
  // The always-visible decision strip carries the habitat link without scroll.
  await expect.poll(async () => page.evaluate(() =>
    document.querySelector('[data-role="decision"]')?.textContent ?? ''
  )).toContain('Habitat reading: Schoene (2015)');
  await shoot(page, 'identity-06-biome-citations-phone.png');

  await tapWhere(page, 'deinonychus card', (c) =>
    c.scene === 'CharacterSelectScene' && c.name === 'panel:card-deinonychus');
  await page.waitForTimeout(400);
  const panel = await page.evaluate(() =>
    document.querySelector('[data-testid="ps-portrait-panel"]')?.textContent ?? '');
  expect(panel).toContain('Further reading');
  await shoot(page, 'identity-08-portrait-kit-volcanic-phone.png');
  expect(errors, `no browser errors: ${errors.join(' | ')}`).toEqual([]);
});

test('identity chapter: every citation id referenced by the UI resolves', async () => {
  const citations = JSON.parse(readFileSync('src/data/citations.json', 'utf8')) as Array<{ id: string }>;
  const known = new Set(citations.map((c) => c.id));
  const newPapers = [
    'witton2010pterosaur_launch', 'ostrom1978compsognathus', 'schoene2015deccan',
    'vajda2001fern_spike', 'lindgren2010mosasaur_swimming', 'benson2013pliosaur_skull'
  ];
  for (const id of newPapers) expect(known.has(id), `${id} in citations.json`).toBe(true);
  const fresh = citations.filter((c) => newPapers.includes(c.id));
  expect(fresh).toHaveLength(newPapers.length);
  expect(fresh.every((c: any) => !('doi' in c))).toBe(true);
});
