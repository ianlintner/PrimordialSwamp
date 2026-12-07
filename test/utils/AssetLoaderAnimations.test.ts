import { describe, it, expect, vi, beforeEach } from 'vitest';

const sprites = vi.hoisted(() => ({ value: [] as any[] }));

vi.mock('../../src/config/assets', () => ({
  getAllSprites: () => sprites.value,
  getAllImages: () => [],
  getLoadableSprites: () => [],
  getLoadableImages: () => [],
  getLoadableAudio: () => [],
}));

import { AssetLoader } from '../../src/utils/AssetLoader';

type LoaderScene = ConstructorParameters<typeof AssetLoader>[0];

function makeScene(frameNames: string[]) {
  const create = vi.fn();
  const generateFrameNumbers = vi.fn((_key: string, config: { start: number; end: number }) => {
    // Mirror Phaser: named frames only; out-of-range indices are warned and skipped.
    const frames = [];
    for (let i = config.start; i <= config.end; i++) {
      if (frameNames.includes(String(i))) frames.push({ key: _key, frame: String(i) });
      else console.warn(`Frame ${i} not found in texture ${_key}`);
    }
    return frames;
  });
  const texture = {
    getFrameNames: vi.fn(() => [...frameNames]),
    add: vi.fn((name: number) => { frameNames.push(String(name)); }),
  };
  const graphics = {
    fillStyle: vi.fn(), fillRect: vi.fn(), fillEllipse: vi.fn(), fillTriangle: vi.fn(),
    fillCircle: vi.fn(), fillRoundedRect: vi.fn(), lineStyle: vi.fn(), strokeRect: vi.fn(),
    strokeRoundedRect: vi.fn(), generateTexture: vi.fn(), destroy: vi.fn(),
  };
  const scene = {
    textures: { exists: () => true, get: () => texture },
    anims: { exists: () => false, create, generateFrameNumbers },
    add: { graphics: () => graphics },
  } as unknown as LoaderScene;
  return { scene, create, generateFrameNumbers, texture, graphics };
}

const sprite = (key: string, end: number) => ({
  key, path: `${key}.png`, frameWidth: 16, frameHeight: 16,
  animations: [{ key: `${key}_idle`, frames: { start: 0, end }, frameRate: 8, repeat: -1 }],
});

describe('AssetLoader.createAnimations frame-count awareness', () => {
  beforeEach(() => { sprites.value = []; });

  it('registers numbered placeholder frames so configured animations have real frames', () => {
    sprites.value = [sprite('single_placeholder', 5)];
    // graphics.generateTexture registers only __BASE; the loader must add numbered frames.
    const { scene, create, texture } = makeScene(['__BASE']);
    let exists = false;
    (scene.textures as any).exists = () => exists;

    new AssetLoader(scene).generatePlaceholders();
    exists = true;
    new AssetLoader(scene).createAnimations();

    expect(texture.add).toHaveBeenCalledWith(0, 0, 0, 0, 16, 16);
    expect(texture.add).toHaveBeenCalledTimes(6);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].key).toBe('single_placeholder_idle');
    expect(create.mock.calls[0][0].frames).toHaveLength(6);
  });

  it('uses the base frame when a texture exposes no numbered frames', () => {
    sprites.value = [sprite('base_only', 5)];
    const { scene, create, generateFrameNumbers } = makeScene(['__BASE']);

    new AssetLoader(scene).createAnimations();

    expect(generateFrameNumbers).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].frames).toEqual([{ key: 'base_only', frame: '__BASE' }]);
  });

  it('clamps a short multi-frame sheet to existing frames but keeps the animation key', () => {
    sprites.value = [sprite('short_sheet', 5)];
    const { scene, create, generateFrameNumbers } = makeScene(['__BASE', '0', '1']);

    new AssetLoader(scene).createAnimations();

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].key).toBe('short_sheet_idle');
    expect(generateFrameNumbers).toHaveBeenCalledWith('short_sheet', { start: 0, end: 1 });
    expect(create.mock.calls[0][0].frames).toEqual([
      { key: 'short_sheet', frame: '0' }, { key: 'short_sheet', frame: '1' },
    ]);
  });
});
