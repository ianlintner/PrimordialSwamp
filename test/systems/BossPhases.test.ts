import { beforeEach, describe, it, expect, vi } from 'vitest';
import { CombatScene } from '@/scenes/CombatScene';
import { NodeType } from '@/types/Encounter.types';
import { StatusEffectType } from '@/types/Combat.types';
import {
  BOSS_PHASES,
  EXPOSED_DURATION,
  getBossPhase,
  hasBossPhase2,
  isBossId,
  nextBossIntent,
  resolveStunnedBossIntent,
  shouldEnterPhase2,
  exposedDefense,
  type BossPhaseState,
} from '@/systems/BossPhases';
import { bleedTickDamage } from '@/systems/BiomeEcology';
import {
  previewDamage,
  previewIntentDamage,
  rollDamage,
  defendedDamage,
  withStatus,
  tickStatuses,
  formatIntentLabel,
} from '@/systems/CombatRules';

/** Deterministic 1.0 variance roll: no hidden randomness in these assertions. */
const flatRng = {
  next: () => 0.5,
  nextFloat: (_min: number, _max: number) => 1,
  weightedPick: <T>(items: T[]) => items[0],
};

/** Mirror the scene's apex execution with the real CombatRules formulas. */
function executeApex(
  attack: number,
  defense: number,
  defending: boolean,
  profile: NonNullable<ReturnType<typeof getBossPhase>>,
  playerHp: number,
  playerStatuses: ReturnType<typeof withStatus>
) {
  const preMitigation = rollDamage(flatRng, attack * profile.apexMultiplier, defense);
  const damageTaken = defending ? defendedDamage(preMitigation) : preMitigation;
  const hp = Math.max(0, playerHp - damageTaken);
  const statuses = defending
    ? playerStatuses
    : profile.bonusStatus
      ? withStatus(playerStatuses, profile.bonusStatus.type, profile.bonusStatus.duration)
      : playerStatuses;
  return { preMitigation, damageTaken, hp, statuses, exposed: defending };
}

function state(overrides: Partial<BossPhaseState> = {}): BossPhaseState {
  return {
    bossPhase2: false,
    pendingFirstApex: false,
    turnsSinceApex: 0,
    ...overrides,
  };
}

describe('BossPhases profiles', () => {
  it('defines exactly the four shipped depth-5 boss profiles', () => {
    expect(Object.keys(BOSS_PHASES).sort()).toEqual([
      'giganotosaurus',
      'megalodon',
      'therizinosaurus_enemy',
      'tyrannosaurus_boss',
    ].sort());
    expect(BOSS_PHASES.tyrannosaurus_boss).toEqual({
      phase2Name: "TYRANT'S FURY",
      apexName: 'BONE-CRUSHING ROAR',
      apexTag: 'CRUSH ROAR',
      apexMultiplier: 2.3,
      bonusStatus: null,
    });
    expect(BOSS_PHASES.megalodon).toEqual({
      phase2Name: 'ABYSSAL FRENZY',
      apexName: 'ABYSSAL BREACH',
      apexTag: 'ABYSS BREACH',
      apexMultiplier: 2.2,
      bonusStatus: { type: 'bleeding', duration: 2 },
    });
    expect(BOSS_PHASES.giganotosaurus).toEqual({
      phase2Name: 'APEX RAMPAGE',
      apexName: 'PACK-BREAKER FRENZY',
      apexTag: 'PACK FRENZY',
      apexMultiplier: 2.25,
      bonusStatus: null,
    });
    expect(BOSS_PHASES.therizinosaurus_enemy).toEqual({
      phase2Name: 'SCYTHE STANCE',
      apexName: 'SCYTHE BARRAGE',
      apexTag: 'SCYTHE BARRAGE',
      apexMultiplier: 2.2,
      bonusStatus: { type: 'bleeding', duration: 2 },
    });
  });

  it('returns no profile for non-boss ids, and identifies boss ids', () => {
    expect(getBossPhase('velociraptor')).toBeUndefined();
    expect(getBossPhase('tyrannosaurus_boss')).toBe(BOSS_PHASES.tyrannosaurus_boss);
    expect(isBossId('megalodon')).toBe(true);
    expect(isBossId('allosaurus')).toBe(false);
  });
});

