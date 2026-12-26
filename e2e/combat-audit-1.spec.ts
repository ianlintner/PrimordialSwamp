import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import {
  clickWhere,
  dismissHowTo,
  gameSnapshot,
  waitAndClickWhere,
  waitForScene
} from './helpers';

const SEED = 'ps-audit-1';
const CAPTURE_DIR = process.env.PS_CAPTURE_DIR || 'test-results/captures/audit-1';

async function playToCombat(page: Page): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await clickWhere(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN')
  );
  await waitForScene(page, 'CharacterSelectScene');
  await waitAndClickWhere(page, 'a dinosaur card', (c) =>
    c.scene === 'CharacterSelectScene' && c.name.startsWith('panel:card-')
  );
  await waitAndClickWhere(page, 'START RUN', (c) =>
    c.scene === 'CharacterSelectScene' && c.label === 'START RUN'
  );
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await clickWhere(page, 'first available map node', (c) =>
    c.scene === 'MapScene' && /^0-/.test(c.parentName)
  );
  await waitForScene(page, 'CombatScene');
}

/** Read the rendered tooltip card and the player HUD geometry from the live game. */
async function tooltipGeometry(page: Page): Promise<{
  present: boolean;
  card: { x: number; y: number; right: number; bottom: number };
  texts: Array<{ text: string; x: number; y: number; bottom: number }>;
  hud: Array<{ name: string; y: number; bottom: number }>;
}> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    const tooltip = scene?.children?.getByName('actionTooltip');
    const hudNames = ['playerHealthPanel', 'playerStaminaPanel', 'playerStatusText'];
    const hud: Array<{ name: string; y: number; bottom: number }> = [];
    for (const name of hudNames) {
      const obj = scene?.children?.getByName(name);
      if (obj) {
        const b = obj.getBounds();
        hud.push({ name, y: b.top, bottom: b.bottom });
      }
    }
    if (!tooltip) return { present: false, card: { x: 0, y: 0, right: 0, bottom: 0 }, texts: [], hud };
    const bounds = tooltip.getBounds();
    const texts: Array<{ text: string; x: number; y: number; bottom: number }> = [];
    for (const child of tooltip.list ?? []) {
      if (typeof child.text === 'string' && child.text.trim()) {
        const b = child.getBounds();
        texts.push({ text: child.text, x: b.top, y: b.top, bottom: b.bottom });
      }
    }
    return {
      present: true,
      card: { x: bounds.left, y: bounds.top, right: bounds.right, bottom: bounds.bottom },
      texts,
      hud
    };
  });
}

async function hoverButton(page: Page, action: string): Promise<void> {
  const target = (await gameSnapshot(page)).clickables.find(
    (c) => c.scene === 'CombatScene' && c.parentName === `btn_${action}`
  );
  if (!target) throw new Error(`No btn_${action} clickable`);
  const box = await page.locator('canvas').first().boundingBox();
  if (!box) throw new Error('No canvas');
  await page.mouse.move(box.x + (target.x / 1280) * box.width, box.y + (target.y / 720) * box.height);
  await expect.poll(async () => (await tooltipGeometry(page)).present).toBe(true);
}

