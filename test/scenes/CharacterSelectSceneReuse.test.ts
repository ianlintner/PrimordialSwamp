import { describe, expect, it, vi } from 'vitest';

/**
 * Regression for the independent review's same-PR findings: a reused
 * CharacterSelectScene instance must not show a stale species selection, must
 * refuse a start while a fade is in flight, and must not let selection change
 * once the run is starting. The real scene class is used with a minimal
 * Phaser surface; no state is injected into the game itself.
 */
const play = vi.fn();
vi.mock('../../src/audio/Sfx', () => ({
  Sfx: { getInstance: () => ({ play }) }
}));
const startNewRun = vi.fn();
vi.mock('../../src/managers/GameStateManager', () => ({
  GameStateManager: { getInstance: () => ({ startNewRun }) }
}));
vi.mock('../../src/utils/Constants', () => ({
  SCENE_KEYS: { CHARACTER_SELECT: 'CharacterSelectScene', MENU: 'MenuScene', MAP: 'MapScene' },
  GAME_CONFIG: { WIDTH: 1280, HEIGHT: 720 }
}));
vi.mock('../../src/art/DinoArt', () => ({ drawSpecies: () => ({ setPosition: () => {} }) }));
vi.mock('../../src/ui/portraitShell', () => ({ refreshPortraitBinding: vi.fn() }));
vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    Display: { Color: { GetColor: () => 0 } }
  }
}));

import { CharacterSelectScene } from '../../src/scenes/CharacterSelectScene';

function stubObject(): any {
  const obj: any = {};
  const methods = [
    'setData', 'getData', 'setStrokeStyle', 'setFillStyle', 'setAlpha', 'setOrigin',
    'setInteractive', 'setName', 'setSize', 'setVisible', 'setScale',
    'setText', 'setColor',
    'fillStyle', 'fillRect', 'lineStyle', 'lineBetween', 'add'
  ];
  for (const method of methods) obj[method] = vi.fn(() => obj);
  obj.on = vi.fn();
  obj.getAt = vi.fn(() => obj);
  obj.toJSON = () => ({});
  return obj;
}

import dinosaursData from '../../src/data/dinosaurs.json';
const available = (dinosaursData as any[]).filter((d) => d.unlockCondition?.type === 'always');

function makeScene(): any {
  const scene: any = new CharacterSelectScene();
  let fadeRunning = false;
  const fadeHandlers: Record<string, Function[]> = {};
  scene.cameras = { main: {
    fadeIn: vi.fn(),
    fadeOut: vi.fn(() => { fadeRunning = true; }),
    once: vi.fn((event: string, handler: Function) => { (fadeHandlers[event] ??= []).push(handler); }),
    get fadeEffect() { return { get isRunning() { return fadeRunning; } }; }
  } };
  scene.input = { keyboard: { on: vi.fn() } };
  scene.tweens = { add: vi.fn() };
  scene.children = { getByName: vi.fn(() => null), list: [], add: vi.fn() };
  const cards = new Map<string, any>();
  const creationOrder: string[] = [];
  scene.creationOrder = creationOrder;
  scene.add = {
    graphics: () => stubObject(),
    rectangle: () => {
      const obj = stubObject();
      obj.setInteractive = vi.fn(() => { creationOrder.push('interactive:rectangle'); return obj; });
      return obj;
    },
    ellipse: () => stubObject(),
    text: () => stubObject(),
    container: () => {
      const container = stubObject();
      // create() stores each species card in dinosaurCards via container objects;
      // selectDinosaur() reads getAt(1), which our stub already provides.
      void cards;
      return container;
    }
  };
  scene.scene = { isActive: () => true, start: vi.fn() };
  scene.finishFade = () => {
    fadeRunning = false;
    (fadeHandlers['camerafadeoutcomplete'] ?? []).forEach((fn) => fn());
  };
  return scene;
}

function pickSpecies(scene: any, id: string): void {
  const action = scene.getPortraitBinding()().actions.find((a: any) => a.id === `species_${id}`);
  expect(action, `species ${id} must be available`).toBeTruthy();
  action!.activate();
}

function startAction(scene: any): any {
  return scene.getPortraitBinding()().actions.find((a: any) => a.id === 'start')!;
}

