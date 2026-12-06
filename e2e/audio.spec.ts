import { expect, test, type Page } from '@playwright/test';
import { clickWhere, dismissHowTo, gameSnapshot, waitAndClickWhere, waitForScene } from './helpers';

const SEED = 'ps-audio-1';
const AUTOPLAY_WARNING = /AudioContext was not allowed to start/i;

interface AudioProbeSnapshot {
  counts: Record<string, number>;
  total: number;
  muted: boolean;
  contextState: 'none' | 'suspended' | 'running' | 'closed';
  musicPlaying: boolean;
}

async function probe(page: Page): Promise<AudioProbeSnapshot> {
  return page.evaluate(() => {
    const audio = (window as any).__psAudio;
    if (!audio) throw new Error('window.__psAudio is not available');
    return {
      counts: { ...audio.counts },
      total: audio.total,
      muted: audio.muted,
      contextState: audio.contextState,
      musicPlaying: audio.musicPlaying
    };
  });
}

/** Real canvas clicks are the gestures the audio layer needs to unlock. */
async function playToCombat(page: Page): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);

  await clickWhere(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN')
  );
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);

  await clickWhere(page, 'a dinosaur card', (c) =>
    c.scene === 'CharacterSelectScene' && !['BACK', 'START RUN'].includes(c.label)
  );
  await clickWhere(page, 'START RUN', (c) =>
    c.scene === 'CharacterSelectScene' && c.label === 'START RUN'
  );
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(700);

  await clickWhere(page, 'first available map node', (c) =>
    c.scene === 'MapScene' && /^0-/.test(c.parentName)
  );
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(500);
}

/** Wait until the scene's action lock is released after an enemy turn. */
async function waitForPlayerTurn(page: Page): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const scene = (window as any).__psGame.scene.getScene('CombatScene');
          return scene?.scene?.isActive() === true && scene.playerCanAct === true;
        }),
      { timeout: 20_000 }
    )
    .toBe(true);
}

/** Collect autoplay warnings without filtering any other console output. */
function watchConsole(page: Page, warnings: string[]): void {
  page.on('console', (message) => {
    if (AUTOPLAY_WARNING.test(message.text())) warnings.push(message.text());
  });
}

