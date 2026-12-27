/**
 * Once a stop is taken, the column it belongs to and every earlier column are
 * closed for the rest of the run. There is no going back: depth and the map's
 * only selectable stops must always move forward.
 *
 * Pure and Phaser-free so both GameStateManager (persisted availability) and
 * MapScene (live visuals / keyboard and portrait routes) can share one rule.
 */

/** Node ids are "<column>-<row>", both non-negative integers. */
const NODE_ID = /^(\d+)-(\d+)$/;

interface ProgressNode {
  available: boolean;
  visited?: boolean;
  id?: string;
}

/** Column component of a map node id, or undefined for a malformed id. */
export function nodeColumn(nodeId: unknown): number | undefined {
  if (typeof nodeId !== 'string') return undefined;
  const match = NODE_ID.exec(nodeId);
  return match ? Number.parseInt(match[1], 10) : undefined;
}

/** True when `value` is a usable column index. */
export function isColumn(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Column an entry of a saved map belongs to: the node's own id first, its
 * position in the saved columns as a fallback (older saves may omit ids).
 */
export function nodeGridColumn(grid: ProgressNode[][] | undefined, col: number, row: number): number {
  const id = grid?.[col]?.[row]?.id;
  return nodeColumn(id) ?? col;
}

/**
 * Close `takenColumn` and every earlier column, leaving only `keepId` (the
 * uncommitted stop a mid-encounter reload must still be able to return to)
 * lit. An open stop in a later column is left alone: the player may be mid-
 * encounter there, so the save being repaired says where the run really is.
 */
export function retirePastColumns<T extends ProgressNode>(
  nodes: T[][],
  takenColumn: number,
  keepId?: string
): boolean {
  if (!isColumn(takenColumn)) return false;
  let changed = false;
  for (let col = 0; col < nodes.length && col <= takenColumn; col++) {
    for (let row = 0; row < (nodes[col]?.length ?? 0); row++) {
      const node = nodes[col][row];
      if (!node || node.available !== true) continue;
      if (keepId && node.id === keepId) continue;
      node.available = false;
      changed = true;
    }
  }
  return changed;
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
  if (!node || node.available !== true || node.visited === true) return false;
  const col = nodeColumn(nodeId);
  if (col === undefined) return false;
  // A non-finite frontier can only come from an unreadable save: fail closed.
  return isColumn(furthestColumn) && col >= furthestColumn;
}

/**
 * The furthest column the run has reached: the live frontier that gates entry
 * and the depth shown on the HUD. It never decreases — every source is clamped
 * against the previous value, and unreadable sources are ignored instead of
 * poisoning it with NaN. `sources` may be numeric columns, or node ids whose
 * column is parsed by the one validated parser.
 */
export function frontierColumn(sources: unknown[], previous: unknown = -1): number {
  let frontier = isColumn(previous) ? previous : -1;
  for (const source of sources) {
    const col = typeof source === 'string' ? nodeColumn(source) : source;
    if (isColumn(col)) frontier = Math.max(frontier, col);
  }
  return Math.max(0, frontier);
}
