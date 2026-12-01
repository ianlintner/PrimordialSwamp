/**
 * Pure combat rules. No Phaser imports: the scene renders these results, and
 * headless tests / the future simulator can replay the exact same combat.
 */
import type { SeededRandom } from '../utils/SeededRandom';

export type EnemyIntent = 'attack' | 'heavy' | 'defend' | 'rest';

export interface IntentState {
  hp: number;
  maxHp: number;
  previousIntent?: EnemyIntent | null;
}

/** Minimal RNG seam so rolls can be injected and replayed from a run seed. */
export type CombatRng = Pick<SeededRandom, 'next' | 'nextFloat' | 'weightedPick'>;

export const DEFEND_MULTIPLIER = 1.5;
export const ABILITY_MULTIPLIER = 1.5;
export const ABILITY_DEFENSE_IGNORE = 0.5;
export const HEAVY_MULTIPLIER = 1.6;
export const REST_HEAL_FRACTION = 0.1;
export const LOW_HP_FRACTION = 0.3;
export const DAMAGE_VARIANCE_MIN = 0.9;
export const DAMAGE_VARIANCE_MAX = 1.1;

/** Damage after defense, without the random variance (also used for previews). */
export function previewDamage(baseDamage: number, defense: number): number {
  return Math.max(1, Math.floor(baseDamage * (100 / (100 + defense))));
}

/** The single rolled damage formula used by every attack in combat. */
export function rollDamage(rng: CombatRng, baseDamage: number, defense: number): number {
  const roll = rng.nextFloat(DAMAGE_VARIANCE_MIN, DAMAGE_VARIANCE_MAX);
  return Math.max(1, Math.floor(baseDamage * (100 / (100 + defense)) * roll));
}

/** Enemy defense while its `defend` intent is active. */
export function defendedDefense(defense: number): number {
  return defense * DEFEND_MULTIPLIER;
}

/** Effective defense against an ability, which ignores half of it. */
export function abilityDefense(defense: number): number {
  return defense * (1 - ABILITY_DEFENSE_IGNORE);
}

/** Abilities hit for 1.5x attack through half defense (unrolled, as before). */
export function abilityDamage(attack: number, defense: number): number {
  return previewDamage(attack * ABILITY_MULTIPLIER, abilityDefense(defense));
}

/**
 * Pick the enemy's next telegraphed action. Both stances consume exactly one
 * rng draw, so a seed determines the whole sequence.
 *
 * - Below 30% HP the enemy turtles or recovers (defend/rest heavily favoured,
 *   never heavy) so a wounded enemy is readable and survivable.
 * - Otherwise attack > heavy > defend by weight, with heavy excluded directly
 *   after a heavy so it can never repeat back-to-back.
 * - `rest` is a recovery-only move: it is not chosen at healthy HP.
 */
export function chooseIntent(state: IntentState, rng: CombatRng): EnemyIntent {
  const lowHp = state.maxHp > 0 && state.hp < state.maxHp * LOW_HP_FRACTION;
  if (lowHp) {
    return rng.weightedPick(['defend', 'rest', 'attack'], [4, 4, 1]);
  }
  if (state.previousIntent === 'heavy') {
    return rng.weightedPick(['attack', 'defend'], [5, 2]);
  }
  return rng.weightedPick(['attack', 'heavy', 'defend'], [5, 3, 2]);
}

/** Expected (unrolled) damage of an intent, used for the telegraph label. */
export function previewIntentDamage(
  intent: EnemyIntent,
  attack: number,
  defense: number,
  playerDefending = false
): number {
  if (intent === 'defend' || intent === 'rest') return 0;
  const effectiveDefense = playerDefending ? defendedDefense(defense) : defense;
  const baseDamage = intent === 'heavy' ? attack * HEAVY_MULTIPLIER : attack;
  return previewDamage(baseDamage, effectiveDefense);
}

/** Exact text drawn into `enemyIntentText` above the enemy. */
export function formatIntentLabel(
  intent: EnemyIntent,
  attack: number,
  defense: number,
  playerDefending = false
): string {
  if (intent === 'defend' || intent === 'rest') return `INTENT: ${intent.toUpperCase()}`;
  const damage = previewIntentDamage(intent, attack, defense, playerDefending);
  return `INTENT: ${intent.toUpperCase()} ~${damage}`;
}

/** HP after a `rest` intent: 10% of max HP, never above max. */
export function restHeal(hp: number, maxHp: number): number {
  return Math.min(maxHp, hp + Math.max(1, Math.floor(maxHp * REST_HEAL_FRACTION)));
}
