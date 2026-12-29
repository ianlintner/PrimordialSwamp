import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GameStateManager } from '../../src/managers/GameStateManager';
import { SCENE_FADE_MS, fadeInScene, fadeToScene, type FadeScene } from '../../src/utils/transition';

function makeScene(): FadeScene & {
  fadeOut: ReturnType<typeof vi.fn>;
  fadeIn: ReturnType<typeof vi.fn>;
  once: ReturnType<typeof vi.fn>;
  cameraOff: ReturnType<typeof vi.fn>;
  eventsOff: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  eventsOnce: ReturnType<typeof vi.fn>;
  completeFade: () => void;
  shutdown: () => void;
} {
  let onComplete: (() => void) | undefined;
  let onShutdown: (() => void) | undefined;
  const fadeOut = vi.fn();
  const fadeIn = vi.fn();
  const once = vi.fn();
  once.mockImplementation((_event: string, cb: () => void) => {
    onComplete = cb;
  });
  const eventsOnce = vi.fn();
  eventsOnce.mockImplementation((_event: string, cb: () => void) => {
    onShutdown = cb;
  });
  const cameraOff = vi.fn((_event: string, _cb: () => void) => {
    onComplete = undefined;
  });
  const eventsOff = vi.fn((_event: string, _cb: () => void) => {
    onShutdown = undefined;
  });
  const start = vi.fn();
  return {
    cameras: { main: { fadeOut, fadeIn, once, off: cameraOff } },
    scene: { start },
    events: { once: eventsOnce, off: eventsOff },
    fadeOut,
    fadeIn,
    once,
    cameraOff,
    eventsOff,
    start,
    eventsOnce,
    completeFade: () => onComplete?.(),
    shutdown: () => onShutdown?.()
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

  it('releases the guard when the scene shuts down mid-fade', () => {
    const scene = makeScene();

    fadeToScene(scene, 'MapScene');
    scene.shutdown();
    expect(scene.eventsOnce).toHaveBeenCalledWith('shutdown', expect.any(Function));

    fadeToScene(scene, 'MenuScene');
    expect(scene.fadeOut).toHaveBeenCalledTimes(2);
    scene.completeFade();
    expect(scene.start).toHaveBeenCalledTimes(1);
    expect(scene.start).toHaveBeenCalledWith('MenuScene', undefined);
  });

  it('does not fire a stale start after shutdown mid-fade', () => {
    const scene = makeScene();
    fadeToScene(scene, 'RewardsScene');
    scene.shutdown();
    expect(scene.cameraOff).toHaveBeenCalledWith('camerafadeoutcomplete', expect.any(Function));
    // Even a late fade-complete event must not start the stale destination.
    scene.completeFade();
    expect(scene.start).not.toHaveBeenCalled();
  });

  it('detaches the shutdown listener when the fade completes normally', () => {
    const scene = makeScene();
    fadeToScene(scene, 'MapScene');
    scene.completeFade();
    expect(scene.eventsOff).toHaveBeenCalledWith('shutdown', expect.any(Function));
    expect(scene.start).toHaveBeenCalledTimes(1);
    // A shutdown after completion must not cancel or re-fire anything.
    scene.shutdown();
    expect(scene.start).toHaveBeenCalledTimes(1);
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
