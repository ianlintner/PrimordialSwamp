import { expect, test, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BiomeType } from '../src/types/Encounter.types';
import {
  capture,
  clickWhere,
  dismissHowTo,
  gameSnapshot,
  restartAtScene,
  tapWhere,
  waitAndClickWhere,
  waitForScene
} from './helpers';

/**
 * PS-IDENTITY 5/5 full-chapter proof.
 *
 * Desktop and phone runs drive the real canvas controls (menu -> character
 * select -> biome cycle -> species pick -> run start -> map -> combat) and
 * emit the eight named chapter captures from PS-IDENTITY's acceptance list.
 * Every capture is a screenshot of a live browser page, with no console or
 * page errors.
 *
 * The reading surfaces (kit inspiration, Codex further reading) are asserted
 * against the live Phaser objects, not substrings of a combined DOM blob.
 */
const SEED = 'ps-identity-chapter';
const SAVE_KEY = 'primordial_swamp_save_v1';
const ARTIFACT_DIR = process.env.PS_IDENTITY_ARTIFACT_DIR
  || join(homedir(), 'lab', 'artifacts', 'primordial-swamp', 'ps-identity');
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };
const BIOMES = ['Coastal Wetlands', 'Fern Prairies', 'Volcanic Highlands'] as const;

/**
 * The exact names PS-IDENTITY requires at epic close, split by the project
 * that owns them. The chromium project runs before the phone project, so a
 * desktop test can never assert on the phone capture: the phone capture only
 * exists after the phone project runs. Each project proves its own captures.
 */
const DESKTOP_CAPTURES = [
  'identity-01-select-kits-desktop.png',
  'identity-02-combat-species-ability-desktop.png',
  'identity-03-art-fern-prairies-desktop.png',
  'identity-04-boss-phase2-desktop.png',
  'identity-05-volcanic-map-desktop.png',
  'identity-06-volcanic-combat-desktop.png',
  'identity-07-codex-citations-desktop.png'
] as const;

/** The chromium test that emits captures 01-03 proves exactly those. */
const DESKTOP_EARLY_CAPTURES = DESKTOP_CAPTURES.slice(0, 3);

/** The chromium test that emits captures 04-07 proves exactly those. */
const DESKTOP_LATE_CAPTURES = DESKTOP_CAPTURES.slice(3);

const PHONE_CAPTURES = [
  'identity-08-portrait-kit-volcanic-phone.png'
] as const;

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

async function startNewRun(page: Page, phone: boolean): Promise<void> {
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
async function cardCopy(page: Page, species: string): Promise<string> {
  return page.evaluate((id) => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    for (const obj of scene.children.list as any[]) {
      if (String(obj.getData?.('panel')) !== `card-${id}`) continue;
      const text = obj.list.find((o: any) => String(o.name).startsWith('description:'));
      return typeof text?.text === 'string' ? text.text : '';
    }
    return '';
  }, species);
}

/** The species actually selected in Character Select, read from scene state. */
async function selectedSpecies(page: Page): Promise<string> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene') as any;
    return String(scene?.selectedDinosaur ?? '');
  });
}

/** The live portrait content section text for the selected species. */
async function speciesReadingSection(page: Page): Promise<string> {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="ps-portrait-panel"]');
    if (!panel) return '';
    const content = panel.querySelector('[data-role="content"]');
    if (!content) return '';
    const sections = Array.from(content.children) as HTMLElement[];
    const reading = sections.find((section) => /READING/.test(section.textContent ?? ''));
    return reading?.textContent ?? '';
  });
}

/** Clicks a species card and proves the selected species really changed. */
async function pickSpecies(page: Page, phone: boolean, species: string, cardLabel: RegExp): Promise<void> {
  const press = phone ? tapWhere : clickWhere;
  await press(page, `${species} card`, (c) =>
    c.scene === 'CharacterSelectScene' && c.name === `panel:card-${species}`);
  await expect.poll(async () => selectedSpecies(page), {
    message: `selecting the ${species} card changes the selected species`
  }).toBe(species);
  await page.waitForTimeout(400);
  expect(cardLabel.test(await cardCopy(page, species)), `${species} card copy`).toBe(true);
}

