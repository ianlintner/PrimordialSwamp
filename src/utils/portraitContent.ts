import type { PortraitContentSection } from '../ui/portraitPanel';
import { formatCitationShort, formatFurtherReading, getCitationsForBiome, getCitationsForSpecies } from '../systems/Citations';
import { wrappedLineCount, CARD_MAX_LINES } from './KitCardFit';

/** 300px card less 16px padding on each side (matches CharacterSelectScene). */
const KIT_CARD_INNER_WIDTH = 268;

/**
 * Card-sized kit copy. The full kit blurbs already wrap to four lines, so the
 * card uses short, truthful summaries of each kit plus one inspiration line.
 * The authoritative blurbs remain in SpeciesKits and are still shown in
 * combat/help text; this string is strictly for the 300px selection card.
 */
const COMPACT_KIT_LINES: Record<string, readonly [string, string]> = {
  deinonychus: ['Sickle Claw (25 STA): Opens wounds.', 'Feathered Agility: +20% vs bleeding.'],
  ankylosaurus: ['Tail Club (25 STA): Stuns foes.', 'Osteoderm Armor: Brace reflects 10%.'],
  pteranodon: ['Dive Attack (25 STA): Pierces armor.', 'Thermal Soaring: Turn 1 free, +25%.'],
  tyrannosaurus: ['Crushing Bite (30 STA): Tears guard.', 'Apex Predator: First heavy -25%.'],
  spinosaurus: ['Aquatic Ambush (25 STA): Heals you.', 'River Titan: +15% in wetlands.'],
  pachycephalosaurus: ['Skull Bash (25 STA): Stuns foes.', 'Thick Skull: Heavy -20%. Brace +5.'],
  utahraptor: ['Giant Sickle Claw (30 STA): Bleeds.', 'Pack Leader: +3 ATK per status.'],
  carnotaurus: ['Bull Rush (20 STA): Shatters guard.', 'Speed Demon: +25% on turns 1-2.'],
  parasaurolophus: ['Resonating Call (20 STA): Weakens.', 'Herd Endurance: Brace +5 STA.'],
  troodon: ['Precision Strike (20 STA): +vs idle.', 'Tactical Genius: +20% vs status.'],
  baryonyx: ['Heavy Claw Swipe (25 STA): Bleeds.', 'Patience Predator: Brace = +30%.'],
  compsognathus: ['Swarm Attack (15 STA): Poisons foes.', 'Tiny Target: 20% halve a hit.']
};

/** Compact card copy, always including the sourced inspiration line. */
export function kitCardInspirationCopy(id: string, inspiration: string): string {
  const lines = COMPACT_KIT_LINES[id] ?? ['Species kit available.', 'See combat for full kit details.'];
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
      text: 'Click a lit node to travel. Claws = combat, bone = fossil, scroll = event, horned skull = elite, campfire = rest, crown = boss. Only lit nodes can be entered.'
    },
    {
      heading: 'COMBAT',
      text: 'ATTACK costs 10 stamina. DEFEND restores 15 stamina and raises defense 50% against the next hit. Your species ABILITY costs 15–30 stamina and has a 2–3 turn cooldown. FLEE is not allowed against a boss. HP 0 ends the run. Keys 1-4 (or A/D/S/F) do the same actions as the buttons. Watch the enemy\'s INTENT: DEFEND blocks HEAVY hits.'
    },
    { heading: 'LOSING', text: 'If your HP reaches 0, the expedition ends. Try a new run!' }
  ];
}