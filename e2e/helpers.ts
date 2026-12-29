import { expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { findBoundsOffenders, formatOffenders, type Offender } from './layoutBounds';
import {
  INACTIVE_SCENE_STATUSES,
  restartAtSceneWithDriver,
  type SceneRestartDriver,
  type SceneRestartOptions
} from './sceneRestart';

export { findBoundsOffenders, formatOffenders, type Offender, type SceneRestartOptions };

export const GAME_WIDTH = 1280;
export const GAME_HEIGHT = 720;

// Repo-relative by default so CI and other machines can write captures;
// PS_CAPTURE_DIR overrides it for local artifact collection.
const CAPTURE_DIR = process.env.PS_CAPTURE_DIR || 'test-results/captures';

export interface Clickable {
  scene: string;
  name: string;
  parentName: string;
  label: string;
  x: number;
  y: number;
}

export interface GameSnapshot {
  scenes: string[];
  clickables: Clickable[];
}

export interface CombatSnapshot {
  active: boolean;
  playerHp: number;
  playerStamina: number;
  enemyHp: number;
  turn: number;
}

/** Read-only view of the live Phaser game: active scenes and interactive objects. */
export async function gameSnapshot(page: Page): Promise<GameSnapshot> {
  return page.evaluate(() => {
    const game = (window as any).__psGame;
    if (!game) throw new Error('window.__psGame is not available');
    const active = game.scene.getScenes(true) as any[];
    const clickables: Clickable[] = [];

    const collect = (objects: any[], sceneKey: string, inheritedParentName: string): void => {
      for (const obj of objects) {
        if (!obj) continue;
        if (Array.isArray(obj.list) && obj.list.length) {
          collect(obj.list, sceneKey, obj.name || inheritedParentName);
        }
        if (!obj.input?.enabled || obj.visible === false) continue;
        if (typeof obj.getBounds !== 'function') continue;
        const alpha = obj.alpha * (obj.parentContainer?.alpha ?? 1);
        if (alpha < 0.9) continue; // skip disabled/fading-in controls
        const bounds = obj.getBounds();
        if (!bounds || bounds.width <= 0 || bounds.height <= 0) continue;

        let label = typeof obj.text === 'string' ? obj.text : '';
        if (!label && Array.isArray(obj.parentContainer?.list)) {
          const textChild = obj.parentContainer.list.find(
            (child: any) => typeof child?.text === 'string' && child.text.trim()
          );
          if (textChild) label = textChild.text;
        }

        clickables.push({
          scene: sceneKey,
          name: typeof obj.name === 'string' ? obj.name : '',
          parentName: obj.parentContainer?.name || inheritedParentName || '',
          label: label.replace(/\s+/g, ' ').trim(),
          x: bounds.centerX,
          y: bounds.centerY
        });
      }
    };

    for (const scene of active) collect(scene.children?.list ?? [], scene.scene.key, '');
    return { scenes: active.map((scene) => scene.scene.key), clickables };
  });
}

export async function waitForScene(page: Page, key: string, timeout = 15_000): Promise<void> {
  await expect
    .poll(async () => (await gameSnapshot(page)).scenes, {
      timeout,
      message: `expected scene ${key} to become active`
    })
    .toContain(key);
}

/**
 * Stop every live scene (running, paused, sleeping or mid-boot), cancel pending
 * timers/tweens/fade-out listeners, drain Phaser's SceneManager queue across
 * consecutive animation frames so queued late-booting scenes (e.g. RewardsScene
 * after CombatScene.victory) are caught and stopped, then start `key` and
 * verify active scenes settle to strictly `[key]`.
 */
export async function restartAtScene(
  page: Page,
  key: string,
  data?: object,
  options?: SceneRestartOptions
): Promise<void> {
  const inactiveStatuses: number[] = [...INACTIVE_SCENE_STATUSES];
  const driver: SceneRestartDriver = {
    quiesceOnce: () =>
      page.evaluate((inactive) => {
        const game = (window as any).__psGame;
        if (!game) throw new Error('window.__psGame is not available');
        if (game.isPaused && typeof game.resume === 'function') {
          game.resume();
        }
        const registered: any[] = Array.isArray(game.scene?.scenes)
          ? [...game.scene.scenes]
          : [...(game.scene?.getScenes?.(false) ?? game.scene?.getScenes?.(true) ?? [])];
        const liveKeys: string[] = [];
        const stoppedKeys: string[] = [];
        for (const scene of registered) {
          if (!scene) continue;
          const status = scene.sys?.settings?.status;
          const isLive =
            typeof status === 'number'
              ? !inactive.includes(status)
              : Boolean(
                  scene.scene?.isActive?.() ||
                    scene.scene?.isPaused?.() ||
                    scene.scene?.isSleeping?.()
                );
          if (!isLive) continue;
          const sceneKey = scene.scene?.key ?? scene.sys?.settings?.key;
          if (!sceneKey) continue;
          liveKeys.push(sceneKey);
          scene.time?.removeAllEvents?.();
          scene.tweens?.killAll?.();
          scene.cameras?.main?.off?.('camerafadeoutcomplete');
          game.scene.stop(sceneKey);
          stoppedKeys.push(sceneKey);
        }
        const pendingQueueLength = Array.isArray(game.scene?._queue)
          ? game.scene._queue.length
          : 0;
        const pendingQueueOps = Array.isArray(game.scene?._queue)
          ? game.scene._queue.map((entry: any) => `${entry?.op ?? '?'}:${entry?.keyA ?? '?'}`)
          : undefined;
        return { liveKeys, stoppedKeys, pendingQueueLength, pendingQueueOps };
      }, inactiveStatuses),
    nextFrame: (timeoutMs) =>
      page.evaluate(
        (frameTimeoutMs) =>
          new Promise<void>((resolve, reject) => {
            const timer = setTimeout(
              () => reject(new Error('nextFrame timed out waiting for requestAnimationFrame')),
              frameTimeoutMs
            );
            requestAnimationFrame(() => {
              clearTimeout(timer);
              resolve();
            });
          }),
        Math.max(1, timeoutMs ?? 5_000)
      ),
    startScene: (sceneKey, sceneData) =>
      page.evaluate(
        ({ sceneKey, sceneData }) => {
          const game = (window as any).__psGame;
          if (!game) throw new Error('window.__psGame is not available');
          game.scene.start(sceneKey, sceneData);
        },
        { sceneKey, sceneData }
      ),
    getActiveScenes: () =>
      page.evaluate(() => {
        const game = (window as any).__psGame;
        if (!game) throw new Error('window.__psGame is not available');
        return (game.scene.getScenes(true) as any[]).map((s) => s.scene.key as string);
      })
  };

  await restartAtSceneWithDriver(driver, key, data, options);
}

/**
 * A first-run HowToScene pauses the map. Dismiss it before driving the map;
 * later runs in the same browser context keep the persisted flag, so this is
 * a no-op when the card is not showing.
 *
 * No timing guess: wait for the map to reach a *settled* ready state. On a
 * first run the map pauses and HowToScene becomes the only active scene (the
 * launch happens in `maybeShowHowTo` before the map ever turns RUNNING, so a
 * first run can never expose an active MapScene). On a returning run the
 * `howToSeen` flag is already set, `maybeShowHowTo` returns early and MapScene
 * itself becomes active. Whichever appears first is deterministic under the
 * installed clock, so this observes real scene state instead of sleeping.
 */
export async function dismissHowTo(page: Page): Promise<void> {
  const settled = () =>
    page.evaluate(() => {
      const game = (window as any).__psGame;
      const active = (game.scene.getScenes(true) as any[]).map((s) => s.scene.key);
      return active.includes('MapScene') || active.includes('HowToScene');
    });

  await expect
    .poll(settled, {
      timeout: 15_000,
      message: 'map should settle to HowToScene (first run) or MapScene (returning run)'
    })
    .toBe(true);

  const howToActive = await page.evaluate(() => {
    const game = (window as any).__psGame;
    return (game.scene.getScenes(true) as any[]).some((s) => s.scene.key === 'HowToScene');
  });
  if (!howToActive) return;

  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await gameSnapshot(page)).scenes, {
      timeout: 10_000,
      message: 'how-to overlay should dismiss on Enter'
    })
    .toContain('MapScene');
}

