import type { PortraitAction } from '../ui/portraitPanel';
import type Phaser from 'phaser';
import { SCENE_KEYS } from './Constants';

/**
 * The canvas '?' help button is suppressed in compact landscape, so the deck
 * must offer the same modal. Launching HowToScene pauses the parent exactly as
 * the canvas button does; the guide's own binding then owns the deck.
 */
export function portraitGuideAction(
  scene: Phaser.Scene,
  returnScene: string
): PortraitAction {
  return {
    id: 'guide',
    label: '? FIELD GUIDE / HELP',
    enabled: true,
    activate: () => {
      if (!scene.scene.isActive()) return;
      scene.scene.launch(SCENE_KEYS.HOWTO, { returnScene });
      scene.scene.pause();
    }
  };
}