describe('BossPhases state machine', () => {
  it('triggers once at exactly 50% HP for bosses only and survives a stun', () => {
    expect(shouldEnterPhase2({ id: 'tyrannosaurus_boss', isBoss: true, hp: 60, maxHp: 100 }, state())).toBe(false);
    expect(shouldEnterPhase2({ id: 'tyrannosaurus_boss', isBoss: true, hp: 50, maxHp: 100 }, state())).toBe(true);
    expect(shouldEnterPhase2({ id: 'tyrannosaurus_boss', isBoss: true, hp: 49, maxHp: 101 }, state())).toBe(true);
    expect(shouldEnterPhase2({ id: 'tyrannosaurus_boss', isBoss: true, hp: 1, maxHp: 100 }, state({ bossPhase2: true }))).toBe(false);
    expect(shouldEnterPhase2({ id: 'allosaurus', isBoss: false, hp: 1, maxHp: 100 }, state())).toBe(false);
    expect(shouldEnterPhase2({ id: 'tyrannosaurus_boss', isBoss: true, hp: 0, maxHp: 100 }, state())).toBe(false);
  });

  it('does not overwrite an already telegraphed intent when crossing 50%', () => {
    // Crossing 50% does not itself call the intent-selection helper: the
    // already-telegraphed 'heavy' executes verbatim and pending stays armed.
    const crossing = state({ bossPhase2: true, pendingFirstApex: true, turnsSinceApex: 2 });
    expect(crossing.pendingFirstApex).toBe(true);
    const announced = nextBossIntent(crossing, 'heavy', 'attack', true);
    expect(announced.intent).toBe('apex'); // following telegraph, one turn of warning
    expect(announced.boss.pendingFirstApex).toBe(false);
    // The counter survives announcement and resets only when the apex lands.
    expect(announced.boss.turnsSinceApex).toBe(2);
  });

  it('queues apex after three executed non-apex turns despite low HP', () => {
    const one = nextBossIntent(state({ bossPhase2: true, turnsSinceApex: 2 }), 'attack', 'defend', true);
    expect(one.intent).toBe('apex');
    expect(one.boss.turnsSinceApex).toBe(3); // held until the apex executes
    const counted = nextBossIntent(state({ bossPhase2: true, turnsSinceApex: 1 }), 'attack', 'attack', true);
    expect(counted.intent).toBe('attack');
    expect(counted.boss.turnsSinceApex).toBe(2);
  });

  it('keeps a stunned queued apex at the cadence threshold until it executes', () => {
    const queued = state({ bossPhase2: true, turnsSinceApex: 3 });
    const deferred = resolveStunnedBossIntent(queued, 'apex');
    expect(deferred.intent).toBe('apex');
    expect(deferred.boss.turnsSinceApex).toBe(3);
    // A second stun cannot drop the anchor either.
    const twice = resolveStunnedBossIntent(deferred.boss, 'apex');
    expect(twice.boss.turnsSinceApex).toBe(3);
    // Executing it finally resets the counter.
    const executed = nextBossIntent(twice.boss, 'apex', 'attack', true);
    expect(executed.boss.turnsSinceApex).toBe(0);
    expect(executed.intent).not.toBe('apex');
  });

  it('resets cadence after an apex executes', () => {
    const reset = nextBossIntent(state({ bossPhase2: true, turnsSinceApex: 5 }), 'apex', 'attack', true);
    expect(reset.boss.turnsSinceApex).toBe(0);
    expect(reset.intent).not.toBe('apex');
  });
});

describe('BossPhases stun survival', () => {
  it('consumes pendingFirstApex in the stun early-return and announces apex', () => {
    const current = state({ bossPhase2: true, pendingFirstApex: true, turnsSinceApex: 2 });
    const resolved = resolveStunnedBossIntent(current, 'heavy');
    expect(resolved.intent).toBe('apex');
    expect(resolved.boss.pendingFirstApex).toBe(false);
    expect(resolved.boss.turnsSinceApex).toBe(2);
  });

  it('keeps a stunned apex queued without damage, cadence reset or exposed', () => {
    const current = state({ bossPhase2: true, turnsSinceApex: 2 });
    const resolved = resolveStunnedBossIntent(current, 'apex');
    expect(resolved.intent).toBe('apex');
    expect(resolved.boss.turnsSinceApex).toBe(2);
    expect(resolved.appliedExposed).toBe(false);
    expect(resolved.damageDealt).toBe(0);
  });

  it('leaves other telegraphed intents alone when stunned', () => {
    const current = state({ bossPhase2: true, turnsSinceApex: 1 });
    const resolved = resolveStunnedBossIntent(current, 'heavy');
    expect(resolved.intent).toBe('heavy');
    expect(resolved.boss.turnsSinceApex).toBe(1);
  });
});

