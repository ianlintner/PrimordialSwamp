/**
 * PS-AUDIT-4 visual proof. Real desktop captures of the recreated backdrops,
 * grounded shadows and rebalanced map composition. No mocks, no AI assets.
 *
 * Captures default to Playwright's per-test outputDir (under test-results/),
 * which CI retains on failure; PS_ARTIFACT_DIR can override it for deliberate
 * collection into an evidence directory (e.g. ~/lab/artifacts/...).
 */
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { BiomeType } from '../src/types/Encounter.types';
import { resolveArtifactDir } from './artifactDir';
import {
  capture, waitAndClickWhere as clickWhere, dismissHowTo, gameSnapshot, waitForScene
} from './helpers';

const SEED = 'ps-audit-4-visuals';

async function shoot(page: Page, testInfo: TestInfo, name: string): Promise<string> {
  const dir = resolveArtifactDir(testInfo.outputDir);
  mkdirSync(dir, { recursive: true });
  const path = await capture(page, name, dir);
  expect(path, `captured ${name}`).toBeTruthy();
  return path;
}

async function startRun(page: Page, biome: BiomeType): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1300);
  await clickWhere(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN'));
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);

  if (biome !== BiomeType.COASTAL_WETLANDS) {
    const names = [
      BiomeType.COASTAL_WETLANDS, BiomeType.FERN_PRAIRIES, BiomeType.VOLCANIC_HIGHLANDS
    ];
    const clicks = biome === BiomeType.VOLCANIC_HIGHLANDS ? 2 : 1;
    for (let step = 0; step < clicks; step++) {
      const from = names[step];
      const to = names[step + 1];
      await clickWhere(page, 'biome toggle', (c) =>
        c.scene === 'CharacterSelectScene' && c.label === `BIOME: ${from === BiomeType.COASTAL_WETLANDS ? 'Coastal Wetlands' : 'Fern Prairies'} ↔`);
      await expect.poll(async () => (await gameSnapshot(page)).clickables.some((c) =>
        c.scene === 'CharacterSelectScene' && c.label === `BIOME: ${to === BiomeType.FERN_PRAIRIES ? 'Fern Prairies' : 'Volcanic Highlands'} ↔`)).toBe(true);
    }
  }
  await clickWhere(page, 'a dinosaur card', (c) =>
    c.scene === 'CharacterSelectScene' && /DEINONYCHUS/.test(c.label) && /^panel:card-/.test(c.name));
  await clickWhere(page, 'START RUN', (c) =>
    c.scene === 'CharacterSelectScene' && c.label === 'START RUN');
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(700);
}

test('ps-audit-6: map header clears the SOUND pill in both mute states', async ({ page }) => {
  await startRun(page, BiomeType.COASTAL_WETLANDS);
  const read = () => page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    const button = scene.children.getByName('muteButton');
    const header = scene.children.getByName('mapHeaderText');
    return {
      text: button.text,
      muteRight: button.getBounds().right,
      headerLeft: header.getBounds().left,
      headerRight: header.getBounds().right
    };
  });
  for (const label of ['ON', 'OFF']) {
    const geometry = await read();
    expect(geometry.text).toContain(`SOUND: ${label}`);
    expect(geometry.muteRight).toBeLessThan(geometry.headerLeft);
    expect(geometry.headerRight).toBeLessThan(900);
    await page.keyboard.press('m');
    await page.waitForTimeout(200);
  }
});

test('ps-audit-4: menu backdrop and button hierarchy', async ({ page }, testInfo) => {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1600);
  await shoot(page, testInfo, 'ps-audit-4-menu-1280x720.png');
  // Every named layer must have actually drawn geometry, not merely exist.
  const layers = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MenuScene');
    const names = ['menu:sky', 'menu:horizon', 'menu:canopy', 'menu:water',
      'menu:foreground', 'menu:spores'];
    return names.map((name) => ({
      name,
      draws: scene.children.getByName(name)?.commandBuffer?.length ?? 0
    }));
  });
  for (const layer of layers) {
    expect(layer.draws, `${layer.name} drew geometry`).toBeGreaterThan(0);
  }
});