test.describe('PS-AUDIT-1 combat UX', () => {
  test('hover cards clear the player HUD and never collide internally', async ({ page }) => {
    await playToCombat(page);
    mkdirSync(CAPTURE_DIR, { recursive: true });
    for (const action of ['attack', 'defend', 'ability', 'flee']) {
      await hoverButton(page, action);
      const geometry = await tooltipGeometry(page);
      expect(geometry.present, `${action} tooltip`).toBe(true);
      expect(geometry.card.y, `${action} tooltip top`).toBeGreaterThanOrEqual(0);
      expect(geometry.card.bottom, `${action} tooltip bottom`).toBeLessThanOrEqual(720);
      expect(geometry.card.right, `${action} tooltip right`).toBeLessThanOrEqual(1280);
      expect(geometry.card.y, `${action} tooltip below log`).toBeGreaterThanOrEqual(224);
      expect(geometry.card.bottom, `${action} tooltip above nameplate`).toBeLessThanOrEqual(440);
      for (const hud of geometry.hud) {
        expect(geometry.card.bottom <= hud.y || geometry.card.y >= hud.bottom,
          `${action} tooltip must not overlap ${hud.name}`).toBe(true);
      }
      const vertical = [...geometry.texts].sort((a, b) => a.x - b.x);
      for (let i = 1; i < vertical.length; i++) {
        expect(vertical[i].x, `${action}: text ${vertical[i].text} must not overlap ${vertical[i - 1].text}`)
          .toBeGreaterThanOrEqual(vertical[i - 1].bottom);
      }
      if (action === 'attack') {
        await page.screenshot({ path: `${CAPTURE_DIR}/desk-audit1-attack-hover.png` });
      }
    }
  });

  test('ability cooldown dims the button and repeated rejects do not spam the log', async ({ page }) => {
    await playToCombat(page);
    // Put the ability on cooldown deterministically without guessing damage.
    await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      scene.player.abilityCooldown = 2;
      scene.updateCombatUI();
    });
    await expect.poll(async () => page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      const btn = scene.children.getByName('btn_ability');
      return {
        species: scene.playerDinosaur,
        kitLabel: scene.kit.ability.shortLabel,
        label: btn.getData('label').text,
        cost: btn.getData('costIndicator').text,
        disabled: btn.getData('disabled'),
        alpha: btn.getData('accent').fillAlpha
      };
    })).toMatchObject({
      species: 'deinonychus',
      kitLabel: 'SICKLE',
      label: 'SICKLE (2)',
      cost: 'CD: 2T',
      disabled: true,
      alpha: 0.3
    });
    mkdirSync(CAPTURE_DIR, { recursive: true });
    await page.screenshot({ path: `${CAPTURE_DIR}/desk-audit1-ability-cooldown.png` });

    const blockedBefore = await page.evaluate(() =>
      (window as any).__psAudio.counts.actionBlocked ?? 0
    );
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('s');
    }
    const blockedAfter = await page.evaluate(() =>
      (window as any).__psAudio.counts.actionBlocked ?? 0
    );
    expect(blockedAfter - blockedBefore).toBeGreaterThanOrEqual(4);
    const rejections = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      return scene.combatLog.filter((line: string) => line.includes('cooldown'));
    });
    expect(rejections).toHaveLength(1);
    expect(rejections[0]).toContain(`(x${blockedAfter - blockedBefore})`);
  });

  test('a second fight starts at Turn 1 and flee plays its cue', async ({ page }) => {
    await playToCombat(page);
    await expect.poll(async () => page.evaluate(() =>
      (window as any).__psGame.scene.getScene('CombatScene').turn
    )).toBe(1);
    // Win fight 1 quickly, then enter fight 2 in the same page session.
    await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      scene.enemy.hp = 1;
      scene.updateCombatUI();
    });
    await clickWhere(page, 'ATTACK', (c) =>
      c.scene === 'CombatScene' && c.parentName === 'btn_attack'
    );
    await waitForScene(page, 'RewardsScene');
    await clickWhere(page, 'CONTINUE EXPEDITION', (c) =>
      c.scene === 'RewardsScene' && c.label.includes('CONTINUE EXPEDITION')
    );
    await waitForScene(page, 'MapScene');
    // Depth 1 may offer a rest/resource node instead of combat; walk available
    // nodes until a second CombatScene starts (bounded by the map's columns).
    for (let attempt = 0; attempt < 4; attempt++) {
      const nodeId = await page.evaluate(() => {
        const scene = (window as any).__psGame.scene.getScene('MapScene');
        for (const column of scene.nodes ?? []) {
          const combat = column.find((n: any) => n.available && !n.visited && n.type === 'combat');
          if (combat) return combat.id;
        }
        const any = (scene.nodes ?? []).flat().find((n: any) => n.available && !n.visited);
        return any?.id;
      });
      if (!nodeId) throw new Error('No available map node for the second fight');
      await clickWhere(page, 'next available map node', (c) =>
        c.scene === 'MapScene' && c.parentName === nodeId
      );
      await page.waitForTimeout(600);
      const scenes = await gameSnapshot(page);
      if (scenes.scenes.includes('CombatScene')) break;
      // Non-combat node: resolve it (rest / resource / event) and continue.
      const rest = scenes.clickables.find((c) => c.scene === 'RestScene');
      if (rest) {
        await clickWhere(page, 'REST', (c) => c.scene === 'RestScene' && c.name === 'rest_rest');
      }
      await waitForScene(page, 'MapScene');
    }
    await waitForScene(page, 'CombatScene');
    await expect.poll(async () => page.evaluate(() =>
      (window as any).__psGame.scene.getScene('CombatScene').turn
    )).toBe(1);
    mkdirSync(CAPTURE_DIR, { recursive: true });
    await page.screenshot({ path: `${CAPTURE_DIR}/desk-audit1-second-fight-turn1.png` });

    // Flee path: the cue must be recorded on a normal (non-boss) fight.
    const before = await page.evaluate(() => ({
      counts: { ...(window as any).__psAudio.counts },
      state: (window as any).__psAudio.contextState,
      actions: (window as any).__psGame.scene.getScene('CombatScene').playerActionCount
    }));
    await clickWhere(page, 'FLEE', (c) =>
      c.scene === 'CombatScene' && c.parentName === 'btn_flee'
    );
    await expect.poll(async () => {
      const counts = await page.evaluate(() => ({ ...(window as any).__psAudio.counts }));
      return counts.flee ?? 0;
    }, { timeout: 10_000, message: `flee cue should be counted after the button press (before=${JSON.stringify(before)})` })
      .toBeGreaterThan(before.counts.flee ?? 0);
  });
});