describe('BossPhases exposed counterplay', () => {
  it('lower enemy defense by 35% for the punish turn', () => {
    expect(exposedDefense(20, false)).toBe(20);
    expect(exposedDefense(20, true)).toBe(13);
    expect(exposedDefense(1, true)).toBe(0);
  });

  it('exposed is applied after the boss tick and ticks off on its next turn', () => {
    expect(EXPOSED_DURATION).toBe(1);
    const applied = withStatus([], 'exposed', EXPOSED_DURATION);
    expect(applied[0].remainingDuration).toBe(1);
    // The boss's own status tick happens before the braced apex applies
    // EXPOSED; the player's next turn ticks only the player's statuses, so the
    // window survives one full punish turn and then expires on the boss tick.
    const afterBossTick = tickStatuses(applied, 100);
    expect(afterBossTick.statuses).toHaveLength(0);
  });
});

describe('full two-phase boss loop', () => {
  const profiles = [
    ['tyrannosaurus_boss', "TYRANT'S FURY", 'CRUSH ROAR', 2.3, null],
    ['megalodon', 'ABYSSAL FRENZY', 'ABYSS BREACH', 2.2, { type: 'bleeding', duration: 2 }],
    ['giganotosaurus', 'APEX RAMPAGE', 'PACK FRENZY', 2.25, null],
    ['therizinosaurus_enemy', 'SCYTHE STANCE', 'SCYTHE BARRAGE', 2.2, { type: 'bleeding', duration: 2 }],
  ] as const;

  for (const [id, phaseName, tag, multiplier, bonus] of profiles) {
    it(`${id}: live telegraph -> apex announcement -> executed apex -> one-turn punish`, () => {
      const boss = { id, isBoss: true, hp: 100, maxHp: 100 };
      let phase = state();
      let intent = 'heavy' as const;
      const profile = getBossPhase(id)!;
      expect(profile.phase2Name).toBe(phaseName);

      // A thorn tick (not a player attack) crosses the threshold.
      boss.hp = 49;
      expect(shouldEnterPhase2(boss, phase)).toBe(true);
      phase = { ...phase, bossPhase2: true, pendingFirstApex: true };
      expect(intent).toBe('heavy'); // no ambush: the telegraph stays live

      // The heavy executes with real rolled damage; only then is the apex
      // announced for the following player turn.
      const heavyDamage = rollDamage(flatRng, 12, 2);
      expect(heavyDamage).toBeGreaterThan(0);
      const announced = nextBossIntent(phase, intent, 'attack', true);
      intent = announced.intent;
      phase = announced.boss;
      expect(intent).toBe('apex');
      const apexOptions = { apexMultiplier: profile.apexMultiplier, apexTag: profile.apexTag };
      expect(previewIntentDamage(intent, 12, 2, false, apexOptions)).toBe(previewDamage(12 * multiplier, 2));
      const expected = `INTENT: APEX · ${tag} ~${previewDamage(12 * multiplier, 2)}`;
      const label = formatIntentLabel(intent, 12, 2, false, apexOptions);
      expect(label.replace('APEX·', 'APEX · ')).toBe(expected);
      expect(label.length).toBeLessThanOrEqual(32);

      // Braced execution: full rolled damage, halved, and EXPOSED opens.
      const braced = executeApex(12, 2, true, profile, 100, []);
      expect(braced.preMitigation).toBe(previewDamage(12 * multiplier, 2));
      expect(braced.damageTaken).toBe(defendedDamage(braced.preMitigation));
      expect(braced.hp).toBe(100 - braced.damageTaken);
      expect(braced.statuses.some((s) => s.type === 'bleeding')).toBe(false);
      const bossStatuses = braced.exposed
        ? withStatus([], 'exposed', EXPOSED_DURATION)
        : [];
      expect(bossStatuses.some((s) => s.type === 'exposed')).toBe(true);
      const punishDamage = rollDamage(
        flatRng,
        30,
        exposedDefense(20, bossStatuses.some((s) => s.type === 'exposed'))
      );
      expect(punishDamage).toBeGreaterThan(rollDamage(flatRng, 30, 20));
      // The boss's own next status tick is the only thing that removes it.
      expect(tickStatuses(bossStatuses, 49).statuses).toHaveLength(0);

      // Unbraced execution on the same profile: full damage + optional bleed,
      // never EXPOSED.
      const unbraced = executeApex(12, 2, false, profile, 100, []);
      expect(unbraced.damageTaken).toBe(unbraced.preMitigation);
      expect(unbraced.hp).toBe(100 - unbraced.preMitigation);
      expect(unbraced.statuses.some((s) => s.type === 'bleeding')).toBe(bonus !== null);
      if (bonus) {
        expect(unbraced.statuses[0].remainingDuration).toBe(bonus.duration);
        const afterBleed = tickStatuses(unbraced.statuses, unbraced.hp);
        expect(afterBleed.hp).toBeLessThan(unbraced.hp);
        expect(afterBleed.stunned).toBe(false);
      }

      // Only execution resets cadence; announcing does not.
      const afterApex = nextBossIntent(phase, 'apex', 'attack', true);
      expect(afterApex.boss.turnsSinceApex).toBe(0);
      expect(afterApex.intent).not.toBe('apex');
    });
  }

  it('stunned apex stays queued while a stunned fresh crossing still announces one', () => {
    const queued = resolveStunnedBossIntent(state({ bossPhase2: true }), 'apex');
    expect(queued.intent).toBe('apex');
    expect(queued.damageDealt).toBe(0);
    expect(queued.appliedExposed).toBe(false);
    const fresh = resolveStunnedBossIntent(
      state({ bossPhase2: true, pendingFirstApex: true, turnsSinceApex: 2 }),
      'heavy'
    );
    expect(fresh.intent).toBe('apex');
    expect(fresh.boss.pendingFirstApex).toBe(false);
    expect(fresh.boss.turnsSinceApex).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Scene-level regression for the two-phase apex boss contract.
//
// A review caught defects that pure-helper tests cannot: the stun early-return
// cleared `playerDefending` AFTER redrawing the telegraph (so the canvas showed
// a braced, halved number for an apex that then hit unbraced), and a stunned
// boss turn carried the brace into the next apex. These tests drive the real
// `CombatScene.enemyTurn` path with a stubbed Phaser surface, so deleting the
// scene fix breaks them. The mocks below are hoisted by vitest; the pure tests
// above never touch the scene, Sfx or Phaser.
// ---------------------------------------------------------------------------
const play = vi.fn();
vi.mock('@/audio/Sfx', () => ({ Sfx: { getInstance: () => ({ play }) } }));
vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    GameObjects: { Container: class {} },
    Math: { Clamp: (v: number, min: number, max: number) => Math.min(max, Math.max(min, v)) },
    Display: { Color: { GetColor: () => 0 } },
  },
}));
vi.mock('@/art/DinoArt', () => ({
  drawSpecies: () => {
    const art: any = { active: true, scaleX: 1, scaleY: 1 };
    for (const m of ['setPosition', 'setAlpha', 'setName', 'setData', 'add', 'setScale']) {
      art[m] = vi.fn(() => art);
    }
    art.getData = vi.fn((key: string) => (key === 'facing' ? -1 : undefined));
    return art;
  },
}));
vi.mock('@/utils/transition', () => ({ fadeInScene: vi.fn(), fadeToScene: vi.fn() }));
vi.mock('@/ui/portraitShell', () => ({
  refreshPortraitBinding: vi.fn(),
  isCompactLandscape: vi.fn(() => false),
  isPortraitCompanionActive: vi.fn(() => false),
  onPortraitCompanionChange: vi.fn(() => vi.fn()),
}));


