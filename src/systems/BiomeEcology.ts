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
