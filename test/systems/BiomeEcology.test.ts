import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BiomeType, NodeType } from '../../src/types/Encounter.types';
import { StatusEffectType } from '../../src/types/Combat.types';
import { GameStateManager } from '../../src/managers/GameStateManager';
import { DinosaurType } from '../../src/types/Dinosaur.types';
import {
  BASE_STATUS_TICK_DAMAGE,
  SULFUR_ASH_BIOME_BADGE,
  SULFUR_ASH_BARE_DAMAGE,
  SULFUR_ASH_DEFENDED_DAMAGE,
  SULFUR_ASH_GUARD_LOG,
  SULFUR_ASH_HUD,
  SULFUR_ASH_OPENING_LOG,
  SULFUR_ASH_TOUGH_DAMAGE,
  SULFUR_ASH_TOUGH_DEFENSE,
  TIDAL_FOOTING_STAMINA,
  bleedTickDamage,
  defendStaminaBonus,
  effectiveAttack,
  fossilPayout,
  normalizeStatusTicks,
  shouldStrikeSulfurAsh,
  shouldWarnSulfurAsh,
  sulfurAshDamage,
} from '../../src/systems/BiomeEcology';

const COASTAL = BiomeType.COASTAL_WETLANDS;
const FERN = BiomeType.FERN_PRAIRIES;
const VOLCANIC = BiomeType.VOLCANIC_HIGHLANDS;