/** Start the selected run and dismiss the first-run How-To into MapScene. */
async function startRunAndReachMap(page: Page, phone: boolean): Promise<void> {
  const press = phone ? tapWhere : clickWhere;
  await press(page, 'START RUN', (c) =>
    c.scene === 'CharacterSelectScene' && c.label === 'START RUN');
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(700);
}

/** Enter the first available depth-1 map node with a real click/tap. */
async function enterFirstNode(page: Page, phone: boolean): Promise<void> {
  const press = phone ? tapWhere : clickWhere;
  await press(page, 'first available map node', (c) =>
    c.scene === 'MapScene' && /^0-/.test(c.parentName));
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(1000);
}

/** The selected Codex source line, plus geometry, without mutating scene state. */
async function codexSource(
  page: Page
): Promise<{ text: string; bounds: { top: number; bottom: number }; style: { fontSize: string; color: string } }> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CodexScene') as any;
    const source = (scene.children.list as any[]).find((o) => o.name === 'codexSourceText')
      ?? scene.detailObjects?.find((o: any) => o.name === 'codexSourceText');
    if (!source) throw new Error('codexSourceText missing');
    const bounds = source.getBounds();
    return {
      text: source.text as string,
      bounds: { top: bounds.top, bottom: bounds.bottom },
      style: { fontSize: source.style.fontSize, color: source.style.color }
    };
  });
}

/** The Codex detail panel's currently rendered entry name. */
async function codexSelectedName(page: Page): Promise<string> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CodexScene') as any;
    return String(scene?.entries?.[scene?.selectedIndex]?.id ?? '');
  });
}

async function openCodex(page: Page, phone: boolean): Promise<void> {
  const press = phone ? tapWhere : clickWhere;
  await press(page, 'CODEX', (c) => c.scene === 'MenuScene' && c.label.includes('CODEX'));
  await waitForScene(page, 'CodexScene');
  await page.waitForTimeout(900);
}

/**
 * Stop every live scene, drain any queued/late-booting transitions (such as
 * CombatScene.victory()'s delayed fade into RewardsScene), and start `key`
 * exclusively.
 */
async function restartAt(page: Page, key: string, data?: object): Promise<void> {
  await restartAtScene(page, key, data);
}

