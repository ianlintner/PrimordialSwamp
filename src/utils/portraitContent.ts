import type { PortraitContentSection } from '../ui/portraitPanel';
import { formatCitationShort, formatFurtherReading, getCitationsForBiome, getCitationsForSpecies } from '../systems/Citations';
import { getSpeciesKit } from '../systems/SpeciesKits';
import { wrappedLineCount, CARD_MAX_LINES } from './KitCardFit';

/** 300px card less 16px padding on each side (matches CharacterSelectScene). */
const KIT_CARD_INNER_WIDTH = 268;

/**
 * Card-sized *effect* summaries. Ability/passive names and STA costs come from
 * SpeciesKits at render time; only the prose is abbreviated here because the
 * full cardBlurb already wraps to four lines before the inspiration line.
 * Mechanical fields (chances, refunds, heals, guard bypass, counters, etc.)
 * are covered by the fidelity test in test/utils/portraitContent.test.ts.
 */
const KIT_EFFECT_SUMMARY: Record<string, readonly [string, string]> = {
  deinonychus: ['75% bleed.', '20% vs bleeding, not Brace'],
  ankylosaurus: ['50% stun.', 'Brace reflects 10%.'],
  pteranodon: ['+10 STA back.', 'T1 free +25%; Brace +5 STA'],
  tyrannosaurus: ['Tears guard.', 'first heavy/apex -25%'],
  spinosaurus: ['15% dmg heal', '+15% wetlands; Brace heal 1 HP'],
  pachycephalosaurus: ['75% stun.', 'heavy/apex -20%; Brace +5 STA'],
  utahraptor: ['100% bleed.', '+3 ATK per enemy status'],
  carnotaurus: ['Shatters guard.', '+25% on turns 1 and 2'],
  parasaurolophus: ['Weakens 100%; heals 10% max HP.', 'Brace +5 STA.'],
  troodon: ['2.5x idle.', '+20% vs defend/rest/status'],
  baryonyx: ['50% bleed.', 'Brace next +30%'],
  compsognathus: ['3 hits, 100% poison.', '20% halve basic attack']
};

/** Ability/passive names and costs always come from the authoritative kit. */
export function compactKitLines(id: string): readonly [string, string] {
  const kit = getSpeciesKit(id);
  // Plain-object lookup must ignore inherited keys (same guard as getSpeciesKit).
  const summary = Object.prototype.hasOwnProperty.call(KIT_EFFECT_SUMMARY, id)
    ? KIT_EFFECT_SUMMARY[id]
    : undefined;
  const [abilityEffect, passiveEffect] = summary ?? ['A species strike.', 'See combat for details.'];
  const passiveName = kit.passive?.name ?? 'None';
  return [
    `${kit.ability.name} (${kit.ability.staminaCost} STA): ${abilityEffect}`,
    `${passiveName}: ${passiveEffect}`
  ];
}

/** Compact card copy, always including the sourced inspiration line. */
export function kitCardInspirationCopy(id: string, inspiration: string): string {
  const lines = compactKitLines(id);
  return `${lines[0]}\n${lines[1]}\n${inspiration}`;
}

/** Every compact card must fit the same four-line budget as the original kit copy. */
export function kitCardInspirationFits(copy: string): boolean {
  return wrappedLineCount(copy, 12, KIT_CARD_INNER_WIDTH) <= CARD_MAX_LINES;
}

/** One-shot award feedback, rendered as the first portrait content section. */
export function unlockBannerContent(message: string): PortraitContentSection {
  return { heading: 'UNLOCKED', text: message };
}

/** Short habitat line for the always-visible decision strip. */
export function habitatReadingLine(biome: unknown): string {
  const ids = getCitationsForBiome(biome);
  return ids.length
    ? `Habitat reading: ${formatCitationShort(ids[0])}`
    : 'Habitat reading: Curated field-guide record';
}

/**
 * Scientific reading for the live shipped biome. Habitat context is displayed
 * separately from the species READING block, and neither one is a source for
 * the game's balance numbers.
 */
export function biomeCitationContent(biome: unknown): PortraitContentSection {
  return {
    heading: 'HABITAT READING',
    text: formatFurtherReading(getCitationsForBiome(biome))
  };
}

/** Upright, readable species copy built from the same JSON the canvas cards use. */
export function speciesPortraitContent(dino: {
  id?: string;
  name: string;
  role: string;
  description: string;
  baseStats: { health: number; attack: number; defense: number; speed: number; stamina: number };
}): PortraitContentSection[] {
  const s = dino.baseStats;
  return [
    { heading: dino.name.toUpperCase(), text: `ROLE: ${dino.role.toUpperCase()}` },
    {
      heading: 'STATS',
      text: `HP ${s.health} · ATK ${s.attack} · DEF ${s.defense} · SPD ${s.speed} · STA ${s.stamina}`
    },
    { heading: 'ABOUT', text: dino.description },
    {
      heading: 'READING',
      text: formatFurtherReading(getCitationsForSpecies(dino.id ?? ''))
    }
  ];
}

/**
 * The field guide copy mirrors HowToScene's canvas text exactly, split into
 * short upright sections so it can scroll on a portrait phone.
 */
export function howToPortraitContent(): PortraitContentSection[] {
  return [
    { heading: 'GOAL', text: 'Cross 5 depths and defeat the boss at depth 5.' },
    {
      heading: 'MAP',
      text: 'Click a lit node to travel. Claws = combat, bone = fossil, scroll = event, horned skull = elite, campfire = rest, crown = boss. Only lit nodes can be entered. Stops behind you close for good.'
    },
    {
      heading: 'COMBAT',
      text: 'ATTACK costs 10 stamina. DEFEND restores 15 stamina and raises defense 50% against the next hit. Your species ABILITY costs 15–30 stamina and has a 2–3 turn cooldown. FLEE is not allowed against a boss. HP 0 ends the run. Keys 1-4 (or A/D/S/F) do the same actions as the buttons. Watch the enemy\'s INTENT: DEFEND blocks HEAVY hits.'
    },
    { heading: 'LOSING', text: 'If your HP reaches 0, the expedition ends. Try a new run!' }
  ];
}