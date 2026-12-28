import { describe, expect, it, vi } from 'vitest';
import { BiomeType } from '../../src/types/Encounter.types';
import {
  speciesPortraitContent, biomeCitationContent, habitatReadingLine, howToPortraitContent,
  unlockBannerContent, kitCardInspirationCopy, kitCardInspirationFits, compactKitLines
} from '../../src/utils/portraitContent';
import { SUPPORTED_SPECIES } from '../../src/systems/Species';
import { getSpeciesKit } from '../../src/systems/SpeciesKits';
import { formatInspiration, getCitationsForSpecies } from '../../src/systems/Citations';

const dino = {
  id: 'deinonychus',
  name: 'Deinonychus',
  role: 'hunter',
  description: 'An agile pack hunter.',
  baseStats: { health: 85, attack: 12, defense: 5, speed: 9, stamina: 80 }
};

describe('portrait reading content', () => {
  it('formats species name, role, all stat labels/values and description at readable scale', () => {
    const content = speciesPortraitContent(dino as any);
    const text = content.map((section) => `${section.heading} ${section.text}`).join(' ');
    expect(text).toContain('DEINONYCHUS');
    expect(text).toContain('HUNTER');
    for (const label of ['HP', 'ATK', 'DEF', 'SPD', 'STA']) expect(text).toContain(label);
    expect(text).toContain('85');
    expect(text).toContain('12');
    expect(text).toContain('An agile pack hunter.');
    expect(content.every((section) => section.heading && section.text)).toBe(true);
    expect(content.at(-1)).toEqual({
      heading: 'READING',
      text: 'Further reading: Fowler (2011) · Prum (2002)'
    });
  });

  it('renders the live shipped biome’s peer-reviewed reading', () => {
    expect(biomeCitationContent(BiomeType.VOLCANIC_HIGHLANDS)).toEqual({
      heading: 'HABITAT READING',
      text: 'Further reading: Schoene (2015) · Vajda (2001)'
    });
    expect(biomeCitationContent(BiomeType.COASTAL_WETLANDS).text).toContain('Ibrahim (2020)');
    expect(biomeCitationContent(BiomeType.FERN_PRAIRIES).text).toContain('Sampson (2010)');
    // Unknown input normalises to the default biome; no crash, no fake paper.
    expect(biomeCitationContent(undefined).text).toContain('Ibrahim (2020)');
    expect(habitatReadingLine(BiomeType.VOLCANIC_HIGHLANDS)).toBe('Habitat reading: Schoene (2015)');
  });

  it('falls back to a truthful reading line for a species with no linked paper', () => {
    const unknown = speciesPortraitContent({ ...dino, id: 'therizinosaurus' } as any);
    expect(unknown.at(-1)?.text).toBe('Further reading: Curated field-guide record');
  });

  it('formats the one-shot unlock banner as a readable portrait section', () => {
    const section = unlockBannerContent('Unlocked: Spinosaurus, Tyrannosaurus Rex');
    expect(section.heading).toBe('UNLOCKED');
    expect(section.text).toBe('Unlocked: Spinosaurus, Tyrannosaurus Rex');
  });

  it.each(SUPPORTED_SPECIES)('card copy for %s keeps inspiration inside four wrapped lines', (id) => {
    const copy = kitCardInspirationCopy(id, formatInspiration(getCitationsForSpecies(id)));
    expect(copy).toContain('Inspiration:');
    expect(kitCardInspirationFits(copy), copy).toBe(true);
  });

  // The card summary is shorter than SpeciesKits' cardBlurb, but it must not
  // contradict the kit rendered in combat. Names/costs are read from the same
  // kit object; numbers and conditional effects from the blurbs are asserted
  // on the owning line so one effect can never satisfy another's assertion.
  const ABILITY_EFFECT_CONDITIONS: Record<string, readonly string[]> = {
    deinonychus: ['bleed'],
    ankylosaurus: ['stun'],
    pteranodon: ['sta back'],
    tyrannosaurus: ['guard'],
    spinosaurus: ['15% dmg heal'],
    pachycephalosaurus: ['stun'],
    utahraptor: ['bleed'],
    carnotaurus: ['guard'],
    parasaurolophus: ['weakens', 'heals', 'max hp'],
    troodon: ['2.5x', 'idle'],
    baryonyx: ['bleed'],
    compsognathus: ['hits', 'poison']
  };
  const PASSIVE_EFFECT_CONDITIONS: Record<string, readonly string[]> = {
    deinonychus: ['bleeding', 'brace'],
    ankylosaurus: ['brace', 'reflect'],
    pteranodon: ['t1', 'free', 'brace'],
    tyrannosaurus: ['heavy', 'apex'],
    spinosaurus: ['wetlands', 'heal', 'brace'],
    pachycephalosaurus: ['heavy', 'apex', 'brace'],
    utahraptor: ['status'],
    carnotaurus: ['turns 1 and 2'],
    parasaurolophus: ['brace'],
    troodon: ['defend', 'rest', 'status'],
    baryonyx: ['brace', 'next'],
    compsognathus: ['basic', 'halve']
  };

  it.each(SUPPORTED_SPECIES)('card summary for %s matches the authoritative SpeciesKits record', (id) => {
    const kit = getSpeciesKit(id);
    const [abilityLine, passiveLine] = compactKitLines(id);
    expect(abilityLine.startsWith(`${kit.ability.name} (${kit.ability.staminaCost} STA): `)).toBe(true);
    expect(passiveLine.startsWith(`${kit.passive?.name}: `)).toBe(true);
    // A missing summary entry must fail instead of silently showing a generic kit.
    expect(abilityLine).not.toContain('See combat for details');
    expect(passiveLine).not.toContain('See combat for details');
    // Ability effects belong to the ability line; passing effects to the passive
    // line would let one effect satisfy another's assertion.
    const abilityNumbers = kit.ability.cardBlurb.match(/\d+(?:\.\d+)?/g) ?? [];
    for (const number of new Set(abilityNumbers)) expect(abilityLine, `ability number ${number}`).toContain(number);
    const passiveNumbers = (kit.passive?.cardBlurb ?? '').match(/\d+(?:\.\d+)?/g) ?? [];
    for (const number of new Set(passiveNumbers)) expect(passiveLine, `passive number ${number}`).toContain(number);
    expect(ABILITY_EFFECT_CONDITIONS[id], `missing ability condition contract for ${id}`).toBeDefined();
    for (const condition of ABILITY_EFFECT_CONDITIONS[id] ?? []) {
      expect(abilityLine.toLowerCase(), `ability line for ${id}`).toContain(condition);
    }
    expect(PASSIVE_EFFECT_CONDITIONS[id], `missing passive condition contract for ${id}`).toBeDefined();
    for (const condition of PASSIVE_EFFECT_CONDITIONS[id] ?? []) {
      expect(passiveLine.toLowerCase(), `passive line for ${id}`).toContain(condition);
    }
    // Assert effect numbers from the mechanical fields, not just the prose —
    // cardBlurb can be stale while healFraction/staminaRefund/etc. are live.
    // Ability-only mechanistic fields must appear on the ability line and
    // passive-only fields on the passive line, so one line can never mask a
    // missing effect on the other.
    const ability = kit.ability;
    const passive = kit.passive;
    const pct = (fraction: number) => `${Math.round(fraction * 100)}%`;
    for (const chance of [ability.bleedChance, ability.stunChance, ability.poisonChance, ability.weakenedChance]) {
      if (chance) expect(abilityLine, `${id}: ${pct(chance)} ability chance`).toContain(pct(chance));
    }
    if (ability.strikes) expect(abilityLine, `${id}: strokes`).toContain(`${ability.strikes} hits`);
    if (ability.staminaRefund) expect(abilityLine, `${id}: refund`).toContain(`+${ability.staminaRefund} STA`);
    if (ability.healFraction) expect(abilityLine, `${id}: healFraction`).toContain(`${pct(ability.healFraction)} dmg heal`);
    if (ability.healMaxHpFraction) expect(abilityLine, `${id}: healMaxHpFraction`).toContain(`${pct(ability.healMaxHpFraction)} max HP`);
    if (ability.ignoreEnemyGuard) expect(abilityLine.toLowerCase(), `${id}: guard`).toContain('guard');
    if (ability.conditionalMultiplier) expect(abilityLine, `${id}: conditional`).toContain(`${ability.conditionalMultiplier}x`);
    if (passive?.defendStaminaBonus) expect(passiveLine, `${id}: brace stamina`).toContain(`+${passive.defendStaminaBonus} STA`);
    if (passive?.defendHeal) expect(passiveLine, `${id}: brace heal`).toContain(`${passive.defendHeal} HP`);
    if (passive?.counterOnDefend) expect(passiveLine.toLowerCase(), `${id}: counter`).toContain('next');
    if (passive?.thorns) expect(passiveLine.toLowerCase(), `${id}: thorns`).toContain('reflect');
    if (passive?.incomingDamage) expect(passiveLine.toLowerCase(), `${id}: halve`).toContain('halve');
    if (passive?.incomingDamageMultiplier) {
      // Pure functions: evaluate with a representative heavy-intent context.
      const multiplier = passive.incomingDamageMultiplier({
        intent: 'heavy', action: 'heavy', turn: 1, apexIntimidateUsed: false, counterReady: false
      });
      if (Number.isFinite(multiplier)) {
        expect(passiveLine, `${id}: incoming multiplier`).toContain(pct(1 - multiplier));
      }
    }
  });

  it('does not read inherited keys as compact summaries', () => {
    for (const key of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
      const lines = compactKitLines(key);
      expect(lines[0]).toContain('A species strike.');
      expect(lines[1]).toContain('See combat for details.');
      expect(kitCardInspirationCopy(key, 'Inspiration: None')).toContain('See combat for details.');
    }
  });

  it('keeps every supported species in the compact-summary table', () => {
    // The generic kit fallback would be indistinguishable from a missing entry.
    for (const id of SUPPORTED_SPECIES) {
      expect(compactKitLines(id)[0]).not.toBe(compactKitLines('__not_a_species__')[0]);
    }
  });

  it('preserves all four field-guide sections and their actual instructions', () => {
    const sections = howToPortraitContent();
    expect(sections.map((section) => section.heading)).toEqual(['GOAL', 'MAP', 'COMBAT', 'LOSING']);
    const all = sections.map((section) => section.text).join(' ');
    expect(all).toContain('5 depths');
    expect(all).toContain('lit node');
    expect(all).toContain('ATTACK costs 10 stamina');
    expect(all).toContain('DEFEND restores 15 stamina');
    expect(all).toContain('Your species ABILITY costs 15–30 stamina and has a 2–3 turn cooldown');
    expect(all).toContain('FLEE is not allowed against a boss');
    expect(all).toContain('INTENT');
    expect(all).toContain('HP reaches 0');
  });
});