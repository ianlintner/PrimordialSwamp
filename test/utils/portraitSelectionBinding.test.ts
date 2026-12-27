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
    active: true,
    page: 0,
    banner: 'Unlocked: Spinosaurus'
  };
  const scene = {
    isActive: () => state.active,
    selectDinosaur: (id: string) => { state.selected = id; },
    selectedBiome: () => state.biome,
    toggleBiome: () => {
      const shipped = [BiomeType.COASTAL_WETLANDS, BiomeType.FERN_PRAIRIES, BiomeType.VOLCANIC_HIGHLANDS];
      state.biome = shipped[(shipped.indexOf(state.biome) + 1) % shipped.length];
    },
    startRun: () => {
      if (state.transitions > 0) return;
      state.transitions++;
    },
    back: () => {},
    currentPage: () => state.page,
    pageNext: () => { state.page++; },
    pagePrev: () => { if (state.page > 0) state.page--; },
    unlockBanner: () => state.banner
  };
  return { scene, state };
}

const ALPHA = { id: 'a', name: 'Alpha', role: 'hunter', description: 'First', baseStats: { health: 1, attack: 2, defense: 3, speed: 4, stamina: 5 } };
const BETA = { id: 'b', name: 'Beta', role: 'tank', description: 'Second', baseStats: { health: 6, attack: 7, defense: 8, speed: 9, stamina: 10 } };
const GAMMA = { id: 'c', name: 'Gamma', role: 'scout', description: 'Third', baseStats: { health: 6, attack: 7, defense: 8, speed: 9, stamina: 10 } };
const LOCKED = { ...BETA, id: 'locked', name: 'Locked', unlockText: 'Complete 5 expeditions victoriously to unlock' };
const DEFERRED = { ...BETA, id: 'deferred', name: 'Therizinosaurus', unavailable: true };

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

    current.actions.find((a) => a.id === 'biome_toggle')!.activate();
    current = binding();
    expect(current.decision).toContain('Volcanic Highlands');
    expect(current.actions.find((a) => a.id === 'biome_toggle')!.label).toBe('VOLCANIC ↔');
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

  it('renders the live page in the decision and wires PREV/NEXT after the toggle', () => {
    const { scene, state } = makeScene();
    const binding = speciesSelectionBinding(scene as any, [ALPHA, BETA, GAMMA] as any, () => state.selected, {
      currentPage: () => ({ page: state.page, total: 3 }),
      pagePrev: scene.pagePrev,
      pageNext: scene.pageNext
    });
    let current = binding();
    const ids = current.actions.map((a) => a.id);
    expect(ids).toEqual(['species_a', 'species_b', 'species_c', 'page_prev', 'biome_toggle', 'page_next', 'back', 'start']);
    expect(current.decision).toContain('Page 1/3');
    expect(current.actions.find((a) => a.id === 'page_prev')!.enabled).toBe(false);
    current.actions.find((a) => a.id === 'page_next')!.activate();
    current = binding();
    expect(state.page).toBe(1);
    expect(current.decision).toContain('Page 2/3');
    expect(current.actions.find((a) => a.id === 'page_prev')!.enabled).toBe(true);
    current.actions.find((a) => a.id === 'page_prev')!.activate();
    expect(binding().decision).toContain('Page 1/3');

    // Final page: NEXT is disabled and its stale handler is inert; PREV works.
    state.page = 2;
    current = binding();
    expect(current.actions.find((a) => a.id === 'page_next')!.enabled).toBe(false);
    expect(current.actions.find((a) => a.id === 'page_prev')!.enabled).toBe(true);
    current.actions.find((a) => a.id === 'page_next')!.activate();
    expect(state.page, 'stale next handler inert on final page').toBe(2);
    current.actions.find((a) => a.id === 'page_prev')!.activate();
    expect(state.page).toBe(1);
  });

  it('uppercases the first five name letters and marks lock/check in the button label', () => {
    const { scene, state } = makeScene();
    const binding = speciesSelectionBinding(scene as any, [ALPHA, LOCKED, DEFERRED] as any, () => state.selected);
    let current = binding();
    expect(current.actions[0].label).toBe('ALPHA');
    expect(current.actions[1].label).toContain('LOCK');
    expect(current.actions[2].label).toContain('UNAVAILABLE');
    expect(current.actions.find((a) => a.id === 'species_locked')!.enabled).toBe(false);
    expect(current.actions.find((a) => a.id === 'species_deferred')!.enabled).toBe(false);
    // A retained stale handler must be inert: the binding re-checks eligibility.
    current.actions.find((a) => a.id === 'species_locked')!.activate();
    expect(state.selected).toBeNull();
    current.actions[0].activate();
    current = binding();
    expect(binding().selectedAction, 'selection marker').toBe('species_a');
  });

  it('gives a locked condition without a description a truthful non-empty requirement', () => {
    const { scene, state } = makeScene();
    const noDescription = {
      ...BETA, id: 'nodefault', name: 'NoDefault', selectable: false,
      unlockCondition: { type: 'wins', value: 3 }
    };
    const conditionlessLocked = { ...BETA, id: 'lockednotype', name: 'LockedNoType', selectable: false };
    const binding = speciesSelectionBinding(
      scene as any, [ALPHA, noDescription, conditionlessLocked] as any, () => state.selected
    );
    const content = binding().content?.map((s) => `${s.heading} ${s.text}`).join(' ') ?? '';
    expect(content).toContain('LOCKED — Unlock requirement: wins 3');
    expect(content).toContain('LOCKED — no unlock requirement is available');
    const actions = binding().actions;
    expect(actions.find((a) => a.id === 'species_nodefault')!.enabled).toBe(false);
    expect(actions.find((a) => a.id === 'species_lockednotype')!.enabled).toBe(false);
    // A stale handler for a locked species stays inert.
    state.selected = null;
    actions.find((a) => a.id === 'species_nodefault')!.activate();
    expect(state.selected, 'locked action never selects').toBeNull();
  });

  it('never marks a selectable species LOCKED, even with an unlockCondition object', () => {
    const { scene, state } = makeScene();
    // Exact production mapping: the scene always sets `selectable` and keeps
    // the species' real unlockCondition (starters = always; saved unlocks =
    // depth/wins with a description).
    const starter = {
      ...ALPHA, id: 'starter', name: 'Starter', selectable: true,
      unlockCondition: { type: 'always' }
    };
    const earned = {
      ...BETA, id: 'earned', name: 'Earned', selectable: true,
      unlockCondition: { type: 'depth', value: 3, description: 'Log a visit at depth 3' }
    };
    const binding = speciesSelectionBinding(
      scene as any, [starter, earned] as any, () => state.selected
    );
    const current = binding();
    const lockedCopy = current.content?.filter((s) => /LOCKED/.test(s.text)) ?? [];
    expect(lockedCopy, 'no selectable species is described as locked').toEqual([]);
    expect(current.actions.find((a) => a.id === 'species_starter')!.enabled).toBe(true);
    expect(current.actions.find((a) => a.id === 'species_earned')!.enabled).toBe(true);
    // Stale handlers on selectable cards still work, and the scene mapper's
    // boolean is the only source of truth for eligibility.
    current.actions.find((a) => a.id === 'species_earned')!.activate();
    expect(state.selected).toBe('earned');
  });

  it('puts the unlock banner first in the portrait content and keeps the full decision', () => {
    const { scene, state } = makeScene();
    state.selected = 'a';
    const binding = speciesSelectionBinding(scene as any, [ALPHA] as any, () => state.selected, {
      currentPage: () => ({ page: state.page, total: 1 }),
      pagePrev: scene.pagePrev,
      pageNext: scene.pageNext,
      unlockBanner: scene.unlockBanner
    });
    const current = binding();
    expect(current.content?.[0].text).toBe('Unlocked: Spinosaurus');
    expect(current.content?.[1].heading).toBe('ALPHA');
    expect(current.content?.map((s) => s.text).join(' ')).toContain('Page 1/1');
  });
});
