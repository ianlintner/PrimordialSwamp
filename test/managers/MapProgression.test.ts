import { describe, expect, it, beforeEach, vi } from 'vitest';
import { GameStateManager } from '@/managers/GameStateManager';
import { DinosaurType } from '@/types/Dinosaur.types';
import { canEnterNode, frontierColumn, nodeColumn, retirePastColumns } from '@/utils/mapProgress';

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

  it('loads an old save with a stale lit stop and closes it on load', () => {
    const manager = GameStateManager.getInstance();
    manager.startNewRun(DinosaurType.DEINONYCHUS, 'legacy-one-way-seed');
    manager.setMapNodes(twoStopMap());
    manager.visitNode('1-0');
    const calls = vi.mocked(localStorage.setItem).mock.calls;
    const legacy = JSON.parse(calls[calls.length - 1][1]);
    // A save from before this rule carries no rule stamp, and it still has lit
    // stops behind the committed node: the sibling in the taken column and
    // one in column 0.
    delete legacy.currentRun.mapRule;
    legacy.currentRun.mapNodes[1][1].available = true;
    legacy.currentRun.mapNodes[1][0].available = true;
    legacy.currentRun.mapNodes[0][0].available = true;
    legacy.currentRun.currentNodeId = '1-0';
    vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(legacy));
    resetManager();

    const reloaded = GameStateManager.getInstance();
    const nodes = reloaded.getMapNodes();
    expect(reloaded.getCurrentRun()?.seed).toBe('legacy-one-way-seed');
    // The repair runs at load, so the persisted gate (`available`) and the
    // scene agree without waiting for a scene visit: every lit stop in a
    // column the run already took is dark.
    expect(nodes[1][1].available).toBe(false);
    expect(nodes[1][0].available).toBe(false);
    expect(nodes[0][0].available).toBe(false);
    expect(reloaded.getCurrentRun()?.depth).toBe(2);
  });

  it('repairs depth from the furthest lit stop when the saved depth is missing', () => {
    const manager = GameStateManager.getInstance();
    manager.startNewRun(DinosaurType.DEINONYCHUS, 'legacy-depth-seed');
    manager.setMapNodes(twoStopMap());
    manager.visitNode('0-0');
    const calls = vi.mocked(localStorage.setItem).mock.calls;
    const legacy = JSON.parse(calls[calls.length - 1][1]);
    delete legacy.currentRun.mapRule;
    legacy.currentRun.depth = undefined;
    legacy.currentRun.mapNodes[2][0].available = true;
    vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(legacy));
    resetManager();

    const reloaded = GameStateManager.getInstance();
    const run = reloaded.getCurrentRun();
    expect(Number.isFinite(run?.depth)).toBe(true);
    expect(run?.depth).toBeGreaterThanOrEqual(1);
  });

  it('commits a fossil/event stop with its successor unlock in one save', () => {
    const manager = GameStateManager.getInstance();
    manager.startNewRun(DinosaurType.DEINONYCHUS, 'fossil-commit-seed');
    manager.setMapNodes(twoStopMap());
    manager.getMapNodes()[1][0].available = true;
    manager.getMapNodes()[1][1].available = true;
    manager.getMapNodes()[0][0].available = false;
    manager.getMapNodes()[0][0].visited = true;
    const before = vi.mocked(localStorage.setItem).mock.calls.length;

    manager.completeNode('1-0');

    // Exactly one save at the commit: no intermediate snapshot with the
    // column closed and no successor lit.
    const calls = vi.mocked(localStorage.setItem).mock.calls;
    expect(calls.length).toBe(before + 1);
    const snap = JSON.parse(calls[calls.length - 1][1]);
    expect(snap.currentRun.nodesVisited).toContain('1-0');
    expect(snap.currentRun.depth).toBe(2);
    expect(snap.currentRun.currentNodeId).toBe('1-0');
    expect(snap.currentRun.mapNodes[1][0].visited).toBe(true);
    expect(snap.currentRun.mapNodes[1][0].available).toBe(false);
    expect(snap.currentRun.mapNodes[1][1].available).toBe(false);
    expect(snap.currentRun.mapNodes[2][0].available).toBe(true);

    // The same snapshot survives a reload with a route still playable.
    vi.mocked(localStorage.getItem).mockReturnValue(calls[calls.length - 1][1]);
    resetManager();
    const reloaded = GameStateManager.getInstance();
    const playable = reloaded.getMapNodes().flat().filter((node) => node.available && !node.visited);
    expect(playable.map((node) => node.id)).toEqual(['2-0']);
    expect(reloaded.getCurrentRun()?.depth).toBe(2);
  });

  it('does not treat a run written under the rule as a pre-rule save', () => {
    const manager = GameStateManager.getInstance();
    manager.startNewRun(DinosaurType.DEINONYCHUS, 'stamped-run-seed');
    manager.setMapNodes(twoStopMap());
    // A mid-encounter save: the run holds its own open stop and nothing else.
    manager.getMapNodes()[1][0].available = true;
    manager.setMapNodes(manager.getMapNodes());
    const calls = vi.mocked(localStorage.setItem).mock.calls;
    vi.mocked(localStorage.getItem).mockReturnValue(calls[calls.length - 1][1]);
    resetManager();

    const reloaded = GameStateManager.getInstance();
    expect(reloaded.getCurrentRun()?.mapRule).toBeTruthy();
    expect(reloaded.getMapNodes()[1][0].available).toBe(true);
    expect(reloaded.getCurrentRun()?.depth).toBeGreaterThanOrEqual(0);
  });

  it('reports a non-finite node id and keeps a finite frontier from a malformed save', () => {
    expect(nodeColumn('not-an-id')).toBeUndefined();
    expect(nodeColumn('1x-0')).toBeUndefined();
    expect(nodeColumn('1-')).toBeUndefined();
    expect(nodeColumn(undefined)).toBeUndefined();
    expect(nodeColumn(' 2-0 ')).toBeUndefined();
    expect(nodeColumn('2-0')).toBe(2);
    expect(frontierColumn([NaN, undefined, '3-1', 1])).toBe(3);
    expect(frontierColumn([NaN], 4)).toBe(4);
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
