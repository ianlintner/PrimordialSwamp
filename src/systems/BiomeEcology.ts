/**
 * Pure, deterministic biome ecology rules.
 *
 * This module holds the single source of truth shared by the Phaser combat
 * scene and the offline balance simulator. It has no dependency on game
 * data files, Phaser, or global state: every rule is a function of its
 * arguments so both call sites behave identically.
 */
import { BiomeType } from '../types/Encounter.types';

/** Base damage of one bleeding tick (CombatRules.STATUS_TICK_DAMAGE). */
export const BASE_STATUS_TICK_DAMAGE = 5;

/** Coastal Wetlands: +5 STA when defending as a semi-aquatic species. */
export const TIDAL_FOOTING_STAMINA = 5;
export const SEMI_AQUATIC_LOCOMOTION = 'semi_aquatic';

/** Fern Prairies: turn-one attack bonus. */
export const OPEN_SAVANNA_TURN = 1;
export const OPEN_SAVANNA_MULTIPLIER = 1.10;

/** Volcanic Highlands: Sulfur Ash cadence and damage. */
export const SULFUR_ASH_WARNING_MODULUS = 4;
export const SULFUR_ASH_WARNING_REMAINDER = 3;
export const SULFUR_ASH_STRIKE_REMAINDER = 0;
export const SULFUR_ASH_DEFENDED_DAMAGE = 0;
export const SULFUR_ASH_TOUGH_DAMAGE = 2;
export const SULFUR_ASH_BARE_DAMAGE = 4;
export const SULFUR_ASH_TOUGH_DEFENSE = 8;
export const SULFUR_ASH_FOSSIL_MULTIPLIER = 1.25;

export const SULFUR_ASH_WARNING = 'Sulfur Ash gathers on the horizon — brace for the next eruption!';
export const SULFUR_ASH_HIT_LOG = 'Sulfur Ash eruption scorches you for {damage} damage!';
export const SULFUR_ASH_GUARD_LOG = 'You weather the Sulfur Ash eruption.';
export const SULFUR_ASH_HUD = 'SULFUR ASH · eruption imminent';
/** Passive Volcanic HUD badge: the hazard is named from turn 1. */
export const SULFUR_ASH_BIOME_BADGE = 'SULFUR ASH · every 4th turn';

/** Names of the two semi-aquatic species in dinosaurs.json. */
export const SEMI_AQUATIC_SPECIES = new Set(['spinosaurus', 'baryonyx']);

export interface EcologyContext {
  biome: BiomeType;
  turn: number;
  speciesId?: string;
  locomotion?: string;
}

/** Coastal: +1 to every bleeding tick (6 instead of 5). */
export function bleedTickDamage(biome: BiomeType, base = BASE_STATUS_TICK_DAMAGE): number {
  return biome === BiomeType.COASTAL_WETLANDS ? base + 1 : base;
}

/** Structural seam for the scene's StatusEffect and the sim's CombatStatus. */
export interface EcologyStatus {
  type?: string;
  remainingDuration?: number;
  tickDamage?: number;
}

/**
 * Rewrite every bleeding status so its stored `tickDamage` equals the biome's
 * flat tick (6 in Coastal Wetlands, 5 elsewhere) and non-bleeding statuses keep
 * the runtime's canonical tick for their type.
 *
 * Both the scene and the simulator run this on the copy that `tickStatuses`
 * consumes. Without it a single boosted tick gets persisted back onto the
 * surviving status and compounds (6, 7, 8), and re-applying bleed would extend
 * that drifted value instead of resetting it. Because the array is replaced
 * rather than mutated, the stored status always carries the base tick.
 */
export function normalizeStatusTicks<T extends EcologyStatus>(
  statuses: readonly T[],
  biome: BiomeType,
  canonical: Readonly<Record<string, number>> = {}
): T[] {
  return statuses.map((status) => {
    const type = status.type ?? '';
    const baseTick = canonical[type] ?? status.tickDamage ?? 0;
    const tickDamage = type === 'bleeding'
      ? bleedTickDamage(biome, baseTick)
      : baseTick;
    return { ...status, tickDamage };
  });
}

/** Volcanic: the opening HUD line that announces the hazard before turn 3. */
export const SULFUR_ASH_OPENING_LOG = 'Sulfur Ash: every 4th turn erupts — brace to take 0, or DEF 8+ to take 2 instead of 4.';

/** Coastal: Tidal Footing applies only to semi-aquatic species. */
export function defendStaminaBonus(context: EcologyContext): number {
  if (context.biome !== BiomeType.COASTAL_WETLANDS) return 0;
  if (context.locomotion === SEMI_AQUATIC_LOCOMOTION) return TIDAL_FOOTING_STAMINA;
  return SEMI_AQUATIC_SPECIES.has(context.speciesId ?? '') ? TIDAL_FOOTING_STAMINA : 0;
}

/** Fern: +10% effective attack on turn 1 for attacks and abilities. */
export function effectiveAttack(attack: number, context: EcologyContext): number {
  if (context.biome === BiomeType.FERN_PRAIRIES && context.turn === OPEN_SAVANNA_TURN) {
    return Math.floor(attack * OPEN_SAVANNA_MULTIPLIER);
  }
  return attack;
}

/** Volcanic: telegraph on turns 3, 7, 11, ... (before the strike turn). */
export function shouldWarnSulfurAsh(context: EcologyContext): boolean {
  return context.biome === BiomeType.VOLCANIC_HIGHLANDS
    && context.turn % SULFUR_ASH_WARNING_MODULUS === SULFUR_ASH_WARNING_REMAINDER;
}

/** Volcanic: eruption resolves at the end of enemy turns 4, 8, 12, ... */
export function shouldStrikeSulfurAsh(context: EcologyContext): boolean {
  return context.biome === BiomeType.VOLCANIC_HIGHLANDS
    && context.turn % SULFUR_ASH_WARNING_MODULUS === SULFUR_ASH_STRIKE_REMAINDER;
}

/** Volcanic: environmental damage to the player (enemies are immune). */
export function sulfurAshDamage(defending: boolean, defense: number): number {
  if (defending) return SULFUR_ASH_DEFENDED_DAMAGE;
  if (defense >= SULFUR_ASH_TOUGH_DEFENSE) return SULFUR_ASH_TOUGH_DAMAGE;
  return SULFUR_ASH_BARE_DAMAGE;
}

/** Volcanic: 25% more fossils from every victory, rounded once. */
export function fossilPayout(biome: BiomeType, scaledFossilReward: number): number {
  if (biome === BiomeType.VOLCANIC_HIGHLANDS) {
    return Math.round(scaledFossilReward * SULFUR_ASH_FOSSIL_MULTIPLIER);
  }
  return scaledFossilReward;
}
