import type { PortraitSceneBinding } from '../ui/portraitPanel';

export type EndScreen = 'defeat' | 'victory';

/** Minimal, Phaser-free view of an end screen's exact summary. */
export interface EndBindingOutcome {
  outcome: EndScreen;
  /** Defeat: "Defeated by X". Victory: "Species: X". */
  detail: string;
  depth: number;
  combatsWon: number;
  fossils: number;
  /** Pre-formatted m:ss value used by the canvas summary. */
  duration: string;
  sceneActive: boolean;
}

/**
 * Portrait binding shared by GameOverScene and VictoryScene. Both scenes
 * supply their exact canvas summary text through `readOutcome` and route
 * actions to their own transition handlers, which carry the fade/re-entry
 * guard; this factory never starts a scene or mutates game state.
 */
export function portraitEndBinding(
  kind: EndScreen,
  readOutcome: () => EndBindingOutcome,
  retry: () => void,
  menu: () => void
): () => PortraitSceneBinding {
  return () => {
    const outcome = readOutcome();
    const scene = kind === 'defeat' ? 'GameOverScene' : 'VictoryScene';
    const banner = kind === 'defeat' ? 'EXPEDITION FAILED' : 'EXPEDITION COMPLETE';
    const detail = outcome.detail || (kind === 'defeat' ? 'Defeated by an unknown foe' : 'Species: Unknown');
    const decision =
      `${banner}. ${detail}. Depth ${outcome.depth}/5 · ` +
      `${outcome.combatsWon} combats won · ${outcome.fossils} fossils · ` +
      `Run duration ${outcome.duration}.`;
    return {
      scene,
      title: banner,
      decision,
      actions: [
        {
          id: kind === 'defeat' ? 'try_again' : 'new_run',
          label: kind === 'defeat' ? 'TRY AGAIN' : 'NEW RUN',
          enabled: outcome.sceneActive,
          activate: () => { if (outcome.sceneActive) retry(); }
        },
        {
          id: 'menu',
          label: 'MAIN MENU',
          enabled: outcome.sceneActive,
          activate: () => { if (outcome.sceneActive) menu(); }
        }
      ]
    };
  };
}
