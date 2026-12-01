import { describe, it, expect } from 'vitest';
import { OFFERABLE_TRAIT_IDS } from '@/systems/TraitOffers';
import {
  passiveStatBonuses,
  resolveAttackValue,
  resolveOnAttack,
  resolveOnHit,
  resolveOnKillHeal,
  resolveTurnStartHeal
} from '@/systems/TraitEffects';
import { getRunMaxStats } from '@/utils/RunStats';
import { NodeType } from '@/types/Encounter.types';
import { SeededRandom } from '@/utils/SeededRandom';

const hit = { chance: () => true };
const miss = { chance: () => false };
const atk = (over = {}) => ({
  baseAttack: 20,
  turn: 2,
  hp: 100,
  maxHp: 100,
  nodeType: NodeType.COMBAT,
  ...over
});

describe('passive stat traits', () => {
  it('thick_hide +5 defense', () => expect(passiveStatBonuses(['thick_hide']).defense).toBe(5));
  it('sharp_claws +5 attack', () => expect(passiveStatBonuses(['sharp_claws']).attack).toBe(5));
  it('swift_reflexes +5 speed', () => expect(passiveStatBonuses(['swift_reflexes']).speed).toBe(5));
  it('vitality raises run max HP by 20', () => {
    const base = { dinosaur: 'deinonychus' as const, traits: [] as string[], maxHpBonus: 0, maxStaminaBonus: 0 };
    expect(getRunMaxStats({ ...base, traits: ['vitality'] }).maxHp - getRunMaxStats(base).maxHp).toBe(20);
  });
  it('endurance raises run max stamina by 20', () => {
    const base = { dinosaur: 'deinonychus' as const, traits: [] as string[], maxHpBonus: 0, maxStaminaBonus: 0 };
    expect(getRunMaxStats({ ...base, traits: ['endurance'] }).maxStamina - getRunMaxStats(base).maxStamina).toBe(20);
  });
  it('conditional passives never leak into flat bonuses', () => {
    expect(passiveStatBonuses(['adrenaline', 'apex_predator']).attack).toBe(0);
  });
});

describe('conditional attack traits', () => {
  it('ambush_predator: +10 attack on turn 1 only', () => {
    expect(resolveAttackValue(['ambush_predator'], atk({ turn: 1 })).attack).toBe(30);
    expect(resolveAttackValue(['ambush_predator'], atk({ turn: 2 })).attack).toBe(20);
  });
  it('adrenaline: +10 attack below 30% HP only', () => {
    expect(resolveAttackValue(['adrenaline'], atk({ hp: 29 })).attack).toBe(30);
    expect(resolveAttackValue(['adrenaline'], atk({ hp: 30 })).attack).toBe(20);
  });
  it('apex_predator: x1.2 attack vs elite and boss only', () => {
    expect(resolveAttackValue(['apex_predator'], atk({ nodeType: NodeType.ELITE })).attack).toBe(24);
    expect(resolveAttackValue(['apex_predator'], atk({ nodeType: NodeType.BOSS })).attack).toBe(24);
    expect(resolveAttackValue(['apex_predator'], atk()).attack).toBe(20);
  });
  it('reports which traits were active', () => {
    expect(resolveAttackValue(['ambush_predator'], atk({ turn: 1 })).active).toEqual(['Ambush Predator']);
  });
});

describe('on-attack traits', () => {
  it('vampiric_bite heals 20% of damage dealt', () => {
    expect(resolveOnAttack(['vampiric_bite'], 30, miss).heal).toBe(6);
  });
  it('serrated_teeth applies bleeding when the roll succeeds', () => {
    const r = resolveOnAttack(['serrated_teeth'], 10, hit);
    expect(r.statuses.map((s) => s.type)).toEqual(['bleeding']);
    expect(resolveOnAttack(['serrated_teeth'], 10, miss).statuses).toEqual([]);
  });
  it('stunning_roar applies stunned when the roll succeeds', () => {
    expect(resolveOnAttack(['stunning_roar'], 10, hit).statuses.map((s) => s.type)).toEqual(['stunned']);
    expect(resolveOnAttack(['stunning_roar'], 10, miss).statuses).toEqual([]);
  });
  it('uses the supplied rng deterministically', () => {
    const a = resolveOnAttack(['serrated_teeth'], 10, new SeededRandom('proc'));
    const b = resolveOnAttack(['serrated_teeth'], 10, new SeededRandom('proc'));
    expect(a).toEqual(b);
  });
});

describe('on-hit traits', () => {
  it('thorned_skin reflects 5 damage to the attacker', () => {
    expect(resolveOnHit(['thorned_skin'], 20)).toMatchObject({ reflected: 5, damageTaken: 20 });
  });
  it('iron_scales reduces incoming damage by 3, never below 1', () => {
    expect(resolveOnHit(['iron_scales'], 20).damageTaken).toBe(17);
    expect(resolveOnHit(['iron_scales'], 2).damageTaken).toBe(1);
  });
  it('without traits nothing changes', () => {
    expect(resolveOnHit([], 20)).toEqual({ damageTaken: 20, reflected: 0, reduced: 0 });
  });
});

describe('turn-start and on-kill traits', () => {
  it('regeneration heals 5 HP, capped at max', () => {
    expect(resolveTurnStartHeal(['regeneration'], 50, 100)).toBe(5);
    expect(resolveTurnStartHeal(['regeneration'], 98, 100)).toBe(2);
  });
  it('scavenger heals 20 HP on kill, capped at max', () => {
    expect(resolveOnKillHeal(['scavenger'], 50, 100)).toBe(20);
    expect(resolveOnKillHeal(['scavenger'], 90, 100)).toBe(10);
  });
});

describe('coverage', () => {
  it('every offerable trait is exercised above', () => {
    const tested = [
      'thick_hide', 'sharp_claws', 'endurance', 'vitality', 'swift_reflexes', 'ambush_predator',
      'regeneration', 'vampiric_bite', 'thorned_skin', 'stunning_roar', 'serrated_teeth',
      'scavenger', 'adrenaline', 'iron_scales', 'apex_predator'
    ];
    expect([...OFFERABLE_TRAIT_IDS].sort()).toEqual(tested.sort());
  });
});