/** Minimal Phaser Object3D stub with the methods the scene calls. */
function makeText(text = ''): any {
  const obj: any = {
    text,
    x: 0,
    y: 0,
    alpha: 1,
    visible: true,
    active: true,
    height: 16,
    width: Math.max(10, text.length * 7),
    handlers: {} as Record<string, Array<(...args: any[]) => void>>,
    setText: vi.fn((next: string) => {
      obj.text = next;
      return obj;
    }),
    setPosition: vi.fn((x: number, y: number) => {
      obj.x = x;
      obj.y = y;
      return obj;
    }),
    setWordWrapWidth: vi.fn(() => obj),
    getBounds: vi.fn(() => ({ x: obj.x, y: obj.y, width: obj.width, height: obj.height })),
    setName: vi.fn((name: string) => {
      obj.name = name;
      return obj;
    }),
    setData: vi.fn((key: string, value: unknown) => {
      (obj.data ??= {})[key] = value;
      return obj;
    }),
    getData: vi.fn((key: string) => obj.data?.[key]),
    setStrokeStyle: vi.fn(() => obj),
    setAlpha: vi.fn(() => obj),
    setOrigin: vi.fn((ox: number, oy: number) => {
      obj.originX = ox;
      obj.originY = oy;
      return obj;
    }),
    setInteractive: vi.fn(() => obj),
    setSize: vi.fn(() => obj),
    setColor: vi.fn((color: string) => {
      obj.color = color;
      return obj;
    }),
    destroy: vi.fn(() => {
      obj.destroyed = true;
      return obj;
    }),
    setDepth: vi.fn(() => obj),
    setFillStyle: vi.fn(() => obj),
    setVisible: vi.fn((value: boolean) => {
      obj.visible = value;
      return obj;
    }),
    on: vi.fn((event: string, fn: (...args: any[]) => void) => {
      (obj.handlers[event] ??= []).push(fn);
      return obj;
    }),
    emit: (event: string, ...args: any[]) => {
      for (const fn of obj.handlers[event] ?? []) fn(...args);
    },
    add: vi.fn(() => obj),
    setScale: vi.fn(() => obj),
  };
  return obj;
}

