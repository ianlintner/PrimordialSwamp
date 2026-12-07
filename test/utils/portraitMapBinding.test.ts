import { describe, expect, it, vi } from 'vitest';
import { portraitMapBinding, type MapBindingNode, type MapBindingState } from '../../src/utils/portraitMapBinding';

function node(id: string, type: MapBindingNode['type'], column: number, available = true): MapBindingNode {
  return { id, type, available, column };
}

function state(overrides: Partial<MapBindingState> = {}): MapBindingState {
  return {
    sceneActive: true,
    depth: 1,
    biome: 'Swamp',
    health: 42,
    maxHealth: 60,
    stamina: 30,
    maxStamina: 70,
    fossils: 7,
    nodes: [],
    ...overrides
  };
}

describe('portraitMapBinding', () => {
  it('shows depth, biome, vitals, fossils and legend guidance at the readable floor', () => {
    const binding = portraitMapBinding(() => state({ nodes: [node('1-0', 'combat', 0)] }), vi.fn());
    const current = binding();
    expect(current.scene).toBe('MapScene');
    expect(current.decision).toMatch(/Depth 1\/5/);
    expect(current.decision).toMatch(/Swamp/);
    expect(current.decision).toMatch(/42\/60/);
    expect(current.decision).toMatch(/30\/70/);
    expect(current.decision).toMatch(/7 fossils/i);
    expect((current.content ?? []).map((section) => `${section.heading} ${section.text}`).join(' '))
      .toMatch(/legend/i);
  });

  it('offers one action per available node plus Back to Menu, labeled by type and column', () => {
    const binding = portraitMapBinding(() => state({
      nodes: [node('1-0', 'combat', 1), node('1-1', 'rest', 1), node('1-2', 'boss', 1, false)]
    }), vi.fn());
    const current = binding();
    expect(current.actions.map((action) => action.id)).toEqual(['node_1-0', 'node_1-1', 'back']);
    expect(current.actions[0].label).toMatch(/combat/i);
    expect(current.actions[0].label).toMatch(/column 2/i);
    expect(current.actions.every((action) => action.enabled)).toBe(true);
  });

  it('routes node taps through the scene handler and refuses actions after exit', () => {
    // The scene's selectNode owns the transition latch; the binding only routes.
    let transitions = 0;
    let active = true;
    const selectNode = vi.fn(() => { if (active && transitions === 0) transitions++; });
    const binding = portraitMapBinding(() => state({
      sceneActive: active,
      nodes: [node('1-0', 'combat', 0)]
    }), selectNode);
    const current = binding();
    current.actions[0].activate();
    current.actions[0].activate();
    expect(selectNode).toHaveBeenCalledTimes(2);
    expect(transitions).toBe(1);
    expect(selectNode).toHaveBeenCalledWith('1-0');

    active = false;
    expect(binding().actions[0].enabled).toBe(false);
    binding().actions[0].activate();
    expect(selectNode).toHaveBeenCalledTimes(2);
  });
});
