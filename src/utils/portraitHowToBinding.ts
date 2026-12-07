import type { PortraitSceneBinding } from '../ui/portraitPanel';
import { howToPortraitContent } from './portraitContent';

interface GuideCommands {
  isActive(): boolean;
  dismiss(): void;
  returnScene(): string;
}

/**
 * Portrait binding for the modal field guide. Content scrolls in the panel's
 * own body, so a scroll gesture can never hit the canvas backdrop that dismisses
 * the guide. The only exit is a large, explicitly labeled Continue action that
 * calls the same dismiss() method as Enter/the canvas.
 */
export function howToPortraitBinding(scene: GuideCommands): PortraitSceneBinding {
  return {
    scene: 'HowToScene',
    title: 'HOW TO PLAY',
    decision: 'A field guide for new explorers. Scroll to read, then continue.',
    content: howToPortraitContent(),
    actions: [{
      id: 'continue',
      label: 'CONTINUE',
      enabled: true,
      activate: () => { if (scene.isActive()) scene.dismiss(); }
    }]
  };
}
