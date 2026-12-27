import { GameState, MetaProgressState, SettingsState } from '../types/GameState.types';
import { CurrentRunState, BiomeType } from '../types/Encounter.types';
import { DinosaurType } from '../types/Dinosaur.types';
import { UnlockType, UnlockCondition } from '../types/Meta.types';
import { normalizeBiome, DEFAULT_BIOME } from '../systems/Biomes';
import { SUPPORTED_SPECIES } from '../systems/Species';
import { getUnlockTracker } from '../systems/UnlockTracker';
import dinosaursData from '../data/dinosaurs.json';
import { nodeColumn, retirePastColumns, takenColumn } from '../utils/mapProgress';

const STORAGE_KEY = 'primordial_swamp_save_v1';

function freshDefaults<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const DEFAULT_META_PROGRESS: MetaProgressState = {
  fossilFragments: 0,
  unlockedDinosaurs: [DinosaurType.DEINONYCHUS], // Starter dino
  unlockedTraits: [],
  codexEntries: [],
  achievements: [],
  totalRuns: 0,
  victories: 0,
  totalDeaths: 0,
  statistics: {
    totalPlayTime: 0,
    totalEncounters: 0,
    totalCombats: 0,
    deepestDepth: 0,
    mostFossilsInRun: 0,
    fastestVictory: 0,
    longestRun: 0,
    encountersByType: {},
    deathsByEnemy: {}
  }
};

const DEFAULT_SETTINGS: SettingsState = {
  volume: 1,
  musicVolume: 0.5,
  sfxVolume: 0.8,
  masterVolume: 1,
  muted: false,
  accessibility: {
    highContrast: false,
    colorBlindMode: 'none',
    textSize: 1,
    screenReader: false,
    reducedMotion: false,
    autoAdvanceText: false
  },
  graphics: {
    particleEffects: true,
    screenShake: true,
    flashEffects: true,
    pixelPerfect: true
  },
  controls: {
    keyBindings: {},
    gamepadEnabled: true,
    touchControls: false
  },
  onboarding: {
    howToSeen: false
  }
};

export class GameStateManager {
  private static instance: GameStateManager;
  private state: GameState;
  /** Session-only award queue; never persisted, never replayed on load. */
  private newSpecies: DinosaurType[] = [];

  private constructor() {
    this.state = this.loadState();
  }

  public static getInstance(): GameStateManager {
    if (!GameStateManager.instance) {
      GameStateManager.instance = new GameStateManager();
    }
    return GameStateManager.instance;
  }

  /**
   * Session-only queue of newly awarded non-starters, exposed for a feedback
   * consumer outside this slice (the card forbids scene edits). Each id is
   * returned exactly once, and reload never replays historical awards.
   */
  public consumeNewSpecies(): DinosaurType[] {
    return this.newSpecies.splice(0);
  }

  /**
   * Award every supported species whose real-progress condition now holds.
   * Uses the dinosaur conditions in dinosaurs.json through UnlockTracker only;
   * achievements, traits and the tracker's pending list stay untouched.
   */
  private reconcileSpecies(notify: boolean): boolean {
    const meta = this.state.metaProgress;
    const tracker = getUnlockTracker();
    let changed = false;
    for (const id of SUPPORTED_SPECIES) {
      if (meta.unlockedDinosaurs.includes(id)) continue;
      const condition = (dinosaursData as { id: string; unlockCondition?: UnlockCondition }[])
        .find((dino) => dino.id === id)?.unlockCondition;
      if (!condition || !tracker.checkCondition(condition, meta)) continue;
      if (this.unlockDinosaur(id, false)) {
        changed = true;
        if (notify && !this.isStarter(id)) this.newSpecies.push(id);
      }
    }
    return changed;
  }

  private isStarter(id: DinosaurType): boolean {
    const condition = (dinosaursData as { id: string; unlockCondition?: { type?: string } }[])
      .find((dino) => dino.id === id)?.unlockCondition;
    return condition?.type === 'always' || condition?.type === UnlockType.ALWAYS;
  }