/**
 * Wait until `gameSnapshot` reports a clickable matching `predicate`, then click
 * it. Scene transitions often fade controls in over several hundred ms, and a
 * bare `waitForScene` only proves the scene exists — not that its controls have
 * reached the alpha threshold `gameSnapshot` reports.
 */
export async function waitAndClickWhere(
  page: Page,
  description: string,
  predicate: (candidate: Clickable) => boolean,
  timeout = 10_000
): Promise<Clickable> {
  await expect
    .poll(async () => (await gameSnapshot(page)).clickables.some(predicate), {
      timeout,
      message: `expected a clickable ${description}`
    })
    .toBe(true);
  return clickWhere(page, description, predicate);
}

/** Compute a Phaser object's game-space centre and click it with the real mouse. */
export async function clickWhere(
  page: Page,
  description: string,
  predicate: (candidate: Clickable) => boolean
): Promise<Clickable> {
  const snapshot = await gameSnapshot(page);
  const target = snapshot.clickables.find(predicate);
  if (!target) {
    throw new Error(
      `No clickable ${description}. scenes=${snapshot.scenes.join(',')} ` +
        `clickables=${JSON.stringify(snapshot.clickables)}`
    );
  }

  const box = await page.locator('canvas').first().boundingBox();
  if (!box) throw new Error('Canvas bounding box unavailable');
  const x = box.x + (target.x / GAME_WIDTH) * box.width;
  const y = box.y + (target.y / GAME_HEIGHT) * box.height;

  await page.mouse.move(x, y);
  await page.waitForTimeout(100); // let pointerover/tweens settle
  await page.mouse.click(x, y);
  return target;
}