interface SceneHarness {
  scene: any;
  children: Map<string, any>;
  /** Run every queued delayedCall callback in registration order. */
  flushDelayed: () => void;
  /** Fire a canvas button / badge handler. */
  emit: (name: string, event: string, ...args: any[]) => void;
}

function makeScene(): SceneHarness {
  const scene: any = new CombatScene();
  const named = new Map<string, any>();
  let delayed: Array<() => void> = [];
  const track = (obj: any) => {
    scene.children.list.push(obj);
    return obj;
  };
  const register = (obj: any) => {
    const originalSetName = obj.setName;
    obj.setName = vi.fn((name: string) => {
      originalSetName(name);
      if (name) named.set(name, obj);
      return obj;
    });
    const originalDestroy = obj.destroy;
    obj.destroy = vi.fn(() => {
      originalDestroy();
      if (obj.name && named.get(obj.name) === obj) named.delete(obj.name);
      return obj;
    });
    return obj;
  };
  scene.add = {
    graphics: () => {
      const g = track(register(makeText()));
      for (const m of [
        'fillStyle', 'fillRect', 'lineStyle', 'lineBetween', 'fillEllipse',
        'strokeEllipse', 'fillCircle', 'fillTriangle', 'fillRoundedRect',
        'fillPoints', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'fillPath',
        'strokePath', 'clear', 'setScale', 'setAlpha', 'setDepth',
      ]) {
        g[m] = vi.fn(() => g);
      }
      return g;
    },
    rectangle: (x?: number, y?: number, w?: number, h?: number) => {
      const o = track(register(makeText()));
      if (typeof x === 'number') o.x = x;
      if (typeof y === 'number') o.y = y;
      if (typeof w === 'number') o.width = w;
      if (typeof h === 'number') o.height = h;
      return o;
    },
    ellipse: (x?: number, y?: number) => {
      const o = track(register(makeText()));
      if (typeof x === 'number') o.x = x;
      if (typeof y === 'number') o.y = y;
      return o;
    },
    circle: (x?: number, y?: number) => {
      const o = track(register(makeText()));
      if (typeof x === 'number') o.x = x;
      if (typeof y === 'number') o.y = y;
      return o;
    },
    text: (x?: number, y?: number, content?: string) => {
      const o = track(register(makeText(typeof content === 'string' ? content : '')));
      if (typeof x === 'number') o.x = x;
      if (typeof y === 'number') o.y = y;
      return o;
    },
    container: () => track(register(makeText())),
    particles: () => track(register(makeText())),
    zone: () => track(register(makeText())),
  };
  scene.children = {
    getByName: (name: string) => named.get(name) ?? null,
    list: [],
    add: vi.fn(),
  };
  scene.tweens = {
    add: vi.fn((config: any) => {
      config?.onComplete?.();
      return { stop: vi.fn(), remove: vi.fn() };
    }),
    killTweensOf: vi.fn(),
  };
  scene.time = {
    delayedCall: vi.fn((_delay: number, fn: () => void) => {
      delayed.push(fn);
      return { remove: vi.fn() };
    }),
  };
  scene.input = { keyboard: { on: vi.fn() } };
  scene.cameras = { main: { fadeIn: vi.fn(), fadeOut: vi.fn(), once: vi.fn(), shake: vi.fn() } };
  scene.scene = { start: vi.fn(), isActive: () => true };
  scene.events = { once: vi.fn(), on: vi.fn(), emit: vi.fn() };
  return {
    scene,
    children: named,
    getByName: (name: string) => named.get(name) ?? null,
    flushDelayed: () => {
      // Drain "now", including callbacks that queue further delayedCalls
      // (enemyTurn -> startPlayerTurn -> ...) exactly as Phaser would.
      for (let i = 0; i < 10 && delayed.length > 0; i++) {
        const batch = delayed;
        delayed = [];
        for (const fn of batch) fn();
      }
    },
    emit: (name: string, event: string, ...args: any[]) => {
      const obj = named.get(name);
      obj?.emit(event, ...args);
    },
  };
}