  private loadState(): GameState {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<GameState>;
        // Deep-clone defaults so nested merges can never mutate the templates.
        const defaults = freshDefaults(DEFAULT_META_PROGRESS);
        const savedMeta = parsed.metaProgress ?? ({} as Partial<MetaProgressState>);
        const meta: MetaProgressState = {
          ...defaults,
          ...savedMeta,
          victories: savedMeta.victories ?? 0,
          statistics: { ...defaults.statistics, ...(savedMeta.statistics ?? {}) },
          codexEntries: Array.isArray(savedMeta.codexEntries)
            ? [...savedMeta.codexEntries] : [],
          unlockedTraits: Array.isArray(savedMeta.unlockedTraits)
            ? [...savedMeta.unlockedTraits] : defaults.unlockedTraits,
          achievements: Array.isArray(savedMeta.achievements)
            ? [...savedMeta.achievements] : defaults.achievements,
          unlockedDinosaurs: Array.isArray(savedMeta.unlockedDinosaurs)
            ? [...savedMeta.unlockedDinosaurs] : []
        };
        // Starters are always available, even on saves written before them.
        // Unsupported ids (e.g. therizinosaurus) stay out of playable results.
        meta.unlockedDinosaurs = SUPPORTED_SPECIES
          .filter((id) => this.isStarter(id) || meta.unlockedDinosaurs.includes(id))
          .map((id) => id as DinosaurType);
        const state: GameState = {
          currentRun: parsed.currentRun ?? null,
          metaProgress: meta,
          settings: { ...freshDefaults(DEFAULT_SETTINGS), ...(parsed.settings ?? {}) }
        };
        if (state.currentRun) {
          state.currentRun.biome = normalizeBiome(state.currentRun.biome);
          // Runs saved before the one-way rule can have open stops behind them.
          const taken = takenColumn(state.currentRun);
          state.currentRun.depth = taken + 1;
          if (Array.isArray(state.currentRun.mapNodes)) retirePastColumns(state.currentRun.mapNodes, taken);
        }
        this.state = state;
        // Reconcile committed progress on load, silently and at most once.
        if (this.reconcileSpecies(false)) this.saveState();
        return this.state;
      }
    } catch (e) {
      console.error('Failed to load save data', e);
    }

    return {
      currentRun: null,
      metaProgress: freshDefaults(DEFAULT_META_PROGRESS),
      settings: freshDefaults(DEFAULT_SETTINGS)
    };
  }

  public saveState(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch (e) {
      console.error('Failed to save game data', e);
    }
  }

  // --- Run Management ---

  public startNewRun(
    dinosaur: DinosaurType,
    seed: string,
    biome: BiomeType = DEFAULT_BIOME
  ): void {
    const dino = dinosaursData.find((d) => d.id === dinosaur);
    this.state.currentRun = {
      seed,
      dinosaur,
      currentNodeId: '0-0',
      nodesVisited: [],
      mapNodes: [], // Will be populated by MapScene
      health: dino?.baseStats.health ?? 100,
      stamina: dino?.baseStats.stamina ?? 100,
      traits: [], // Starter traits?
      inventory: [],
      biome: normalizeBiome(biome),
      depth: 0,
      fossilsCollected: 0,
      combatsWon: 0,
      startTime: Date.now(),
      maxHpBonus: 0,
      maxStaminaBonus: 0,
      fossilsSpent: 0
    };
    
    this.state.metaProgress.totalRuns++;
    this.saveState();
  }

  public endRun(victory: boolean): void {
    if (!this.state.currentRun) return;

    // Update meta progress
    this.state.metaProgress.fossilFragments += this.state.currentRun.fossilsCollected;

    if (victory) {
      this.state.metaProgress.victories++;
      if (this.state.currentRun.fossilsCollected > this.state.metaProgress.statistics.mostFossilsInRun) {
        this.state.metaProgress.statistics.mostFossilsInRun = this.state.currentRun.fossilsCollected;
      }
    } else {
      this.state.metaProgress.totalDeaths++;
    }

    // Clear current run, then award from the committed progress. One coherent
    // snapshot covers banking, victory/death and any new species.
    this.state.currentRun = null;
    this.reconcileSpecies(true);
    this.saveState();
  }

  public getCurrentRun(): CurrentRunState | null {
    return this.state.currentRun;
  }

  /** True only when a saved run still has a generated map worth resuming. */
  public canResumeRun(): boolean {
    const run = this.state.currentRun;
    return !!run && Array.isArray(run.mapNodes) && run.mapNodes.length > 0;
  }

  // --- Player Stats ---

  public updateHealth(amount: number): void {
    if (this.state.currentRun) {
      this.state.currentRun.health = amount;
      this.saveState();
    }
  }

  public updateStamina(amount: number): void {
    if (this.state.currentRun) {
      this.state.currentRun.stamina = amount;
      this.saveState();
    }
  }

  public updatePlayerStats(hp: number, stamina: number): void {
    if (this.state.currentRun) {
      this.state.currentRun.health = hp;
      this.state.currentRun.stamina = stamina;
      this.saveState();
    }
  }

  public updateResources(amount: number): void {
    if (this.state.currentRun) {
      this.state.currentRun.fossilsCollected += amount;
      this.saveState();
    }
  }

  public recordCombatWin(): void {
    if (this.state.currentRun) {
      this.state.currentRun.combatsWon++;
      this.saveState();
    }
  }

  public clearCurrentRun(): void {
    this.endRun(false);
  }

  public addFossils(amount: number): void {
    if (this.state.currentRun) {
      this.state.currentRun.fossilsCollected += amount;
      this.saveState();
    }
  }

  /** Spendable fossils = lifetime collected minus lifetime spent. */
  public getFossilBalance(): number {
    const run = this.state.currentRun;
    return run ? run.fossilsCollected - (run.fossilsSpent ?? 0) : 0;
  }

  /** Refuse the whole purchase when the balance cannot cover it. */
  public spendFossils(amount: number): boolean {
    const run = this.state.currentRun;
    if (!run || !Number.isFinite(amount) || amount <= 0) return false;
    if (this.getFossilBalance() < amount) return false;

    run.fossilsSpent = (run.fossilsSpent ?? 0) + amount;
    this.saveState();
    return true;
  }

  /** Permanent stamina growth for the current run; old saves default to zero. */
  public addMaxStaminaBonus(bonus: number): void {
    const run = this.state.currentRun;
    if (!run) return;
    run.maxStaminaBonus = (run.maxStaminaBonus ?? 0) + bonus;
    this.saveState();
  }

  /** Keep an unchosen rest site open across reloads. */
  public setPendingRestNode(nodeId: string): void {
    const run = this.state.currentRun;
    if (!run) return;
    run.pendingRestNodeId = nodeId;
    this.saveState();
  }

  public getPendingRestNode(): string | undefined {
    return this.state.currentRun?.pendingRestNodeId;
  }

  public addTrait(traitId: string): void {
    if (this.state.currentRun) {
      if (!this.state.currentRun.traits.includes(traitId)) {
        this.state.currentRun.traits.push(traitId);
        this.saveState();
      }
    }
  }

  // --- Meta Progress ---

  /** Returns true only when the id was newly inserted. */
  public unlockDinosaur(dinosaur: DinosaurType, persist = true): boolean {
    if (this.state.metaProgress.unlockedDinosaurs.includes(dinosaur)) return false;
    this.state.metaProgress.unlockedDinosaurs.push(dinosaur);
    if (persist) this.saveState();
    return true;
  }

  public unlockCodexEntry(entryId: string): void {
    const codex = this.state.metaProgress.codexEntries;
    if (!codex.includes(entryId)) {
      codex.push(entryId);
      this.reconcileSpecies(true);
      this.saveState();
    }
  }

  public getMetaProgress(): MetaProgressState {
    return this.state.metaProgress;
  }

  // --- Map Management ---

  public setMapNodes(nodes: any[][]): void {
    if (this.state.currentRun) {
      this.state.currentRun.mapNodes = nodes;
      this.saveState();
    }
  }

  public getMapNodes(): any[][] {
    return this.state.currentRun?.mapNodes || [];
  }

  public visitNode(nodeId: string): void {
    if (!this.state.currentRun) return;
    this.applyVisit(nodeId);
    this.saveState();
  }

  /** Depth and visit mutation only; the caller decides when to persist. */
  private applyVisit(nodeId: string): void {
    const run = this.state.currentRun;
    if (!run) return;

    // Node ids are "<column>-<row>"; the column is the one-based depth shown
    // on the HUD, on Game Over and in the victory summary. Combat entry never
    // calls visitNode: only a committed visit advances permanent depth.
    const column = nodeColumn(nodeId);
    if (column !== undefined) {
      const taken = Math.max(column, takenColumn(run));
      run.depth = taken + 1;
      retirePastColumns(this.getMapNodes(), taken);
      this.state.metaProgress.statistics.deepestDepth = Math.max(
        this.state.metaProgress.statistics.deepestDepth ?? 0,
        run.depth
      );
    }

    if (!run.nodesVisited.includes(nodeId)) {
      run.nodesVisited.push(nodeId);
    }
    run.currentNodeId = nodeId;
    this.reconcileSpecies(true);
  }

  private commitNode(nodeId: string): void {
    const run = this.state.currentRun;
    if (!run) return;

    this.applyVisit(nodeId);

    const nodes = this.getMapNodes();
    for (const column of nodes) {
      const node = column.find(candidate => candidate.id === nodeId);
      if (!node) continue;

      node.visited = true;
      node.available = false;
      for (const nextId of node.connections || []) {
        for (const nextColumn of nodes) {
          const next = nextColumn.find(candidate => candidate.id === nextId);
          if (next) next.available = true;
        }
      }
      break;
    }
    // No save here: public callers persist once after all mutations.
  }

  /**
   * Commit a combat / elite / boss node once its fight is actually won.
   *
   * MapScene deliberately does NOT call visitNode when it starts a fight:
   * doing so persisted the node as visited (and unlocked the next column)
   * before the outcome was known, so reloading mid-fight skipped the fight
   * entirely — and on the boss node, CONTINUE RUN handed out a free victory.
   * This method performs the deferred visit and the map unlock together, then
   * saves once so the two can never disagree after a reload.
   */
  public completeCombatNode(nodeId: string): void {
    this.completeNode(nodeId);
  }

  /** The same for a fossil or event stop, which is done as soon as it is picked. */
  public completeNode(nodeId: string): void {
    this.commitNode(nodeId);
    this.saveState();
  }

  /** A rest node is committed the same way, but only after its one choice. */
  public completeRestNode(nodeId: string): void {
    const run = this.state.currentRun;
    if (!run) return;
    this.commitNode(nodeId);
    if (run.pendingRestNodeId === nodeId) run.pendingRestNodeId = undefined;
    this.saveState();
  }

  // --- Settings ---

  public getSettings(): SettingsState {
    return this.state.settings;
  }

  public updateSettings(settings: Partial<SettingsState>): void {
    this.state.settings = { ...this.state.settings, ...settings };
    this.saveState();
  }

  /** First-run onboarding is a persisted setting, not a per-scene flag. */
  public hasSeenHowTo(): boolean {
    // Optional chaining keeps saves written before onboarding existed readable.
    return this.state.settings.onboarding?.howToSeen === true;
  }

  public markHowToSeen(): void {
    this.state.settings.onboarding = {
      howToSeen: true
    };
    this.saveState();
  }

  public updateMasterVolume(volume: number): void {
    this.state.settings.masterVolume = volume;
    this.saveState();
  }

  public updateMusicVolume(volume: number): void {
    this.state.settings.musicVolume = volume;
    this.saveState();
  }

  public updateSfxVolume(volume: number): void {
    this.state.settings.sfxVolume = volume;
    this.saveState();
  }

  /** Missing on saves written before mute existed: default to audible. */
  public isMuted(): boolean {
    return this.state.settings.muted === true;
  }

  public setMuted(muted: boolean): void {
    this.state.settings.muted = muted;
    this.saveState();
  }

  public toggleAccessibility(key: 'highContrast' | 'screenReader' | 'reducedMotion' | 'autoAdvanceText', value: boolean): void {
    this.state.settings.accessibility[key] = value;
    this.saveState();
  }
}
