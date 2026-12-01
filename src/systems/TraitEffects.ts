/**
 * Pure trait-effect resolution. No Phaser imports: CombatScene feeds in the
 * current combat facts and applies the returned numbers/events, so every
 * offerable trait can be proven by a headless unit test.
 *
 * All random chances draw from the injected combat rng (one draw per chance
 * effect, hit or miss) so a run seed replays the same fight.
 */
import traitsData from '../data/traits.json';
import type { SeededRandom } from '../utils/SeededRandom';
import { NodeType } from '../types/Encounter.types';
import { Trait, TraitEffect, TraitType } from '../types/Trait.types';

export type TraitRng = Pick<SeededRandom, 'chance'>;

/** Duration (in turns) of statuses applied by trait procs. */
export const TRAIT_STATUS_DURATION = 3;
export const LOW_HP_TRAIT_FRACTION = 0.3;

const TRAITS = traitsData as unknown as Trait[];

export function getTrait(id: string): Trait | undefined {
  return TRAITS.find((t) => t.id === id);
}

function traitsOfType(traitIds: readonly string[], type: TraitType): Trait[] {
  const result: Trait[] = [];
  for (const id of traitIds) {
    const trait = getTrait(id);
    if (trait && trait.type === type) result.push(trait);
  }
  return result;
}

export interface PassiveBonuses {
  attack: number;
  defense: number;
  speed: number;
  maxHp: number;
  maxStamina: number;
}

/**
 * Unconditional flat stat bonuses from passive traits. Conditional passives
 * (adrenaline, apex_predator) are resolved per attack by `resolveAttackValue`.
 */
export function passiveStatBonuses(traitIds: readonly string[]): PassiveBonuses {
  const bonuses: PassiveBonuses = { attack: 0, defense: 0, speed: 0, maxHp: 0, maxStamina: 0 };
  for (const trait of traitsOfType(traitIds, TraitType.PASSIVE_STAT)) {
    for (const effect of trait.effects) {
      if (effect.condition || typeof effect.value !== 'number' || !effect.stat) continue;
      if (effect.stat in bonuses) bonuses[effect.stat as keyof PassiveBonuses] += effect.value;
    }
  }
  return bonuses;
}

export interface AttackContext {
  baseAttack: number;
  /** 1-based combat turn. */
  turn: number;
  hp: number;
  maxHp: number;
  nodeType: NodeType;
}

export interface AttackValue {
  attack: number;
  /** Names of the traits that changed the attack, for the combat log. */
  active: string[];
}

/** Attack after conditional traits: first-turn, low-HP and elite/boss bonuses. */
export function resolveAttackValue(traitIds: readonly string[], ctx: AttackContext): AttackValue {
  let attack = ctx.baseAttack;
  let multiplier = 1;
  const active: string[] = [];

  for (const id of traitIds) {
    const trait = getTrait(id);
    if (!trait) continue;
    for (const effect of trait.effects) {
      if (effect.stat !== 'attack') continue;
      let applies = false;
      if (effect.condition === 'first_turn') applies = ctx.turn === 1;
      else if (effect.condition === 'low_hp') applies = ctx.hp < ctx.maxHp * LOW_HP_TRAIT_FRACTION;
      else if (effect.condition === 'elite_or_boss') {
        applies = ctx.nodeType === NodeType.ELITE || ctx.nodeType === NodeType.BOSS;
      }
      if (!applies) continue;
      if (typeof effect.value === 'number') attack += effect.value;
      if (typeof effect.multiplier === 'number') multiplier *= effect.multiplier;
      active.push(trait.name);
    }
  }

  return { attack: Math.floor(attack * multiplier), active };
}

export interface StatusProc {
  type: string;
  duration: number;
  trait: string;
}

export interface OnAttackResult {
  /** HP the attacker recovers. */
  heal: number;
  /** Statuses to apply to the target. */
  statuses: StatusProc[];
}

/** ON_ATTACK traits after a damaging hit: lifesteal and status procs. */
export function resolveOnAttack(
  traitIds: readonly string[],
  damageDealt: number,
  rng: TraitRng
): OnAttackResult {
  const result: OnAttackResult = { heal: 0, statuses: [] };
  for (const trait of traitsOfType(traitIds, TraitType.ON_ATTACK)) {
    for (const effect of trait.effects) {
      if (effect.stat === 'hp' && typeof effect.multiplier === 'number') {
        result.heal += Math.floor(damageDealt * effect.multiplier);
      }
      if (effect.statusEffect && typeof effect.chance === 'number') {
        if (rng.chance(effect.chance)) {
          result.statuses.push({
            type: effect.statusEffect,
            duration: TRAIT_STATUS_DURATION,
            trait: trait.name
          });
        }
      }
    }
  }
  return result;
}

export interface OnHitResult {
  /** Damage the defender actually takes after reductions (never below 1). */
  damageTaken: number;
  /** Damage reflected back onto the attacker. */
  reflected: number;
  reduced: number;
}

/** ON_HIT traits when the defender is damaged by `incomingDamage`. */
export function resolveOnHit(traitIds: readonly string[], incomingDamage: number): OnHitResult {
  let reduced = 0;
  let reflected = 0;
  for (const trait of traitsOfType(traitIds, TraitType.ON_HIT)) {
    for (const effect of trait.effects) {
      reduced += damageReduction(effect);
      reflected += reflectDamage(effect);
    }
  }
  const damageTaken = Math.max(1, incomingDamage - reduced);
  return { damageTaken, reflected, reduced: incomingDamage - damageTaken };
}

function damageReduction(effect: TraitEffect): number {
  return effect.condition === 'reduce_damage' && typeof effect.value === 'number' ? effect.value : 0;
}

function reflectDamage(effect: TraitEffect): number {
  return effect.condition === 'attacker' && typeof effect.value === 'number' && effect.value < 0
    ? Math.abs(effect.value)
    : 0;
}

/** HP healed by TURN_START traits (regeneration), capped by missing HP. */
export function resolveTurnStartHeal(traitIds: readonly string[], hp: number, maxHp: number): number {
  let heal = 0;
  for (const trait of traitsOfType(traitIds, TraitType.TURN_START)) {
    for (const effect of trait.effects) {
      if (effect.stat === 'hp' && typeof effect.value === 'number' && effect.value > 0) heal += effect.value;
    }
  }
  return Math.max(0, Math.min(heal, maxHp - hp));
}

/** HP healed by ON_KILL traits (scavenger), capped by missing HP. */
export function resolveOnKillHeal(traitIds: readonly string[], hp: number, maxHp: number): number {
  let heal = 0;
  for (const trait of traitsOfType(traitIds, TraitType.ON_KILL)) {
    for (const effect of trait.effects) {
      if (effect.stat === 'hp' && typeof effect.value === 'number' && effect.value > 0) heal += effect.value;
    }
  }
  return Math.max(0, Math.min(heal, maxHp - hp));
}
