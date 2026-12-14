import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GameStateManager } from '@/managers/GameStateManager';
import { DinosaurType } from '@/types/Dinosaur.types';
import { BiomeType } from '@/types/Encounter.types';
import { SUPPORTED_SPECIES } from '@/systems/Species';
import { getUnlockTracker } from '@/systems/UnlockTracker';

const KEY = 'primordial_swamp_save_v1';

function resetManager(): void {
  (GameStateManager as any).instance = undefined;
}

function writeSave(save: any): void {
  const json = JSON.stringify(save);
  localStorage.setItem(KEY, json);
  vi.mocked(localStorage.getItem).mockReturnValue(json);
}

function reads(): number {
  return vi.mocked(localStorage.setItem).mock.calls.length;
}

/** Fresh default-shaped state, deep-cloned so nested edits never leak. */
function baseSave(): any {
  return {
    currentRun: {
      seed: 'awards-seed',
      dinosaur: DinosaurType.DEINONYCHUS,
      currentNodeId: '0-0',
      nodesVisited: [],
      mapNodes: [],
      health: 85,
      stamina: 80,
      traits: [],
      inventory: [],
      biome: BiomeType.COASTAL_WETLANDS,
      depth: 0,
      fossilsCollected: 0,
      combatsWon: 0,
      startTime: 1,
      maxHpBonus: 0,
      maxStaminaBonus: 0,
      fossilsSpent: 0
    },
    metaProgress: {
      fossilFragments: 0,
      unlockedDinosaurs: [DinosaurType.DEINONYCHUS],
      unlockedTraits: [],
      codexEntries: [],
      achievements: [],
      totalRuns: 0,
      victories: 0,
      totalDeaths: 0,
      statistics: {
        totalPlayTime: 0, totalEncounters: 0, totalCombats: 0,
        deepestDepth: 0, mostFossilsInRun: 0, fastestVictory: 0,
        longestRun: 0, encountersByType: {}, deathsByEnemy: {}
      }
    },
    settings: {
      volume: 1, musicVolume: 0.5, sfxVolume: 0.8, masterVolume: 1,
      muted: false,
      accessibility: {
        highContrast: false, colorBlindMode: 'none', textSize: 1,
        screenReader: false, reducedMotion: false, autoAdvanceText: false
      },
      graphics: {
        particleEffects: true, screenShake: true, flashEffects: true, pixelPerfect: true
      },
      controls: { keyBindings: {}, gamepadEnabled: true, touchControls: false },
      onboarding: { howToSeen: true }
    }
  };
}

/** Real codex ids from src/data/enemies.json, in file order. */
const ENEMY_IDS: string[] = [
  'compsognathus_pack', 'velociraptor', 'oviraptor', 'dilophosaurus', 'stegosaurus',
  'coelophysis', 'iguanodon', 'triceratops', 'pachyrhinosaurus', 'dimetrodon',
  'pteranodon_enemy', 'quetzalcoatlus', 'sarcosuchus', 'deinosuchus', 'mosasaurus',
  'kronosaurus', 'allosaurus', 'spinosaurus_enemy', 'carnotaurus_enemy',
  'acrocanthosaurus', 'giganotosaurus', 'therizinosaurus_enemy', 'tyrannosaurus_boss',
  'megalodon', 'didelphodon', 'repenomamus', 'titanomyrma', 'meganeuropsis',
  'arthropleura', 'archelon', 'liopleurodon', 'terror_bird', 'kaprosuchus'
];

