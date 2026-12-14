import { GameState, MetaProgressState, SettingsState, GameStatistics } from '../types/GameState.types';
import { CurrentRunState, BiomeType } from '../types/Encounter.types';
import { DinosaurType } from '../types/Dinosaur.types';
import { normalizeBiome, DEFAULT_BIOME } from '../systems/Biomes';
import dinosaursData from '../data/dinosaurs.json';

const STORAGE_KEY = 'primordial_swamp_save_v1';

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

  private constructor() {
    this.state = this.loadState();
  }

  public static getInstance(): GameStateManager {
    if (!GameStateManager.instance) {
      GameStateManager.instance = new GameStateManager();
    }
    return GameStateManager.instance;
  }

  private loadState(): GameState {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const state: GameState = JSON.parse(saved);
        if (state.currentRun) {
          state.currentRun.biome = normalizeBiome(state.currentRun.biome);
        }
        return state;
      }
    } catch (e) {
      console.error('Failed to load save data', e);
    }

    return {
      currentRun: null,
      metaProgress: { ...DEFAULT_META_PROGRESS },
      settings: { ...DEFAULT_SETTINGS }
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

    // Clear current run
    this.state.currentRun = null;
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

  public unlockDinosaur(dinosaur: DinosaurType): void {
    if (!this.state.metaProgress.unlockedDinosaurs.includes(dinosaur)) {
      this.state.metaProgress.unlockedDinosaurs.push(dinosaur);
      this.saveState();
    }
  }

  public unlockCodexEntry(entryId: string): void {
    if (!this.state.metaProgress.codexEntries.includes(entryId)) {
      this.state.metaProgress.codexEntries.push(entryId);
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
    const run = this.state.currentRun;
    if (!run) return;

    // Node ids are "<column>-<row>"; the column is the one-based depth shown
    // on the HUD, on Game Over and in the victory summary.
    const column = Number.parseInt(nodeId.split('-')[0], 10);
    if (Number.isInteger(column) && column >= 0) {
      run.depth = Math.max(run.depth, column + 1);
    }

    if (!run.nodesVisited.includes(nodeId)) {
      run.nodesVisited.push(nodeId);
    }
    run.currentNodeId = nodeId;
    this.saveState();
  }

  private commitNode(nodeId: string): void {
    const run = this.state.currentRun;
    if (!run) return;

    this.visitNode(nodeId);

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

    this.saveState();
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