for (const biome of [BiomeType.COASTAL_WETLANDS, BiomeType.FERN_PRAIRIES, BiomeType.VOLCANIC_HIGHLANDS]) {
  test(`ps-audit-4: ${biome} map composition`, async ({ page }, testInfo) => {
    await startRun(page, biome);
    await shoot(page, testInfo, `ps-audit-4-map-${biome}-1280x720.png`);
    const geometry = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('MapScene');
      const mid = scene.nodes[1];
      const bounds = mid.map((n: any) => n.visual.getBounds());
      const header = scene.children.getByName('mapHeaderText');
      const muteButton = scene.children.getByName('muteButton');
      const backdrop = scene.children.getByName('map:biomeBackdrop');
      const backButton = scene.children.list.find((o: any) =>
        typeof o?.text === 'string' && o.text.includes('BACK TO MENU'));
      return {
        rows: mid.map((n: any) => n.y),
        top: Math.min(...bounds.map((b: any) => b.top)),
        bottom: Math.max(...bounds.map((b: any) => b.bottom)),
        left: Math.min(...bounds.map((b: any) => b.left)),
        right: Math.max(...bounds.map((b: any) => b.right)),
        widths: bounds.map((b: any) => b.width),
        headerRight: header.getBounds().right,
        headerLeft: header.getBounds().left,
        muteRight: muteButton.getBounds().right,
        muteText: muteButton.text,
        backTop: backButton?.getBounds().top ?? Infinity,
        backdropDraws: backdrop?.commandBuffer?.length ?? 0
      };
    });

    // Three rows spread across the playable viewport, not the old compressed
    // top band. Compare geometry rather than pinning layout constants.
    expect(geometry.rows).toHaveLength(3);
    expect(geometry.rows[0]).toBeGreaterThan(150);
    expect(geometry.rows[2]).toBeGreaterThan(450);
    expect(geometry.rows[2] - geometry.rows[0]).toBeGreaterThan(250);
    expect(geometry.bottom).toBeLessThan(geometry.backTop);
    // Node markers are ~60-64px circles, including their bright ring.
    for (const width of geometry.widths) {
      expect(width).toBeGreaterThanOrEqual(60);
      expect(width).toBeLessThanOrEqual(90);
    }
    // Header sits over the map area, clear of both the mute button and sidebar.
    expect(geometry.headerLeft).toBeGreaterThan(110);
    expect(geometry.headerRight).toBeLessThan(900);
    // PS-AUDIT-6 regression: the SOUND pill must never clip the header's
    // first letter, in either mute state, for either biome name.
    expect(geometry.muteText).toContain('SOUND');
    expect(geometry.muteRight).toBeLessThan(geometry.headerLeft);
    expect(geometry.headerRight).toBeLessThan(1080);
    expect(geometry.backdropDraws).toBeGreaterThan(0);
  });

  test(`ps-audit-4: ${biome} combat arena`, async ({ page }, testInfo) => {
    await startRun(page, biome);
    await clickWhere(page, 'first available map node', (c) =>
      c.scene === 'MapScene' && /^0-/.test(c.parentName));
    await waitForScene(page, 'CombatScene');
    await page.waitForTimeout(1000);
    await shoot(page, testInfo, `ps-audit-4-combat-${biome}-1280x720.png`);
    if (biome === BiomeType.FERN_PRAIRIES) {
      await shoot(page, testInfo, 'identity-03-art-fern-prairies-desktop.png');
    } else {
      await shoot(page, testInfo, 'identity-02-combat-species-ability-desktop.png');
    }
    const arena = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      const sprite = scene.children.getByName('playerSprite');
      const shadow = scene.children.getByName('playerShadow');
      const enemyShadow = scene.children.getByName('enemyShadow');
      const spriteBounds = sprite.getBounds();
      const backdropDraws = ['arena:sky', 'arena:ridges', 'arena:midground',
        'arena:floor', 'arena:detail'].map((name) =>
          scene.children.getByName(name)?.commandBuffer?.length ?? 0);
      return {
        draws: backdropDraws,
        shadowDraws: [shadow?.commandBuffer?.length ?? 0, enemyShadow?.commandBuffer?.length ?? 0],
        shadowX: shadow?.getData('contactX'),
        shadowY: shadow?.getData('contactY'),
        enemyShadowX: enemyShadow?.getData('contactX'),
        spriteFeetY: spriteBounds.bottom,
        spriteCenterX: spriteBounds.centerX
      };
    });
    for (const draws of arena.draws) expect(draws).toBeGreaterThan(0);
    for (const draws of arena.shadowDraws) expect(draws).toBeGreaterThan(0);
    // Shadows are centred under the combatant and sit at the sprite's feet,
    // not floating below the nameplate / health HUD.
    expect(Math.abs(arena.shadowX - arena.spriteCenterX)).toBeLessThan(12);
    expect(Math.abs(arena.shadowY - arena.spriteFeetY)).toBeLessThan(7);
    expect(arena.enemyShadowX).toBeGreaterThan(arena.shadowX + 500);
  });

}

