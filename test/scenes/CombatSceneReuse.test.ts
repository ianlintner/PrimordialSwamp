import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeType } from '../../src/types/Encounter.types';

const play = vi.fn();
vi.mock('../../src/audio/Sfx', () => ({ Sfx: { getInstance: () => ({ play }) } }));
vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    Math: { Clamp: (v: number, min: number, max: number) => Math.min(max, Math.max(min, v)) },
    Display: { Color: { GetColor: () => 0 } }
  }
}));
vi.mock('../../src/art/DinoArt', () => ({
  drawSpecies: () => {
    const art: any = {};
    for (const m of ['setPosition', 'setAlpha', 'setName', 'setData', 'add']) art[m] = vi.fn(() => art);
    return art;
  }
}));
vi.mock('../../src/utils/transition', () => ({ fadeInScene: vi.fn(), fadeToScene: vi.fn() }));
vi.mock('../../src/ui/portraitShell', () => ({
  refreshPortraitBinding: vi.fn(),
  isCompactLandscape: vi.fn(() => false),
  isPortraitCompanionActive: vi.fn(() => false),
  onPortraitCompanionChange: vi.fn(() => vi.fn())
}));

import { CombatScene, dedupeRejectionLog } from '../../src/scenes/CombatScene';
import {
  isPortraitCompanionActive,
  onPortraitCompanionChange
} from '../../src/ui/portraitShell';

/** Text stub with a measurable height, so tooltip geometry can be asserted. */
function makeText(text = ''): any {
  const obj: any = {
    text,
    x: 0,
    y: 0,
    alpha: 1,
    visible: true,
    height: 16,
    width: Math.max(10, text.length * 7),
    setText: vi.fn((next: string) => { obj.text = next; return obj; }),
    setPosition: vi.fn((x: number, y: number) => { obj.x = x; obj.y = y; return obj; }),
    setWordWrapWidth: vi.fn((w: number) => { obj.wrapWidth = w; return obj; }),
    getBounds: vi.fn(() => ({ x: obj.x, y: obj.y, width: obj.width, height: obj.height, centerX: obj.x, centerY: obj.y }))
  };
  for (const m of [
    'setData', 'getData', 'setStrokeStyle', 'setAlpha', 'setOrigin',
    'setInteractive', 'setSize', 'setColor', 'destroy', 'setDepth'
  ]) obj[m] = vi.fn((...args: any[]) => {
    if (m === 'setData') (obj.data ??= {})[args[0]] = args[1];
    if (m === 'getData') return obj.data?.[args[0]];
    return obj;
  });
  obj.setName = vi.fn((name: string) => { obj.name = name; return obj; });
  obj.setFillStyle = vi.fn((color: number, alpha = 1) => {
    obj.fillColor = color;
    obj.fillAlpha = alpha;
    return obj;
  });
  obj.on = vi.fn();
  obj.setVisible = vi.fn((value: boolean) => { obj.visible = value; return obj; });
  return obj;
}

function makeObject(): any {
  const obj = makeText();
  obj.list = [];
  obj.add = vi.fn((children: any[]) => { obj.list = Array.isArray(children) ? children : [children]; return obj; });
  obj.getAt = vi.fn(() => obj);
  return obj;
}

function makeScene(): any {
  const scene: any = new CombatScene();
  const named = new Map<string, any>();
  const track = (obj: any) => {
    scene.children.list.push(obj);
    const original = obj.setName;
    obj.setName = vi.fn((name: string) => {
      original(name);
      if (name) named.set(name, obj);
      return obj;
    });
    return obj;
  };
  scene.add = {
    graphics: () => {
      const g = track(makeObject());
      for (const m of ['fillStyle', 'fillRect', 'lineStyle', 'lineBetween',
        'fillEllipse', 'strokeEllipse', 'fillCircle', 'fillTriangle', 'fillRoundedRect',
        'fillPoints', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'fillPath',
        'strokePath', 'clear', 'setScale']) g[m] = vi.fn(() => g);
      return g;
    },
    rectangle: () => track(makeObject()),
    ellipse: () => track(makeObject()),
    circle: () => track(makeObject()),
    text: () => track(makeText()),
    container: () => track(makeObject()),
    particles: () => track(makeObject()),
    zone: () => track(makeObject())
  };
  scene.children = {
    getByName: vi.fn((name: string) => named.get(name) ?? null),
    list: [],
    add: vi.fn()
  };
  scene.tweens = { add: vi.fn((config: any) => ({ stop: vi.fn(), remove: vi.fn(), targets: config?.targets })), killTweensOf: vi.fn() };
  scene.time = { delayedCall: vi.fn(() => ({ remove: vi.fn() })) };
  scene.input = { keyboard: { on: vi.fn() } };
  scene.cameras = { main: { fadeIn: vi.fn(), fadeOut: vi.fn(), once: vi.fn() } };
  scene.scene = { start: vi.fn(), isActive: () => true };
  // Emulate Phaser's EventEmitter: `once` registers a listener that is removed
  // after its first firing, so tests can drive create -> shutdown -> create ->
  // shutdown and observe real listener consumption (not just registration
  // counts, which a plain vi.fn() would never reflect).
  const listeners = new Map<string, Array<() => void>>();
  scene.events = {
    once: vi.fn((event: string, fn: () => void) => {
      const arr = listeners.get(event) ?? [];
      arr.push(fn);
      listeners.set(event, arr);
    }),
    emit: (event: string) => {
      const arr = listeners.get(event) ?? [];
      listeners.set(event, []);
      for (const fn of arr) fn();
    },
    listenerCount: (event: string) => listeners.get(event)?.length ?? 0
  };
  // Named objects must be retrievable for getByName-based UI updates.
  scene.register = (name: string, obj: any) => named.set(name, obj);
  return scene;
}

