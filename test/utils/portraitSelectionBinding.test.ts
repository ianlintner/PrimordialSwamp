import { describe, expect, it, vi } from 'vitest';

/**
 * Exercises the real scene binding factory with a minimal Phaser-free scene stub.
 */
import { speciesSelectionBinding } from '../../src/utils/portraitSelectionBinding';
import { BiomeType } from '../../src/types/Encounter.types';

function makeScene() {
  const state = {
    selected: null as string | null,
    biome: BiomeType.COASTAL_WETLANDS,
    transitions: 0,
    active: true
  };
  const scene = {
    isActive: () => state.active,
    selectDinosaur: (id: string) => { state.selected = id; },
    selectedBiome: () => state.biome,
    toggleBiome: () => {
      state.biome = state.biome === BiomeType.COASTAL_WETLANDS
        ? BiomeType.FERN_PRAIRIES
        : BiomeType.COASTAL_WETLANDS;
    },
    startRun: () => {
      if (state.transitions > 0) return;
      state.transitions++;
    },
    back: () => {}
  };
  return { scene, state };
}

const ALPHA = { id: 'a', name: 'Alpha', role: 'hunter', description: 'First', baseStats: { health: 1, attack: 2, defense: 3, speed: 4, stamina: 5 } };
const BETA = { id: 'b', name: 'Beta', role: 'tank', description: 'Second', baseStats: { health: 6, attack: 7, defense: 8, speed: 9, stamina: 10 } };

describe('species selection portrait binding', () => {
  it('start is disabled until a species is picked, then enabled with live details', () => {
    const { scene, state } = makeScene();
    const binding = speciesSelectionBinding(scene as any, [ALPHA, BETA] as any, () => state.selected);

    let current = binding();
    expect(current.actions.map((a) => a.id)).toEqual(['species_a', 'species_b', 'biome_toggle', 'back', 'start']);
    expect(current.actions.find((a) => a.id === 'start')?.enabled).toBe(false);
    expect(current.content).toBeUndefined();

    current.actions.find((a) => a.id === 'species_b')!.activate();
    expect(state.selected).toBe('b');
    current = binding();
    expect(current.selectedAction).toBe('species_b');
    expect(current.actions.find((a) => a.id === 'start')?.enabled).toBe(true);
    expect(current.content?.map((s) => `${s.heading} ${s.text}`).join(' ')).toContain('BETA');
  });

  it('routes every command through the scene handlers and guards duplicate start', () => {
    const { scene, state } = makeScene();
    state.selected = 'a';
    const binding = speciesSelectionBinding(scene as any, [ALPHA] as any, () => state.selected);
    const current = binding();
    const start = current.actions.find((a) => a.id === 'start')!;
    start.activate();
    start.activate();
    start.activate();
    expect(state.transitions).toBe(1);
    current.actions.find((a) => a.id === 'back')!.activate();
    expect(state.active).toBe(true);
  });

  it('places biome_toggle after the species and before back/start with a full-name decision', () => {
    const { scene, state } = makeScene();
    const binding = speciesSelectionBinding(scene as any, [ALPHA, BETA] as any, () => state.selected);
    let current = binding();
    const ids = current.actions.map((a) => a.id);
    expect(ids).toEqual(['species_a', 'species_b', 'biome_toggle', 'back', 'start']);
    const toggle = current.actions.find((a) => a.id === 'biome_toggle')!;
    expect(toggle.label).toBe('WETLANDS ↔');
    expect(toggle.enabled).toBe(true);
    expect(current.decision).toContain('Coastal Wetlands');
    expect(current.decision).not.toContain('Swamp');

    toggle.activate();
    expect(state.biome).toBe(BiomeType.FERN_PRAIRIES);
    current = binding();
    expect(current.decision).toContain('Fern Prairies');
    expect(current.actions.find((a) => a.id === 'biome_toggle')!.label).toBe('PRAIRIE ↔');
    expect(current.selectedAction, 'toggle never changes species selection').toBeUndefined();

    current.actions.find((a) => a.id === 'species_a')!.activate();
    expect(binding().selectedAction).toBe('species_a');
  });

  it('keeps the single selectedAction check for species only', () => {
    const { scene, state } = makeScene();
    state.selected = 'b';
    const binding = speciesSelectionBinding(scene as any, [ALPHA, BETA] as any, () => state.selected);
    const current = binding();
    expect(current.selectedAction).toBe('species_b');
    expect(current.actions.filter((a) => a.id === 'biome_toggle')).toHaveLength(1);
    expect(current.actions[2].id).toBe('biome_toggle');
  });
});