test('identity chapter: desktop kits, coastal ability combat and Fern Prairies art', async ({ page }) => {
  const errors = watchErrors(page);
  await openGame(page, DESKTOP);

  // --- 1. Character Select: distinct kits, inspiration lines, 3-way biome pill.
  await startNewRun(page, false);
  expect(await cardCopy(page, 'deinonychus'), 'card copy shows inspiration').toContain('Inspiration: Fowler (2011)');
  expect(await cardCopy(page, 'ankylosaurus'), 'Ankylosaurus inspiration').toContain('Inspiration: Arbour (2009)');
  expect(await cardCopy(page, 'pteranodon'), 'Pteranodon inspiration').toContain('Inspiration: Witton (2010)');
  for (let i = 0; i < BIOMES.length - 1; i++) {
    await toggleBiome(page, false, BIOMES[i + 1]);
  }
  expect((await gameSnapshot(page)).clickables.some((c) =>
    c.scene === 'CharacterSelectScene' && c.label.startsWith('BIOME: Volcanic Highlands ↔'))).toBe(true);
  await shoot(page, 'identity-01-select-kits-desktop.png');

  // --- 2. Coastal Wetlands combat: press the species ability and prove the
  // combat log narrates the ability trigger before capturing the frame.
  await pickSpecies(page, false, 'deinonychus', /Inspiration: Fowler \(2011\)/);
  await toggleBiome(page, false, 'Coastal Wetlands');
  await startRunAndReachMap(page, false);
  await enterFirstNode(page, false);
  const ability = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene') as any;
    const button = scene.children.getByName('btn_ability') as any;
    return {
      shortLabel: scene.kit?.ability?.shortLabel ?? '',
      abilityName: scene.kit?.ability?.name ?? '',
      hasButton: !!button && button.visible === true,
      enabled: button?.getData?.('disabled') === false,
      buttonLabel: (button?.list ?? []).map((o: any) => o.text).filter(Boolean).join(' '),
      log: (scene.combatLog as string[]).join('\n')
    };
  });
  expect(ability.shortLabel, 'species ability short label').toBe('SICKLE');
  expect(ability.abilityName, 'species ability name').toBe('Sickle Claw');
  expect(ability.hasButton, 'ability button exists').toBe(true);
  expect(ability.enabled, 'ability is usable on turn 1').toBe(true);
  expect(ability.buttonLabel, 'ability button shows the species signature').toContain('SICKLE');
  expect(ability.log, 'ability narration is absent before the press')
    .not.toContain(`You use ${ability.abilityName} for`);
  // A real pointer click on the canvas ability button (pressed at its own
  // pointerdown centre, not the container centre that also holds the cost text).
  const canvasBox = await page.locator('canvas').first().boundingBox();
  if (!canvasBox) throw new Error('Canvas bounding box unavailable');
  const abilityButton = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene') as any;
    const container = scene.children.getByName('btn_ability') as any;
    const bg = container.getData('bg');
    const m = container.getWorldTransformMatrix();
    return { x: m.tx + bg.x, y: m.ty + bg.y };
  });
  await page.mouse.move(
    canvasBox.x + (abilityButton.x / 1280) * canvasBox.width,
    canvasBox.y + (abilityButton.y / 720) * canvasBox.height
  );
  await page.waitForTimeout(100);
  await page.mouse.click(
    canvasBox.x + (abilityButton.x / 1280) * canvasBox.width,
    canvasBox.y + (abilityButton.y / 720) * canvasBox.height
  );
  await expect.poll(async () => page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene') as any;
    return (scene?.combatLog as string[] | undefined)?.join('\n') ?? '';
  }), { message: 'ability press narrates in the combat log' })
    .toContain(`You use ${ability.abilityName} for`);
  const narration = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene') as any;
    return {
      log: (scene.combatLog as string[]).join('\n'),
      logText: scene.children.getByName('combatLogText')?.text ?? '',
      onScreen: !!scene.children.getByName('combatLogText')?.visible
    };
  });
  expect(narration.log).toMatch(/You use Sickle Claw for \d+ damage!/);
  expect(narration.logText, 'combat log widget shows the ability line')
    .toMatch(/You use Sickle Claw for \d+ damage!/);
  expect(narration.onScreen, 'combat log widget is visible in the capture').toBe(true);
  await shoot(page, 'identity-02-combat-species-ability-desktop.png');

  // --- 3. Fern Prairies combat: layered fern/cycad/Araucaria backdrop.
  await page.evaluate(() => localStorage.clear());
  await restartAt(page, 'MenuScene');
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(900);
  await startNewRun(page, false);
  await toggleBiome(page, false, 'Fern Prairies');
  await pickSpecies(page, false, 'deinonychus', /Inspiration: Fowler \(2011\)/);
  await startRunAndReachMap(page, false);
  await enterFirstNode(page, false);
  const fern = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene') as any;
    return {
      biome: scene.biome,
      draws: ['arena:sky', 'arena:ridges', 'arena:midground', 'arena:floor', 'arena:detail']
        .map((name) => scene.children.getByName(name)?.commandBuffer?.length ?? 0)
    };
  });
  expect(fern.biome).toBe(BiomeType.FERN_PRAIRIES);
  for (const draws of fern.draws) expect(draws).toBeGreaterThan(0);
  await shoot(page, 'identity-03-art-fern-prairies-desktop.png');

  for (const name of DESKTOP_EARLY_CAPTURES) {
    expect(existsSync(join(ARTIFACT_DIR, name)), `${name} was emitted`).toBe(true);
  }
  expect(errors, `no browser errors: ${errors.join(' | ')}`).toEqual([]);
});

