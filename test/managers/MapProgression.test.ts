import { describe, expect, it, beforeEach, vi } from 'vitest';
import { GameStateManager } from '@/managers/GameStateManager';
import { DinosaurType } from '@/types/Dinosaur.types';
import { canEnterNode, nodeColumn, retirePastColumns } from '@/utils/mapProgress';

function resetManager(): void {
  (GameStateManager as any).instance = undefined;
}

function twoStopMap() {
  return [
    [{ id: '0-0', available: true, visited: false, connections: ['1-0', '1-1'] }],
    [
      { id: '1-0', available: false, visited: false, connections: ['2-0'] },
      { id: '1-1', available: false, visited: false, connections: ['2-0'] }
    ],
    [{ id: '2-0', available: false, visited: false, connections: [] }]
  ];
}

describe('one-way map progress', () => {
  beforeEach(() => {
    resetManager();
  });

  it('retires the unchosen stop in the taken column and every earlier column', () => {
    const manager = GameStateManager.getInstance();
    manager.startNewRun(DinosaurType.DEINONYCHUS, 'one-way-seed');
    manager.setMapNodes(twoStopMap());
    // Simulate reaching column 1 with one of its two stops.
    manager.setMapNodes([[{ id: '0-0', available: false, visited: true, connections: [] }],
      ...twoStopMap().slice(1)]);
    manager.getMapNodes()[1][0].available = true;

    manager.completeCombatNode('1-0');

    const nodes = manager.getMapNodes();
    expect(nodes[1][0].visited).toBe(true);
    expect(nodes[1][1].available).toBe(false);
    expect(nodes[0][0].available).toBe(false);
    expect(nodes[2][0].available).toBe(true);
    expect(manager.getCurrentRun()?.depth).toBe(2);
  });

  it('keeps depth monotonic when an earlier stop is visited later', () => {
    const manager = GameStateManager.getInstance();
    manager.startNewRun(DinosaurType.DEINONYCHUS, 'depth-monotonic-seed');
    manager.setMapNodes(twoStopMap());

    manager.visitNode('2-0');
    expect(manager.getCurrentRun()?.depth).toBe(3);
    manager.visitNode('0-0');
    expect(manager.getCurrentRun()?.depth).toBe(3);
    expect(manager.getMetaProgress().statistics.deepestDepth).toBe(3);
  });

  it('persists closed columns and does not reopen them on reload', () => {
    const manager = GameStateManager.getInstance();
    manager.startNewRun(DinosaurType.ANKYLOSAURUS, 'one-way-reload-seed');
    manager.setMapNodes(twoStopMap());
    manager.getMapNodes()[1][0].available = true;
    manager.completeCombatNode('1-0');

    const calls = vi.mocked(localStorage.setItem).mock.calls;
    vi.mocked(localStorage.getItem).mockReturnValue(calls[calls.length - 1][1]);
    resetManager();

    const reloaded = GameStateManager.getInstance();
    const nodes = reloaded.getMapNodes();
    expect(nodes[1][0].visited).toBe(true);
    expect(nodes[1][1].available).toBe(false);
    expect(nodes[0][0].available).toBe(false);
    expect(reloaded.getCurrentRun()?.depth).toBe(2);
  });

  it('loads an old save with a stale lit stop without losing the run', () => {
    const manager = GameStateManager.getInstance();
    manager.startNewRun(DinosaurType.DEINONYCHUS, 'legacy-one-way-seed');
    manager.setMapNodes(twoStopMap());
    manager.visitNode('1-0');
    const calls = vi.mocked(localStorage.setItem).mock.calls;
    const legacy = JSON.parse(calls[calls.length - 1][1]);
    // A save from before this rule still has the sibling lit.
    legacy.currentRun.mapNodes[1][1].available = true;
    legacy.currentRun.currentNodeId = '1-0';
    vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(legacy));
    resetManager();

    const reloaded = GameStateManager.getInstance();
    expect(reloaded.getCurrentRun()?.seed).toBe('legacy-one-way-seed');
    expect(reloaded.getMapNodes()[1][1].available).toBe(true);
    // The scene sanitises legacy availability on load via retirePastColumns.
    retirePastColumns(reloaded.getMapNodes(), 1);
    expect(reloaded.getMapNodes()[1][1].available).toBe(false);
    expect(reloaded.getCurrentRun()?.depth).toBe(2);
  });
});

describe('map progress helpers', () => {
  it('keeps the selected deferred stop lit until its outcome is committed', () => {
    const stops = [
      [{ id: '0-0', available: true }],
      [{ id: '1-0', available: true }, { id: '1-1', available: true }]
    ];
    expect(retirePastColumns(stops, 1, '1-1')).toBe(true);
    expect(stops[0][0].available).toBe(false);
    expect(stops[1][0].available).toBe(false);
    expect(stops[1][1].available).toBe(true);
  });

  it('gates stale routes by column as well as by the lit flag', () => {
    const lit = { available: true, visited: false };
    expect(canEnterNode(lit, '1-0', 1)).toBe(true);
    expect(canEnterNode(lit, '0-0', 1)).toBe(false);
    expect(canEnterNode({ ...lit, visited: true }, '1-0', 1)).toBe(false);
    expect(canEnterNode({ ...lit, available: false }, '1-0', 1)).toBe(false);
    expect(nodeColumn('bad')).toBeUndefined();
  });
});
