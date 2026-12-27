import { describe, expect, it, vi, beforeEach } from 'vitest';

/**
 * Real MapScene.selectNode driven with minimal Phaser stubs. All four entry
 * paths read the same `available`/`visited` flags, so this one gate covers
 * mouse, touch, keyboard and portrait routes.
 */
vi.mock('phaser', () => ({
  default: { Scene: class {}, Math: { Clamp: (v: number) => v } }
}));
vi.mock('../../src/utils/Constants', () => ({
  SCENE_KEYS: {
    MAP: 'MapScene', MENU: 'MenuScene', COMBAT: 'CombatScene', REST: 'RestScene',
    VICTORY: 'VictoryScene', HOWTO: 'HowToScene'
  },
  GAME_CONFIG: { WIDTH: 1280, HEIGHT: 720, COLORS: { BACKGROUND: 0 } },
  hexToColorString: (color: number) => `#${color.toString(16)}`
}));
vi.mock('../../src/audio/Sfx', () => ({ Sfx: { getInstance: () => ({ play: vi.fn() }) } }));
vi.mock('../../src/utils/transition', () => ({ fadeInScene: vi.fn(), fadeToScene: vi.fn() }));
vi.mock('../../src/art/MapIcons', () => ({ drawMapNodeIcon: vi.fn() }));
vi.mock('../../src/art/BiomeArt', () => ({ createMapBackdrop: vi.fn(), updateBackdrop: vi.fn() }));
vi.mock('../../src/input/muteButton', () => ({ createMuteButton: vi.fn() }));
vi.mock('../../src/input/menuNavigation', () => ({ enableMenuNavigation: vi.fn() }));
vi.mock('../../src/utils/RunCompletion', () => ({ buildVictorySummary: vi.fn(), isRunComplete: () => false }));
vi.mock('../../src/utils/RunStats', () => ({ getRunMaxStats: () => ({ maxHp: 100, maxStamina: 100 }) }));
vi.mock('../../src/systems/TraitEffects', () => ({ getTrait: vi.fn() }));
vi.mock('../../src/utils/mapEventOutcome', () => ({
  medicinalPlantsOutcome: vi.fn(), nestOutcome: vi.fn(), stormOutcome: vi.fn()
}));
vi.mock('../../src/systems/Biomes', () => ({
  biomeName: (b: string) => b,
  normalizeBiome: (b?: string) => b ?? 'coastal-wetlands',
  biomeAccentColor: () => '#59D9CA'
}));
vi.mock('../../src/ui/portraitShell', () => ({ refreshPortraitBinding: vi.fn() }));
// The real binding runs under the scene test, with only the action list
// flattened to the fake nodes the stub scene exposes.
vi.mock('../../src/utils/portraitMapBinding', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/portraitMapBinding')>();
  return {
    portraitMapBinding: (readState: any, select: any) => {
      const real = actual.portraitMapBinding(readState, select);
      return () => ({
        ...real(),
        actions: [
          ...readState().nodes.filter((n: any) => n.available)
            .map((n: any) => ({ id: `node_${n.id}`, activate: () => select(n.id) })),
          { id: 'back', activate: () => undefined }
        ]
      });
    }
  };
});

import { MapScene } from '../../src/scenes/MapScene';
import { GameStateManager } from '../../src/managers/GameStateManager';
import { DinosaurType } from '../../src/types/Dinosaur.types';
import { BiomeType, NodeType } from '../../src/types/Encounter.types';

function circle(): any {
  const obj: any = {};
  for (const method of ['disableInteractive', 'setInteractive', 'setFillStyle', 'setScale']) {
    obj[method] = vi.fn(() => obj);
  }
  obj.on = vi.fn();
  return obj;
}

function uiNode(id: string, type: NodeType, available: boolean, connections: string[] = []) {
  const hit = circle();
  const ring = { destroy: vi.fn() };
  const ringName = `ring:${id}`;
  return {
    id, type, x: 0, y: 0, connections, data: {}, visited: false, available,
    visual: {
      getAt: () => hit,
      getByName: (name: string) => (name === ringName ? ring : undefined),
      setAlpha: vi.fn()
    },
    hit, ring
  };
}