test('identity chapter: desktop phase-2 boss, volcanic map/combat and sourced Codex', async ({ page }) => {
  const errors = watchErrors(page);
  await openGame(page, DESKTOP);

  // --- 4. Depth-5 boss below 50% HP: phase notch, banner and apex telegraph.
  await restartAt(page, 'CombatScene', {
    dinosaur: 'deinonychus', nodeType: 'boss', nodeId: '4-0',
    traits: [], enemy: 'tyrannosaurus_boss', depth: 5
  });
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(600);
  const boss = await page.evaluate(() => {
    const s = (window as any).__psGame.scene.getScene('CombatScene') as any;
    s.enemy.hp = Math.floor(s.enemy.maxHp * 0.5) + 6;
    return { id: s.enemy.id, depth: s.depth, hp: s.enemy.hp, maxHp: s.enemy.maxHp };
  });
  expect(boss.id).toBe('tyrannosaurus_boss');
  expect(boss.depth).toBe(5);
  await clickWhere(page, 'ATTACK', (c) => c.scene === 'CombatScene' && c.parentName === 'btn_attack');
  await expect.poll(async () => page.evaluate(() => {
    const s = (window as any).__psGame.scene.getScene('CombatScene') as any;
    return !!s?.bossPhase?.bossPhase2;
  }), { timeout: 15_000 }).toBe(true);
  await clickWhere(page, 'DEFEND', (c) => c.scene === 'CombatScene' && c.parentName === 'btn_defend');
  const apex = await page.evaluate(() => new Promise<{
    matched: boolean; label: string; banner: boolean; notch: boolean;
  }>((resolve) => {
    const game = (window as any).__psGame;
    const s = game.scene.getScene('CombatScene') as any;
    const labelOf = () => (s?.children?.list ?? []).find((o: any) => o?.name === 'enemyIntentText')?.text ?? '';
    const deadline = performance.now() + 15_000;
    const tick = () => {
      const label = labelOf();
      if (/^INTENT: APEX · CRUSH ROAR ~\d+$/.test(label) && s.intent === 'apex') {
        game.pause();
        resolve({
          matched: true,
          label,
          banner: (s.children?.list ?? []).some((o: any) => o?.name === 'bossPhaseBanner'),
          notch: (s.children?.list ?? []).some((o: any) => o?.name === 'bossPhaseNotch')
        });
        return;
      }
      if (performance.now() > deadline) {
        resolve({ matched: false, label, banner: false, notch: false });
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
  expect(apex.matched, 'apex telegraph frozen before it fires').toBe(true);
  expect(apex.label).toMatch(/^INTENT: APEX · CRUSH ROAR ~\d+$/);
  expect(apex.banner).toBe(true);
  expect(apex.notch).toBe(true);
  try {
    await shoot(page, 'identity-04-boss-phase2-desktop.png');
  } finally {
    await page.evaluate(() => (window as any).__psGame.resume());
  }

  // --- 5 + 6. Volcanic Highlands: map header + volcanic combat arena.
  await restartAt(page, 'MenuScene');
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(900);
  await startNewRun(page, false);
  await toggleBiome(page, false, 'Fern Prairies');
  await toggleBiome(page, false, 'Volcanic Highlands');
  await pickSpecies(page, false, 'deinonychus', /Inspiration: Fowler \(2011\)/);
  await startRunAndReachMap(page, false);
  const volcanicMap = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene') as any;
    return {
      header: scene.children.getByName('mapHeaderText')?.text ?? '',
      backdropDraws: scene.children.getByName('map:biomeBackdrop')?.commandBuffer?.length ?? 0
    };
  });
  expect(volcanicMap.header).toContain('EXPEDITION · Volcanic Highlands');
  expect(volcanicMap.backdropDraws).toBeGreaterThan(0);
  await shoot(page, 'identity-05-volcanic-map-desktop.png');

  await enterFirstNode(page, false);
  const volcanic = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene') as any;
    return {
      biome: scene.biome,
      draws: ['arena:sky', 'arena:ridges', 'arena:midground', 'arena:floor', 'arena:detail']
        .map((name) => scene.children.getByName(name)?.commandBuffer?.length ?? 0)
    };
  });
  expect(volcanic.biome).toBe(BiomeType.VOLCANIC_HIGHLANDS);
  for (const draws of volcanic.draws) expect(draws).toBeGreaterThan(0);
  await shoot(page, 'identity-06-volcanic-combat-desktop.png');

  // --- 7. Codex: unlock Mosasaurus, reach it by real clicks, read its paper.
  await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    const save = raw ? JSON.parse(raw) : { currentRun: null, settings: {} };
    save.metaProgress = { ...(save.metaProgress ?? {}), codexEntries: ['mosasaurus'] };
    localStorage.setItem(key, JSON.stringify(save));
  }, SAVE_KEY);
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1400);
  await openCodex(page, false);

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
  // The row click alone must select Mosasaurus — no scene method involved.
  expect(await codexSelectedName(page)).not.toBe('mosasaurus');
  await clickWhere(page, 'mosasaurus row', (c) =>
    c.scene === 'CodexScene' && c.label.toUpperCase().includes('MOSASAURUS'));
  await expect.poll(async () => codexSelectedName(page), {
    message: 'clicking the Mosasaurus row selects it'
  }).toBe('mosasaurus');
  await page.waitForTimeout(250);
  const source = await codexSource(page);
  expect(source.text).toContain('Further reading:');
  expect(source.text).toContain('Lindgren (2010)');
  expect(source.bounds.top).toBeGreaterThanOrEqual(602);
  expect(source.bounds.bottom).toBeLessThanOrEqual(620);
  expect(source.style.fontSize).toBe('14px');
  expect(source.style.color).toBe('#9fe0b0');
  await shoot(page, 'identity-07-codex-citations-desktop.png');

  // --- Only this project's own captures are asserted here; the phone
  // project proves its own (chromium runs before the phone project).
  for (const name of DESKTOP_LATE_CAPTURES) {
    expect(existsSync(join(ARTIFACT_DIR, name)), `${name} was emitted`).toBe(true);
  }
  expect(errors, `no browser errors: ${errors.join(' | ')}`).toEqual([]);
});

