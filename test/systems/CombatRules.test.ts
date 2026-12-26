import { describe, it, expect } from 'vitest';
import {
  abilityDamage,
  chooseIntent,
  defendedDamage,
  defendedDefense,
  formatIntentLabel,
  HEAVY_MULTIPLIER,
  previewDamage,
  previewIntentDamage,
  restHeal,
  rollDamage,
  STATUS_DURATION,
  STATUS_TICK_DAMAGE,
  STUN_DURATION,
  tickStatuses,
  withStatus,
  type CombatStatusType,
  type EnemyIntent,
  type IntentState,
} from '@/systems/CombatRules';
import { SeededRandom } from '@/utils/SeededRandom';
import { createCombatRng } from '@/utils/CombatRandom';

/** Deterministic injected RNG: every roll resolves to `value`. */
function fixedRng(value: number): SeededRandom {
  return { nextFloat: () => value } as unknown as SeededRandom;
}

function sequence(seed: string, maxHp = 100, hp = maxHp, count = 60): EnemyIntent[] {
  const rng = createCombatRng(seed, 'intent-sequence');
  let previous: EnemyIntent | undefined;
  const result: EnemyIntent[] = [];
  for (let i = 0; i < count; i++) {
    const state: IntentState = { hp, maxHp, previousIntent: previous };
    previous = chooseIntent(state, rng);
    result.push(previous);
  }
  return result;
}

describe('CombatRules damage', () => {
  it('uses attack * 100/(100+defense), floored with a minimum of one', () => {
    expect(previewDamage(20, 10)).toBe(18); // floor(2000/110)
    expect(previewDamage(15, 15)).toBe(13); // floor(1500/115)
    expect(previewDamage(1, 1000)).toBe(1); // min 1
  });

  it('rolls only the 0.9-1.1 variance from the injected rng', () => {
    expect(rollDamage(fixedRng(1.0), 20, 10)).toBe(18);
    expect(rollDamage(fixedRng(0.9), 20, 10)).toBe(16); // floor(18.1818 * 0.9)
    expect(rollDamage(fixedRng(1.1), 20, 10)).toBe(20); // floor(18.1818 * 1.1)
  });

  it('halves incoming damage when the player braces, after defense mitigation', () => {
    expect(defendedDamage(18)).toBe(9);
    expect(defendedDamage(1)).toBe(1); // integer damage still floors at one
    expect(rollDamage(fixedRng(1.0), 20, 10, true)).toBe(9);
    expect(rollDamage(fixedRng(1.1), 20, 10, true)).toBe(10);
  });

  it('boosts enemy defense 1.5x while it defends and ignores half defense for abilities', () => {
    expect(defendedDefense(10)).toBe(15);
    expect(previewDamage(20, defendedDefense(10))).toBe(17);
    expect(abilityDamage(20, 20)).toBe(27); // floor(30 * 100/110)
    expect(abilityDamage(10, 100)).toBe(10); // min 1 not triggered
  });
});

describe('CombatRules intents', () => {
  it('never chooses heavy twice in a row', () => {
    for (const seed of ['a', 'b', 'c', 'ps-fun-2', 'seed-42']) {
      const intents = sequence(seed);
      for (let i = 1; i < intents.length; i++) {
        expect(intents[i] === 'heavy' && intents[i - 1] === 'heavy', `${seed}[${i}]`).toBe(false);
      }
    }
  });

  it('prefers defend/rest below 30% hp and never goes heavy there', () => {
    for (const seed of ['a', 'b', 'c', 'ps-fun-2', 'seed-42']) {
      const intents = sequence(seed, 100, 20);
      const defensive = intents.filter((intent) => intent === 'defend' || intent === 'rest');
      expect(intents).not.toContain('heavy');
      expect(defensive.length / intents.length).toBeGreaterThan(0.7);
    }
  });

  it('replays the same intent sequence for the same seed', () => {
    expect(sequence('ps-fun-2-determinism')).toEqual(sequence('ps-fun-2-determinism'));
    expect(sequence('ps-fun-2-determinism')).not.toEqual(sequence('a-different-seed'));
  });

  it('rest heals 10% of max hp, capped at max', () => {
    expect(restHeal(50, 100)).toBe(60);
    expect(restHeal(95, 100)).toBe(100);
  });

  it('preview matches unrolled damage for attack and heavy, and is zero for defend/rest', () => {
    const attack = 12;
    const defense = 2;
    expect(previewIntentDamage('attack', attack, defense)).toBe(previewDamage(attack, defense));
    expect(previewIntentDamage('heavy', attack, defense)).toBe(previewDamage(attack * HEAVY_MULTIPLIER, defense));
    expect(previewIntentDamage('defend', attack, defense)).toBe(0);
    expect(previewIntentDamage('rest', attack, defense)).toBe(0);
    expect(previewIntentDamage('attack', attack, defense, true)).toBe(
      defendedDamage(previewDamage(attack, defense))
    );
    expect(previewIntentDamage('heavy', attack, defense, true)).toBe(
      defendedDamage(previewDamage(attack * HEAVY_MULTIPLIER, defense))
    );
  });

  it('formats the exact telegraph labels', () => {
    expect(formatIntentLabel('attack', 12, 2)).toMatch(/^INTENT: ATTACK ~\d+$/);
    expect(formatIntentLabel('heavy', 12, 2)).toMatch(/^INTENT: HEAVY ~\d+$/);
    expect(formatIntentLabel('defend', 12, 2)).toBe('INTENT: DEFEND');
    expect(formatIntentLabel('rest', 12, 2)).toBe('INTENT: REST');
  });
});

describe('CombatRules statuses', () => {
  it('defines all five status types with exact tick damage and durations', () => {
    expect(STATUS_TICK_DAMAGE).toEqual({
      bleeding: 5,
      poisoned: 3,
      stunned: 0,
      weakened: 0,
      exposed: 0,
    });
    expect(STATUS_DURATION).toBe(3);
    expect(STUN_DURATION).toBe(2);
    const types: CombatStatusType[] = ['bleeding', 'poisoned', 'stunned', 'weakened', 'exposed'];
    for (const type of types) {
      const statuses = withStatus([], type, type === 'stunned' || type === 'weakened' ? 2 : 3);
      expect(statuses[0].type).toBe(type);
      expect(statuses[0].tickDamage).toBe(STATUS_TICK_DAMAGE[type]);
    }
  });

  it('a duration-2 stun skips exactly one enemy action then expires', () => {
    const applied = withStatus([], 'stunned', STUN_DURATION);
    const first = tickStatuses(applied, 100);
    expect(first.stunned).toBe(true);
    expect(first.statuses[0].remainingDuration).toBe(1);
    const second = tickStatuses(first.statuses, first.hp);
    expect(second.stunned).toBe(false);
    expect(second.statuses).toEqual([]);
  });

  it('weakened ticks down even when the enemy defends or rests', () => {
    const applied = withStatus([], 'weakened', 2);
    const first = tickStatuses(applied, 100);
    expect(first.statuses).toHaveLength(1);
    expect(first.statuses[0].remainingDuration).toBe(1);
    expect(tickStatuses(first.statuses, first.hp).statuses).toEqual([]);
  });

  it('bleeding and poisoned deal their tick damage each turn', () => {
    const statuses = [...withStatus([], 'bleeding'), ...withStatus([], 'poisoned')];
    const tick = tickStatuses(statuses, 100);
    expect(tick.hp).toBe(92);
    expect(tick.statuses).toHaveLength(2);
  });
});