describe('SpeciesAwards - only real progress awards species', () => {
  beforeEach(() => {
    resetManager();
    vi.mocked(localStorage.getItem).mockReturnValue(null);
    vi.mocked(localStorage.setItem).mockClear();
  });

  describe('UnlockTracker wins condition', () => {
    it('uses victories, never combats or totalCombats', () => {
      const tracker = getUnlockTracker();
      const meta: any = {
        fossilFragments: 0, unlockedDinosaurs: [], unlockedTraits: [],
        codexEntries: [], achievements: [], totalRuns: 0, victories: 0, totalDeaths: 0,
        statistics: {
          totalPlayTime: 0, totalEncounters: 0, totalCombats: 100, deepestDepth: 0,
          mostFossilsInRun: 0, fastestVictory: 0, longestRun: 0,
          encountersByType: {}, deathsByEnemy: {}
        }
      };
      meta.currentRun = { combatsWon: 100 };
      expect(tracker.checkCondition({ type: 'wins', value: 5 }, meta)).toBe(false);
      expect(tracker.getUnlockProgress('carnotaurus', meta).current).toBe(0);
      meta.victories = 4;
      expect(tracker.checkCondition({ type: 'wins', value: 5 }, meta)).toBe(false);
      meta.victories = 5;
      expect(tracker.checkCondition({ type: 'wins', value: 5 }, meta)).toBe(true);
      expect(tracker.getUnlockProgress('carnotaurus', meta).current).toBe(5);
    });
  });

  describe('committed visits and depth', () => {
    it('commits depth through visitNode and completeCombatNode, not on combat entry', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'award-depth');
      // Combat entry updates vitals only; the node is not yet visited.
      manager.setMapNodes([[{ id: '0-0', available: true }]]);
      manager.updatePlayerStats(70, 60);
      expect(manager.getMetaProgress().statistics.deepestDepth).toBe(0);
      manager.completeCombatNode('0-0');
      expect(manager.getMetaProgress().statistics.deepestDepth).toBe(1);
      const before = reads();
      manager.visitNode('0-0');
      expect(reads() - before).toBe(1);
      expect(manager.getMetaProgress().statistics.deepestDepth).toBe(1);
    });

    it('commits depth through completeCombatNode and completeRestNode once each', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'award-commit');
      manager.setMapNodes([
        [{ id: '0-0', available: true }], [{ id: '1-0', available: false }],
        [{ id: '2-0', available: false }], [{ id: '3-0', available: false }],
        [{ id: '4-0', available: false }]
      ]);
      for (let i = 0; i <= 3; i++) {
        const before = reads();
        manager.completeRestNode(`${i}-0`);
        expect(reads() - before).toBe(1);
      }
      const before = reads();
      manager.completeCombatNode('4-0');
      expect(reads() - before).toBe(1);
      expect(manager.getMetaProgress().statistics.deepestDepth).toBe(5);
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.TYRANNOSAURUS);
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.SPINOSAURUS);
      expect(manager.consumeNewSpecies()).toEqual([
        DinosaurType.SPINOSAURUS, DinosaurType.TYRANNOSAURUS
      ]);
      expect(manager.consumeNewSpecies()).toEqual([]);
    });

    it('awards depth only at the threshold, preserving older deeper visits', () => {
      const save = baseSave();
      save.metaProgress.statistics.deepestDepth = 2;
      writeSave(save);
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'award-depth-merge');
      manager.setMapNodes([[{ id: '2-0', available: true }]]);
      manager.completeRestNode('2-0');
      expect(manager.getMetaProgress().statistics.deepestDepth).toBe(3);
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.SPINOSAURUS);
      expect(manager.getMetaProgress().unlockedDinosaurs).not.toContain(DinosaurType.TYRANNOSAURUS);
    });
  });

  describe('codex discovery', () => {
    it('deduplicates real enemy ids and counts only valid enemies', () => {
      const save = baseSave();
      save.metaProgress.codexEntries = [...ENEMY_IDS.slice(0, 14), 'compsognathus_pack', 'dummy-id'];
      writeSave(save);
      const manager = GameStateManager.getInstance();
      let before = reads();
      manager.unlockCodexEntry('compsognathus_pack');
      expect(reads() - before).toBe(0); // no change: duplicate, no save
      manager.unlockCodexEntry(ENEMY_IDS[14]);
      expect(reads() - before).toBe(1);
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.PARASAUROLOPHUS);
      expect(manager.getMetaProgress().unlockedDinosaurs).not.toContain(DinosaurType.COMPSOGNATHUS);
      expect(manager.getMetaProgress().codexEntries).toContain('dummy-id');
      // 15 unique now: add five more real ids for the 20 threshold.
      for (const id of ENEMY_IDS.slice(15, 20)) manager.unlockCodexEntry(id);
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.COMPSOGNATHUS);
      expect(manager.getMetaProgress().unlockedDinosaurs).not.toContain(DinosaurType.TROODON);
      // Exactly 29 distinct non-boss ids cannot unlock Troodon (needs a boss).
      const nonBoss = ENEMY_IDS.filter((id) => id !== ENEMY_IDS[22]);
      for (const id of nonBoss.slice(15, 29)) manager.unlockCodexEntry(id);
      expect(manager.getMetaProgress().unlockedDinosaurs).not.toContain(DinosaurType.TROODON);
      manager.unlockCodexEntry(ENEMY_IDS[22]); // boss id completes 30
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.TROODON);
    });
  });

  describe('victories and fossils', () => {
    it('grants wins species only through victories; one save per endRun', () => {
      const save = baseSave();
      save.metaProgress.statistics.totalCombats = 50;
      save.currentRun.combatsWon = 50;
      writeSave(save);
      const manager = GameStateManager.getInstance();
      manager.addFossils(100);
      expect(manager.getMetaProgress().unlockedDinosaurs).not.toContain(DinosaurType.CARNOTAURUS);
      manager.endRun(false);
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.UTAHRAPTOR);
      expect(manager.getMetaProgress().unlockedDinosaurs).not.toContain(DinosaurType.CARNOTAURUS);
      // no run: duplicate endRun changes nothing
      const before = reads();
      manager.endRun(false);
      expect(reads() - before).toBe(0);
      expect(manager.getMetaProgress().victories).toBe(0);
      expect(manager.getMetaProgress().fossilFragments).toBe(100);
    });

    it('awards each victory tier at its exact threshold, including boss recovery', () => {
      const manager = GameStateManager.getInstance();
      for (let i = 1; i <= 10; i++) {
        manager.startNewRun(DinosaurType.DEINONYCHUS, `award-win-${i}`);
        manager.addFossils(3);
        const before = reads();
        manager.endRun(true);
        expect(reads() - before).toBe(1);
        expect(manager.getMetaProgress().victories).toBe(i);
      }
      const unlocked = manager.getMetaProgress().unlockedDinosaurs;
      for (const id of [DinosaurType.CARNOTAURUS, DinosaurType.BARYONYX, DinosaurType.PACHYCEPHALOSAURUS]) {
        expect(unlocked).toContain(id);
      }
      const queued = manager.consumeNewSpecies();
      expect(queued).toEqual([
        DinosaurType.CARNOTAURUS, DinosaurType.BARYONYX, DinosaurType.PACHYCEPHALOSAURUS
      ]);
      expect(manager.consumeNewSpecies()).toEqual([]);
      expect(unlocked).not.toContain(DinosaurType.THERIZINOSAURUS);
    });

    it('leaves traits and achievements untouched while awarding species', () => {
      const save = baseSave();
      save.metaProgress.fossilFragments = 100;
      save.metaProgress.unlockedTraits = ['thick_hide'];
      save.metaProgress.achievements = [{
        id: 'fact_finder', name: 'Fact Finder', description: '', unlocked: true
      }];
      writeSave(save);
      const manager = GameStateManager.getInstance();
      manager.endRun(false);
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.UTAHRAPTOR);
      expect(manager.getMetaProgress().unlockedTraits).toEqual(['thick_hide']);
      expect(manager.getMetaProgress().achievements).toHaveLength(1);
      expect(manager.getMetaProgress().achievements[0].unlocked).toBe(true);
    });
  });

  describe('load reconciliation', () => {
    it('unions starters silently, filters unsupported ids, and keeps saved progress', () => {
      const save = baseSave();
      save.metaProgress.statistics.deepestDepth = 5;
      save.metaProgress.victories = 10;
      save.metaProgress.fossilFragments = 100;
      save.metaProgress.codexEntries = ENEMY_IDS.slice(0, 30);
      save.metaProgress.unlockedDinosaurs = ['bogus', DinosaurType.TYRANNOSAURUS];
      save.metaProgress.achievements = [{ id: 'anything', name: 'x', description: 'x', unlocked: true }];
      vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(save));
      const before = reads();
      const manager = GameStateManager.getInstance();
      // Reconciliation on load is silent: at most one save if it changed.
      expect(reads() - before).toBeLessThanOrEqual(1);
      const unlocked = manager.getMetaProgress().unlockedDinosaurs;
      for (const starter of [DinosaurType.DEINONYCHUS, DinosaurType.ANKYLOSAURUS, DinosaurType.PTERANODON]) {
        expect(unlocked).toContain(starter);
      }
      expect(unlocked).not.toContain('bogus');
      expect(unlocked).not.toContain(DinosaurType.THERIZINOSAURUS);
      expect(unlocked.sort()).toEqual([...SUPPORTED_SPECIES].sort());
      // Load never replays historical awards as new feedback.
      expect(manager.consumeNewSpecies()).toEqual([]);
      expect(manager.getMetaProgress().achievements).toHaveLength(1);
    });

    it('defaults missing victories, depth, codex and dinosaurs on legacy saves', () => {
      const save = baseSave();
      delete save.metaProgress.victories;
      delete save.metaProgress.statistics.deepestDepth;
      delete save.metaProgress.codexEntries;
      delete save.metaProgress.unlockedDinosaurs;
      vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(save));
      const manager = GameStateManager.getInstance();
      const meta = manager.getMetaProgress();
      expect(meta.victories).toBe(0);
      expect(meta.statistics.deepestDepth).toBe(0);
      expect(meta.codexEntries).toEqual([]);
      expect(meta.unlockedDinosaurs).toEqual([
        DinosaurType.DEINONYCHUS, DinosaurType.ANKYLOSAURUS, DinosaurType.PTERANODON
      ]);
      expect(meta.statistics.totalCombats).toBe(0);
      expect(manager.consumeNewSpecies()).toEqual([]);
      // Deep-cloned defaults, not shared with a fresh manager.
      save.metaProgress.statistics.encountersByType.hacked = 1;
      expect((manager.getMetaProgress().statistics as any).encountersByType.hacked).toBeUndefined();
    });
  });

  describe('consumeNewSpecies queue contract', () => {
    it('drains only newly granted non-starters once and never enqueues starters', () => {
      // A save missing unlockedDinosaurs exercises the starter union without
      // enqueuing any of the three 'always' species.
      const save = baseSave();
      delete save.metaProgress.unlockedDinosaurs;
      vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(save));
      const legacy = GameStateManager.getInstance();
      expect(legacy.consumeNewSpecies()).toEqual([]);

      vi.mocked(localStorage.getItem).mockReturnValue(null);
      resetManager();
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'award-queue');
      manager.addFossils(100);
      manager.endRun(false);
      // First call drains the queue; a second call returns nothing.
      expect(manager.consumeNewSpecies()).toEqual([DinosaurType.UTAHRAPTOR]);
      expect(manager.consumeNewSpecies()).toEqual([]);
      // Standalone unlockDinosaur grants are not queued (no reconciliation).
      expect(manager.unlockDinosaur(DinosaurType.TYRANNOSAURUS)).toBe(true);
      expect(manager.unlockDinosaur(DinosaurType.TYRANNOSAURUS)).toBe(false);
      expect(manager.consumeNewSpecies()).toEqual([]);
    });
  });

  describe('MapScene.goToVictory sequence', () => {
    it('loads a committed boss visit and ends with exactly one victory', () => {
      const save = baseSave();
      save.currentRun.depth = 5;
      save.currentRun.nodesVisited = ['0-0', '1-0', '2-0', '3-0', '4-0'];
      save.currentRun.currentNodeId = '4-0';
      save.currentRun.mapNodes = Array.from({ length: 5 }, (_, column) => [{
        id: `${column}-0`,
        type: column === 4 ? 'boss' : 'combat',
        visited: true,
        available: false,
        connections: column < 4 ? [`${column + 1}-0`] : []
      }]);
      save.metaProgress.statistics.deepestDepth = 5;
      vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(save));
      const manager = GameStateManager.getInstance();
      // Load reconciliation is silent and grants the depth species without a toast.
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.SPINOSAURUS);
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.TYRANNOSAURUS);
      expect(manager.consumeNewSpecies()).toEqual([]);
      const before = reads();
      manager.endRun(true); // MapScene.goToVictory
      expect(reads() - before).toBe(1);
      expect(manager.getMetaProgress().victories).toBe(1);
      expect(manager.consumeNewSpecies()).toEqual([]);
      // Duplicate endRun with no run: no extra victory, deposit or grant.
      const after = reads();
      manager.endRun(true);
      expect(reads()).toBe(after);
      expect(manager.getMetaProgress().victories).toBe(1);
      expect(manager.consumeNewSpecies()).toEqual([]);
    });
  });

  describe('CombatScene sequence', () => {
    it('mirrors CombatScene.victory: no duplicate saves or repeat toasts', () => {
      const save = baseSave();
      // 14 distinct real enemy ids; the fight's codex entry makes 15.
      save.metaProgress.codexEntries = ENEMY_IDS.slice(1, 15);
      writeSave(save);
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'award-combat-sequence');
      manager.setMapNodes([[{ id: '0-0', available: true }], [{ id: '1-0', available: false }]]);
      // Exact order from CombatScene.ts:1375-1415.
      manager.updatePlayerStats(50, 40);
      manager.unlockCodexEntry(ENEMY_IDS[0]);
      manager.recordCombatWin();
      manager.completeCombatNode('0-0');
      manager.updateResources(7);
      const queued = manager.consumeNewSpecies();
      expect(queued).toContain(DinosaurType.PARASAUROLOPHUS);
      expect(manager.consumeNewSpecies()).toEqual([]);
      expect(manager.getMetaProgress().codexEntries).toContain(ENEMY_IDS[0]);
      expect(manager.getCurrentRun()?.fossilsCollected).toBe(7);
    });
  });
});
