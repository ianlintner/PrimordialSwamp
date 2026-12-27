/**
 * Once a stop is taken, the column it belongs to and every earlier column are
 * closed for the rest of the run. There is no going back: depth and the map's
 * only selectable stops must always move forward.
 *
 * Pure and Phaser-free so both GameStateManager (persisted availability) and
 * MapScene (live visuals / keyboard and portrait routes) can share one rule.
 */
export function retirePastColumns<T extends { available: boolean; id?: string }>(
  nodes: T[][],
  takenColumn: number,
  keepId?: string
): boolean {
  let changed = false;
  if (!Number.isInteger(takenColumn)) return changed;
  for (let col = 0; col < nodes.length && col <= takenColumn; col++) {
    for (const node of nodes[col]) {
      if (keepId && node.id === keepId) continue;
      if (node.available) {
        node.available = false;
        changed = true;
      }
    }
  }
  return changed;
}

/** Column index encoded in a map node id ("<column>-<row>"), or undefined. */
export function nodeColumn(nodeId: string): number | undefined {
  const col = Number.parseInt(String(nodeId).split('-')[0], 10);
  return Number.isInteger(col) && col >= 0 ? col : undefined;
}

/**
 * A stop may only be entered when it is still lit, unvisited, and not behind
 * the furthest column already reached. This closes the mouse, touch, keyboard
 * and portrait routes at the same gate as selectNode itself.
 */
export function canEnterNode<T extends { available: boolean; visited: boolean }>(
  node: T,
  nodeId: string,
  furthestColumn: number
): boolean {
  const col = nodeColumn(nodeId);
  return !!node.available && !node.visited && col !== undefined && col >= furthestColumn;
}
