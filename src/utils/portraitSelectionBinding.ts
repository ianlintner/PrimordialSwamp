import type { PortraitSceneBinding } from '../ui/portraitPanel';
import { speciesPortraitContent, unlockBannerContent } from './portraitContent';
import {
  biomeName, biomeShortLabel, normalizeBiome, SHIPPED_BIOMES,
} from '../systems/Biomes';
import { BiomeType } from '../types/Encounter.types';

interface SpeciesLike {
  id: string;
  name: string;
  role: string;
  description: string;
  /** Truthful lock requirement from #5's dinosaurs.json condition. */
  unlockText?: string;
  unlockCondition?: { type: string; value?: number; description?: string };
  selectable?: boolean;
  /** Deferred species with no real producer (Therizinosaurus). */
  unavailable?: boolean;
  baseStats: { health: number; attack: number; defense: number; speed: number; stamina: number };
}

interface PageCommands {
  /** Live scene-owned page number (0-based) and total page count. */
  currentPage(): { page: number; total: number };
  pagePrev?(): void;
  pageNext?(): void;
  /** Nonblocking one-shot award message, empty once its timer expires. */
  unlockBanner?(): string;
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

function shortLabel(dino: SpeciesLike): string {
  const name = dino.name.toUpperCase().slice(0, 5);
  if (dino.unavailable) return `${name} UNAVAILABLE`;
  if (dino.selectable === false) return `${name} LOCK`;
  return name;
}

function speciesRequirement(dino: SpeciesLike): string {
  // Selectable species never render a lock requirement. Production always
  // supplies an explicit boolean (the scene mapper sets `selectable` from the
  // same eligibility check used for clicks and Start), including starters
  // with an `always` condition and saved unlocks with a real depth/win
  // condition. Never label either of those as LOCKED.
  if (dino.selectable === true) return '';
  if (dino.unavailable) return 'UNAVAILABLE — no in-game unlock is available for this species.';
  if (dino.unlockText) return `LOCKED — ${dino.unlockText}`;
  // Legacy caller without an explicit flag: treat a species with no lock
  // markers at all as selectable, preserving the pre-boolean behaviour.
  if (dino.selectable === undefined && !dino.unavailable && !dino.unlockText && !dino.unlockCondition) return '';
  const condition = dino.unlockCondition;
  if (condition?.description) return `LOCKED — ${condition.description}`;
  if (!condition || condition.type === 'always') return 'LOCKED — no unlock requirement is available.';
  // A condition without a description still has truthful type/value data;
  // never leave a locked card blank.
  return `LOCKED — Unlock requirement: ${condition.type}${condition.value !== undefined ? ` ${condition.value}` : ''}`;
}

/**
 * Portrait species binding for CharacterSelectScene. The factory owns no game
 * state: selection, biome and page are read from the scene on every refresh,
 * and every action calls the very same scene method its canvas counterpart
 * uses. Eligibility is re-checked on every refresh so a retained stale handler
 * can never select a locked or deferred species.
 */
export function speciesSelectionBinding(
  scene: SceneCommands,
  sceneAvailable: SpeciesLike[] | (() => SpeciesLike[]),
  selected: () => string | null,
  pager?: PageCommands
): () => PortraitSceneBinding {
  return () => {
    const available = typeof sceneAvailable === 'function' ? sceneAvailable() : sceneAvailable;
    const id = selected();
    const dino = available.find((candidate) => candidate.id === id);
    const biomeId = normalizeBiome(scene.selectedBiome());
    const biome = biomeName(biomeId);
    // The portrait kit mirrors the canvas toggle: the accent and the short
    // label both come from the same per-biome helpers as the desktop HUD.
    const toggleLabel = biomeShortLabel(
      SHIPPED_BIOMES.includes(biomeId) ? biomeId : BiomeType.COASTAL_WETLANDS
    );
    const page = pager?.currentPage() ?? { page: 0, total: 1 };
    const pageText = `Page ${page.page + 1}/${page.total}`;
    const banner = pager?.unlockBanner?.() ?? '';
    const eligible = (candidate: SpeciesLike): boolean =>
      candidate.selectable !== false && !candidate.unavailable && !candidate.unlockText
      && (candidate.selectable === true || !candidate.unlockCondition || candidate.unlockCondition.type === 'always');
    const content = [
      ...(banner ? [unlockBannerContent(banner)] : []),
      ...(dino ? speciesPortraitContent(dino) : []),
      ...(pager ? [{ heading: 'PAGE', text: pageText }] : []),
      ...available
        .filter((candidate) => candidate.id !== id && speciesRequirement(candidate))
        .map((candidate): { heading: string; text: string } => ({
          heading: candidate.name.toUpperCase(),
          text: speciesRequirement(candidate)
        }))
    ];
    const suffix = banner ? ` ${banner}` : '';
    const pagePrefix = pager ? `${pageText} · ` : '';
    return {
      scene: 'CharacterSelectScene',
      title: 'SELECT YOUR DINOSAUR',
      decision: id && dino
        ? `${biome} · ${pagePrefix}${dino.name.toUpperCase()} selected. Start the run or pick another species.${suffix}`
        : `${biome} · ${pagePrefix}Pick a species, then start your expedition. Use Back to return to the menu.${suffix}`,
      selectedAction: id ? `species_${id}` : undefined,
      content: content.length ? content : undefined,
      actions: [
        ...available.map((candidate) => ({
          id: `species_${candidate.id}`,
          label: shortLabel(candidate),
          enabled: eligible(candidate),
          activate: () => {
            if (scene.isActive() && eligible(candidate)) scene.selectDinosaur(candidate.id);
          }
        })),
        ...(pager ? [{
          id: 'page_prev',
          label: 'PREV',
          enabled: page.page > 0,
          activate: () => { if (scene.isActive() && page.page > 0) pager.pagePrev?.(); }
        }] : []),
        {
          id: 'biome_toggle',
          label: toggleLabel,
          enabled: true,
          activate: () => { if (scene.isActive()) scene.toggleBiome(); }
        },
        ...(pager ? [{
          id: 'page_next',
          label: 'NEXT',
          enabled: page.page < page.total - 1,
          activate: () => { if (scene.isActive() && page.page < page.total - 1) pager.pageNext?.(); }
        }] : []),
        {
          id: 'back',
          label: 'BACK',
          enabled: true,
          activate: () => { if (scene.isActive()) scene.back(); }
        },
        {
          id: 'start',
          label: 'START RUN',
          enabled: Boolean(id && dino && eligible(dino)),
          activate: () => { if (scene.isActive() && id && dino && eligible(dino)) scene.startRun(); }
        }
      ]
    };
  };
}