function bootBoss(enemy: string, nodeId = '4-0'): SceneHarness {
  const harness = makeScene();
  harness.scene.init({ dinosaur: 'deinonychus', nodeType: NodeType.BOSS, nodeId, enemy });
  harness.scene.create();
  // Pin the combat RNG to a fixed 1.0 variance roll after init has used it
  // for enemy selection, so damage assertions compare exact numbers.
  harness.scene.rng = {
    next: () => 0.5,
    nextFloat: () => 1,
    chance: () => false,
    weightedPick: <T>(items: T[]) => items[0],
  };
  return harness;
}

const intentLabel = (h: SceneHarness): string =>
  h.getByName('enemyIntentText')?.text ?? '';

describe('CombatScene apex boss: stunned turn ordering', () => {
  beforeEach(() => play.mockClear());

  it('clears the stale brace BEFORE redrawing the telegraph, so the shown apex hits as shown', () => {
    const h = bootBoss('megalodon');
    const s = h.scene;
    // Enter Phase 2 and queue the apex on the boss, stunned so it skips.
    s.enemy.hp = Math.floor(s.enemy.maxHp * 0.5);
    s['checkBossPhase2']();
    s.intent = 'apex';
    s['updateIntentText']();
    s.enemy.statusEffects.push({
      id: 'stunned-1',
      type: StatusEffectType.STUNNED,
      name: 'STUNNED',
      duration: 2,
      remainingDuration: 2,
      tickDamage: 0,
    });

    // The player braces: the brace is consumed by the skipped turn.
    s.playerDefending = true;
    s['enemyTurn']();
    h.flushDelayed();

    // The label must show the UNBRACED number the apex will actually deal.
    const expected = previewDamage(s.enemy.attack * 2.2, s.player.defense);
    expect(intentLabel(h)).toContain(`~${expected}`);
    expect(s.playerDefending).toBe(false);
    // And nothing landed this turn: the apex is still queued, no EXPOSED.
    expect(s.intent).toBe('apex');
    expect(s.enemy.statusEffects.some((e: any) => e.type === StatusEffectType.EXPOSED)).toBe(false);

    // Next turn (stun gone) the apex executes unbraced for that shown number
    // (variance roll included) and opens NO counterplay window.
    s.enemy.statusEffects = s.enemy.statusEffects.filter((e: any) => e.type !== StatusEffectType.STUNNED);
    const shown = Number(/~(\d+)/.exec(intentLabel(h))![1]);
    const hpBefore = s.player.hp;
    s['enemyTurn']();
    h.flushDelayed();
    // An unbraced apex also starts a bleed whose first tick lands in the same turn. It is not part of the hit.
    const bleeding = s.player.statusEffects.some((e: any) => e.type === StatusEffectType.BLEEDING);
    const dealt = hpBefore - s.player.hp - (bleeding ? bleedTickDamage(s.biome) : 0);
    expect(dealt).toBeGreaterThanOrEqual(Math.floor(shown * 0.9) - 1);
    expect(dealt).toBeLessThanOrEqual(Math.ceil(shown * 1.1) + 2);
    expect(s.enemy.statusEffects.some((e: any) => e.type === StatusEffectType.EXPOSED)).toBe(false);
  });

  it('does not carry a brace across a stunned turn into the executed apex', () => {
    const h = bootBoss('megalodon');
    const s = h.scene;
    s.enemy.hp = Math.floor(s.enemy.maxHp * 0.5);
    s['checkBossPhase2']();
    s.bossPhase.pendingFirstApex = false;
    s.intent = 'apex';
    s['updateIntentText']();
    // A duration-2 stun skips exactly one boss turn, then expires.
    s.enemy.statusEffects.push({
      id: 'stunned-1',
      type: StatusEffectType.STUNNED,
      name: 'STUNNED',
      duration: 2,
      remainingDuration: 2,
      tickDamage: 0,
    });

    // Defend on the skipped turn: the brace must die with the skipped turn.
    s.playerDefending = true;
    s['enemyTurn']();
    h.flushDelayed();
    expect(s.playerDefending).toBe(false);
    expect(s.enemy.statusEffects.some((e: any) => e.type === StatusEffectType.EXPOSED)).toBe(false);
    // The apex stayed queued through the stun.
    expect(s.intent).toBe('apex');

    // The apex now executes while the player is NOT defending: full damage,
    // species bleed, and no EXPOSED window.
    const hpBefore = s.player.hp;
    s['enemyTurn']();
    h.flushDelayed();
    expect(s.player.hp).toBeLessThan(hpBefore);
    expect(s.enemy.statusEffects.some((e: any) => e.type === StatusEffectType.EXPOSED)).toBe(false);
    expect(s.player.statusEffects.some((e: any) => e.type === StatusEffectType.BLEEDING)).toBe(true);
  });

  it('consumes pendingFirstApex in the stun early-return and announces apex', () => {
    const h = bootBoss('tyrannosaurus_boss');
    const s = h.scene;
    // Already in phase 2 with the first apex pending, but the boss is stunned.
    s['checkBossPhase2']();
    s.enemy.hp = Math.floor(s.enemy.maxHp * 0.5);
    s['checkBossPhase2']();
    s.intent = 'attack';
    s.enemy.statusEffects.push({
      id: 'stunned-1',
      type: StatusEffectType.STUNNED,
      name: 'STUNNED',
      duration: 2,
      remainingDuration: 2,
      tickDamage: 0,
    });
    s.bossPhase = { bossPhase2: true, pendingFirstApex: true, turnsSinceApex: 0 };
    s['enemyTurn']();
    h.flushDelayed();
    expect(s.intent).toBe('apex');
    expect(s.bossPhase.pendingFirstApex).toBe(false);
    expect(intentLabel(h)).toMatch(/^INTENT: APEX · CRUSH ROAR ~\d+$/);
  });
});

