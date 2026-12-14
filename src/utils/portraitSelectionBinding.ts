import type { PortraitSceneBinding } from '../ui/portraitPanel';
import { speciesPortraitContent } from './portraitContent';
import { biomeName } from '../systems/Biomes';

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
  /** Live scene-owned biome; the binding never stores an independent copy. */
  selectedBiome(): string;
  toggleBiome(): void;
  startRun(): void;
  back(): void;
}

/**
 * Portrait species binding for CharacterSelectScene. The factory owns no game
 * state: selection and biome are read from the scene on every refresh, and
 * every action calls the very same scene method its canvas counterpart uses.
 * A latch in the scene's startRun() guards repeated taps, so no extra state.
 */
export function speciesSelectionBinding(
  scene: SceneCommands,
  available: SpeciesLike[],
  selected: () => string | null
): () => PortraitSceneBinding {
  return () => {
    const id = selected();
    const dino = available.find((candidate) => candidate.id === id);
    const biome = biomeName(scene.selectedBiome());
    const isFern = biome === 'Fern Prairies';
    return {
      scene: 'CharacterSelectScene',
      title: 'SELECT YOUR DINOSAUR',
      decision: id && dino
        ? `${biome} · ${dino.name.toUpperCase()} selected. Start the run or pick another species.`
        : `${biome} · Pick a species, then start your expedition. Use Back to return to the menu.`,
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
          id: 'biome_toggle',
          label: isFern ? 'PRAIRIE ↔' : 'WETLANDS ↔',
          enabled: true,
          activate: () => { if (scene.isActive()) scene.toggleBiome(); }
        },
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