describe('CharacterSelectScene reused-instance safety', () => {
  it('resets the previous selection when create() runs again so Start is disabled', () => {
    const scene = makeScene();
    scene.create();
    pickSpecies(scene, available[0].id);
    expect(startAction(scene).enabled).toBe(true);

    // Phaser reuses the instance when the player returns from a run or menu.
    scene.create();
    const binding = scene.getPortraitBinding()();
    expect(binding.selectedAction, 'no stale selection marker').toBeUndefined();
    expect(binding.actions.find((a: any) => a.id === 'start')!.enabled, 'Start disabled on re-entry').toBe(false);
    expect(binding.decision ?? '', 'no stale selection copy').not.toContain('selected');
  });

  it('refuses Start while a fade is already running and locks selection once starting', () => {
    const scene = makeScene();
    scene.create();
    pickSpecies(scene, available[0].id);
    // Mimic Back's fade being in progress (backToMenu already guards this).
    scene.cameras.main.fadeOut(300);
    startAction(scene).activate();
    expect(scene.scene.start, 'Start must not race a Back fade').not.toHaveBeenCalled();

    scene.finishFade();
    // A fresh scene entry, then start and attempt to change species mid-fade.
    scene.create();
    pickSpecies(scene, available[0].id);
    startAction(scene).activate();
    const saved = scene.getPortraitBinding()().selectedAction;
    if (available.length > 1) pickSpecies(scene, available[1].id);
    expect(scene.getPortraitBinding()().selectedAction, 'species locked while starting').toBe(saved);
    scene.finishFade();
    expect(scene.scene.start).toHaveBeenCalledWith('MapScene', { dinosaur: available[0].id });
  });

  it('creates starter cards before any new interactive control and keeps Coastal preselected', () => {
    const scene = makeScene();
    scene.create();
    // Every species card is interactive before the biome toggle, Back and Start.
    const cardCount = scene.creationOrder.filter((entry: string) => entry === 'interactive:rectangle').length;
    expect(cardCount, 'cards precede toggle/back/start').toBeGreaterThanOrEqual(available.length);
    const binding = scene.getPortraitBinding()();
    const ids = binding.actions.map((a: any) => a.id);
    expect(ids.slice(0, available.length)).toEqual(available.map((d) => `species_${d.id}`));
    expect(ids.indexOf('biome_toggle')).toBe(available.length);
    expect(binding.decision).toContain('Coastal Wetlands');
    expect(binding.actions.find((a: any) => a.id === 'biome_toggle')!.label).toBe('WETLANDS ↔');
  });

  it('starts once with the selected dinosaur, seed and live biome, leaving the scene payload unchanged', () => {
    startNewRun.mockClear();
    const scene = makeScene();
    scene.create();
    pickSpecies(scene, available[0].id);
    const binding = scene.getPortraitBinding()();
    binding.actions.find((a: any) => a.id === 'biome_toggle')!.activate();
    expect(scene.getPortraitBinding()().decision).toContain('Fern Prairies');
    startAction(scene).activate();
    expect(startNewRun).toHaveBeenCalledTimes(1);
    expect(startNewRun.mock.calls[0][0]).toBe(available[0].id);
    expect(typeof startNewRun.mock.calls[0][1]).toBe('string');
    expect(startNewRun.mock.calls[0][2]).toBe('fern_prairies');
    scene.finishFade();
    expect(scene.scene.start).toHaveBeenCalledTimes(1);
    expect(scene.scene.start).toHaveBeenCalledWith('MapScene', { dinosaur: available[0].id });
  });

  it('resets Coastal on every new selection entry and guards the toggle while starting or fading', () => {
    const scene = makeScene();
    scene.create();
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'biome_toggle')!.activate();
    expect(scene.getPortraitBinding()().decision).toContain('Fern Prairies');
    scene.create();
    expect(scene.getPortraitBinding()().decision).toContain('Coastal Wetlands');

    // A fade in flight must freeze the choice as well as Start.
    pickSpecies(scene, available[0].id);
    scene.cameras.main.fadeOut(300);
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'biome_toggle')!.activate();
    expect(scene.getPortraitBinding()().decision).toContain('Coastal Wetlands');
    scene.finishFade();
  });
});