describe('biome ecology parity', () => {
  it('gives coastal semi-aquatic species +5 STA on defend only', () => {
    expect(defendStaminaBonus({ biome: COASTAL, turn: 1, speciesId: 'spinosaurus' }))
      .toBe(TIDAL_FOOTING_STAMINA);
    expect(defendStaminaBonus({ biome: COASTAL, turn: 1, speciesId: 'baryonyx' }))
      .toBe(TIDAL_FOOTING_STAMINA);
    expect(defendStaminaBonus({
      biome: COASTAL, turn: 1, locomotion: 'semi_aquatic', speciesId: 'other'
    })).toBe(TIDAL_FOOTING_STAMINA);
    expect(defendStaminaBonus({ biome: COASTAL, turn: 1, speciesId: 'deinonychus' })).toBe(0);
    expect(defendStaminaBonus({ biome: FERN, turn: 1, speciesId: 'spinosaurus' })).toBe(0);
    expect(defendStaminaBonus({ biome: VOLCANIC, turn: 1, speciesId: 'spinosaurus' })).toBe(0);
  });

  it('adds exactly one bleeding tick damage in coastal only', () => {
    expect(BASE_STATUS_TICK_DAMAGE).toBe(5);
    expect(bleedTickDamage(COASTAL)).toBe(6);
    expect(bleedTickDamage(FERN)).toBe(5);
    expect(bleedTickDamage(VOLCANIC)).toBe(5);
  });

  it('keeps the coastal bleed a flat 6 across turns for both recipients', () => {
    // Repeated normalization (one per tick, scene and sim alike) must never
    // compound: 6, 6, 6 — not 6, 7, 8 — and the stored status always carries
    // the canonical base tick so re-applying bleed resets it.
    let statuses = normalizeStatusTicks(
      [{ type: 'bleeding', remainingDuration: 3, tickDamage: 5 }],
      COASTAL,
      { bleeding: 5, poisoned: 3 }
    );
    expect(statuses.map((s) => s.tickDamage)).toEqual([6]);
    statuses[0].remainingDuration = 2;
    statuses = normalizeStatusTicks(statuses, COASTAL, { bleeding: 5, poisoned: 3 });
    expect(statuses.map((s) => s.tickDamage)).toEqual([6]);
    // Re-applying bleed (canonical `withStatus`) on a boosted tick resets it.
    statuses[0].tickDamage = 5;
    statuses = normalizeStatusTicks(statuses, COASTAL, { bleeding: 5, poisoned: 3 });
    expect(statuses.map((s) => s.tickDamage)).toEqual([6]);
    // Player recipients get the same flat 6.
    expect(normalizeStatusTicks(
      [{ type: 'bleeding', remainingDuration: 2, tickDamage: 5 }],
      COASTAL,
      { bleeding: 5 }
    ).map((s) => s.tickDamage)).toEqual([6]);
    // Non-coastal biomes leave the canonical tick alone; poison is untouched.
    expect(normalizeStatusTicks(
      [{ type: 'bleeding', remainingDuration: 2, tickDamage: 5 }, { type: 'poisoned', remainingDuration: 2, tickDamage: 3 }],
      FERN,
      { bleeding: 5, poisoned: 3 }
    ).map((s) => s.tickDamage)).toEqual([5, 3]);
  });

  it('grants +10% effective attack on turn 1 in fern only', () => {
    expect(effectiveAttack(20, { biome: FERN, turn: 1 })).toBe(22);
    expect(effectiveAttack(11, { biome: FERN, turn: 1 })).toBe(12);
    expect(effectiveAttack(20, { biome: FERN, turn: 2 })).toBe(20);
    expect(effectiveAttack(20, { biome: COASTAL, turn: 1 })).toBe(20);
    expect(effectiveAttack(20, { biome: VOLCANIC, turn: 1 })).toBe(20);
  });

  it('telegraphs Sulfur Ash on turn 3 and strikes on turn 4, repeating every four', () => {
    for (let turn = 1; turn <= 13; turn++) {
      const context = { biome: VOLCANIC, turn };
      expect(shouldWarnSulfurAsh(context), `warn T${turn}`).toBe(turn % 4 === 3);
      expect(shouldStrikeSulfurAsh(context), `strike T${turn}`).toBe(turn % 4 === 0);
    }
    expect(shouldWarnSulfurAsh({ biome: FERN, turn: 3 })).toBe(false);
    expect(shouldStrikeSulfurAsh({ biome: COASTAL, turn: 4 })).toBe(false);
  });

  it('resolves Sulfur Ash damage by brace and defense', () => {
    expect(sulfurAshDamage(true, 0)).toBe(SULFUR_ASH_DEFENDED_DAMAGE);
    expect(sulfurAshDamage(false, 0)).toBe(SULFUR_ASH_BARE_DAMAGE);
    expect(sulfurAshDamage(false, SULFUR_ASH_TOUGH_DEFENSE - 1)).toBe(SULFUR_ASH_BARE_DAMAGE);
    expect(sulfurAshDamage(false, SULFUR_ASH_TOUGH_DEFENSE)).toBe(SULFUR_ASH_TOUGH_DAMAGE);
    expect(sulfurAshDamage(true, SULFUR_ASH_TOUGH_DEFENSE)).toBe(0);
  });

  it('pays 25% more fossils in volcanic and rounds to an integer', () => {
    expect(fossilPayout(VOLCANIC, 10)).toBe(13);
    expect(fossilPayout(VOLCANIC, 0)).toBe(0);
    expect(fossilPayout(FERN, 10)).toBe(10);
    expect(fossilPayout(COASTAL, 10)).toBe(10);
  });

  it('names Sulfur Ash on the opening HUD and explains the eruption rule', () => {
    expect(SULFUR_ASH_BIOME_BADGE).toContain('SULFUR ASH');
    expect(SULFUR_ASH_OPENING_LOG).toContain('brace');
    expect(SULFUR_ASH_HUD).toContain('imminent');
  });
});

// ---------------------------------------------------------------------------
// Scene wiring regression: these drive the real `CombatScene` methods with a
// stubbed Phaser surface (same harness as test/systems/BossPhases.test.ts) so
// a broken ecology wiring in the scene fails these tests, not just the pure
// helpers above. The mocks are hoisted by vitest.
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

