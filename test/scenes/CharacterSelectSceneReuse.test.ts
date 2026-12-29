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
let savedUnlocked: string[] = [];
let trackerQueue: string[] = [];
const consumeNewSpecies = vi.fn(() => trackerQueue.splice(0));
vi.mock('../../src/managers/GameStateManager', () => ({
  GameStateManager: {
    getInstance: () => ({
      startNewRun,
      consumeNewSpecies,
      getMetaProgress: () => ({ unlockedDinosaurs: [...savedUnlocked] })
    })
  }
}));
vi.mock('../../src/utils/Constants', () => ({
  SCENE_KEYS: { CHARACTER_SELECT: 'CharacterSelectScene', MENU: 'MenuScene', MAP: 'MapScene' },
  GAME_CONFIG: { WIDTH: 1280, HEIGHT: 720 }
}));
vi.mock('../../src/art/DinoArt', () => ({ drawSpecies: () => ({ setPosition: () => {} }) }));
vi.mock('../../src/ui/portraitShell', () => ({ refreshPortraitBinding: vi.fn(), isCompactLandscape: vi.fn(() => false) }));
vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    Display: { Color: { GetColor: () => 0 } }
  }
}));

import { CharacterSelectScene, requirementText } from '../../src/scenes/CharacterSelectScene';

describe('requirement copy', () => {
  it('uses the shipped human-readable unlock description verbatim', () => {
    const dino = {
      id: 'ankylosaurus',
      name: 'Ankylosaurus',
      role: 'tank',
      description: '',
      baseStats: { health: 1, attack: 1, defense: 1, speed: 1, stamina: 1 },
      unlockCondition: {
        type: 'discoveries',
        value: 15,
        description: 'Discover 15 unique enemies in the Codex to unlock'
      }
    };
    expect(requirementText(dino)).toBe('Discover 15 unique enemies in the Codex to unlock');
  });

  it('falls back to plain words, never raw enum identifiers', () => {
    const dino = {
      id: 'troodon',
      name: 'Troodon',
      role: 'apex_hunter',
      description: '',
      baseStats: { health: 1, attack: 1, defense: 1, speed: 1, stamina: 1 },
      unlockCondition: { type: 'fossil_count', value: 30 }
    };
    expect(requirementText(dino)).toBe('Unlock requirement: fossil count 30');
    expect(requirementText(dino)).not.toMatch(/_/);
  });
});

function stubObject(): any {
  const obj: any = {};
  const methods = [
    'setData', 'getData', 'setStrokeStyle', 'setFillStyle', 'setAlpha', 'setOrigin',
    'setInteractive', 'disableInteractive', 'setName', 'setSize', 'setVisible', 'setScale', 'destroy',
    'setText', 'setColor', 'setWordWrapWidth', 'setFontSize', 'setY', 'setStroke',
    'fillStyle', 'fillRect', 'lineStyle', 'lineBetween', 'add'
  ];
  for (const method of methods) obj[method] = vi.fn(() => obj);
  obj.on = vi.fn();
  obj.removeAllListeners = vi.fn();
  obj.getAt = vi.fn(() => obj);
  obj.toJSON = () => ({});
  return obj;
}

import dinosaursData from '../../src/data/dinosaurs.json';
const starters = (dinosaursData as any[]).filter((d) => d.unlockCondition?.type === 'always');
const eligibleIds = (dinosaursData as any[])
  .filter((d) => ['always', 'depth', 'wins', 'discoveries', 'fossil_count'].includes(d.unlockCondition?.type ?? ''))
  .map((d) => d.id);

function withMeta(unlocked: string[], queue: string[] = []): void {
  savedUnlocked = unlocked;
  trackerQueue = [...queue];
  sessionStorage.removeItem('primordial_swamp_unlock_banner');
}

