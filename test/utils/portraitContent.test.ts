import { describe, expect, it, vi } from 'vitest';
import { BiomeType } from '../../src/types/Encounter.types';
import {
  speciesPortraitContent, biomeCitationContent, habitatReadingLine, howToPortraitContent,
  unlockBannerContent, kitCardInspirationCopy, kitCardInspirationFits, compactKitLines
} from '../../src/utils/portraitContent';
import { SUPPORTED_SPECIES } from '../../src/systems/Species';
import { getSpeciesKit } from '../../src/systems/SpeciesKits';
import { formatInspiration, getCitationsForSpecies } from '../../src/systems/Citations';

/** Effect tokens derived from mechanical kit fields, independent of cardBlurb prose. */
function mechanicalEffectTokens(kit: ReturnType<typeof getSpeciesKit>): string[] {
  const ability = kit.ability;
  const passive = kit.passive;
  const tokens: string[] = [];
  const percent = (fraction: number) => `${Math.round(fraction * 100)}%`;
  for (const chance of [ability.bleedChance, ability.stunChance, ability.poisonChance, ability.weakenedChance]) {
    if (chance) tokens.push(percent(chance));
  }
  if (ability.strikes) tokens.push(`${ability.strikes} hits`);
  if (ability.staminaRefund) tokens.push(`+${ability.staminaRefund} STA`);
  if (ability.healFraction) tokens.push(percent(ability.healFraction));
  if (ability.healMaxHpFraction) tokens.push(percent(ability.healMaxHpFraction));
  if (ability.ignoreEnemyGuard) tokens.push('guard');
  if (ability.conditionalMultiplier) tokens.push(`${ability.conditionalMultiplier}x`);
  if (passive?.defendStaminaBonus) tokens.push(`+${passive.defendStaminaBonus}`);
  if (passive?.defendHeal) tokens.push(`${passive.defendHeal} HP`);
  if (passive?.counterOnDefend) tokens.push('next');
  if (passive?.thorns) tokens.push('reflect');
  if (passive?.incomingDamage) tokens.push('halve');
  if (passive?.incomingDamageMultiplier) {
    // Pure functions: evaluate with a representative heavy-intent context.
    const multiplier = passive.incomingDamageMultiplier({
      intent: 'heavy', action: 'heavy', turn: 1, apexIntimidateUsed: false, counterReady: false
    });
    if (Number.isFinite(multiplier)) tokens.push(percent(1 - multiplier));
  }
  return tokens;
}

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
  // kit object; numbers and conditional effects from the blurbs are asserted.
  const CARD_EFFECT_CONDITIONS: Record<string, readonly string[]> = {
    deinonychus: ['bleed', 'brace'],
    ankylosaurus: ['brace', 'reflect'],
    pteranodon: ['t1', 'free', 'brace'],
    tyrannosaurus: ['heavy', 'apex'],
    spinosaurus: ['wetlands', 'heal', 'brace'],
    pachycephalosaurus: ['heavy', 'apex', 'brace'],
    utahraptor: ['status'],
    carnotaurus: ['turns 1 and 2'],
    parasaurolophus: ['weakens', 'heals', '10% hp', 'brace'],
    troodon: ['defend', 'rest', 'status'],
    baryonyx: ['brace', 'next'],
    compsognathus: ['basic', 'halve']
  };

  it.each(SUPPORTED_SPECIES)('card summary for %s matches the authoritative SpeciesKits record', (id) => {
    const kit = getSpeciesKit(id);
    const [abilityLine, passiveLine] = compactKitLines(id);
    const summary = `${abilityLine} ${passiveLine}`;
    expect(abilityLine.startsWith(`${kit.ability.name} (${kit.ability.staminaCost} STA): `)).toBe(true);
    expect(passiveLine.startsWith(`${kit.passive?.name}: `)).toBe(true);
    // A missing summary entry must fail instead of silently showing a generic kit.
    expect(summary).not.toContain('See combat for details');
    for (const blurb of [kit.ability.cardBlurb, kit.passive?.cardBlurb ?? '']) {
      const numbers = blurb.match(/\d+(?:\.\d+)?/g) ?? [];
      for (const number of new Set(numbers)) expect(summary).toContain(number);
    }
    expect(CARD_EFFECT_CONDITIONS[id], `missing condition contract for ${id}`).toBeDefined();
    for (const condition of CARD_EFFECT_CONDITIONS[id] ?? []) expect(summary.toLowerCase()).toContain(condition);
    // Assert effect numbers from the mechanical fields, not just the prose —
    // cardBlurb can be stale while healFraction/staminaRefund/etc. are live.
    for (const token of mechanicalEffectTokens(kit)) expect(summary, `${id}: ${token}`).toContain(token);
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