test('identity chapter [phone]: kit reading and volcanic portrait', async ({ page }) => {
  const errors = watchErrors(page);
  await openGame(page, PHONE);
  await startNewRun(page, true);

  expect(await cardCopy(page, 'deinonychus'), 'phone card copy shows inspiration')
    .toContain('Inspiration: Fowler (2011)');
  for (let i = 0; i < BIOMES.length - 1; i++) {
    await toggleBiome(page, true, BIOMES[i + 1]);
  }
  expect((await gameSnapshot(page)).clickables.some((c) =>
    c.scene === 'CharacterSelectScene' && c.label.startsWith('BIOME: Volcanic Highlands ↔'))).toBe(true);
  // The habitat section is sourced from the live biome, not the species kit.
  await expect.poll(async () => page.evaluate(() =>
    document.querySelector('[data-testid="ps-portrait-panel"]')?.textContent ?? ''
  )).toContain('Schoene (2015) · Vajda (2001)');
  // The always-visible decision strip carries the habitat link without scroll.
  await expect.poll(async () => page.evaluate(() =>
    document.querySelector('[data-role="decision"]')?.textContent ?? ''
  )).toContain('Habitat reading: Schoene (2015)');

  // Pick Ankylosaurus with a real tap: both the selection and its READING
  // section must change to that species' own cited papers.
  await pickSpecies(page, true, 'ankylosaurus', /Inspiration: Arbour \(2009\)/);
  await expect.poll(async () => speciesReadingSection(page), {
    message: 'portrait READING follows the selected species'
  }).toContain('Further reading: Arbour (2009) · Carpenter (2004)');
  await shoot(page, 'identity-08-portrait-kit-volcanic-phone.png');
  // The phone project owns the phone capture; assert it here, after it was
  // written, rather than in the earlier chromium project.
  for (const name of PHONE_CAPTURES) {
    expect(existsSync(join(ARTIFACT_DIR, name)), `${name} was emitted`).toBe(true);
  }
  // This project runs after chromium in the same `playwright test` invocation,
  // so it is the only place that can prove the whole eight-file chapter set.
  // When the directory was reused across projects (the normal full run) every
  // desktop capture is already on disk; a standalone phone run into an empty
  // directory has nothing to prove and says so rather than failing.
  const desktopEmitted = DESKTOP_CAPTURES.filter((name) =>
    existsSync(join(ARTIFACT_DIR, name)));
  if (desktopEmitted.length > 0) {
    expect(desktopEmitted, 'the desktop half of the chapter was emitted').toEqual([
      ...DESKTOP_CAPTURES
    ]);
    const missing = [...DESKTOP_CAPTURES, ...PHONE_CAPTURES].filter((name) =>
      !existsSync(join(ARTIFACT_DIR, name)));
    expect(missing, 'all eight named chapter captures exist').toEqual([]);
  }
  expect(errors, `no browser errors: ${errors.join(' | ')}`).toEqual([]);
});