/**
 * Touch analogue of `clickWhere`. The phone project runs with `hasTouch`, so
 * proving that the phone flow is playable by tap requires real touch events,
 * not synthetic mouse clicks.
 */
export async function tapWhere(
  page: Page,
  description: string,
  predicate: (candidate: Clickable) => boolean
): Promise<Clickable> {
  const snapshot = await gameSnapshot(page);
  const target = snapshot.clickables.find(predicate);
  if (!target) {
    throw new Error(
      `No clickable ${description}. scenes=${snapshot.scenes.join(',')} ` +
        `clickables=${JSON.stringify(snapshot.clickables)}`
    );
  }

  const box = await page.locator('canvas').first().boundingBox();
  if (!box) throw new Error('Canvas bounding box unavailable');
  const x = box.x + (target.x / GAME_WIDTH) * box.width;
  const y = box.y + (target.y / GAME_HEIGHT) * box.height;

  await page.touchscreen.tap(x, y);
  return target;
}

/**
 * Read every floating combat-text object from the live display list. Used by
 * the PS-FEEL 4/4 e2e gate; `damageNumber` objects are never interactive, so
 * gameSnapshot (which only reports interactive objects) cannot see them.
 */
export async function damageNumbers(page: Page): Promise<Array<{
  text: string;
  alpha: number;
  x: number;
  y: number;
  interactive: boolean;
}>> {
  return page.evaluate(() => {
    const game = (window as any).__psGame;
    const scene = game.scene.getScene('CombatScene');
    const found: Array<{
      text: string;
      alpha: number;
      x: number;
      y: number;
      interactive: boolean;
    }> = [];
    const walk = (objects: any[]): void => {
      for (const obj of objects ?? []) {
        if (!obj) continue;
        if (obj.name === 'damageNumber' && obj.visible !== false) {
          found.push({
            text: typeof obj.text === 'string' ? obj.text : '',
            alpha: obj.alpha ?? 1,
            x: obj.x,
            y: obj.y,
            interactive: obj.input?.enabled === true
          });
        }
        if (Array.isArray(obj.list)) walk(obj.list);
      }
    };
    walk(scene?.children?.list ?? []);
    return found;
  });
}

export async function combatSnapshot(page: Page): Promise<CombatSnapshot> {
  return page.evaluate(() => {
    const game = (window as any).__psGame;
    const scene = game.scene.getScene('CombatScene');
    if (!scene || !scene.scene.isActive()) {
      return { active: false, playerHp: 0, playerStamina: 0, enemyHp: 0, turn: 0 };
    }
    return {
      active: true,
      playerHp: scene.player?.hp ?? 0,
      playerStamina: scene.player?.stamina ?? 0,
      enemyHp: scene.enemy?.hp ?? 0,
      turn: scene.turn ?? 0
    };
  });
}

/**
 * Walk every active scene's display list (recursing into containers, using
 * world bounds) and return visible objects that leave the 1280x720 canvas or
 * their declared panel. Panel convention (see e2e/layout-bounds.spec.ts):
 * an object named `panel:<id>` defines the panel; an object (or any ancestor
 * container) with `setData('panel', '<id>')` belongs to it; `setData('panelExempt', true)`
 * limits an object to the canvas check (e.g. a drop shadow).
 */
