import { describe, expect, it, vi } from 'vitest';
import { speciesPortraitContent, howToPortraitContent, unlockBannerContent } from '../../src/utils/portraitContent';

const dino = {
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
  });

  it('formats the one-shot unlock banner as a readable portrait section', () => {
    const section = unlockBannerContent('Unlocked: Spinosaurus, Tyrannosaurus Rex');
    expect(section.heading).toBe('UNLOCKED');
    expect(section.text).toBe('Unlocked: Spinosaurus, Tyrannosaurus Rex');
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