/**
 * Pure combat rules. No Phaser imports: the scene renders these results, and
 * headless tests / the future simulator can replay the exact same combat.
 */
import type { SeededRandom } from '../utils/SeededRandom';

export type EnemyIntent = 'attack' | 'heavy' | 'defend' | 'rest' | 'apex';

export interface IntentState {
  hp: number;
  maxHp: number;
  previousIntent?: EnemyIntent | null;
}

/** Minimal RNG seam so rolls can be injected and replayed from a run seed. */
export type CombatRng = Pick<SeededRandom, 'next' | 'nextFloat' | 'weightedPick'>;

export const DEFEND_MULTIPLIER = 1.5;
/** Player bracing cuts incoming damage by half after normal defense mitigation. */
export const DEFEND_DAMAGE_MULTIPLIER = 0.5;
export const ABILITY_MULTIPLIER = 1.5;
export const ABILITY_DEFENSE_IGNORE = 0.5;
export const HEAVY_MULTIPLIER = 2.0;
export const REST_HEAL_FRACTION = 0.1;
export const LOW_HP_FRACTION = 0.3;
export const DAMAGE_VARIANCE_MIN = 0.9;
export const DAMAGE_VARIANCE_MAX = 1.1;

/** Damage after defense, without the random variance (also used for previews). */
export function previewDamage(baseDamage: number, defense: number): number {
  return Math.max(1, Math.floor(baseDamage * (100 / (100 + defense))));
}

/** The single rolled damage formula used by every attack in combat. */
export function rollDamage(
  rng: CombatRng,
  baseDamage: number,
  defense: number,
  defending = false
): number {
  const roll = rng.nextFloat(DAMAGE_VARIANCE_MIN, DAMAGE_VARIANCE_MAX);
  const rolled = Math.max(1, Math.floor(baseDamage * (100 / (100 + defense)) * roll));
  return defending ? defendedDamage(rolled) : rolled;
}

/** Bracing halves incoming damage; integer damage still floors at 1. */
export function defendedDamage(damage: number): number {
  return Math.max(1, Math.floor(damage * DEFEND_DAMAGE_MULTIPLIER));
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

/** Enemy defense while bracing, unless a signature ability ignores its guard. */
export function guardedEnemyDefense(
  defense: number,
  enemyDefending: boolean,
  ignoreEnemyGuard = false
): number {
  return enemyDefending && !ignoreEnemyGuard ? defendedDefense(defense) : defense;
}

/** Defense after a signature ability's ignore ratio and any enemy guard. */
export function effectiveDefense(
  defense: number,
  enemyDefending: boolean,
  ignoreRatio = 0.5,
  ignoreEnemyGuard = false
): number {
  return Math.max(0, Math.floor(guardedEnemyDefense(defense, enemyDefending, ignoreEnemyGuard) * (1 - ignoreRatio)));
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

/** Optional species-specific apex signature data for a boss telegraph. */
export interface ApexOptions {
  apexMultiplier?: number;
  apexTag?: string;
}

export const APEX_DEFAULT_MULTIPLIER = 2.2;

/** Expected (unrolled) damage of an intent, used for the telegraph label. */
export function previewIntentDamage(
  intent: EnemyIntent,
  attack: number,
  defense: number,
  playerDefending = false,
  apexOptions?: ApexOptions
): number {
  if (intent === 'defend' || intent === 'rest') return 0;
  const multiplier =
    intent === 'heavy'
      ? HEAVY_MULTIPLIER
      : intent === 'apex'
        ? apexOptions?.apexMultiplier ?? APEX_DEFAULT_MULTIPLIER
        : 1;
  const baseDamage = attack * multiplier;
  const damage = previewDamage(baseDamage, defense);
  return playerDefending ? defendedDamage(damage) : damage;
}

/** Exact text drawn into `enemyIntentText` above the enemy. */
export function formatIntentLabel(
  intent: EnemyIntent,
  attack: number,
  defense: number,
  playerDefending = false,
  apexOptions?: ApexOptions
): string {
  if (intent === 'defend' || intent === 'rest') return `INTENT: ${intent.toUpperCase()}`;
  const damage = previewIntentDamage(intent, attack, defense, playerDefending, apexOptions);
  const raw = `INTENT: ${intent.toUpperCase()} · ${apexOptions?.apexTag ?? ''} ~${damage}`;
  if (intent === 'apex' && apexOptions?.apexTag && raw.length > 32) {
    // Keep the full species tag inside the 32-char intent HUD budget.
    return `INTENT: ${intent.toUpperCase()}·${apexOptions.apexTag} ~${damage}`;
  }
  const tag = intent === 'apex' && apexOptions?.apexTag ? ` · ${apexOptions.apexTag}` : '';
  return `INTENT: ${intent.toUpperCase()}${tag} ~${damage}`;
}

/** HP after a `rest` intent: 10% of max HP, never above max. */
export function restHeal(hp: number, maxHp: number): number {
  return Math.min(maxHp, hp + Math.max(1, Math.floor(maxHp * REST_HEAL_FRACTION)));
}

/**
 * Player action economy and status ticks. These values used to be literals in
 * CombatScene; they live here so the headless balance sim replays the real
 * combat rules instead of copying formulas out of a Phaser scene.
 */
export const ATTACK_STAMINA_COST = 10;
export const DEFEND_STAMINA_RECOVERY = 15;
export const ABILITY_STAMINA_COST = 30;
export const ABILITY_COOLDOWN_TURNS = 3;
export const ABILITY_BLEED_CHANCE = 0.5;
export const STATUS_DURATION = 3;
export const STUN_DURATION = 2;

export type CombatStatusType = 'bleeding' | 'poisoned' | 'stunned' | 'weakened' | 'exposed';
export const STATUS_TICK_DAMAGE: Record<CombatStatusType, number> = {
  bleeding: 5,
  poisoned: 3,
  stunned: 0,
  weakened: 0,
  exposed: 0,
};

export interface CombatStatus {
  type: CombatStatusType;
  remainingDuration: number;
  tickDamage: number;
}

/** Structural seam shared with the scene's richer StatusEffect objects. */
export interface TimedStatus {
  type?: string;
  remainingDuration: number;
  tickDamage?: number;
}

/** Add or extend a status (immutable) with the run's shared duration/tick data. */
export function withStatus(
  statuses: readonly CombatStatus[],
  type: CombatStatusType,
  duration = STATUS_DURATION
): CombatStatus[] {
  const existing = statuses.find((status) => status.type === type);
  if (existing) {
    return statuses.map((status) =>
      status.type === type
        ? { ...status, remainingDuration: Math.max(status.remainingDuration, duration) }
        : status
    );
  }
  return [...statuses, { type, remainingDuration: duration, tickDamage: STATUS_TICK_DAMAGE[type] }];
}

export interface StatusTick<T extends TimedStatus> {
  hp: number;
  statuses: T[];
  /** True when a stun survives this tick and should skip the next action. */
  stunned: boolean;
}

/** One end-of-turn status tick: damage over time, durations, stun check. */
export function tickStatuses<T extends TimedStatus>(statuses: readonly T[], hp: number): StatusTick<T> {
  let nextHp = hp;
  const remaining: T[] = [];
  for (const status of statuses) {
    if (status.tickDamage) nextHp = Math.max(0, nextHp - status.tickDamage);
    if (status.remainingDuration > 1) {
      remaining.push({ ...status, remainingDuration: status.remainingDuration - 1 });
    }
  }
  return { hp: nextHp, statuses: remaining, stunned: remaining.some((s) => s.type === 'stunned') };
}