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

/** How strongly the stop is drawn after everything that happened to it. */
function lastAlpha(stop: any): number {
  return stop.visual.setAlpha.mock.lastCall?.[0] ?? 1;
}

/** Draw the saved map again, like a reload or the way back from a fight. */
function redraw(scene: any): Record<string, number> {
  scene.add.circle = () => ({ ...circle(), setStrokeStyle() { return this; }, setName() { return this; }, setAlpha() { return this; } });
  scene.add.container = () => {
    const box: any = { getByName: () => undefined, getAt: () => circle(), add: vi.fn(), setName: vi.fn(), setAlpha: vi.fn() };
    box.setPosition = box.setDepth = () => box;
    return box;
  };
  scene.loadMap(JSON.parse(JSON.stringify(GameStateManager.getInstance().getMapNodes())));
  return Object.fromEntries(scene.nodes.flat().map((stop: any) => [stop.id, lastAlpha(stop)]));
}

function makeScene(): any {
  const scene: any = new MapScene();
  scene.transitioning = false;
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
    expect(lastAlpha(other)).toBeLessThan(lastAlpha(chosen));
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

  it('starts the next run at its first stop, although Phaser reuses the scene', () => {
    const scene = makeScene();
    scene.selectNode(scene.nodes[1][0]);
    expect(scene.currentColumn).toBe(1);

    GameStateManager.getInstance().startNewRun(DinosaurType.DEINONYCHUS, 'second-run-seed', BiomeType.COASTAL_WETLANDS);
    scene.nodes = [[uiNode('0-0', NodeType.RESOURCE, true, ['1-0'])], [uiNode('1-0', NodeType.RESOURCE, false)]];
    GameStateManager.getInstance().setMapNodes(
      scene.nodes.map((column: any[]) => column.map(({ visual, hit, ring, ...node }) => node))
    );
    expect(scene.currentColumn).toBe(0);

    scene.selectNode(scene.nodes[0][0]);
    expect(scene.nodes[0][0].visited).toBe(true);
    expect(scene.nodes[1][0].available).toBe(true);
    expect(GameStateManager.getInstance().getCurrentRun()?.depth).toBe(1);
  });

  it('refuses a closed stop when an old button or key still leads to it', () => {
    const scene = makeScene();
    const chosen = scene.nodes[1][0];
    const other = scene.nodes[1][1];
    scene.selectNode(chosen);
    const depth = GameStateManager.getInstance().getCurrentRun()?.depth;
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
    expect(future.visual.setAlpha).not.toHaveBeenCalled();
    expect(future.hit.disableInteractive).not.toHaveBeenCalled();
  });

  /** Column 1 has a stop without a path to it, column 2 one that only the closed stop leads to. */
  function branchingScene(type: NodeType): any {
    const scene = makeScene();
    scene.nodes = [
      [{ ...uiNode('0-0', NodeType.RESOURCE, false, ['1-0', '1-1']), visited: true }],
      [uiNode('1-0', type, true, ['2-0']), uiNode('1-1', type, true, ['2-0', '2-1']), uiNode('1-2', type, false, ['2-1'])],
      [uiNode('2-0', NodeType.COMBAT, false, ['3-0']), uiNode('2-1', NodeType.COMBAT, false, ['3-0'])],
      [uiNode('3-0', NodeType.BOSS, false)]
    ];
    GameStateManager.getInstance().setMapNodes(
      scene.nodes.map((column: any[]) => column.map(({ visual, hit, ring, ...node }) => node))
    );
    return scene;
  }

  it('darkens stops that were never offered as well, and a redrawn map looks the same', () => {
    const scene = branchingScene(NodeType.RESOURCE);
    scene.selectNode(scene.nodes[1][0]);

    const looks = Object.fromEntries(scene.nodes.flat().map((stop: any) => [stop.id, lastAlpha(stop)]));
    const closed = looks['1-1'];
    expect(looks['1-2'], 'never offered, now behind the run').toBe(closed);
    expect(looks['2-1'], 'beside the open stop, without a path to it').toBe(closed);
    expect(looks['2-0'], 'open').toBe(1);
    expect(scene.nodes[3][0].visual.setAlpha, 'ahead: not touched').not.toHaveBeenCalled();

    const redrawn = redraw(scene);
    expect(redrawn).toMatchObject({ '1-1': closed, '1-2': closed, '2-1': closed, '2-0': 1, '1-0': looks['1-0'] });
    expect(redrawn['3-0'], 'a closed stop is far darker than one ahead').toBeGreaterThan(2 * closed);
    expect(looks['1-0'], 'a visited one as well').toBeGreaterThan(1.5 * closed);
  });

  it('shows the stops beside an undecided fight as closed after a reload', () => {
    const scene = branchingScene(NodeType.COMBAT);
    scene.selectNode(scene.nodes[1][0]);

    const redrawn = redraw(scene);
    expect(redrawn['1-0'], 'the fight is still open').toBe(1);
    expect(redrawn['1-1']).toBe(redrawn['1-2']);
    expect(redrawn['2-0'], 'what comes after the fight is still ahead').toBeGreaterThan(2 * redrawn['1-1']);
  });

  it('does not let an un-committed rest stop be taken twice across a reload', () => {
    const scene = makeScene();
    const rest = scene.nodes[1][0];
    rest.type = NodeType.REST;

    scene.selectNode(rest);
    // The rest is pending: choosing happens in RestScene and commits the stop.
    expect(GameStateManager.getInstance().getPendingRestNode()).toBe('1-0');
    expect(GameStateManager.getInstance().getCurrentRun()?.depth).toBe(0);

    // Reload: CONTINUE RUN rebuilds the map from the saved run. The pending
    // rest must resume into RestScene instead of coming back as a fresh free
    // stop the player could enter again (and again).
    const reloaded: any = new MapScene();
    reloaded.transitioning = false;
    reloaded.backdrop = undefined;
    reloaded.backdropShutdownHooked = true;
    reloaded.events = { once: vi.fn() };
    reloaded.scene = { isActive: () => true, start: vi.fn() };
    reloaded.input = { enabled: true };
    (reloaded as any).create();

    expect(reloaded.scene.start).toHaveBeenCalledWith('RestScene', {
      dinosaur: DinosaurType.DEINONYCHUS, nodeId: '1-0'
    });
    expect(GameStateManager.getInstance().getCurrentRun()?.depth).toBe(0);
    expect(GameStateManager.getInstance().getPendingRestNode()).toBe('1-0');
  });
});