test('identity chapter: restartAt after CombatScene victory never leaks RewardsScene over MenuScene', async ({ page }) => {
  const errors = watchErrors(page);
  await openGame(page, DESKTOP);

  const combatPayload = {
    dinosaur: 'deinonychus', nodeType: 'combat', nodeId: '0-0',
    traits: [], enemy: 'compsognathus_pack', depth: 1
  };

  // 1. Immediate restart while CombatScene.victory()'s 1500ms delayedCall is pending.
  // The first quiesce pass must observe CombatScene still live and the victory
  // timer still pending (not yet fired). Rather than asserting wall-clock
  // elapsed time (which a slow CI runner can stretch past 1500ms even though
  // the timer has not fired), wrap CombatScene.time.delayedCall before the
  // kill click and read a flag the 1500ms victory callback — and only that
  // callback — sets when it actually runs.
  await restartAt(page, 'CombatScene', combatPayload);
  await expect.poll(async () => page.evaluate(() =>
    (window as any).__psGame.scene.getScene('CombatScene')?.playerCanAct === true
  )).toBe(true);
  await page.evaluate(() => {
    const game = (window as any).__psGame;
    const s = game.scene.getScene('CombatScene') as any;
    (window as any).__victoryTimerFired = false;
    (window as any).__victoryTimerRegistered = false;
    const time: any = s.time;
    if (!time.__victoryProbeInstalled) {
      const original = time.delayedCall.bind(time);
      time.delayedCall = (delay: number, cb: () => void, ...rest: any[]) => {
        if (delay === 1500) {
          (window as any).__victoryTimerRegistered = true;
          return original(delay, () => {
            (window as any).__victoryTimerFired = true;
            cb();
          }, ...rest);
        }
        return original(delay, cb, ...rest);
      };
      time.__victoryProbeInstalled = true;
    }
    s.enemy.hp = 1;
  });
  await waitAndClickWhere(page, 'ATTACK', (c) => c.scene === 'CombatScene' && c.parentName === 'btn_attack');
  await expect.poll(async () => page.evaluate(() =>
    (window as any).__psGame.scene.getScene('CombatScene')?.enemy?.hp ?? -1
  ), { intervals: [5], message: 'kill lands and victory timer is scheduled' }).toBe(0);
  await expect.poll(async () => page.evaluate(() => (window as any).__victoryTimerRegistered === true), {
    intervals: [5], message: '1500ms victory delayedCall positively registered'
  }).toBe(true);
  // The 1500ms victory timer must still be pending at the first quiesce pass.
  // `onFirstQuiesce` is awaited by restartAtSceneWithDriver, so it can read
  // live page state here — after quiesceOnce cleared pending timers, so the
  // flag can only be true if the timer fired before the restart entered.
  await restartAtScene(page, 'MenuScene', undefined, {
    onFirstQuiesce: async (first) => {
      expect(first.liveKeys, 'first quiesce sees CombatScene live, victory timer still pending').toContain('CombatScene');
      expect(first.liveKeys, 'RewardsScene not live on first quiesce').not.toContain('RewardsScene');
      expect(first.pendingQueueOps ?? [], 'no RewardsScene start queued on first quiesce').not.toContain('start:RewardsScene');
      const victoryTimerFired = await page.evaluate(() => (window as any).__victoryTimerFired);
      expect(victoryTimerFired, 'victory delayedCall still pending on first quiesce').toBe(false);
      const victoryTimerRegistered = await page.evaluate(() => (window as any).__victoryTimerRegistered);
      expect(victoryTimerRegistered, 'victory delayedCall was registered before restart').toBe(true);
    }
  });
  // Wait past the original 1500ms delayedCall + 200ms fadeOut window to prove it was cancelled.
  await page.waitForTimeout(2000);
  expect((await gameSnapshot(page)).scenes, 'no late RewardsScene after cancelled victory timer')
    .toEqual(['MenuScene']);

  // 2. Fade-overlap race: victory()'s fadeToScene attaches the
  //    'camerafadeoutcomplete' listener to cameras.main.once. Pause the loop
  //    synchronously inside that registration so the fade is still in flight
  //    (listener attached, start:RewardsScene NOT queued yet). First quiesce
  //    must see CombatScene live with a pending fade listener and NO queued
  //    start; the helper must detach that listener so no late RewardsScene
  //    boots after it clears the queue.
  await restartAt(page, 'CombatScene', combatPayload);
  await expect.poll(async () => page.evaluate(() =>
    (window as any).__psGame.scene.getScene('CombatScene')?.playerCanAct === true
  )).toBe(true);
  await page.evaluate(() => {
    const game = (window as any).__psGame;
    (window as any).__fadeListenerAttached = false;
    const s = game.scene.getScene('CombatScene') as any;
    const camera: any = s.cameras?.main;
    if (camera && !camera.__fadeProbeInstalled) {
      const originalOnce = camera.once.bind(camera);
      camera.once = (event: string, cb: () => void, ...rest: any[]) => {
        if (event === 'camerafadeoutcomplete') {
          (window as any).__fadeListenerAttached = true;
          if (typeof game.pause === 'function') game.pause();
        }
        return originalOnce(event, cb, ...rest);
      };
      camera.__fadeProbeInstalled = true;
    }
    s.enemy.hp = 1;
  });
  await waitAndClickWhere(page, 'ATTACK', (c) => c.scene === 'CombatScene' && c.parentName === 'btn_attack');
  await expect.poll(async () => page.evaluate(() => (window as any).__fadeListenerAttached === true), {
    timeout: 10_000, intervals: [5], message: 'victory fade listener attached before restart'
  }).toBe(true);
  await restartAtScene(page, 'MenuScene', undefined, {
    onFirstQuiesce: (first) => {
      expect(first.liveKeys, 'first quiesce sees CombatScene live during fade').toContain('CombatScene');
      expect(first.liveKeys, 'RewardsScene not live during fade').not.toContain('RewardsScene');
      expect(first.pendingQueueOps ?? [], 'no RewardsScene start queued during fade').not.toContain('start:RewardsScene');
    }
  });
  await page.waitForTimeout(600);
  expect((await gameSnapshot(page)).scenes, 'strictly MenuScene after victory fade overlap')
    .toEqual(['MenuScene']);

  // 3. Queued-start race: victory()'s fadeToScene queues start('RewardsScene')
  // via SceneManager.queueOp — the single choke point for scene transitions.
  // Intercept queueOp so the loop pauses synchronously inside the call stack
  // that queues the start, before any frame can processQueue() and boot it.
  // The first quiesce pass must observe the queued start — not a scene that
  // already booted (which the old stop-active helper would also have stopped).
  await restartAt(page, 'CombatScene', combatPayload);
  await expect.poll(async () => page.evaluate(() =>
    (window as any).__psGame.scene.getScene('CombatScene')?.playerCanAct === true
  )).toBe(true);
  await page.evaluate(() => {
    const game = (window as any).__psGame;
    (window as any).__rewardsQueued = false;
    const manager: any = game.scene;
    if (!manager.__rewardsQueueProbeInstalled) {
      const original = manager.queueOp.bind(manager);
      manager.queueOp = (op: string, keyA: string, ...rest: any[]) => {
        if (op === 'start' && keyA === 'RewardsScene') {
          (window as any).__rewardsQueued = true;
          if (typeof game.pause === 'function') game.pause();
        }
        return original(op, keyA, ...rest);
      };
      manager.__rewardsQueueProbeInstalled = true;
    }
    const s = game.scene.getScene('CombatScene') as any;
    s.enemy.hp = 1;
  });
  await waitAndClickWhere(page, 'ATTACK', (c) => c.scene === 'CombatScene' && c.parentName === 'btn_attack');
  await expect.poll(async () => page.evaluate(() => (window as any).__rewardsQueued === true), {
    timeout: 10_000, intervals: [5], message: 'victory transition queued start:RewardsScene'
  }).toBe(true);
  await restartAtScene(page, 'MenuScene', undefined, {
    onFirstQuiesce: (first) => {
      expect(first.pendingQueueOps ?? [], 'first quiesce observes queued RewardsScene start').toContain('start:RewardsScene');
      expect(first.liveKeys, 'RewardsScene not yet booted on first quiesce').not.toContain('RewardsScene');
    }
  });
  await page.waitForTimeout(600);
  expect((await gameSnapshot(page)).scenes, 'strictly MenuScene after victory fade/rewards overlap')
    .toEqual(['MenuScene']);

  // 4. Exact queued-start race: queue start('RewardsScene') from inside Phaser's
  //    SceneManager.update() (isProcessing === true); the queueOp probe pauses
  //    the loop synchronously as the op is queued so it cannot drain, then
  //    restart. First quiesce must observe the pending start, proving the
  //    drain caught a queued scene.
  await restartAt(page, 'CombatScene', combatPayload);
  await page.evaluate(() => {
    const game = (window as any).__psGame;
    (window as any).__rewardsQueued = false;
    const combat = game.scene.getScene('CombatScene') as any;
    combat.events.once('update', () => {
      combat.scene.start('RewardsScene', {
        dinosaur: 'deinonychus', nodeId: '0-0', enemyName: 'Compsognathus Pack',
        fossilsEarned: 5, experienceGained: 10, combatTurns: 1
      });
    });
  });
  await expect.poll(async () => page.evaluate(() => (window as any).__rewardsQueued === true), {
    timeout: 10_000, intervals: [5], message: 'queued RewardsScene start observed before restart'
  }).toBe(true);
  await restartAtScene(page, 'MenuScene', undefined, {
    onFirstQuiesce: (first) => {
      expect(first.pendingQueueOps ?? [], 'first quiesce observes queued RewardsScene start').toContain('start:RewardsScene');
      expect(first.liveKeys, 'RewardsScene not yet booted on first quiesce').not.toContain('RewardsScene');
    }
  });
  await page.waitForTimeout(900);
  expect((await gameSnapshot(page)).scenes, 'strictly MenuScene after queued RewardsScene start')
    .toEqual(['MenuScene']);
  await startNewRun(page, false);
  expect((await gameSnapshot(page)).scenes).toEqual(['CharacterSelectScene']);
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
