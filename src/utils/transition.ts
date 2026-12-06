import { GameStateManager } from '../managers/GameStateManager';

/** Maximum length of the camera fades added by PS-FEEL 4/4. */
export const SCENE_FADE_MS = 200;

/** Phaser's camera fade-out completion event (kept as a literal to stay testable). */
const FADE_OUT_COMPLETE = 'camerafadeoutcomplete';

/** Minimal camera surface the helper needs; Phaser's camera satisfies it. */
interface FadeCamera {
  fadeOut(duration: number, red: number, green: number, blue: number): unknown;
  fadeIn(duration: number, red: number, green: number, blue: number): unknown;
  once(event: string, callback: () => void): unknown;
}

/** Minimal scene surface the helper needs; Phaser.Scene satisfies it. */
export interface FadeScene {
  cameras: { main: FadeCamera };
  scene: { start(key: string, data?: object): unknown };
  events?: { once(event: string, callback: () => void): unknown };
}

/** Scenes with a fadeOut in flight; a second click must not start twice. */
const fading = new WeakSet<object>();

function prefersReducedMotion(): boolean {
  return GameStateManager.getInstance().getSettings().accessibility.reducedMotion === true;
}

/**
 * Fade the camera out, then start `key` with `data`. Reduced motion skips the
 * wait entirely. Repeated calls while a fade is in flight are ignored, so a
 * double click cannot queue two scene starts.
 */
export function fadeToScene(
  scene: FadeScene,
  key: string,
  data?: object,
  duration: number = SCENE_FADE_MS
): void {
  if (fading.has(scene)) return;
  fading.add(scene);

  const start = (): void => {
    fading.delete(scene);
    scene.scene.start(key, data);
  };

  if (prefersReducedMotion() || duration <= 0) {
    start();
    return;
  }

  const camera = scene.cameras.main;
  camera.fadeOut(Math.min(duration, SCENE_FADE_MS), 0, 0, 0);
  camera.once(FADE_OUT_COMPLETE, start);
  // If the scene shuts down before the fade completes, release the guard so a
  // reused scene instance is never silently locked out of future transitions.
  scene.events?.once('shutdown', () => fading.delete(scene));
}

/**
 * Paired fade-in for scenes entered by `fadeToScene`. Reduced motion leaves
 * the scene fully visible from the first frame; otherwise the fade is short
 * enough that `clickWhere` (alpha >= 0.9) sees clickable controls promptly.
 */
export function fadeInScene(scene: FadeScene, duration: number = SCENE_FADE_MS): void {
  if (prefersReducedMotion() || duration <= 0) return;
  scene.cameras.main.fadeIn(Math.min(duration, SCENE_FADE_MS), 0, 0, 0);
}