function init(scene: any, nodeType = NodeType.COMBAT): void {
  scene.init({ dinosaur: 'deinonychus', nodeType, nodeId: 'n2c' });
}

describe('CombatScene reused instance state', () => {
  beforeEach(() => play.mockClear());

  it('starts every fight at Turn 1 with clean defending flags', () => {
    const scene = makeScene();
    init(scene);
    scene.create();
    expect(scene.turn).toBe(1);
    expect(scene.playerDefending).toBe(false);
    expect(scene.enemyDefending).toBe(false);

    // Simulate a long previous fight, then start a fresh one in the same scene.
    scene.turn = 45;
    scene.playerDefending = true;
    scene.enemyDefending = true;
    scene.combatLog = ['[T45] stale'];
    init(scene);
    expect(scene.turn).toBe(1);
    expect(scene.playerDefending).toBe(false);
    expect(scene.enemyDefending).toBe(false);
    expect(scene.playerActionCount).toBe(0);

    scene.turn = 285;
    scene.create();
    expect(scene.turn).toBe(1);
    expect(scene.playerDefending).toBe(false);
    expect(scene.enemyDefending).toBe(false);
  });

  it('releases the procedural backdrop on shutdown and rebuilds it on the next create', () => {
    const scene = makeScene();
    init(scene);
    scene.create();
    const first = scene.backdrop;
    expect(first).toBeTruthy();
    const before = scene.children.list.filter((o: any) =>
      typeof o.name === 'string' && o.name.startsWith('arena:')
    ).map((o: any) => o.destroy);
    expect(before.length).toBeGreaterThan(0);
    scene.events.emit('shutdown');
    expect(scene.backdrop).toBeUndefined();
    // The backdrop's Graphics were destroyed; a second visit cannot animate
    // the disposed instance, and repeated shutdown is a no-op.
    for (const destroy of before) expect(destroy).toHaveBeenCalledTimes(1);
    // A second shutdown with no intervening create() must not have a listener
    // to run: the once-listener was consumed, so nothing further is disposed.
    scene.events.emit('shutdown');
    for (const destroy of before) expect(destroy).toHaveBeenCalledTimes(1);
    scene.create();
    expect(scene.backdrop).toBeTruthy();
    expect(scene.backdrop).not.toBe(first);
  });

  it('re-arms the shutdown hook across repeated lifecycles (create -> shutdown)', () => {
    const scene = makeScene();
    init(scene);

    // First lifecycle.
    scene.create();
    const first = scene.backdrop;
    expect(scene.events.listenerCount('shutdown')).toBe(1);
    scene.events.emit('shutdown');
    expect(scene.backdrop).toBeUndefined();

    // Second lifecycle: the hook must be armed again, and a fresh backdrop
    // disposed when it fires. This is the real fail mode — a one-shot flag
    // that never resets would leave the second shutdown unarmed.
    scene.create();
    const second = scene.backdrop;
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect(scene.events.listenerCount('shutdown')).toBe(1);
    scene.events.emit('shutdown');
    expect(scene.backdrop).toBeUndefined();

    // Third lifecycle still re-arms.
    scene.create();
    expect(scene.events.listenerCount('shutdown')).toBe(1);
  });

  it('dims the ability button and shows the cooldown while it is active', () => {
    const scene = makeScene();
    init(scene);
    scene.create();
    scene.player.abilityCooldown = 2;
    scene.player.stamina = 0;
    scene.nodeType = NodeType.BOSS;
    scene['updateCombatUI']();
    const ability = scene.children.getByName('btn_ability');
    expect(ability.getData('disabled')).toBe(true);
    expect(ability.getData('label').text).toBe('SICKLE (2)');
    expect(ability.getData('costIndicator').text).toBe('CD: 2T');
    expect(ability.getData('accent').fillAlpha).toBeLessThan(0.5);
    const flee = scene.children.getByName('btn_flee');
    expect(flee.getData('label').text).toBe('NO FLEE');
    expect(flee.getData('disabled')).toBe(true);
    const attack = scene.children.getByName('btn_attack');
    expect(attack.getData('disabled')).toBe(true);
    expect(attack.getData('costIndicator').text).toBe('LOW STA');
  });

  it('dedupes repeated rejection messages on the same turn and plays the blocked cue', () => {
    const scene = makeScene();
    init(scene);
    scene.create();
    const logText = makeText();
    scene.register('combatLogText', logText);
    scene.player.abilityCooldown = 2;
    for (let i = 0; i < 5; i++) scene['playerAbility']();
    const rejectionLines = logText.text.split('\n').filter((l: string) => l.includes('cooldown'));
    expect(rejectionLines).toHaveLength(1);
    expect(rejectionLines[0]).toContain('(x5)');
    expect(play).toHaveBeenCalledTimes(5);
    expect(play).toHaveBeenCalledWith('actionBlocked');
  });

  it('flee plays the flee cue and is a no rejection on a normal fight', () => {
    const scene = makeScene();
    init(scene);
    scene.create();
    scene['playerFlee']();
    expect(play).toHaveBeenCalledWith('flee');
    expect(scene.playerActionCount).toBe(1);
  });

  it('boss flee is rejected with the blocked cue and no flee cue', () => {
    const scene = makeScene();
    init(scene, NodeType.BOSS);
    scene.create();
    const logText = makeText();
    scene.register('combatLogText', logText);
    scene['playerFlee']();
    expect(play).toHaveBeenCalledWith('actionBlocked');
    expect(play).not.toHaveBeenCalledWith('flee');
    expect(logText.text).toContain('cannot flee from the boss');
  });
  it('hides the duplicated canvas HUD only while the portrait deck is active, restoring it on rotation', () => {
    const scene = makeScene();
    init(scene);
    scene.create();
    const names = ['btn_attack', 'btn_defend', 'btn_ability', 'btn_flee', 'turnPill', 'turnText'];
    for (const name of names) expect(scene.children.getByName(name)).toBeTruthy();

    const portraitActive = vi.mocked(isPortraitCompanionActive);
    portraitActive.mockReturnValue(true);
    const listener = vi.mocked(onPortraitCompanionChange).mock.calls.at(-1)?.[0] as () => void;
    expect(listener, 'scene subscribes to portrait shell changes').toBeTypeOf('function');
    listener();
    for (const name of names) {
      expect(scene.children.getByName(name).visible, `${name} hidden in portrait`).toBe(false);
    }
    const hints = scene.children.list.filter((o: any) => o.name === 'keyboardHint');
    expect(hints.length).toBe(4);
    for (const hint of hints) expect(hint.visible).toBe(false);

    portraitActive.mockReturnValue(false);
    listener(); // orientation change back to landscape
    for (const name of names) {
      expect(scene.children.getByName(name).visible, `${name} restored in landscape`).toBe(true);
    }
    for (const hint of hints) expect(hint.visible).toBe(true);
    portraitActive.mockReturnValue(false);
  });

  it('unsubscribes from portrait changes on shutdown so a reused scene cannot restore stale HUD', () => {
    const scene = makeScene();
    init(scene);
    scene.create();
    expect(vi.mocked(onPortraitCompanionChange)).toHaveBeenCalled();
    scene.events.emit('shutdown');
    expect(scene.unsubscribePortrait).toBeUndefined();
  });
});

describe('dedupeRejectionLog (pure)', () => {
  it('collapses repeats into (xN) without losing other events', () => {
    let entries = ['[T1] Combat begins!'];
    entries = dedupeRejectionLog(entries, 'Not enough stamina!', 1);
    entries = dedupeRejectionLog(entries, 'Not enough stamina!', 1);
    entries = dedupeRejectionLog(entries, 'Ability on cooldown! (2 turns)', 1);
    expect(entries).toEqual([
      '[T1] Combat begins!',
      '[T1] Not enough stamina! (x2)',
      '[T1] Ability on cooldown! (2 turns)'
    ]);
  });

  it('starts a fresh counter on the next turn', () => {
    let entries = ['[T1] Ability on cooldown! (2 turns) (x4)'];
    entries = dedupeRejectionLog(entries, 'Ability on cooldown! (1 turns)', 2);
    expect(entries[1]).toBe('[T2] Ability on cooldown! (1 turns)');
  });
});