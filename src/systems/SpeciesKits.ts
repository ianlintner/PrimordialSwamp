/**
 * Pure species signature kits. Phaser-free, zero citations.json dependency.
 */
import { DinosaurType } from '../types/Dinosaur.types';
import { BiomeType } from '../types/Encounter.types';
import { effectiveDefense } from './CombatRules';
import type { SeededRandom } from '../utils/SeededRandom';

type KitRng = Pick<SeededRandom, 'chance'>;
export interface KitStatus {
  type: string;
}
export interface PassiveContext {
  turn?: number;
  action?: 'attack' | 'ability' | 'defend' | 'heavy' | 'apex';
  enemyStatuses?: readonly KitStatus[];
  intent?: string;
  biome?: BiomeType;
  counterReady?: boolean;
  apexIntimidateUsed?: boolean;
  playerDefense?: number;
}
export interface PassiveKit {
  name: string;
  cardBlurb: string;
  resolveAttack?: (attack: number, ctx: PassiveContext) => number;
  effectiveStaminaCost?: (cost: number, ctx: PassiveContext) => number;
  defendStaminaBonus?: number;
  defendHeal?: number;
  /** Bracing charges the next strike (Baryonyx Patience Predator). */
  counterOnDefend?: boolean;
  thorns?: (base: number, defense: number, roll: number, defending: boolean, intent: string) => number;
  incomingDamageMultiplier?: (ctx: PassiveContext) => number;
  incomingDamage?: (damage: number, rng: KitRng, intent: string) => { damage: number; procced: boolean };
}
export interface AbilityKit {
  name: string;
  shortLabel: string;
  cardBlurb: string;
  staminaCost: number;
  cooldown: number;
  multiplier: number;
  ignoreRatio: number;
  ignoreEnemyGuard?: boolean;
  conditionalMultiplier?: number;
  conditionalIgnoreRatio?: number;
  strikes?: number;
  bleedChance?: number;
  stunChance?: number;
  weakenedChance?: number;
  poisonChance?: number;
  staminaRefund?: number;
  healFraction?: number;
  healMaxHpFraction?: number;
  flatDefenseBonus?: number;
}