function makeScene(): any {
  const scene: any = new MapScene();
  scene.transitioning = false;
  scene.currentColumn = 0;
  scene.nodes = [
    [uiNode('0-0', NodeType.COMBAT, false, ['1-0', '1-1'])],
    [uiNode('1-0', NodeType.RESOURCE, true), uiNode('1-1', NodeType.RESOURCE, true)]
  ];
  const graphics: any = {
    lineStyle: vi.fn(), lineBetween: vi.fn(), destroy: vi.fn(),
    setName: vi.fn(() => graphics), setDepth: vi.fn(() => graphics), commandBuffer: []
  };
  scene.add = { graphics: () => ({ ...graphics, setName: () => graphics, setDepth: () => graphics }) };
  scene.children = { getByName: () => null };
  scene.tweens = { add: vi.fn(() => ({ remove: vi.fn() })) };
  scene.scene = { isActive: () => true, start: vi.fn() };
  scene.input = { enabled: true, keyboard: { on: vi.fn() } };
  scene.updateStatsPanel = vi.fn();
  scene.showMessage = vi.fn();
  return scene;
}

describe('MapScene one-way stops', () => {
  beforeEach(() => {
    (GameStateManager as any).instance = undefined;
    const manager = GameStateManager.getInstance();
    manager.startNewRun(DinosaurType.DEINONYCHUS, 'scene-one-way-seed', BiomeType.COASTAL_WETLANDS);
    manager.setMapNodes([
      [{ id: '0-0', available: false, visited: true, connections: ['1-0', '1-1'], type: NodeType.COMBAT }],
      [{ id: '1-0', available: true, visited: false, connections: [], type: NodeType.RESOURCE },
       { id: '1-1', available: true, visited: false, connections: [], type: NodeType.RESOURCE }]
    ]);
  });

  it('darkens the sibling stop and refuses it through every route', () => {
    const scene = makeScene();
    const chosen = scene.nodes[1][0];
    const other = scene.nodes[1][1];
    const portrait = scene.getPortraitBinding()();
    expect(portrait.actions.map((a: any) => a.id)).toEqual(['node_1-0', 'node_1-1', 'back']);

    scene.selectNode(chosen);

    expect(chosen.visited).toBe(true);
    expect(other.available).toBe(false);
    expect(other.hit.disableInteractive).toHaveBeenCalled();
    expect(other.ring.destroy).toHaveBeenCalled();
    expect(other.visual.setAlpha).toHaveBeenCalledWith(0.6);
    expect(scene.currentColumn).toBe(1);

    const after = scene.getPortraitBinding()();
    expect(after.actions.map((a: any) => a.id)).not.toContain('node_1-1');
    // A stale portrait callback cannot re-enter the closed stop.
    scene.selectNode(other);
    expect(other.visited).toBe(false);
    expect(GameStateManager.getInstance().getCurrentRun()?.depth).toBe(2);
  });

  it('keeps an uncommitted encounter stop lit for a mid-fight reload', () => {
    const scene = makeScene();
    const fight = scene.nodes[1][0];
    const other = scene.nodes[1][1];
    fight.type = NodeType.COMBAT;
    other.type = NodeType.COMBAT;

    scene.selectNode(fight);

    expect(fight.available).toBe(true);
    expect(fight.visited).toBe(false);
    expect(other.available).toBe(false);
    expect(GameStateManager.getInstance().getCurrentRun()?.nodesVisited).not.toContain('1-0');
    expect(GameStateManager.getInstance().getCurrentRun()?.depth).toBe(0);
    const saved = GameStateManager.getInstance().getMapNodes();
    expect(saved[1][0].available).toBe(true);
    expect(saved[1][1].available).toBe(false);
  });

  it('a reused scene starts the next run at its first column, not the last run depth', () => {
    const scene = makeScene();
    // The scene instance came back from a run that reached depth 3.
    scene.currentColumn = 2;
    (GameStateManager as any).instance = undefined;
    const manager = GameStateManager.getInstance();
    manager.startNewRun(DinosaurType.DEINONYCHUS, 'second-run-seed', BiomeType.COASTAL_WETLANDS);
    manager.setMapNodes([
      [{ id: '0-0', available: true, visited: false, connections: ['1-0'], type: NodeType.COMBAT }],
      [{ id: '1-0', available: false, visited: false, connections: [], type: NodeType.RESOURCE }]
    ]);

    // init() re-derives the frontier from the run being entered.
    scene.init({ dinosaur: DinosaurType.DEINONYCHUS });
    expect(scene.currentColumn).toBe(0);

    const first = scene.nodes[0][0];
    first.available = true;
    first.type = NodeType.RESOURCE;
    scene.selectNode(first);
    expect(first.visited).toBe(true);
    expect(GameStateManager.getInstance().getCurrentRun()?.depth).toBe(1);
  });

  it('a reused scene ignores a damaged saved depth instead of poisoning the frontier', () => {
    const scene = makeScene();
    scene.currentColumn = 2;
    (GameStateManager as any).instance = undefined;
    const manager = GameStateManager.getInstance();
    manager.startNewRun(DinosaurType.DEINONYCHUS, 'damaged-depth-seed', BiomeType.COASTAL_WETLANDS);
    manager.setMapNodes([
      [{ id: '0-0', available: true, visited: false, connections: ['1-0'], type: NodeType.COMBAT }],
      [{ id: '1-0', available: false, visited: false, connections: [], type: NodeType.RESOURCE }]
    ]);
    // A damaged save: NaN (or Infinity, a float) is not a column.
    (manager.getCurrentRun() as any).depth = Number.NaN;

    scene.init({ dinosaur: DinosaurType.DEINONYCHUS });
    expect(scene.currentColumn).toBe(0);
    expect(Number.isFinite(scene.liveFrontierColumn())).toBe(true);

    const first = scene.nodes[0][0];
    first.available = true;
    first.type = NodeType.RESOURCE;
    scene.selectNode(first);
    expect(first.visited).toBe(true);
  });

  it('refuses a passed stop even when its own handler is stale and the frontier is read live', () => {
    const scene = makeScene();
    const chosen = scene.nodes[1][0];
    const other = scene.nodes[1][1];
    scene.selectNode(chosen);
    const depth = GameStateManager.getInstance().getCurrentRun()?.depth;
    // The sibling is dark. Even if a stale piece of UI still routes into it
    // (an old keyboard index or a retained portrait button), the scene gate
    // refuses it: the frontier is read from the run, not from the button.
    scene.selectNode(other);
    expect(other.visited).toBe(false);
    expect(GameStateManager.getInstance().getCurrentRun()?.depth).toBe(depth);
    expect(scene.currentColumn).toBe(1);
    // A stop ahead of the frontier is still enterable, so the refusal is not
    // "nothing ever works".
    const ahead = uiNode('2-0', NodeType.RESOURCE, true, []);
    scene.nodes.push([ahead]);
    scene.selectNode(ahead);
    expect(ahead.visited).toBe(true);
    expect(GameStateManager.getInstance().getCurrentRun()?.depth).toBe(3);
  });

  it('does not darken stops that are only ahead of the run', () => {
    const scene = makeScene();
    const future = uiNode('2-0', NodeType.COMBAT, false, []);
    scene.nodes.push([future]);
    // A stop in a later column that is still unvisited stays at future alpha
    // when a column behind it is taken.
    scene.selectNode(scene.nodes[1][0]);
    expect(future.visual.setAlpha).not.toHaveBeenCalledWith(0.6);
    expect(future.hit.disableInteractive).not.toHaveBeenCalled();
  });
});
