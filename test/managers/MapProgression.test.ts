import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GameStateManager } from '@/managers/GameStateManager';
import { DinosaurType } from '@/types/Dinosaur.types';
import { nodeColumn, retirePastColumns, takenColumn } from '@/utils/mapProgress';

function stop(id: string, connections: string[] = []) {
  return { id, available: id === '0-0', visited: false, connections };
}

/** A new run on a small map: 0-0 leads to 1-0 and 1-1, and both lead to 2-0. */
function newRun(): GameStateManager {
  (GameStateManager as any).instance = undefined;
  const manager = GameStateManager.getInstance();
  manager.startNewRun(DinosaurType.DEINONYCHUS, 'one-way-seed');
  manager.setMapNodes([
    [stop('0-0', ['1-0', '1-1'])],
    [stop('1-0', ['2-0']), stop('1-1', ['2-0'])],
    [stop('2-0')]
  ]);
  return manager;
}

/** What the last save holds. */
function saved(): any {
  return JSON.parse(vi.mocked(localStorage.setItem).mock.calls.at(-1)![1]);
}

/** A page reload with this save. */
function reload(save = saved()): GameStateManager {
  vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(save));
  (GameStateManager as any).instance = undefined;
  return GameStateManager.getInstance();
}

function open(manager: GameStateManager): string[] {
  return manager.getMapNodes().flat().filter((node) => node.available && !node.visited).map((node) => node.id);
}

describe('one-way map', () => {
  beforeEach(() => {
    vi.mocked(localStorage.getItem).mockReturnValue(null);
  });

  it('closes the stop that was not chosen and everything before it', () => {
    const manager = newRun();
    manager.completeCombatNode('0-0');
    expect(open(manager)).toEqual(['1-0', '1-1']);

    manager.completeCombatNode('1-0');
    expect(open(manager)).toEqual(['2-0']);
    expect(open(reload())).toEqual(['2-0']);
  });

  it('keeps the first stop open when the page reloads before it is taken', () => {
    newRun();
    const manager = reload();
    expect(open(manager)).toEqual(['0-0']);
    expect(manager.getCurrentRun()?.depth).toBe(0);
  });

  it('comes back to the encounter that was under way', () => {
    const manager = newRun();
    manager.completeCombatNode('0-0');
    // What MapScene saves when the player walks into 1-0.
    retirePastColumns(manager.getMapNodes(), 1, '1-0');
    manager.saveState();
    expect(open(reload())).toEqual(['1-0']);
  });

  it('never lowers the depth', () => {
    const manager = newRun();
    manager.visitNode('2-0');
    manager.visitNode('0-0');
    expect(manager.getCurrentRun()?.depth).toBe(3);
    expect(manager.getMetaProgress().statistics.deepestDepth).toBe(3);
  });

  it('closes the stops an old save left open behind the run, but not the one ahead', () => {
    const manager = newRun();
    manager.completeCombatNode('0-0');
    manager.completeCombatNode('1-0');
    const old = saved();
    old.currentRun.mapNodes[0][0].available = true;
    old.currentRun.mapNodes[1][1].available = true;
    expect(open(reload(old))).toEqual(['2-0']);
  });

  it.each([undefined, null, 1.5, -4])('takes the depth from the visited stops when the save says %s', (depth) => {
    const manager = newRun();
    manager.completeCombatNode('0-0');
    manager.completeCombatNode('1-0');
    const damaged = saved();
    damaged.currentRun.depth = depth;
    const reloaded = reload(damaged);
    expect(reloaded.getCurrentRun()?.depth).toBe(2);
    expect(open(reloaded)).toEqual(['2-0']);
  });

  it('keeps the profile when the map of a save is damaged', () => {
    const manager = newRun();
    manager.completeCombatNode('0-0');
    const damaged = saved();
    damaged.metaProgress.totalRuns = 7;
    damaged.currentRun.mapNodes = [null, [null]];
    damaged.currentRun.nodesVisited = 'lost';
    expect(reload(damaged).getMetaProgress().totalRuns).toBe(7);
  });

  it('keeps the frontier of a real pre-fix save, where depth has its stops in nodesVisited', () => {
    // The old client advanced depth through applyVisit, which always pushed the
    // stop id too. A save written before the one-way rule therefore carries the
    // visited stops that justify its depth, and resumes at the same frontier
    // rather than being clamped backwards.
    const manager = newRun();
    manager.completeCombatNode('0-0');
    manager.completeCombatNode('1-0');
    const old = saved();
    expect(old.currentRun.depth).toBe(2);
    expect(old.currentRun.nodesVisited).toEqual(['0-0', '1-0']);
    // Stops behind the run that the old client left open.
    old.currentRun.mapNodes[0][0].available = true;
    old.currentRun.mapNodes[1][0].available = true;
    const reloaded = reload(old);
    expect(reloaded.getCurrentRun()?.depth).toBe(2);
    expect(open(reloaded)).toEqual(['2-0']);
  });

  it('saves a fossil stop and the stops it opens in one write', () => {
    const manager = newRun();
    const writes = vi.mocked(localStorage.setItem).mock.calls.length;
    manager.completeNode('0-0');
    expect(vi.mocked(localStorage.setItem).mock.calls.length).toBe(writes + 1);
    expect(open(reload())).toEqual(['1-0', '1-1']);
  });
});

describe('takenColumn', () => {
  it('is -1 for a new run, although its current node is 0-0', () => {
    const run = newRun().getCurrentRun();
    expect(run?.currentNodeId).toBe('0-0');
    expect(takenColumn(run)).toBe(-1);
    expect(takenColumn(null)).toBe(-1);
  });
});

describe('nodeColumn', () => {
  it('reads the column of a stop id and nothing else', () => {
    expect(nodeColumn('12-3')).toBe(12);
    for (const id of ['1-', '1x-0', '-1-0', ' 2-0 ', '', undefined, 3]) expect(nodeColumn(id)).toBeUndefined();
  });
});