/**
 * Start a Fern Prairies run and tap the first map node to enter combat,
 * optionally persisting reducedMotion first (reload + CONTINUE RUN).
 */
async function openFernPrairiesCombat(page: Page, reducedMotion = false): Promise<void> {
  await startRun(page, BiomeType.FERN_PRAIRIES);
  if (reducedMotion) {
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
  await clickWhere(page, 'first available map node', (c) =>
    c.scene === 'MapScene' && /^0-/.test(c.parentName));
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(400);
}

for (const reduced of [false, true]) {
  test(`ps-audit-4: 188px art clears log, intent and nameplate at peak pose${reduced ? ' (reducedMotion)' : ''}`, async ({ page }) => {
    await openFernPrairiesCombat(page, reduced);
    const g = await page.evaluate(async () => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      const get = (name: string) => scene.children.getByName(name);
      const box = (o: any) => {
        const b = o.getBounds();
        return { top: b.top, bottom: b.bottom, left: b.left, right: b.right };
      };
      const player = get('playerSprite');
      const enemy = get('enemySprite');
      const pivot = enemy.getData('posturePivot');
      const tweenCount = (o: any): number => {
        const p = o?.getData?.('posturePivot');
        return scene.tweens.getTweensOf(o).length + (p ? scene.tweens.getTweensOf(p).length : 0);
      };
      // Wait for the REAL breathing tween to reach near its 1.03 peak — sample
      // the live Phaser transforms until each breathing sprite tops out,
      // rather than asserting on a hardcoded scale. In reduced mode there is
      // no tween, so the max stays at the frozen scale of 1.
      const sample = async (ms: number) => {
        let maxPlayer = 0;
        let maxEnemy = 0;
        for (let i = 0; i < ms / 20; i++) {
          maxPlayer = Math.max(maxPlayer, player.scaleY);
          maxEnemy = Math.max(maxEnemy, enemy.scaleY);
          await new Promise((r) => setTimeout(r, 20));
        }
        return { maxPlayer, maxEnemy };
      };
      // One full breathing period is 1400 ms; sample 1600 ms so we see the peak.
      const live = await sample(1600);
      const livePlayerBox = box(player);
      const liveEnemyBox = box(enemy);
      // Capture the live mid-breath boxes before pinning the contract peak,
      // pin 1.03 to prove the corridor at the locked peak, then restore.
      const savedPlayer = player.scaleY;
      const savedEnemy = enemy.scaleY;
      player.setScale(Math.abs(player.scaleX), 1.03);
      enemy.setScale(enemy.scaleX, 1.03);
      const peakPlayer = box(player);
      const peakEnemy = box(enemy);
      player.setScale(Math.abs(player.scaleX), savedPlayer);
      enemy.setScale(enemy.scaleX, savedEnemy);
      return {
        log: box(get('combatLogPanel')), intent: box(get('enemyIntentText')),
        playerName: box(get('playerNameBg')), enemyName: box(get('enemyNameBg')),
        peak: { player: peakPlayer, enemy: peakEnemy },
        live: { player: livePlayerBox, enemy: liveEnemyBox },
        observedMax: live,
        shadowY: { player: get('playerShadow').getData('contactY'), enemy: get('enemyShadow').getData('contactY') },
        shadowX: { player: get('playerShadow').getData('contactX'), enemy: get('enemyShadow').getData('contactX') },
        facing: { player: player.scaleX, enemy: enemy.scaleX },
        scaleY: { player: player.scaleY, enemy: enemy.scaleY },
        enemyPivotX: pivot?.x ?? 0,
        enemyTweens: tweenCount(enemy),
        playerTweens: tweenCount(player),
        reduced: scene.reducedMotion === true,
      };
    });
    expect(g.reduced, 'accessibility mode matches this pass').toBe(reduced);
    // Locked HUD geometry: the compacted log panel and raised intent line
    // stay clear of the arena art's peak box.
    expect(g.log.bottom).toBeLessThanOrEqual(208);
    expect(g.intent.bottom).toBeLessThanOrEqual(208);
    for (const who of ['player', 'enemy'] as const) {
      const peak = g.peak[who];
      const name = who === 'player' ? g.playerName : g.enemyName;
      // Both sprites, at the contract peak, clear BOTH top HUD elements and
      // their own nameplate.
      expect(peak.top, `${who} clears log`).toBeGreaterThan(g.log.bottom);
      expect(peak.top, `${who} clears intent`).toBeGreaterThan(g.intent.bottom);
      expect(peak.bottom, `${who} clears nameplate`).toBeLessThan(name.top);
      // And the live mid-breath box also stays inside the corridor.
      expect(g.live[who].top, `${who} live top`).toBeGreaterThanOrEqual(208);
      expect(g.live[who].bottom, `${who} live bottom`).toBeLessThanOrEqual(435);
      // Shadow anchor: contact point within 7 px of the peak feet, centred
      // horizontally under the sprite.
      expect(Math.abs(g.shadowY[who] - peak.bottom), `${who} shadow feet`).toBeLessThanOrEqual(7);
      expect(Math.abs(g.shadowX[who] - (peak.left + peak.right) / 2), `${who} shadow centred`).toBeLessThan(12);
    }
    expect(g.shadowX.enemy).toBeGreaterThan(g.shadowX.player + 500);
    // Facing is preserved in both modes.
    expect(g.facing.player, 'player faces right').toBeGreaterThan(0);
    expect(g.facing.enemy, 'enemy faces the player').toBeLessThan(0);
    if (reduced) {
      // Reduced motion: frozen at scale 1, no posture pivot, no tweens.
      expect(g.observedMax.maxPlayer, 'player never breathed').toBeCloseTo(1, 2);
      expect(g.observedMax.maxEnemy, 'enemy never breathed').toBeCloseTo(1, 2);
      expect(g.scaleY.player).toBe(1);
      expect(g.scaleY.enemy).toBe(1);
      expect(g.enemyPivotX).toBe(0);
      expect(g.enemyTweens).toBe(0);
      expect(g.playerTweens).toBe(0);
    } else {
      // Motion allowed: the live tween actually reached (near) the 1.03 peak
      // for the player, and the enemy breathes on its intent posture.
      expect(g.observedMax.maxPlayer, 'player breathing reached its peak').toBeGreaterThan(1.02);
      expect(g.observedMax.maxEnemy, 'enemy breathing reached its peak').toBeGreaterThan(1.0);
      expect(g.playerTweens, 'player idle breathing tween').toBeGreaterThan(0);
      expect(g.enemyTweens, 'enemy posture tweens').toBeGreaterThan(0);
    }
  });
}
