import { describe, expect, it } from 'vitest';
import { BiomeType } from '../../src/types/Encounter.types';
import {
  BASE_STATUS_TICK_DAMAGE,
  SULFUR_ASH_BARE_DAMAGE,
  SULFUR_ASH_DEFENDED_DAMAGE,
  SULFUR_ASH_TOUGH_DAMAGE,
  SULFUR_ASH_TOUGH_DEFENSE,
  TIDAL_FOOTING_STAMINA,
  bleedTickDamage,
  defendStaminaBonus,
  effectiveAttack,
  fossilPayout,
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
});