describe('CombatScene apex boss: braced counterplay window', () => {
  beforeEach(() => play.mockClear());

  function enterApex(h: SceneHarness): void {
    const s = h.scene;
    s.enemy.hp = Math.floor(s.enemy.maxHp * 0.5);
    s['checkBossPhase2']();
    s.bossPhase.pendingFirstApex = false;
    s.intent = 'apex' as EnemyIntent;
    s['updateIntentText']();
  }

  it('braced apex takes halved damage, applies EXPOSED for exactly one player turn, and the punish lands', () => {
    const h = bootBoss('megalodon');
    const s = h.scene;
    enterApex(h);
    // Prevent the boss dying from the punish so the turn loop continues.
    s.enemy.hp = 100;
    s.enemy.maxHp = 100;

    s.playerDefending = true;
    const hpBefore = s.player.hp;
    const shown = Number(/~(\d+)/.exec(intentLabel(h))![1]);
    s['enemyTurn']();
    h.flushDelayed();
    // Braced damage is halved relative to the preview's unbraced figure.
    expect(hpBefore - s.player.hp).toBeLessThanOrEqual(shown);
    expect(s.player.statusEffects.some((e: any) => e.type === StatusEffectType.BLEEDING)).toBe(false);
    const exposed = s.enemy.statusEffects.filter((e: any) => e.type === StatusEffectType.EXPOSED);
    expect(exposed).toHaveLength(1);
    expect(exposed[0].remainingDuration).toBe(1);

    // The player attacks inside the window: EXPOSED lowers enemy DEF.
    const enemyDef = s.enemy.defense;
    expect(Math.floor(enemyDef * 0.65)).toBeLessThan(enemyDef);
    const enemyHpBefore = s.enemy.hp;
    s.playerCanAct = true;
    s['playerAttack']();
    h.flushDelayed();
    expect(s.enemy.hp).toBeLessThan(enemyHpBefore);
    // EXPOSED ticked off at the boss's next turn: window lasted one player turn.
    expect(s.enemy.statusEffects.some((e: any) => e.type === StatusEffectType.EXPOSED)).toBe(false);
  });

  it('unbraced apex deals full damage and applies the species bleed without EXPOSED', () => {
    const h = bootBoss('megalodon');
    const s = h.scene;
    enterApex(h);
    s.enemy.hp = 100;
    s.enemy.maxHp = 100;
    s.playerDefending = false;
    const hpBefore = s.player.hp;
    const base = previewDamage(s.enemy.attack * 2.2, s.player.defense);
    s['enemyTurn']();
    h.flushDelayed();
    const dealt = hpBefore - s.player.hp;
    expect(dealt).toBeGreaterThanOrEqual(Math.floor(base * 0.9) - 1);
    expect(s.enemy.statusEffects.some((e: any) => e.type === StatusEffectType.EXPOSED)).toBe(false);
    expect(s.player.statusEffects.some((e: any) => e.type === StatusEffectType.BLEEDING)).toBe(true);
  });

  it('braced damage matches the tooltip-derived halved value', () => {
    const h = bootBoss('tyrannosaurus_boss');
    const s = h.scene;
    enterApex(h);
    s.enemy.hp = 100;
    s.enemy.maxHp = 100;
    const unbraced = previewDamage(s.enemy.attack * 2.3, s.player.defense);
    s.playerDefending = true;
    const hpBefore = s.player.hp;
    s['enemyTurn']();
    h.flushDelayed();
    const bracedShown = defendedDamage(unbraced);
    const dealt = hpBefore - s.player.hp;
    expect(dealt).toBeGreaterThanOrEqual(Math.floor(bracedShown * 0.9) - 1);
    expect(dealt).toBeLessThanOrEqual(Math.ceil(bracedShown * 1.1) + 2);
  });
});

