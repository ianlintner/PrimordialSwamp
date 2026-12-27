/**
 * The one-way rule of the map: taking a stop closes its own column and every
 * column before it for the rest of the run.
 *
 * `available` is the only thing that says whether a stop is open. The save
 * (GameStateManager) and the screen (MapScene) both close stops through
 * `retirePastColumns`, so mouse, touch, keys and the portrait list agree.
 */

interface Stop {
  id: string;
  available: boolean;
}

/** Column of a stop id ("<column>-<row>"), or undefined for anything else. */
export function nodeColumn(nodeId: unknown): number | undefined {
  const match = typeof nodeId === 'string' ? /^(\d+)-\d+$/.exec(nodeId) : null;
  return match ? Number(match[1]) : undefined;
}

/**
 * Column of the furthest stop the run has taken, or -1 before its first one.
 *
 * `currentNodeId` does not count: a new run has '0-0' there without having
 * been to that stop. A saved depth that is no whole number is ignored.
 */
export function takenColumn(run?: { depth?: number; nodesVisited?: string[] } | null): number {
  const visited = Array.isArray(run?.nodesVisited) ? run.nodesVisited : [];
  const depth = run?.depth ?? 0;
  return Math.max(-1, Number.isInteger(depth) ? depth - 1 : -1, ...visited.map((id) => nodeColumn(id) ?? -1));
}

/**
 * Close every stop up to and including `column` and return the ones that were
 * open. `keepId` stays open: a reload has to come back to an encounter that is
 * not decided yet.
 */
export function retirePastColumns<T extends Stop>(nodes: T[][], column: number, keepId?: string): T[] {
  const closed = nodes.slice(0, column + 1).flat().filter((stop) => stop?.available && stop.id !== keepId);
  for (const stop of closed) stop.available = false;
  return closed;
}
