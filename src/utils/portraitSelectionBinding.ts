import type { PortraitSceneBinding } from '../ui/portraitPanel';
import { speciesPortraitContent } from './portraitContent';

interface SpeciesLike {
  id: string;
  name: string;
  role: string;
  description: string;
  baseStats: { health: number; attack: number; defense: number; speed: number; stamina: number };
}

interface SceneCommands {
  isActive(): boolean;
  selectDinosaur(id: string): void;
  startRun(): void;
  back(): void;
}

/**
 * Portrait species binding for CharacterSelectScene. The factory owns no game
 * state: selection is read from the scene through `selected`, and every action
 * calls the very same scene method the canvas card/button uses. A latch in the
 * scene's startRun() guards repeated taps, so this factory needs no extra state.
 */
export function speciesSelectionBinding(
  scene: SceneCommands,
  available: SpeciesLike[],
  selected: () => string | null
): () => PortraitSceneBinding {
  return () => {
    const id = selected();
    const dino = available.find((candidate) => candidate.id === id);
    return {
      scene: 'CharacterSelectScene',
      title: 'SELECT YOUR DINOSAUR',
      decision: id && dino
        ? `${dino.name.toUpperCase()} selected. Start the run or pick another species.`
        : 'Pick a species, then start your expedition. Use Back to return to the menu.',
      selectedAction: id ? `species_${id}` : undefined,
      content: dino ? speciesPortraitContent(dino) : undefined,
      actions: [
        ...available.map((candidate) => ({
          id: `species_${candidate.id}`,
          label: candidate.name.toUpperCase(),
          enabled: true,
          activate: () => { if (scene.isActive()) scene.selectDinosaur(candidate.id); }
        })),
        {
          id: 'back',
          label: 'BACK',
          enabled: true,
          activate: () => { if (scene.isActive()) scene.back(); }
        },
        {
          id: 'start',
          label: 'START RUN',
          enabled: Boolean(id),
          activate: () => { if (scene.isActive() && id) scene.startRun(); }
        }
      ]
    };
  };
}