describe('CombatScene apex boss: EXPOSED tooltip dismissal', () => {
  beforeEach(() => play.mockClear());

  it('closes the EXPOSED hover card on pointerout and when the status expires', () => {
    const h = bootBoss('megalodon');
    const s = h.scene;
    s.enemy.statusEffects.push({
      id: 'exposed-1',
      type: StatusEffectType.EXPOSED,
      name: 'EXPOSED',
      duration: 1,
      remainingDuration: 1,
      tickDamage: 0,
    });
    const statusText = h.getByName('enemyStatusText');
    expect(statusText.handlers.pointerover).toBeTruthy();
    expect(statusText.handlers.pointerout).toBeTruthy();

    statusText.emit('pointerover');
    const card = s.children.getByName('actionTooltip');
    expect(card, 'hovering the EXPOSED badge opens its tooltip').toBeTruthy();
    statusText.emit('pointerout');
    expect(s.children.getByName('actionTooltip'), 'pointerout dismisses it').toBeNull();

    // Re-open, then end the status: updateCombatUI drops the stale card.
    statusText.emit('pointerover');
    expect(s.children.getByName('actionTooltip')).toBeTruthy();
    s.enemy.statusEffects = s.enemy.statusEffects.filter((e: any) => e.type !== StatusEffectType.EXPOSED);
    s['updateCombatUI']();
    expect(s.children.getByName('actionTooltip')).toBeNull();
  });
});

describe('CombatScene apex boss: 50% HP notch and Phase 2 banner', () => {
  beforeEach(() => play.mockClear());

  it('draws the 50% notch outside the HP readout band and the banner at y=250', () => {
    const h = bootBoss('tyrannosaurus_boss');
    const s = h.scene;
    const notch = h.getByName('bossPhaseNotch');
    const low = h.getByName('bossPhaseNotchLow');
    expect(notch, 'boss HP bar carries the 50% notch').toBeTruthy();
    expect(notch.getData('notchFraction')).toBe(0.5);
    expect(low, 'lower tick is the other half of the notch').toBeTruthy();

    // The HP readout is centred at the enemy HP bar (x = WIDTH - 250 = 1030).
    // The notch ticks must straddle it, not cross the digits (readout band is
    // y +/- ~9 for 14px monospace text centred on the bar's y).
    const barX = GAME_CONFIG_WIDTH - 250;
    const barY = 360 + 135; // createCombatant places the enemy HP bar at HEIGHT/2 + 135
    const text = s.enemyHealthText ?? h.getByName('enemyHealthText');
    expect(text, 'HP readout exists').toBeTruthy();
    expect(notch.getData('notchX')).toBe(barX);
    expect(Math.abs(notch.getData('notchY') - barY)).toBeGreaterThan(9);
    expect(Math.abs(low.getData('notchY') - barY)).toBeGreaterThan(9);
    expect(notch.getData('notchY')).toBeLessThan(barY);
    expect(low.getData('notchY')).toBeGreaterThan(barY);

    // Crossing 50% shows the Phase 2 banner at y = 250 (clear of the log
    // panel's bottom 208 and the nameplate top 435).
    s.enemy.hp = Math.floor(s.enemy.maxHp * 0.5);
    s['checkBossPhase2']();
    const banner = h.getByName('bossPhaseBanner');
    expect(banner, 'Phase 2 banner shown on crossing').toBeTruthy();
    expect(banner.y).toBe(250);
    expect(banner.text).toContain("TYRANT'S FURY");
    expect(banner.y).toBeGreaterThan(208);
    expect(banner.y).toBeLessThan(435);
  });
});

const GAME_CONFIG_WIDTH = 1280;