export interface SpeciesKit {
  ability: AbilityKit;
  passive?: PassiveKit;
}
export const DEFAULT_SPECIES_KIT: SpeciesKit = {
  ability: {
    name: 'ABILITY',
    shortLabel: 'ABILITY',
    cardBlurb: 'A powerful species-specific strike.',
    staminaCost: 30,
    cooldown: 2,
    multiplier: 1.5,
    ignoreRatio: 0.5,
    bleedChance: 0.3,
  },
};
export const SPECIES_KITS: Partial<Record<DinosaurType, SpeciesKit>> = {
  [DinosaurType.DEINONYCHUS]: {
    ability: { name: 'Sickle Claw', shortLabel: 'SICKLE', cardBlurb: 'A claw that opens wounds.', staminaCost: 25, cooldown: 2, multiplier: 1.45, ignoreRatio: 0.5, bleedChance: 0.75 },
    passive: { name: 'Feathered Agility', cardBlurb: '20% stronger while the foe bleeds.', resolveAttack: (atk, ctx) => ctx.enemyStatuses?.some((s) => s.type === 'bleeding') && ctx.action !== 'defend' ? Math.floor(atk * 1.20) : atk },
  },
  [DinosaurType.ANKYLOSAURUS]: {
    ability: { name: 'Tail Club', shortLabel: 'TAIL CLUB', cardBlurb: 'A club blow that can stun.', staminaCost: 25, cooldown: 3, multiplier: 1.25, ignoreRatio: 0.5, stunChance: 0.65, flatDefenseBonus: 0.5 },
    // Thorns reflect 25% of the pre-brace, pre-ON_HIT damage; the shell holds
    // whether or not the player braced, so the punishes passives do not matter.
    passive: { name: 'Osteoderm Armor', cardBlurb: 'Hit back: 25% thorns and +5 defend STA.', defendStaminaBonus: 5, thorns: (base, defense, roll) => Math.max(1, Math.floor(Math.max(1, Math.floor(base * (100 / (100 + defense)) * roll)) * 0.25)) },
  },  [DinosaurType.PTERANODON]: {
    ability: { name: 'Dive Attack', shortLabel: 'DIVE', cardBlurb: 'An aerial dive that pierces armor.', staminaCost: 25, cooldown: 2, multiplier: 1.5, ignoreRatio: 0.6, staminaRefund: 10 },
    passive: { name: 'Thermal Soaring', cardBlurb: 'Turn 1 actions are free and 25% stronger.', resolveAttack: (atk, ctx) => ctx.turn === 1 ? Math.floor(atk * 1.25) : atk, effectiveStaminaCost: (cost, ctx) => ctx.turn === 1 && (ctx.action === 'attack' || ctx.action === 'ability') ? 0 : cost },
    // second-line hitch: openers are cheap and the turn-1 strike is huge
  },
  [DinosaurType.TYRANNOSAURUS]: {
    ability: { name: 'Crushing Bite', shortLabel: 'CRUSH', cardBlurb: 'A bite that tears through guard.', staminaCost: 30, cooldown: 3, multiplier: 1.75, ignoreRatio: 0.75 },
    passive: { name: 'Apex Predator', cardBlurb: 'The first enemy heavy is 25% weaker.', incomingDamageMultiplier: (ctx) => (ctx.intent === 'heavy' || ctx.intent === 'apex') && ctx.apexIntimidateUsed === false ? 0.60 : 1 },
  },
  [DinosaurType.SPINOSAURUS]: {
    ability: { name: 'Aquatic Ambush', shortLabel: 'AMBUSH', cardBlurb: 'A waterborne strike that heals you.', staminaCost: 25, cooldown: 3, multiplier: 1.45, ignoreRatio: 0.5, healFraction: 0.25 },
    passive: { name: 'River Titan', cardBlurb: 'Hit harder in wetlands; brace heals 2 HP.', resolveAttack: (atk, ctx) => ctx.biome === BiomeType.COASTAL_WETLANDS ? Math.floor(atk * 1.15) : Math.floor(atk * 1.05), defendHeal: 2 },
  },
  [DinosaurType.PACHYCEPHALOSAURUS]: {
    ability: { name: 'Skull Bash', shortLabel: 'HEADBUTT', cardBlurb: 'A headbutt that stuns.', staminaCost: 25, cooldown: 3, multiplier: 1.4, ignoreRatio: 0.5, stunChance: 0.75 },
    passive: { name: 'Thick Skull', cardBlurb: 'Heavy and apex hits deal 20% less.', incomingDamageMultiplier: (ctx) => ctx.intent === 'heavy' || ctx.intent === 'apex' ? 0.8 : 1 },
  },  [DinosaurType.UTAHRAPTOR]: {
    ability: { name: 'Giant Sickle Claw', shortLabel: 'REND CLAW', cardBlurb: 'A raptor claw that always bleeds.', staminaCost: 30, cooldown: 3, multiplier: 1.6, ignoreRatio: 0.5, bleedChance: 1 },
    passive: { name: 'Pack Leader', cardBlurb: 'Gain 3 attack per enemy status.', resolveAttack: (atk, ctx) => atk + 3 * (ctx.enemyStatuses?.length ?? 0) },
  },
  [DinosaurType.CARNOTAURUS]: {
    ability: { name: 'Bull Rush', shortLabel: 'BULL RUSH', cardBlurb: 'A charge that shatters guard.', staminaCost: 20, cooldown: 2, multiplier: 1.45, ignoreRatio: 0.5, ignoreEnemyGuard: true },
    passive: { name: 'Speed Demon', cardBlurb: '25% stronger on turns 1 and 2.', resolveAttack: (atk, ctx) => ctx.turn === 1 || ctx.turn === 2 ? Math.floor(atk * 1.35) : atk },
  },
  [DinosaurType.PARASAUROLOPHUS]: {
    ability: { name: 'Resonating Call', shortLabel: 'RESONATE', cardBlurb: 'A crest-borne call that weakens and heals.', staminaCost: 20, cooldown: 3, multiplier: 1.1, ignoreRatio: 0.5, weakenedChance: 1, healMaxHpFraction: 0.10 },
    passive: { name: 'Herd Endurance', cardBlurb: 'Brace: +5 extra stamina.', defendStaminaBonus: 5 },
  },
  [DinosaurType.TROODON]: {
    ability: { name: 'Precision Strike', shortLabel: 'PRECISION', cardBlurb: 'A strike that punishes passive foes.', staminaCost: 20, cooldown: 2, multiplier: 1.35, ignoreRatio: 0.5, conditionalMultiplier: 2.0, conditionalIgnoreRatio: 0.75 },
    passive: { name: 'Tactical Genius', cardBlurb: 'Hit 20% harder vs idle or afflicted foes.', resolveAttack: (atk, ctx) => ctx.intent === 'defend' || ctx.intent === 'rest' || (ctx.enemyStatuses?.length ?? 0) > 0 ? Math.floor(atk * 1.20) : atk },
  },  [DinosaurType.BARYONYX]: {
    ability: { name: 'Heavy Claw Swipe', shortLabel: 'SWIPE', cardBlurb: 'A swipe that can open wounds.', staminaCost: 25, cooldown: 2, multiplier: 1.45, ignoreRatio: 0.5, bleedChance: 0.5 },
    passive: { name: 'Patience Predator', cardBlurb: 'Brace to power your next strike 30%.', counterOnDefend: true, resolveAttack: (atk, ctx) => ctx.counterReady && (ctx.action === 'attack' || ctx.action === 'ability') ? Math.floor(atk * 1.30) : atk },
  },
  [DinosaurType.COMPSOGNATHUS]: {
    ability: { name: 'Swarm Attack', shortLabel: 'SWARM', cardBlurb: 'Three strikes that poison the foe.', staminaCost: 15, cooldown: 2, multiplier: 0.55, ignoreRatio: 0.5, strikes: 3, poisonChance: 1 },
    // A 20% dodge on every basic attack: the pack is small, fast and hard to
    // pin down. Still consumes exactly one draw per basic hit.
    passive: { name: 'Tiny Target', cardBlurb: 'A small frame: 20% chance to dodge a basic attack.', incomingDamage: (damage, rng, intent) => {
      if (intent !== 'attack') return { damage, procced: false };
      if (rng.chance(0.20)) return { damage: 0, procced: true };
      return { damage, procced: false };
    } },
  },
};