function makeScene(): any {
  const scene: any = new CharacterSelectScene();
  let fadeRunning = false;
  let fadeDirection: boolean | undefined;
  const fadeHandlers: Record<string, Function[]> = {};
  scene.cameras = { main: {
    fadeIn: vi.fn(() => { fadeRunning = true; fadeDirection = false; }),
    fadeOut: vi.fn(() => { fadeRunning = true; fadeDirection = true; }),
    once: vi.fn((event: string, handler: Function) => { (fadeHandlers[event] ??= []).push(handler); }),
    get fadeEffect() {
      return { get isRunning() { return fadeRunning; }, get direction() { return fadeDirection; } };
    }
  } };
  scene.input = { keyboard: { on: vi.fn() } };
  const killed: any[] = [];
  scene.tweens = { add: vi.fn((config: any) => ({ stop: vi.fn(), remove: vi.fn(), targets: config?.targets })), killTweensOf: vi.fn((t: any) => killed.push(t)) };
  scene.killedTweens = killed;
  scene.children = { getByName: vi.fn(() => null), list: [], add: vi.fn(), remove: vi.fn() };
  const delayed: Array<{ ms: number; callback: () => void; removed: boolean }> = [];
  scene.time = { delayedCall: vi.fn((ms: number, callback: () => void) => {
    const timer = { ms, callback, removed: false };
    delayed.push(timer);
    return { remove: vi.fn(() => { timer.removed = true; }) };
  }) };
  scene.delayedCalls = () => scene.time.delayedCall.mock.calls;
  scene.timers = delayed;
  scene.expireDelayedCalls = () => delayed.forEach((entry) => entry.callback());
  const texts: any[] = [];
  scene.textObjects = texts;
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
    text: () => {
      const text = stubObject();
      texts.push(text);
      return text;
    },
    container: () => stubObject(),
    existing: vi.fn()
  };
  scene.scene = { isActive: () => true, start: vi.fn() };
  const eventHandlers: Record<string, Function[]> = {};
  scene.events = { once: vi.fn((event: string, handler: Function) => {
    (eventHandlers[event] ??= []).push(handler);
  }) };
  scene.fireShutdown = () => (eventHandlers.shutdown ?? []).forEach((fn) => fn());
  scene.finishFade = () => {
    fadeRunning = false;
    fadeDirection = undefined;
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
    withMeta(starters.map((d) => d.id));
    const scene = makeScene();
    scene.create();
    pickSpecies(scene, starters[0].id);
    expect(startAction(scene).enabled).toBe(true);

    // Phaser reuses the instance when the player returns from a run or menu.
    scene.create();
    const binding = scene.getPortraitBinding()();
    expect(binding.selectedAction, 'no stale selection marker').toBeUndefined();
    expect(binding.actions.find((a: any) => a.id === 'start')!.enabled, 'Start disabled on re-entry').toBe(false);
    expect(binding.decision ?? '', 'no stale selection copy').not.toContain('selected');
  });

  it('refuses Start while a fade is already running and locks selection once starting', () => {
    withMeta(starters.map((d) => d.id));
    const scene = makeScene();
    scene.create();
    pickSpecies(scene, starters[0].id);
    // Mimic Back's fade being in progress (backToMenu already guards this).
    scene.cameras.main.fadeOut(300);
    startAction(scene).activate();
    expect(scene.scene.start, 'Start must not race a Back fade').not.toHaveBeenCalled();

    scene.finishFade();
    // A fresh scene entry, then start and attempt to change species mid-fade.
    scene.create();
    pickSpecies(scene, starters[0].id);
    startAction(scene).activate();
    const saved = scene.getPortraitBinding()().selectedAction;
    pickSpecies(scene, starters[1].id);
    expect(scene.getPortraitBinding()().selectedAction, 'species locked while starting').toBe(saved);
    scene.finishFade();
    expect(scene.scene.start).toHaveBeenCalledWith('MapScene', { dinosaur: starters[0].id });
  });

  it('accepts every action while the entry fadeIn is still running', () => {
    withMeta(eligibleIds);
    const scene = makeScene();
    scene.create();
    // Real Phaser fadeIn sets isRunning with direction === false. The stub's
    // create() call already left that state in place: no finishFade() here.
    expect(scene.cameras.main.fadeEffect.isRunning, 'entry fade is live').toBe(true);
    expect(scene.cameras.main.fadeEffect.direction, 'entry fade direction').toBe(false);

    pickSpecies(scene, starters[0].id);
    expect(scene.getPortraitBinding()().selectedAction, 'species picked mid-entry-fade').toBeTruthy();
    expect(startAction(scene).enabled, 'Start live mid-entry-fade').toBe(true);

    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'biome_toggle')!.activate();
    expect(scene.getPortraitBinding()().decision, 'biome toggled mid-entry-fade').toContain('Fern Prairies');

    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.activate();
    expect(scene.getPortraitBinding()().decision, 'paged mid-entry-fade').toContain('Page 2/5');

    // Paging clears the selection, so return to page 1 and pick again.
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_prev')!.activate();
    pickSpecies(scene, starters[1].id);
    startAction(scene).activate();
    expect(scene.scene.start, 'run started mid-entry-fade').not.toHaveBeenCalled();
    scene.finishFade();
    expect(scene.scene.start).toHaveBeenCalledWith('MapScene', { dinosaur: starters[1].id });
  });

  it('locks all five actions once Back starts an outgoing fadeOut', () => {
    startNewRun.mockClear();
    withMeta(eligibleIds);
    const scene = makeScene();
    scene.create();
    scene.finishFade();

    // Start initially enabled: a live selection and a non-default biome, so
    // every handler below would visibly change state if the guard leaked.
    pickSpecies(scene, starters[0].id);
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'biome_toggle')!.activate();
    expect(startAction(scene).enabled).toBe(true);
    expect(scene.getPortraitBinding()().decision).toContain('Fern Prairies');

    const fadeOutCalls = scene.cameras.main.fadeOut.mock.calls.length;
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'back')!.activate();
    expect(scene.cameras.main.fadeEffect.isRunning).toBe(true);
    expect(scene.cameras.main.fadeEffect.direction).toBe(true);

    // Every handler must refuse while the exit fade runs.
    pickSpecies(scene, starters[1].id);
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'biome_toggle')!.activate();
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.activate();
    startAction(scene).activate();
    // A second Back must not queue a second transition either.
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'back')!.activate();

    const after = scene.getPortraitBinding()();
    expect(after.selectedAction, 'live selection locked during fadeOut').toBe(`species_${starters[0].id}`);
    expect(after.decision, 'live biome locked during fadeOut').toContain('Fern Prairies');
    expect(after.decision, 'live page locked during fadeOut').toContain('Page 1/5');
    expect(startNewRun, 'Start must not save during a Back fade').not.toHaveBeenCalled();
    expect(scene.scene.start, 'no destination before the fade completes').not.toHaveBeenCalled();
    expect(scene.cameras.main.fadeOut.mock.calls.length, 'exactly one exit fade queued').toBe(fadeOutCalls + 1);
    scene.finishFade();
    expect(scene.scene.start).toHaveBeenCalledTimes(1);
    expect(scene.scene.start).toHaveBeenCalledWith('MenuScene');
  });

  it('locks all five actions once Start starts an outgoing fadeOut', () => {
    startNewRun.mockClear();
    withMeta(eligibleIds);
    const scene = makeScene();
    scene.create();
    scene.finishFade();
    pickSpecies(scene, starters[0].id);
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'biome_toggle')!.activate();
    expect(startAction(scene).enabled).toBe(true);
    startAction(scene).activate();

    expect(scene.cameras.main.fadeEffect.isRunning, 'start fade is live').toBe(true);
    expect(scene.cameras.main.fadeEffect.direction).toBe(true);

    // Every handler must refuse while the start fade runs; assert live
    // selection/biome/page, not just the captured payload.
    pickSpecies(scene, starters[1].id);
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'biome_toggle')!.activate();
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.activate();
    startAction(scene).activate();
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'back')!.activate();

    const after = scene.getPortraitBinding()();
    expect(after.selectedAction, 'live selection locked during start fade').toBe(`species_${starters[0].id}`);
    expect(after.decision, 'live biome locked during start fade').toContain('Fern Prairies');
    expect(after.decision, 'live page locked during start fade').toContain('Page 1/5');
    expect(startNewRun, 'exactly one saved run').toHaveBeenCalledTimes(1);
    expect(startNewRun.mock.calls[0][0]).toBe(starters[0].id);
    expect(startNewRun.mock.calls[0][2]).toBe('fern_prairies');
    expect(scene.cameras.main.fadeOut).toHaveBeenCalledTimes(1);
    expect(scene.scene.start, 'no destination before the fade completes').not.toHaveBeenCalled();
    scene.finishFade();
    expect(scene.scene.start).toHaveBeenCalledTimes(1);
    expect(scene.scene.start).toHaveBeenCalledWith('MapScene', { dinosaur: starters[0].id });
  });

  it('treats a directionless running fade stub as outgoing', () => {
    withMeta(starters.map((d) => d.id));
    const scene = makeScene();
    scene.create();
    scene.finishFade();
    // Legacy stubs expose isRunning without a direction field.
    let legacyRunning = true;
    Object.defineProperty(scene.cameras.main, 'fadeEffect', {
      configurable: true,
      get: () => ({ get isRunning() { return legacyRunning; } })
    });
    pickSpecies(scene, starters[0].id);
    expect(scene.getPortraitBinding()().selectedAction, 'legacy stub still blocks').toBeUndefined();
    legacyRunning = false;
    pickSpecies(scene, starters[0].id);
    expect(scene.getPortraitBinding()().selectedAction, 'actions resume after stub fade').toBeTruthy();
  });

  it('creates starter cards before any new interactive control and keeps Coastal preselected', () => {
    withMeta(starters.map((d) => d.id));
    const scene = makeScene();
    scene.create();
    // Every species card is interactive before the biome toggle, Back and Start.
    const cardCount = scene.creationOrder.filter((entry: string) => entry === 'interactive:rectangle').length;
    expect(cardCount, 'cards precede toggle/back/start').toBeGreaterThanOrEqual(starters.length);
    const binding = scene.getPortraitBinding()();
    const ids = binding.actions.map((a: any) => a.id);
    expect(ids.slice(0, starters.length)).toEqual(starters.map((d) => `species_${d.id}`));
    expect(ids.indexOf('page_prev')).toBe(starters.length);
    expect(ids.indexOf('biome_toggle')).toBe(starters.length + 1);
    expect(binding.decision).toContain('Coastal Wetlands');
    expect(binding.actions.find((a: any) => a.id === 'biome_toggle')!.label).toBe('WETLANDS ↔');
  });

  it('parking focus on START after a pick lets one more Enter start the run without touching the biome', () => {
    withMeta(eligibleIds);
    const scene = makeScene();
    scene.create();
    const focus = vi.fn();
    scene.navigation = {
      focus, focusedId: 'species-start', focusIndex: 0, move: vi.fn(),
      activate: vi.fn(), setItems: vi.fn(), destroy: vi.fn(), ring: undefined
    } as any;

    pickSpecies(scene, starters[0].id);
    // Item order: 3 cards, prev (3), next (4), biome (5), START (6). Focus
    // must land on START, never one step early on the biome toggle.
    expect(focus).toHaveBeenCalledWith(6);
    expect(scene.getPortraitBinding()().decision).toContain('Coastal Wetlands');

    // A second pick keeps focus on the now-live START entry.
    pickSpecies(scene, starters[1].id);
    expect(focus).toHaveBeenLastCalledWith(6);

    // Paging clears the selection; focus must leave the disabled START entry
    // and return to a live card so Enter keeps doing something.
    focus.mockClear();
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.activate();
    expect(focus).toHaveBeenCalled();
    expect(focus.mock.calls[0][0], 'focus returns to a card, not disabled START').toBeLessThan(3);
  });

  it('paging darkens the canvas START button and never parks focus on a locked page at BACK', () => {
    // Only starters are unlocked: pages 2+ are entirely locked. After a pick
    // on page 1, paging forward must reset the canvas START and fall back to
    // an enabled pager, not retain the old index into BACK (Enter = exit).
    withMeta(starters.map((d) => d.id));
    const scene = makeScene();
    scene.create();
    const focus = vi.fn();
    scene.navigation = {
      focus, focusedId: 'species-start', focusIndex: 0, move: vi.fn(),
      activate: vi.fn(), setItems: vi.fn(), destroy: vi.fn(), ring: undefined
    } as any;
    pickSpecies(scene, starters[0].id);
    // The stub returns a fresh object per getByName call; track data writes
    // through a stable named object for the canvas state assertion.
    const btn = stubObject();
    scene.children.getByName = vi.fn((name: string) => (name === 'startButton' ? btn : null));
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.activate();
    expect(btn.setData, 'page change disables canvas START').toHaveBeenCalledWith('enabled', false);
    expect(btn.setAlpha, 'page change dims canvas START').toHaveBeenCalledWith(0.5);
    // Locked page: no card is selectable, so the pager (never BACK) is chosen.
    const ids = scene.navigationItems.map((item: any) => item.id);
    const focused = focus.mock.calls.map((call: any[]) => ids[call[0]]);
    expect(focused).toContain('species-next');
    expect(focused).not.toContain('species-back');
  });

  it('starts once with the selected dinosaur, seed and live biome, leaving the scene payload unchanged', () => {
    startNewRun.mockClear();
    withMeta(starters.map((d) => d.id));
    const scene = makeScene();
    scene.create();
    pickSpecies(scene, starters[0].id);
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'biome_toggle')!.activate();
    expect(scene.getPortraitBinding()().decision).toContain('Fern Prairies');
    startAction(scene).activate();
    expect(startNewRun).toHaveBeenCalledTimes(1);
    expect(startNewRun.mock.calls[0][0]).toBe(starters[0].id);
    expect(typeof startNewRun.mock.calls[0][1]).toBe('string');
    expect(startNewRun.mock.calls[0][2]).toBe('fern_prairies');
    scene.finishFade();
    expect(scene.scene.start).toHaveBeenCalledTimes(1);
    expect(scene.scene.start).toHaveBeenCalledWith('MapScene', { dinosaur: starters[0].id });
  });

  it('resets Coastal on every new selection entry and guards the toggle while starting or fading', () => {
    withMeta(starters.map((d) => d.id));
    const scene = makeScene();
    scene.create();
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'biome_toggle')!.activate();
    expect(scene.getPortraitBinding()().decision).toContain('Fern Prairies');
    scene.create();
    expect(scene.getPortraitBinding()().decision).toContain('Coastal Wetlands');

    // A fade in flight must freeze the choice as well as Start.
    pickSpecies(scene, starters[0].id);
    scene.cameras.main.fadeOut(300);
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'biome_toggle')!.activate();
    expect(scene.getPortraitBinding()().decision).toContain('Coastal Wetlands');
    scene.finishFade();
  });

  it('pages five non-wrapping groups of 3/3/3/3/1 with disabled end arrows and a centered last card', () => {
    withMeta(starters.map((d) => d.id));
    const scene = makeScene();
    scene.create();
    const pageOf = () => scene.getPortraitBinding()().decision.match(/Page (\d)\/5/)?.[1];
    expect(pageOf()).toBe('1');
    const first = scene.getPortraitBinding()().actions.filter((a: any) => a.id.startsWith('species_')).map((a: any) => a.id);
    expect(first).toHaveLength(3);
    expect(first).toEqual(starters.map((d) => `species_${d.id}`));
    const idsOnPage = () => scene.getPortraitBinding()().actions.filter((a: any) => a.id.startsWith('species_')).map((a: any) => a.id);
    expect(scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_prev')!.enabled).toBe(false);
    for (let n = 2; n <= 5; n++) {
      scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.activate();
      expect(pageOf()).toBe(String(n));
      expect(idsOnPage().length).toBe(n === 5 ? 1 : 3);
      expect(scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_prev')!.enabled).toBe(true);
    }
    expect(scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.enabled).toBe(false);
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.activate();
    expect(pageOf(), 'next is non-wrapping').toBe('5');
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_prev')!.activate();
    expect(pageOf()).toBe('4');
  });

  it('shows all 13 species with truthful requirements; only supported saved unlocks are selectable', () => {
    withMeta([starters[0].id, 'spinosaurus']);
    const scene = makeScene();
    scene.create();
    const seen: any[] = [];
    const allContent: string[] = [];
    for (let n = 1; n <= 5; n++) {
      seen.push(...scene.getPortraitBinding()().actions.filter((a: any) => a.id.startsWith('species_')));
      allContent.push(scene.getPortraitBinding()().content?.map((s: any) => s.text).join(' ') ?? '');
      if (n < 5) scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.activate();
    }
    expect(seen.map((a) => a.id)).toEqual(dinosaursData.map((d: any) => `species_${d.id}`));
    const selectable = seen.filter((a) => a.enabled).map((a) => a.id);
    expect(selectable).toEqual([...starters.map((d) => `species_${d.id}`), 'species_spinosaurus']);
    const locked = seen.find((a) => a.id === 'species_tyrannosaurus')!;
    expect(locked.label).toContain('LOCK');
    expect(locked.enabled).toBe(false);
    const deferred = seen.find((a) => a.id === 'species_therizinosaurus')!;
    expect(deferred.label).toContain('UNAVAILABLE');
    expect(deferred.enabled).toBe(false);
    const requirements = allContent.join(' ');
    expect(requirements).toContain('depth 5');
    expect(requirements).toContain('Bank 100');
  });

  it('selectable union on a fully earned fixture is the 12 gated ids', () => {
    withMeta(eligibleIds);
    const scene = makeScene();
    scene.create();
    const selectable: string[] = [];
    for (let n = 1; n <= 5; n++) {
      selectable.push(...scene.getPortraitBinding()().actions
        .filter((a: any) => a.id.startsWith('species_') && a.enabled)
        .map((a: any) => a.id.replace('species_', '')));
      if (n < 5) scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.activate();
    }
    expect(selectable.sort()).toEqual([...eligibleIds].sort());
    expect(selectable).toHaveLength(12);
  });

  it('clears stale selection on paging but keeps the biome; Back exits and the next entry resets Coastal', () => {
    withMeta(eligibleIds);
    const scene = makeScene();
    scene.create();
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'biome_toggle')!.activate();
    pickSpecies(scene, eligibleIds[0]);
    expect(startAction(scene).enabled).toBe(true);
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.activate();
    const binding = scene.getPortraitBinding()();
    expect(binding.selectedAction).toBeUndefined();
    expect(startAction(scene).enabled, 'stale selection cleared').toBe(false);
    expect(binding.decision, 'biome kept while paging').toContain('Fern Prairies');
    expect(binding.decision).toContain('Page 2/5');
    // Stale locked handler cannot select even if a caller retained the action.
    const locked = scene.getPortraitBinding()().actions.find((a: any) => a.id.startsWith('species_') && !a.enabled);
    if (locked) {
      locked.activate();
      expect(scene.getPortraitBinding()().selectedAction).toBeUndefined();
    }
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'back')!.activate();
    scene.finishFade();
    expect(scene.scene.start).toHaveBeenCalledWith('MenuScene');
    scene.create();
    expect(scene.getPortraitBinding()().decision).toContain('Coastal Wetlands');
  });

  it('reads the award queue once on entry, survives a reload, expires on the timer and does not repeat', () => {
    withMeta(eligibleIds, ['spinosaurus', 'tyrannosaurus']);
    const scene = makeScene();
    scene.create();
    expect(consumeNewSpecies).toHaveBeenCalledTimes(1);
    const banner = scene.getPortraitBinding()().content?.find((s: any) => /Unlocked:/.test(s.text));
    expect(banner?.text).toBe('Unlocked: Spinosaurus, Tyrannosaurus Rex');
    expect(banner?.heading, 'banner is the first content section').toBeTruthy();
    expect(scene.getPortraitBinding()().content?.[0]).toStrictEqual(banner);
    expect(scene.delayedCalls()[0][0], 'four-second expiry scheduled on entry').toBe(4000);
    pickSpecies(scene, eligibleIds[0]);
    expect(scene.getPortraitBinding()().decision).toContain('Unlocked: Spinosaurus, Tyrannosaurus Rex');

    // A reload inside the four-second window must not silently lose the queue.
    const reloaded = makeScene();
    withMeta(eligibleIds, []);
    sessionStorage.setItem('primordial_swamp_unlock_banner', 'Unlocked: Spinosaurus, Tyrannosaurus Rex');
    reloaded.create();
    expect(reloaded.getUnlockBanner(), 'pending banner survives a reload').toBe(
      'Unlocked: Spinosaurus, Tyrannosaurus Rex'
    );
    expect(reloaded.delayedCalls().length, 'a fresh four-second window on reload').toBeGreaterThan(0);

    // Invoking the delayed callback must actually clear the message and restore
    // the normal title, not merely schedule a timer.
    reloaded.expireDelayedCalls();
    expect(reloaded.getUnlockBanner(), 'banner cleared on expiry').toBe('');
    expect(reloaded.getPortraitBinding()().decision).not.toContain('Unlocked:');
    expect(sessionStorage.getItem('primordial_swamp_unlock_banner'), 'pending message forgotten').toBeNull();
    expect(
      reloaded.textObjects.some((text: any) => text.setText.mock.calls.some(
        (args: any[]) => args[0] === 'SELECT YOUR DINOSAUR'
      )),
      'canvas title restored after expiry'
    ).toBe(true);

    // Re-entry after expiry must not repeat the queue.
    const again = makeScene();
    withMeta(eligibleIds, []);
    again.create();
    expect(again.getUnlockBanner()).toBe('');
  });

  it('cancels a pending banner timer on shutdown so a Back exit inside 4s cannot wipe the next banner', () => {
    withMeta(eligibleIds, ['spinosaurus']);
    const scene = makeScene();
    scene.create();
    expect(scene.getUnlockBanner()).toBe('Unlocked: Spinosaurus');
    expect(scene.timers[0].removed).toBe(false);

    // Back exits before the timer fires; shutdown must cancel it.
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'back')!.activate();
    scene.finishFade();
    scene.fireShutdown();
    expect(scene.timers[0].removed, 'stale banner timer cancelled on shutdown').toBe(true);
    // A fresh scene entry starts a new timer; the cancelled one must not have
    // removed the message that the new entry is about to show.
    withMeta(eligibleIds, ['tyrannosaurus']);
    sessionStorage.setItem('primordial_swamp_unlock_banner', 'Unlocked: Spinosaurus');
    scene.create();
    expect(scene.getUnlockBanner()).toBe('Unlocked: Tyrannosaurus Rex');
    expect(scene.timers[1].removed).toBe(false);
    scene.fireShutdown();
    expect(scene.timers[1].removed, 'new timer cancelled on next shutdown').toBe(true);
  });

  it('ignores crafted or non-canonical sessionStorage banner strings', () => {
    withMeta(eligibleIds, []);
    const scene = makeScene();
    sessionStorage.setItem('primordial_swamp_unlock_banner', 'Unlocked: <script>alert(1)</script>');
    scene.create();
    expect(scene.getUnlockBanner(), 'crafted value rejected').toBe('');
    expect(sessionStorage.getItem('primordial_swamp_unlock_banner')).toBeNull();

    sessionStorage.setItem('primordial_swamp_unlock_banner', 'Unlocked: Spinosaurus, Fake Dinosaur');
    scene.create();
    expect(scene.getUnlockBanner(), 'partially invalid value rejected').toBe('');

    sessionStorage.setItem('primordial_swamp_unlock_banner', 'You win a million dollars');
    scene.create();
    expect(scene.getUnlockBanner(), 'unprefixed value rejected').toBe('');

    sessionStorage.setItem('primordial_swamp_unlock_banner', 'Unlocked: Spinosaurus, Tyrannosaurus Rex');
    scene.create();
    expect(scene.getUnlockBanner(), 'canonical names accepted verbatim').toBe(
      'Unlocked: Spinosaurus, Tyrannosaurus Rex'
    );
  });

  it('scene mapping never describes a selectable starter or saved unlock as LOCKED in portrait content', () => {
    // Production mapping: the scene sets `selectable` from isSelectable() and
    // forwards the species' real unlockCondition (starters use `always`).
    withMeta([starters[0].id, 'spinosaurus']);
    const scene = makeScene();
    scene.create();
    for (let n = 1; n <= 5; n++) {
      const binding = scene.getPortraitBinding()();
      const lockedCopy = binding.content?.filter((s: any) => /LOCKED/.test(s.text)) ?? [];
      const selectableIds = binding.actions
        .filter((a: any) => a.id.startsWith('species_') && a.enabled)
        .map((a: any) => a.id.replace('species_', ''));
      for (const id of selectableIds) {
        expect(
          lockedCopy.some((s: any) => s.heading.toUpperCase().startsWith(
            (dinosaursData as any[]).find((d: any) => d.id === id)!.name.toUpperCase().slice(0, 5)
          )),
          `selectable ${id} must not be labelled LOCKED on page ${n}`
        ).toBe(false);
      }
      if (n < 5) scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.activate();
    }
  });

  it('rebuilds cards on page change, cancelling prior tweens and handlers', () => {
    withMeta(eligibleIds);
    const scene = makeScene();
    scene.create();
    const before = scene.tweens.add.mock.calls.length;
    scene.getPortraitBinding()().actions.find((a: any) => a.id === 'page_next')!.activate();
    expect(scene.tweens.killTweensOf, 'prior card tweens cancelled').toHaveBeenCalled();
    expect(scene.tweens.add.mock.calls.length, 'new cards animated').toBeGreaterThan(before);
    expect(scene.children.remove, 'old cards removed').toHaveBeenCalled();
  });
});
