import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GameStateManager } from '../../src/managers/GameStateManager';
import { SCENE_FADE_MS, fadeInScene, fadeToScene, type FadeScene } from '../../src/utils/transition';

function makeScene(): FadeScene & {
  fadeOut: ReturnType<typeof vi.fn>;
  fadeIn: ReturnType<typeof vi.fn>;
  once: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  completeFade: () => void;
} {
  let onComplete: (() => void) | undefined;
  const fadeOut = vi.fn();
  const fadeIn = vi.fn();
  const once = vi.fn();
  once.mockImplementation((_event: string, cb: () => void) => {
    onComplete = cb;
  });
  const start = vi.fn();
  return {
    cameras: { main: { fadeOut, fadeIn, once } },
    scene: { start },
    fadeOut,
    fadeIn,
    once,
    start,
    completeFade: () => onComplete?.()
  };
}

function setReducedMotion(value: boolean): void {
  const manager = GameStateManager.getInstance();
  vi.spyOn(manager, 'getSettings').mockReturnValue({
    ...manager.getSettings(),
    accessibility: { ...manager.getSettings().accessibility, reducedMotion: value }
  });
}

describe('fadeToScene', () => {
  beforeEach(() => {
    setReducedMotion(false);
  });

  it('fades out for at most 300 ms before starting the target scene', () => {
    const scene = makeScene();
    const data = { dinosaur: 'deinonychus' };

    fadeToScene(scene, 'MapScene', data, 300);

    expect(scene.fadeOut).toHaveBeenCalledTimes(1);
    expect(scene.fadeOut.mock.calls[0][0]).toBeLessThanOrEqual(300);
    expect(scene.start).not.toHaveBeenCalled();

    scene.completeFade();
    expect(scene.start).toHaveBeenCalledTimes(1);
    expect(scene.start).toHaveBeenCalledWith('MapScene', data);
  });

  it('starts immediately with no fade when reduced motion is on', () => {
    setReducedMotion(true);
    const scene = makeScene();

    fadeToScene(scene, 'MapScene', { dinosaur: 'deinonychus' });

    expect(scene.fadeOut).not.toHaveBeenCalled();
    expect(scene.once).not.toHaveBeenCalled();
    expect(scene.start).toHaveBeenCalledTimes(1);
    expect(scene.start).toHaveBeenCalledWith('MapScene', { dinosaur: 'deinonychus' });
  });

  it('guards against a second click during the fade', () => {
    const scene = makeScene();

    fadeToScene(scene, 'RewardsScene');
    fadeToScene(scene, 'MapScene');

    expect(scene.fadeOut).toHaveBeenCalledTimes(1);
    expect(scene.start).not.toHaveBeenCalled();

    scene.completeFade();
    expect(scene.start).toHaveBeenCalledTimes(1);
    expect(scene.start).toHaveBeenCalledWith('RewardsScene', undefined);
  });

  it('allows a fresh transition after the previous fade completes', () => {
    const scene = makeScene();

    fadeToScene(scene, 'MapScene');
    scene.completeFade();
    fadeToScene(scene, 'MenuScene');
    scene.completeFade();

    expect(scene.start).toHaveBeenCalledTimes(2);
    expect(scene.start).toHaveBeenLastCalledWith('MenuScene', undefined);
  });

  it('clamps long durations to the shared fade budget', () => {
    const scene = makeScene();
    fadeToScene(scene, 'MapScene', undefined, 5000);
    expect(scene.fadeOut.mock.calls[0][0]).toBe(SCENE_FADE_MS);
  });
});

describe('fadeInScene', () => {
  it('fades in within the budget', () => {
    const scene = makeScene();
    fadeInScene(scene, 1000);
    expect(scene.fadeIn).toHaveBeenCalledTimes(1);
    expect(scene.fadeIn.mock.calls[0][0]).toBe(SCENE_FADE_MS);
  });

  it('skips the fade entirely under reduced motion', () => {
    setReducedMotion(true);
    const scene = makeScene();
    fadeInScene(scene);
    expect(scene.fadeIn).not.toHaveBeenCalled();
  });
});
