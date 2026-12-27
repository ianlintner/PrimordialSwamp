import type { PortraitContentSection } from '../ui/portraitPanel';
import { formatCitationShort, formatFurtherReading, getCitationsForBiome, getCitationsForSpecies } from '../systems/Citations';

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