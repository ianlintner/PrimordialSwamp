import { describe, expect, it, vi } from 'vitest';

/** Exercises the real scene binding factory with a minimal Phaser-free scene stub. */
import { speciesSelectionBinding } from '../../src/utils/portraitSelectionBinding';

function makeScene() {
  const state = {
    selected: null as string | null,
    transitions: 0,
    active: true
  };
  const scene = {
    isActive: () => state.active,
    selectDinosaur: (id: string) => { state.selected = id; },
    startRun: () => {
      if (state.transitions > 0) return;
      state.transitions++;
    },
    back: () => {}
  };
  return { scene, state };
}

describe('species selection portrait binding', () => {
  it('start is disabled until a species is picked, then enabled with live details', () => {
    const { scene, state } = makeScene();
    const binding = speciesSelectionBinding(scene as any, [
      { id: 'a', name: 'Alpha', role: 'hunter', description: 'First', baseStats: { health: 1, attack: 2, defense: 3, speed: 4, stamina: 5 } },
      { id: 'b', name: 'Beta', role: 'tank', description: 'Second', baseStats: { health: 6, attack: 7, defense: 8, speed: 9, stamina: 10 } }
    ] as any, () => state.selected);

    let current = binding();
    expect(current.actions.map((a) => a.id)).toEqual(['species_a', 'species_b', 'back', 'start']);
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
    const binding = speciesSelectionBinding(scene as any, [
      { id: 'a', name: 'Alpha', role: 'hunter', description: 'First', baseStats: { health: 1, attack: 2, defense: 3, speed: 4, stamina: 5 } }
    ] as any, () => state.selected);
    const current = binding();
    const start = current.actions.find((a) => a.id === 'start')!;
    start.activate();
    start.activate();
    start.activate();
    expect(state.transitions).toBe(1);
    current.actions.find((a) => a.id === 'back')!.activate();
    expect(state.active).toBe(true);
  });
});