export async function layoutOffenders(page: Page, sceneKeys?: string[]): Promise<Offender[]> {
  const { objects, panels } = await page.evaluate((keys) => {
    const game = (window as any).__psGame;
    if (!game) throw new Error('window.__psGame is not available');
    const scenes = (game.scene.getScenes(true) as any[]).filter(
      (scene) => !keys || keys.includes(scene.scene.key)
    );
    const objects: any[] = [];
    const panels: Record<string, any> = {};

    const describe = (obj: any, b: any): string => {
      const type = obj.type || 'Object';
      const text = typeof obj.text === 'string' ? obj.text.replace(/\s+/g, ' ').trim() : '';
      const bits = [obj.name, text ? `"${text.slice(0, 40)}"` : ''].filter(Boolean);
      // Unnamed shapes are otherwise unreadable: fall back to size and position.
      if (!bits.length) {
        bits.push(`${Math.round(b.width)}x${Math.round(b.height)}@${Math.round(b.left)},${Math.round(b.top)}`);
      }
      return `${type} ${bits.join(' ')}`;
    };

    const walk = (list: any[], sceneKey: string, ancestorPanel: string, hidden: boolean): void => {
      for (const obj of list) {
        if (!obj) continue;
        const isHidden = hidden || obj.visible === false || obj.alpha === 0;
        const own = obj.getData?.('panel');
        const panel = typeof own === 'string' ? own : ancestorPanel;
        if (Array.isArray(obj.list)) walk(obj.list, sceneKey, panel, isHidden);
        // Containers are walked via their children; particle emitters are
        // ambient effects with unbounded bounds, not laid-out UI.
        if (isHidden || obj.type === 'Container' || obj.type === 'ParticleEmitter') continue;
        if (typeof obj.getBounds !== 'function') continue;
        if (typeof obj.text === 'string' && !obj.text.trim()) continue;
        const b = obj.getBounds();
        if (!b || !(b.width > 0) || !(b.height > 0)) continue;
        const box = { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
        if (typeof obj.name === 'string' && obj.name.startsWith('panel:')) {
          panels[obj.name.slice('panel:'.length)] = box;
        }
        objects.push({
          ...box,
          label: `${sceneKey}/${describe(obj, b)}`,
          panel: panel || undefined,
          skipPanel: obj.getData?.('panelExempt') === true || undefined
        });
      }
    };

    for (const scene of scenes) walk(scene.children?.list ?? [], scene.scene.key, '', false);
    return { objects, panels };
  }, sceneKeys ?? null);

  return findBoundsOffenders(objects, panels, { width: GAME_WIDTH, height: GAME_HEIGHT });
}

/**
 * Assert that named text objects exist and are tagged into the given panel.
 * The actual geometry is checked by `layoutOffenders`; this proves the right
 * text is owned by the right panel rather than merely drawn somewhere nearby.
 */
export async function assertTextInsidePanel(
  page: Page,
  sceneKey: string,
  panelId: string,
  names: string[]
): Promise<void> {
  const result = await page.evaluate(
    ({ sceneKey, panelId, names }) => {
      const scene = (window as any).__psGame.scene.getScene(sceneKey);
      const texts: Record<string, { left: number; top: number; right: number; bottom: number; panel: string }[]> = {};
      let panels = 0;
      const walk = (objects: any[], inheritedPanel: string): void => {
        for (const obj of objects ?? []) {
          const own = obj?.getData?.('panel');
          const panel = typeof own === 'string' ? own : inheritedPanel;
          if (obj?.name === `panel:${panelId}`) panels += 1;
          if (typeof obj?.name === 'string' && names.includes(obj.name)) {
            const b = obj.getBounds();
            (texts[obj.name] ??= []).push({
              left: b.left, top: b.top, right: b.right, bottom: b.bottom, panel
            });
          }
          if (Array.isArray(obj?.list)) walk(obj.list, panel);
        }
      };
      walk(scene?.children?.list ?? [], '');
      return { panels, texts };
    },
    { sceneKey, panelId, names }
  );

  expect(result.panels, `${sceneKey}: panel:${panelId} exists`).toBe(1);
  for (const name of names) {
    const members = result.texts[name] ?? [];
    expect(members.length, `${sceneKey}: ${name} exists`).toBeGreaterThan(0);
    for (const member of members) {
      expect(member.panel, `${sceneKey}: ${name} belongs to ${panelId}`).toBe(panelId);
    }
  }
}

export async function capture(page: Page, filename: string, dir: string = CAPTURE_DIR): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const path = `${dir}/${filename}`;
  await page.screenshot({ path });
  return path;
}
