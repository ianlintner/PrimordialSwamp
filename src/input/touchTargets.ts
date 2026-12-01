import Phaser from 'phaser';

/**
 * Phone landscape touch targets.
 *
 * The design canvas stays 1280x720 with Phaser.Scale.FIT. At 844x390 the FIT
 * scale is ~0.54, so a 54-game-pixel button is only ~29 CSS pixels tall — too
 * small for a thumb. Widen interactive hit areas (never the visible artwork or
 * the button's position) until each primary control is at least 44 CSS px.
 *
 * Desktop is untouched: hit areas are restored whenever the CSS scale is >=
 * 0.8. Portrait (< 0.4) is also left alone because the rotate prompt owns that
 * view and oversized areas there would overlap neighbouring stacked buttons.
 */

const MIN_CSS_PX = 44;
const MIN_SCALE = 0.4;
const MAX_SCALE = 0.8;

type HitArea = Phaser.Geom.Rectangle | Phaser.Geom.Circle;

const originals = new WeakMap<Phaser.GameObjects.GameObject, HitArea>();
const tracked = new WeakMap<Phaser.Scene, Set<Phaser.GameObjects.GameObject>>();

function cssScale(game: Phaser.Game): number {
  const rect = game.canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return 1;
  return Math.min(rect.width / game.scale.gameSize.width, rect.height / game.scale.gameSize.height);
}

function padded(hit: HitArea, gamePx: number): HitArea | null {
  if (hit instanceof Phaser.Geom.Rectangle) {
    const width = Math.max(hit.width, gamePx);
    const height = Math.max(hit.height, gamePx);
    if (width === hit.width && height === hit.height) return null;
    return new Phaser.Geom.Rectangle(
      hit.x + (hit.width - width) / 2,
      hit.y + (hit.height - height) / 2,
      width,
      height
    );
  }
  if (hit instanceof Phaser.Geom.Circle) {
    const radius = Math.max(hit.radius, gamePx / 2);
    if (radius === hit.radius) return null;
    return new Phaser.Geom.Circle(hit.x, hit.y, radius);
  }
  return null;
}

function applyScene(game: Phaser.Game, scene: Phaser.Scene): void {
  const objects = tracked.get(scene) ?? new Set<Phaser.GameObjects.GameObject>();
  tracked.set(scene, objects);

  // Restore first so a viewport change can shrink the targets again.
  for (const object of objects) {
    const original = originals.get(object);
    if (original && object.input) object.input.hitArea = original;
  }
  objects.clear();

  const scale = cssScale(game);
  if (scale < MIN_SCALE || scale >= MAX_SCALE) return;
  const gamePx = Math.ceil(MIN_CSS_PX / scale);

  const walk = (list: Phaser.GameObjects.GameObject[]): void => {
    for (const object of list ?? []) {
      const container = object as Phaser.GameObjects.Container;
      if (Array.isArray(container.list)) walk(container.list);
      const input = object.input;
      if (!input?.enabled || input.draggable) continue;
      if (object.getData?.('touchTargetSkip') === true) continue;
      const hit = input.hitArea as HitArea | undefined;
      if (!(hit instanceof Phaser.Geom.Rectangle) && !(hit instanceof Phaser.Geom.Circle)) continue;
      const expanded = padded(hit, gamePx);
      if (!expanded) continue;
      originals.set(object, hit);
      input.hitArea = expanded;
      objects.add(object);
    }
  };

  walk(scene.children?.list ?? []);
}

/** Wire once at boot; subsequent scene creations and resizes re-apply the policy. */
export function enablePhoneTouchTargets(game: Phaser.Game): void {
  game.events.once(Phaser.Core.Events.READY, () => {
    for (const scene of game.scene.scenes) {
      scene.events.on(Phaser.Scenes.Events.CREATE, () => applyScene(game, scene));
    }
    game.scale.on(Phaser.Scale.Events.RESIZE, () => {
      for (const scene of game.scene.getScenes(true)) applyScene(game, scene);
    });
    for (const scene of game.scene.getScenes(true)) applyScene(game, scene);
  });
}