// Phone project is excluded by playwright.config.ts testMatch: this spec is a
// chromium-only WebAudio gesture contract, and phone specs own touch behaviour.
test.describe('sfx probe', () => {
  // Cue mapping (all non-terminal cues are covered by a real e2e click path):
  //   uiClick/uiConfirm -> this test's MenuScene + CharacterSelectScene clicks
  //   nodeSelect        -> playToCombat's first map node click
  //   enemyHit/playerHit/block/ability -> the combat actions below
  // victory/defeat are terminal and need a full run, owned by full-run/core-loop specs.
  test('unmuted clicks unlock the context and count every non-terminal cue', async ({ page }) => {
    const warnings: string[] = [];
    watchConsole(page, warnings);

    await page.goto(`/?seed=${SEED}`);
    await waitForScene(page, 'MenuScene');
    const initial = await probe(page);
    expect(initial.total, 'no cues before the first click').toBe(0);
    expect(initial.contextState, 'no AudioContext before the first gesture').toBe('none');

    await playToCombat(page);
    const onMap = await probe(page);
    expect(onMap.counts.uiClick, 'menu/card/button presses').toBeGreaterThanOrEqual(1);
    expect(onMap.counts.uiConfirm, 'START NEW RUN / START RUN').toBeGreaterThanOrEqual(1);
    expect(onMap.counts.nodeSelect, 'map node click').toBeGreaterThanOrEqual(1);

    // Force the telegraphed enemy action to an attack so playerHit is deterministic.
    await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      scene.forceNextEnemyAttack = true;
    });

    // ATTACK first: the core path required by the ticket, before ability can
    // end the fight.
    await clickWhere(page, 'ATTACK', (c) =>
      c.scene === 'CombatScene' && c.parentName === 'btn_attack'
    );
    await expect.poll(async () => (await probe(page)).counts.enemyHit ?? 0).toBeGreaterThanOrEqual(1);

    // DEFEND: block cue immediately; the enemy's following attack gives playerHit.
    await waitForPlayerTurn(page);
    await clickWhere(page, 'DEFEND', (c) =>
      c.scene === 'CombatScene' && c.parentName === 'btn_defend'
    );
    await expect.poll(async () => (await probe(page)).counts.block ?? 0).toBeGreaterThanOrEqual(1);
    await expect
      .poll(async () => (await probe(page)).counts.playerHit ?? 0, { timeout: 20_000 })
      .toBeGreaterThanOrEqual(1);

    // ABILITY: ability cue on a legal action. It may end the fight, so its
    // assertion is taken immediately and no later click depends on it.
    await waitForPlayerTurn(page);
    await clickWhere(page, 'ABILITY', (c) =>
      c.scene === 'CombatScene' && c.parentName === 'btn_ability'
    );
    await expect.poll(async () => (await probe(page)).counts.ability ?? 0).toBeGreaterThanOrEqual(1);

    const after = await probe(page);
    expect(after.total).toBeGreaterThanOrEqual(1);
    expect(after.muted).toBe(false);
    expect(after.contextState).toBe('running');
    expect(warnings, `autoplay warnings: ${warnings.join(' | ')}`).toEqual([]);
  });

  test('mute seeded before load keeps the context silent', async ({ page }) => {
    const warnings: string[] = [];
    watchConsole(page, warnings);

    // Set mute on a fully loaded save, then reload so the gesture listeners see
    // the persisted setting before any click. loadState() does not merge
    // defaults, so seeding a partial save would break unrelated state.
    await page.goto(`/?seed=${SEED}`);
    await waitForScene(page, 'MenuScene');
    await page.evaluate(() => (window as any).__psAudio.setMuted(true));
    await page.reload();
    await waitForScene(page, 'MenuScene');
    expect((await probe(page)).muted).toBe(true);

    await playToCombat(page);
    await clickWhere(page, 'ATTACK', (c) =>
      c.scene === 'CombatScene' && c.parentName === 'btn_attack'
    );
    await page.waitForTimeout(600);

    const after = await probe(page);
    expect(after.total, 'muted play never produces audio nodes').toBe(0);
    expect(after.counts.enemyHit ?? 0).toBe(0);
    expect(after.contextState).not.toBe('running');
    expect(warnings, `autoplay warnings: ${warnings.join(' | ')}`).toEqual([]);
  });

  /** Icon label as presented to the player (and to gameSnapshot's label). */
  async function muteIcon(page: Page): Promise<string> {
    const snapshot = await gameSnapshot(page);
    const icon = snapshot.clickables.find((c) => c.name === 'muteButton');
    if (!icon) throw new Error(`No muteButton in ${snapshot.scenes.join(',')}`);
    return icon.label;
  }

  test('muteButton persists across reload, M key restores it, and music follows mute', async ({ page }) => {
    await page.goto(`/?seed=${SEED}`);
    await waitForScene(page, 'MenuScene');
    await page.waitForTimeout(400);

    // The first real click is the gesture that unlocks WebAudio and starts the bed.
    await clickWhere(page, 'muteButton', (c) => c.scene === 'MenuScene' && c.name === 'muteButton');
    await expect.poll(async () => (await probe(page)).muted).toBe(true);
    expect(await muteIcon(page)).toMatch(/MUTED/i);
    expect((await probe(page)).musicPlaying, 'mute stops the bed').toBe(false);

    await page.reload();
    await waitForScene(page, 'MenuScene');
    await page.waitForTimeout(400);
    expect((await probe(page)).muted, 'mute survives reload').toBe(true);
    expect(await muteIcon(page), 'icon still shows muted after reload').toMatch(/MUTED/i);

    // M is registered once on window, not per scene.
    await page.keyboard.press('m');
    await expect.poll(async () => (await probe(page)).muted).toBe(false);
    expect(await muteIcon(page)).toMatch(/SOUND/i);

    // A gesture after the reload-based unlock resumes both context and bed.
    await clickWhere(page, 'muteButton', (c) => c.scene === 'MenuScene' && c.name === 'muteButton');
    await expect.poll(async () => (await probe(page)).muted).toBe(true);
    expect((await probe(page)).musicPlaying, 'mute stops the bed again').toBe(false);

    await page.keyboard.press('M');
    await expect.poll(async () => (await probe(page)).musicPlaying, 'unmute resumes the bed').toBe(true);
    expect(await muteIcon(page)).toMatch(/SOUND/i);
  });

  test('Map HUD muteButton toggles the same persisted setting', async ({ page }) => {
    await page.goto(`/?seed=${SEED}`);
    await waitForScene(page, 'MenuScene');
    await waitAndClickWhere(page, 'START NEW RUN', (c) =>
      c.scene === 'MenuScene' && c.label.includes('START NEW RUN')
    );
    await waitForScene(page, 'CharacterSelectScene');
    // Dinosaur cards fade in over 600-800 ms; wait for one to be reported as
    // clickable instead of racing the tween (the CI flake in this test).
    await waitAndClickWhere(page, 'a dinosaur card', (c) =>
      c.scene === 'CharacterSelectScene' && !['BACK', 'START RUN'].includes(c.label)
    );
    await waitAndClickWhere(page, 'START RUN', (c) =>
      c.scene === 'CharacterSelectScene' && c.label === 'START RUN'
    );
    await dismissHowTo(page);
    await waitForScene(page, 'MapScene');

    await waitAndClickWhere(page, 'Map HUD muteButton', (c) =>
      c.scene === 'MapScene' && c.name === 'muteButton'
    );
    await expect.poll(async () => (await probe(page)).muted).toBe(true);
    expect(await muteIcon(page)).toMatch(/MUTED/i);
    expect((await probe(page)).musicPlaying).toBe(false);
  });

  test('Settings mute toggle shares the persisted value with M and the HUD button', async ({ page }) => {
    await page.goto(`/?seed=${SEED}`);
    await waitForScene(page, 'MenuScene');
    await page.waitForTimeout(900);
    await clickWhere(page, 'SETTINGS', (c) =>
      c.scene === 'MenuScene' && c.label.includes('SETTINGS')
    );
    await waitForScene(page, 'SettingsScene');
    await page.waitForTimeout(400);

    const status = async (): Promise<string> =>
      page.evaluate(() => {
        const scene = (window as any).__psGame.scene.getScene('SettingsScene');
        const walk = (objects: any[]): any => {
          for (const o of objects ?? []) {
            if (o?.name === 'muteToggleStatus') return o;
            const found = Array.isArray(o?.list) ? walk(o.list) : undefined;
            if (found) return found;
          }
          return undefined;
        };
        return walk(scene?.children?.list ?? [])?.text ?? '';
      });

    expect(await status(), 'mute starts off').toBe('OFF');
    await clickWhere(page, 'Settings mute toggle', (c) =>
      c.scene === 'SettingsScene' && c.name === 'muteToggle'
    );
    await expect.poll(async () => (await probe(page)).muted).toBe(true);
    expect(await status()).toBe('ON');

    // M reaches the same persisted value while Settings is active.
    await page.keyboard.press('m');
    await expect.poll(async () => (await probe(page)).muted).toBe(false);
    expect(await status(), 'the toggle tracks the M key').toBe('OFF');
  });
});
