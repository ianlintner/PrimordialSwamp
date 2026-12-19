import { describe, it, expect } from 'vitest';
import { NodeType } from '@/types/Encounter.types';
import {
  ensureReachableCombat,
  generateMapLayout,
  getNodeData,
  reachableMidNodes,
  SerializableMapNode
} from '@/utils/mapLayout';

function makeNode(id: string, type: NodeType, connections: string[] = []): SerializableMapNode {
  return {
    id,
    type,
    x: 0,
    y: 0,
    connections,
    data: getNodeData(type),
    visited: false,
    available: false
  };
}

function signature(nodes: SerializableMapNode[][]): string {
  return nodes.map((col) => col.map((n) => `${n.id}:${n.type}:${n.connections.join(',')}`).join('|')).join('//');
}

describe('mapLayout', () => {
  it('generates identical maps for the same seed and different maps across seeds', () => {
    expect(signature(generateMapLayout('repeat-me'))).toBe(signature(generateMapLayout('repeat-me')));
    const signatures = new Set(
      Array.from({ length: 20 }, (_, i) => signature(generateMapLayout(`seed-${i}`)))
    );
    expect(signatures.size).toBeGreaterThan(1);
  });

  it('centres the three map rows in the playable viewport', () => {
    const map = generateMapLayout('layout-seed');
    const rows = map[1].map((node: SerializableMapNode) => node.y);
    expect(rows).toEqual([190, 350, 510]);
    // Single-node columns (start and boss) sit in the middle row.
    expect(map[0][0].y).toBe(350);
    expect(map[4][0].y).toBe(350);
    // Node markers (62px diameter + halo) stay clear of the header and the
    // bottom-left back button on a 720px canvas.
    expect(Math.min(...map.flat().map((node: SerializableMapNode) => node.y))).toBeGreaterThan(140);
    expect(Math.max(...map.flat().map((node: SerializableMapNode) => node.y))).toBeLessThan(640);
  });

  it('keeps start combat, boss, and a reachable mid-run fight across many seeds', () => {
    const seeds = Array.from({ length: 600 }, (_, i) => `seed-${i}`).concat('ps-play-4-resume');
    for (const seed of seeds) {
      const map = generateMapLayout(seed);
      expect(map[0][0].type).toBe(NodeType.COMBAT);
      expect(map[4][0].type).toBe(NodeType.BOSS);
      const reachable = reachableMidNodes(map);
      expect(reachable.length).toBeGreaterThan(0);
      expect(
        reachable.some((n) => n.type === NodeType.COMBAT || n.type === NodeType.ELITE),
        `no reachable combat for seed ${seed}`
      ).toBe(true);
    }
  });

  it('promotes a reachable node for the exact CI 47675062784 topology', () => {
    const nodes: SerializableMapNode[][] = [
      [makeNode('0-0', NodeType.COMBAT, ['1-0', '1-2'])],
      [
        makeNode('1-0', NodeType.EVENT, ['2-1', '2-0']),
        makeNode('1-1', NodeType.EVENT),
        makeNode('1-2', NodeType.RESOURCE, ['2-0', '2-1'])
      ],
      [
        makeNode('2-0', NodeType.EVENT, ['3-2', '3-1']),
        makeNode('2-1', NodeType.RESOURCE, ['3-2', '3-1']),
        makeNode('2-2', NodeType.COMBAT, ['3-0', '3-1'])
      ],
      [
        makeNode('3-0', NodeType.COMBAT, ['4-0']),
        makeNode('3-1', NodeType.REST, ['4-0']),
        makeNode('3-2', NodeType.RESOURCE, ['4-0'])
      ],
      [makeNode('4-0', NodeType.BOSS)]
    ];

    expect(reachableMidNodes(nodes).some((n) => n.type === NodeType.COMBAT)).toBe(false);
    expect(ensureReachableCombat(nodes)).toBe(true);
    const reachable = reachableMidNodes(nodes);
    const promoted = reachable.find((n) => n.type === NodeType.COMBAT);
    expect(promoted).toBeDefined();
    expect(promoted!.id).toBe('1-0');
    expect(promoted!.data).toEqual({ enemy: 'random' });
  });
});