import { CombatScene } from '@/scenes/CombatScene';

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
  flushDelayed: () => void;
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
    flushDelayed: () => {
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

function startRunIn(biome: BiomeType, dinosaur: DinosaurType = DinosaurType.DEINONYCHUS): void {
  (GameStateManager as any).instance = undefined;
  GameStateManager.getInstance().startNewRun(dinosaur, `ecology-${biome}`, biome);
}

function boot(biome: BiomeType, enemy: string, dinosaur: DinosaurType = DinosaurType.DEINONYCHUS): SceneHarness {
  startRunIn(biome, dinosaur);
  const harness = makeScene();
  harness.scene.init({ dinosaur, nodeType: NodeType.COMBAT, nodeId: '0-0', enemy });
  harness.scene.create();
  harness.scene.rng = {
    next: () => 0.5,
    nextFloat: () => 1,
    chance: () => false,
    weightedPick: <T>(items: T[]) => items[0],
  };
  return harness;
}

const intentLabel = (h: SceneHarness): string => h.children.get('enemyIntentText')?.text ?? '';
const logged = (h: SceneHarness, text: string): boolean =>
  h.scene.combatLog.some((line: string) => line.includes(text));
const bleed = (remainingDuration = 3) => ({
  id: 'bleeding-1',
  type: StatusEffectType.BLEEDING,
  name: 'BLEEDING',
  duration: remainingDuration,
  remainingDuration,
  tickDamage: 5,
});
const stunned = (remainingDuration = 2) => ({
  id: 'stunned-1',
  type: StatusEffectType.STUNNED,
  name: 'STUNNED',
  duration: remainingDuration,
  remainingDuration,
  tickDamage: 0,
});

describe('CombatScene ecology wiring', () => {
  beforeEach(() => play.mockClear());

  it('coastal bleed ticks a flat 6 for the enemy and the player, every turn', () => {
    const h = boot(COASTAL, 'velociraptor', DinosaurType.ANKYLOSAURUS);
    const s = h.scene;
    s.enemy.statusEffects = [bleed(3)];
    const enemyHp0 = s.enemy.hp;
    s['processStatusEffects'](s.enemy);
    expect(enemyHp0 - s.enemy.hp).toBe(6);
    // Surviving status keeps the canonical base tick (no compounding).
    expect(s.enemy.statusEffects[0].tickDamage).toBe(5);
    s['processStatusEffects'](s.enemy);
    expect(enemyHp0 - s.enemy.hp).toBe(12);
    s['processStatusEffects'](s.enemy);
    expect(enemyHp0 - s.enemy.hp).toBe(18);
    expect(s.enemy.statusEffects).toHaveLength(0);

    s.player.statusEffects = [bleed(3)];
    const playerHp0 = s.player.hp;
    s['processStatusEffects'](s.player);
    expect(playerHp0 - s.player.hp).toBe(6);
    s['processStatusEffects'](s.player);
    expect(playerHp0 - s.player.hp).toBe(12);
    s['processStatusEffects'](s.player);
    expect(playerHp0 - s.player.hp).toBe(18);
  });

  it('coastal bleed stays 5 in Fern and Volcanic', () => {
    for (const biome of [FERN, VOLCANIC]) {
      const h = boot(biome, 'velociraptor', DinosaurType.ANKYLOSAURUS);
      const s = h.scene;
      s.enemy.statusEffects = [bleed(3)];
      const hp0 = s.enemy.hp;
      s['processStatusEffects'](s.enemy);
      expect(hp0 - s.enemy.hp, `${biome} enemy tick`).toBe(5);
    }
  });

  it('Tidal Footing gives +5 STA on defend only for semi-aquatic species in coastal', () => {
    for (const [biome, dinosaur, expected] of [
      [COASTAL, DinosaurType.SPINOSAURUS, 15 + TIDAL_FOOTING_STAMINA],
      [COASTAL, DinosaurType.BARYONYX, 15 + TIDAL_FOOTING_STAMINA],
      [COASTAL, DinosaurType.ANKYLOSAURUS, 15],
      [FERN, DinosaurType.SPINOSAURUS, 15],
      [VOLCANIC, DinosaurType.SPINOSAURUS, 15],
    ] as const) {
      const h = boot(biome, 'velociraptor', dinosaur);
      const s = h.scene;
      s.player.stamina = 0;
      s.playerCanAct = true;
      s['playerDefend']();
      expect(s.player.stamina, `${biome} ${dinosaur}`).toBe(expected);
    }
  });

  it('Fern Prairies gives +10% effective attack on turn 1 only', () => {
    const fern = boot(FERN, 'velociraptor', DinosaurType.ANKYLOSAURUS);
    const f = fern.scene;
    f.enemy.hp = 9999;
    f.enemy.maxHp = 9999;
    const base = f.player.attack;
    const hp0 = f.enemy.hp;
    f.playerCanAct = true;
    f['playerAttack']();
    // Roll 1.0 variance: damage is previewDamage(floor(base*1.10), defense).
    const boosted = Math.max(1, Math.floor(Math.floor(base * 1.10) * (100 / (100 + f.enemy.defense))));
    expect(hp0 - f.enemy.hp).toBe(boosted);
    const fernTurn2 = boot(FERN, 'velociraptor', DinosaurType.ANKYLOSAURUS);
    fernTurn2.scene.turn = 2;
    fernTurn2.scene.enemy.hp = 9999;
    fernTurn2.scene.enemy.maxHp = 9999;
    const hp1 = fernTurn2.scene.enemy.hp;
    fernTurn2.scene.playerCanAct = true;
    fernTurn2.scene['playerAttack']();
    const plain = Math.max(1, Math.floor(base * (100 / (100 + fernTurn2.scene.enemy.defense))));
    expect(hp1 - fernTurn2.scene.enemy.hp).toBe(plain);
  });

  it('Volcanic opens with the Sulfur Ash rule in the log and a passive HUD badge', () => {
    const h = boot(VOLCANIC, 'velociraptor');
    const s = h.scene;
    expect(s.combatLog.join('\n')).toContain(SULFUR_ASH_OPENING_LOG);
    const badges = s.getPortraitBinding()().readout.badges.map((b: any) => b.text);
    expect(badges).toContain(SULFUR_ASH_BIOME_BADGE);
    expect(badges).not.toContain(SULFUR_ASH_HUD);
  });

  it('Volcanic warns on turn 3 and strikes on turn 4 after the enemy action', () => {
    const h = boot(VOLCANIC, 'velociraptor', DinosaurType.ANKYLOSAURUS);
    const s = h.scene;
    s.enemy.hp = 9999;
    s.enemy.maxHp = 9999;
    s.enemy.attack = 1;
    // Natural progression: turn 1 -> 2 -> 3 (warning) -> 4 (strike).
    s['enemyTurn']();
    h.flushDelayed();
    expect(s.turn).toBe(2);
    expect(intentLabel(h)).not.toContain('SULFUR ASH');
    s['enemyTurn']();
    h.flushDelayed();
    expect(s.turn).toBe(3);
    expect(intentLabel(h)).toContain(SULFUR_ASH_HUD);
    expect(s.combatLog.some((line: string) => line.includes('Sulfur Ash gathers'))).toBe(true);
    const badges = s.getPortraitBinding()().readout.badges.map((b: any) => b.text);
    expect(badges).toContain(SULFUR_ASH_HUD);
    // Turn 4 (unbraced, DEF < 8): ash hits for 4 after the enemy hit.
    s.player.defense = 5;
    const hpBefore = s.player.hp;
    s['enemyTurn']();
    h.flushDelayed();
    expect(s.turn).toBe(4);
    expect(hpBefore - s.player.hp).toBe(s.enemy.attack + SULFUR_ASH_BARE_DAMAGE);
    expect(s.combatLog.some((line: string) => line.includes('Sulfur Ash eruption scorches'))).toBe(true);
    expect(intentLabel(h)).not.toContain('SULFUR ASH');
  });

  it('Volcanic braces the eruption to 0 and weathers it for 2 at DEF 8+', () => {
    const braced = boot(VOLCANIC, 'velociraptor', DinosaurType.ANKYLOSAURUS);
    braced.scene.enemy.hp = 9999;
    braced.scene.enemy.maxHp = 9999;
    braced.scene.enemy.attack = 1;
    braced.scene.turn = 3;
    braced.scene.playerDefending = true;
    const b0 = braced.scene.player.hp;
    braced.scene['enemyTurn']();
    braced.flushDelayed();
    expect(b0 - braced.scene.player.hp).toBeLessThanOrEqual(1);
    // Without this line the test would also pass if no eruption came at all.
    expect(logged(braced, SULFUR_ASH_GUARD_LOG)).toBe(true);
    expect(braced.scene.playerDefending).toBe(false);

    const tough = boot(VOLCANIC, 'velociraptor', DinosaurType.ANKYLOSAURUS);
    tough.scene.enemy.hp = 9999;
    tough.scene.enemy.maxHp = 9999;
    tough.scene.enemy.attack = 1;
    tough.scene.turn = 3;
    tough.scene.player.defense = SULFUR_ASH_TOUGH_DEFENSE;
    const t0 = tough.scene.player.hp;
    tough.scene['enemyTurn']();
    tough.flushDelayed();
    expect(t0 - tough.scene.player.hp).toBe(1 + SULFUR_ASH_TOUGH_DAMAGE);
  });

  it('Volcanic still resolves the eruption on a stunned enemy and refreshes the telegraph', () => {
    const h = boot(VOLCANIC, 'velociraptor', DinosaurType.ANKYLOSAURUS);
    const s = h.scene;
    s.enemy.hp = 9999;
    s.enemy.maxHp = 9999;
    s.enemy.attack = 5;
    s.enemy.statusEffects = [stunned(2)];
    s.player.defense = SULFUR_ASH_TOUGH_DEFENSE - 1;
    s.turn = 3;
    const hp0 = s.player.hp;
    s['enemyTurn']();
    h.flushDelayed();
    expect(s.turn).toBe(4);
    // Enemy skipped its action, but the eruption still hit (no brace, low DEF).
    expect(hp0 - s.player.hp).toBe(SULFUR_ASH_BARE_DAMAGE);
    // The strike is over, so the label no longer warns about it.
    expect(intentLabel(h)).not.toContain('SULFUR ASH');
  });

  it('Volcanic shows the warning after a stunned turn that lands on turn 3', () => {
    const h = boot(VOLCANIC, 'velociraptor', DinosaurType.ANKYLOSAURUS);
    const s = h.scene;
    s.enemy.hp = 9999;
    s.enemy.maxHp = 9999;
    s.enemy.attack = 5;
    s.enemy.statusEffects = [stunned(2)];
    s.turn = 2;
    s['enemyTurn']();
    h.flushDelayed();
    expect(s.turn).toBe(3);
    expect(intentLabel(h)).toContain(SULFUR_ASH_HUD);
  });

  it('Volcanic victory payout is 1.25 times the same win elsewhere', () => {
    const payout = (biome: BiomeType): number => {
      const s = boot(biome, 'velociraptor').scene;
      s.enemy.hp = 0;
      s['victory']();
      return GameStateManager.getInstance().getCurrentRun()?.fossilsCollected ?? 0;
    };
    const elsewhere = payout(FERN);
    expect(elsewhere).toBeGreaterThan(0);
    expect(payout(VOLCANIC)).toBe(Math.round(elsewhere * 1.25));
  });
});
