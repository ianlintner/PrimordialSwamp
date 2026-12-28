import type { PortraitAction, PortraitSceneBinding } from '../ui/portraitPanel';
import { NodeType } from '../types/Encounter.types';

/** Minimal, Phaser-free view of a map node supplied by MapScene. */
export interface MapBindingNode {
  id: string;
  type: NodeType | string;
  available: boolean;
  column: number;
}

/** Minimal, Phaser-free view of the map's live state supplied by MapScene. */
export interface MapBindingState {
  sceneActive: boolean;
  depth: number;
  biome: string;
  health: number;
  maxHealth: number;
  stamina: number;
  maxStamina: number;
  fossils: number;
  /** Result of the fossil or event node just visited; empty when there is none. */
  outcome?: string;
  nodes: MapBindingNode[];
  /** Names of the traits the run owns, in the order the canvas HUD lists them. */
  traits?: string[];
}

const NODE_LABELS: Record<string, string> = {
  [NodeType.COMBAT]: 'COMBAT',
  [NodeType.RESOURCE]: 'FOSSIL SITE',
  [NodeType.EVENT]: 'EVENT',
  [NodeType.ELITE]: 'ELITE ENEMY',
  [NodeType.REST]: 'REST SITE',
  [NodeType.BOSS]: 'BOSS FIGHT'
};

/**
 * Portrait binding for MapScene. The factory owns no game state: it reads the
 * live state from the scene on every refresh and routes each action to the
 * exact scene handler used by the canvas. The scene's `selectNode` carries its
 * own transition latch, so repeated taps cannot run node side effects twice.
 */
export function portraitMapBinding(
  readState: () => MapBindingState,
  selectNode: (id: string) => void,
  back: () => void = () => undefined,
  accent?: string,
  /** Canvas controls the deck must replace (guide, sound) in compact mode. */
  utilities: PortraitAction[] = []
): () => PortraitSceneBinding {
  return () => {
    const state = readState();
    const available = state.nodes.filter((node) => node.available);
    return {
      scene: 'MapScene',
      title: 'EXPEDITION MAP',
      accent,
      decision:
        (state.outcome ? `${state.outcome} ` : '') +
        `Depth ${state.depth}/5 · ${state.biome} · HP ${state.health}/${state.maxHealth}` +
        ` · Stamina ${state.stamina}/${state.maxStamina} · ${state.fossils} fossils. ` +
        `Choose one of ${available.length} lit routes below.`,
      content: [{
        heading: 'MAP LEGEND',
        // The rule comes first: on a phone the box shows three lines and scrolls.
        text: 'Stops behind you close for good. ' +
          'Combat = fight · Fossil = gather · Event = surprise · ' +
          'Elite = dangerous · Rest = recover · Boss = expedition finale. ' +
          'Tap a route button to travel.'
      }, {
        // The canvas TRAITS HUD is suppressed in compact landscape; carry the
        // same names in the deck so they stay readable.
        heading: `TRAITS (${state.traits?.length ?? 0})`,
        text: state.traits?.length ? state.traits.join(', ') : 'None yet'
      }],
      actions: [
        ...available.map((node) => ({
          id: `node_${node.id}`,
          label: `${NODE_LABELS[node.type] ?? String(node.type).toUpperCase()} · COLUMN ${node.column + 1}`,
          enabled: state.sceneActive,
          activate: () => { if (state.sceneActive) selectNode(node.id); }
        })),
        {
          id: 'back',
          label: 'BACK TO MENU',
          enabled: state.sceneActive,
          activate: () => { if (state.sceneActive) back(); }
        },
        ...utilities
      ]
    };
  };
}
