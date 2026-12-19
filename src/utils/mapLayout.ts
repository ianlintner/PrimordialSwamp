import { SeededRandom } from './SeededRandom';
import { NodeType } from '../types/Encounter.types';

export interface SerializableMapNode {
  id: string;
  type: NodeType;
  x: number;
  y: number;
  connections: string[];
  data: Record<string, unknown>;
  visited: boolean;
  available: boolean;
}

export const MAP_COLUMNS = 5;
export const NODES_PER_COLUMN = [1, 3, 3, 3, 1] as const;

const MAP_START_X = 100;
// Three rows centred in the playable area below the header and above the
// bottom-left back button (rows land at y≈190, 350, 510 on a 720px canvas).
const MAP_START_Y = 190;
const COLUMN_SPACING = 180;
const NODE_SPACING = 160;

export function getNodeData(type: NodeType): Record<string, unknown> {
  switch (type) {
    case NodeType.COMBAT:
    case NodeType.ELITE:
      return { enemy: 'random' };
    case NodeType.BOSS:
      return { enemy: 'boss' };
    case NodeType.RESOURCE:
      return { resourceType: 'fossil' };
    case NodeType.EVENT:
      return { eventId: 'random' };
    case NodeType.REST:
      return { healAmount: 30 };
    default:
      return {};
  }
}

/** Node types reachable from 0-0 in columns 1..3 (inclusive). */
export function reachableMidNodes(
  nodes: SerializableMapNode[][]
): SerializableMapNode[] {
  const byId = new Map<string, SerializableMapNode>();
  nodes.forEach((column) => column.forEach((node) => byId.set(node.id, node)));
  const start = byId.get('0-0');
  if (!start) return [];

  const queue = [start];
  const seen = new Set<string>([start.id]);
  const reachable: SerializableMapNode[] = [];
  while (queue.length > 0) {
    const node = queue.shift()!;
    for (const id of node.connections) {
      if (seen.has(id)) continue;
      const target = byId.get(id);
      if (!target) continue;
      seen.add(id);
      queue.push(target);
      const col = Number(id.split('-')[0]);
      if (col >= 1 && col <= MAP_COLUMNS - 2) reachable.push(target);
    }
  }
  return reachable;
}

/**
 * Guarantee at least one reachable combat/elite node before the boss by
 * promoting the lowest-column reachable node deterministically.
 */
export function ensureReachableCombat(nodes: SerializableMapNode[][]): boolean {
  const reachable = reachableMidNodes(nodes);
  if (reachable.some((n) => n.type === NodeType.COMBAT || n.type === NodeType.ELITE)) {
    return false;
  }
  const target = reachable.reduce<SerializableMapNode | undefined>(
    (best, node) => (!best || Number(node.id.split('-')[0]) < Number(best.id.split('-')[0]) ? node : best),
    undefined
  );
  if (!target) return false;
  target.type = NodeType.COMBAT;
  target.data = getNodeData(NodeType.COMBAT);
  return true;
}

/** Pure, deterministic map generation consumed by MapScene. */
export function generateMapLayout(seed: string): SerializableMapNode[][] {
  const rng = new SeededRandom(seed);
  const nodes: SerializableMapNode[][] = [];

  for (let col = 0; col < MAP_COLUMNS; col++) {
    nodes[col] = [];
    const count = NODES_PER_COLUMN[col];
    const columnX = MAP_START_X + col * COLUMN_SPACING;
    for (let row = 0; row < count; row++) {
      let type: NodeType;
      if (col === 0) {
        type = NodeType.COMBAT;
      } else if (col === MAP_COLUMNS - 1) {
        type = NodeType.BOSS;
      } else if (col >= 2 && rng.chance(0.2)) {
        type = NodeType.ELITE;
      } else {
        const roll = rng.next();
        if (roll < 0.5) type = NodeType.COMBAT;
        else if (roll < 0.7) type = NodeType.RESOURCE;
        else if (roll < 0.85) type = NodeType.EVENT;
        else type = NodeType.REST;
      }
      nodes[col].push({
        id: `${col}-${row}`,
        type,
        x: columnX,
        y: MAP_START_Y + row * NODE_SPACING + ((3 - count) * NODE_SPACING) / 2,
        connections: [],
        data: getNodeData(type),
        visited: false,
        available: col === 0
      });
    }
  }

  for (let col = 0; col < nodes.length - 1; col++) {
    const currentColumn = nodes[col];
    const nextColumn = nodes[col + 1];
    const count = nextColumn.length === 1 ? 1 : Math.min(2, nextColumn.length);
    for (const node of currentColumn) {
      const shuffled = rng.shuffle([...nextColumn]);
      node.connections = shuffled.slice(0, count).map((target) => target.id);
    }
  }

  ensureReachableCombat(nodes);
  return nodes;
}