export function getSpeciesKit(id: DinosaurType | string): SpeciesKit {
  return SPECIES_KITS[id as DinosaurType] ?? DEFAULT_SPECIES_KIT;
}
export { effectiveDefense, guardedEnemyDefense } from './CombatRules';
/** Ability damage parameters after conditional (Troodon) and passive bonuses. */
export interface ResolvedAbility {
  multiplier: number;
  ignoreRatio: number;
  ignoreEnemyGuard: boolean;
  baseAttack: number;
  defense: number;
}
export function resolveAbilityAttack(
  kit: SpeciesKit,
  attack: number,
  defense: number,
  enemyDefending: boolean,
  ctx: PassiveContext
): ResolvedAbility {
  const conditional = (ctx.intent === 'defend' || ctx.intent === 'rest') &&
    kit.ability.conditionalMultiplier !== undefined;
  const passiveAttack = kit.passive?.resolveAttack?.(attack, { ...ctx, action: 'ability' }) ?? attack;
  let baseAttack = passiveAttack;
  if (kit.ability.flatDefenseBonus !== undefined) {
    baseAttack = passiveAttack * kit.ability.multiplier + Math.floor((ctx.playerDefense ?? 0) * kit.ability.flatDefenseBonus);
  } else {
    baseAttack = passiveAttack * (conditional ? kit.ability.conditionalMultiplier! : kit.ability.multiplier);
  }
  return {
    multiplier: conditional ? kit.ability.conditionalMultiplier! : kit.ability.multiplier,
    ignoreRatio: conditional ? kit.ability.conditionalIgnoreRatio ?? kit.ability.ignoreRatio : kit.ability.ignoreRatio,
    ignoreEnemyGuard: kit.ability.ignoreEnemyGuard === true,
    baseAttack,
    defense: effectiveDefense(defense, enemyDefending,
      conditional ? kit.ability.conditionalIgnoreRatio ?? kit.ability.ignoreRatio : kit.ability.ignoreRatio,
      kit.ability.ignoreEnemyGuard === true),
  };
}