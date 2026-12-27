import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GameStateManager } from '@/managers/GameStateManager';
import { DinosaurType } from '@/types/Dinosaur.types';
import { BiomeType } from '@/types/Encounter.types';
import { getRunMaxStats } from '@/utils/RunStats';
import { REST_SITE } from '@/utils/Constants';
import dinosaursData from '../../src/data/dinosaurs.json';

// Helper to reset singleton between tests
function resetGameStateManager() {
  // Reset the singleton instance
  (GameStateManager as any).instance = undefined;
}

describe('GameStateManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetGameStateManager();
  });

  describe('Run biome persistence', () => {
    it('starts with Coastal by default and accepts a shipped Fern argument', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'biome-default-seed');
      expect(manager.getCurrentRun()?.biome).toBe(BiomeType.COASTAL_WETLANDS);

      manager.startNewRun(DinosaurType.DEINONYCHUS, 'biome-fern-seed', BiomeType.FERN_PRAIRIES);
      expect(manager.getCurrentRun()?.biome).toBe(BiomeType.FERN_PRAIRIES);
    });

    it('normalizes malformed start arguments to Coastal', () => {
      const manager = GameStateManager.getInstance();
      for (const bad of [undefined, 'parked', BiomeType.TAR_PITS, 42, null]) {
        manager.startNewRun(
          DinosaurType.DEINONYCHUS,
          `biome-${String(bad)}`,
          bad as BiomeType
        );
        expect(manager.getCurrentRun()?.biome).toBe(BiomeType.COASTAL_WETLANDS);
      }
    });

    it('round-trips a Fern run with its seed, progress, map, meta and settings', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.ANKYLOSAURUS, 'biome-round-trip', BiomeType.FERN_PRAIRIES);
      manager.setMapNodes([[{ id: '0-0', visited: true, available: false }]]);
      manager.visitNode('0-0');
      manager.updatePlayerStats(41, 23);
      manager.addFossils(17);
      manager.recordCombatWin();
      manager.setMuted(true);

      const calls = vi.mocked(localStorage.setItem).mock.calls;
      const savedJson = calls[calls.length - 1][1];
      const saved = JSON.parse(savedJson);
      expect(saved.currentRun.biome).toBe(BiomeType.FERN_PRAIRIES);
      vi.mocked(localStorage.getItem).mockReturnValue(savedJson);
      resetGameStateManager();

      const reloaded = GameStateManager.getInstance();
      const run = reloaded.getCurrentRun();
      expect(run?.biome).toBe(BiomeType.FERN_PRAIRIES);
      expect(run?.seed).toBe('biome-round-trip');
      expect(run?.dinosaur).toBe(DinosaurType.ANKYLOSAURUS);
      expect(run?.depth).toBe(1);
      expect(run?.health).toBe(41);
      expect(run?.stamina).toBe(23);
      expect(run?.fossilsCollected).toBe(17);
      expect(run?.combatsWon).toBe(1);
      expect(reloaded.getMapNodes()).toEqual(saved.currentRun.mapNodes);
      expect(reloaded.getMetaProgress().fossilFragments).toBe(saved.metaProgress.fossilFragments);
      expect(reloaded.isMuted()).toBe(true);
      // Loading must not re-key or reset state.
      expect(vi.mocked(localStorage.setItem).mock.calls.length).toBe(calls.length);
    });

    it('normalizes legacy and malformed biome values on load without clearing the run', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'biome-legacy-seed', BiomeType.FERN_PRAIRIES);
      const calls = vi.mocked(localStorage.setItem).mock.calls;
      const saved = JSON.parse(calls[calls.length - 1][1]);
      delete saved.currentRun.biome;
      vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(saved));
      resetGameStateManager();
      expect(GameStateManager.getInstance().getCurrentRun()?.biome).toBe(
        BiomeType.COASTAL_WETLANDS
      );
      expect(GameStateManager.getInstance().getCurrentRun()?.seed).toBe('biome-legacy-seed');

      for (const bad of ['parked', BiomeType.TAR_PITS, 5, null]) {
        saved.currentRun.biome = bad;
        vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(saved));
        resetGameStateManager();
        expect(GameStateManager.getInstance().getCurrentRun()?.biome, String(bad)).toBe(
          BiomeType.COASTAL_WETLANDS
        );
      }
    });

    it('round-trips a Volcanic Highlands run', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.TYRANNOSAURUS, 'biome-volcanic-round-trip', BiomeType.VOLCANIC_HIGHLANDS);
      const calls = vi.mocked(localStorage.setItem).mock.calls;
      const savedJson = calls[calls.length - 1][1];
      expect(JSON.parse(savedJson).currentRun.biome).toBe(BiomeType.VOLCANIC_HIGHLANDS);
      vi.mocked(localStorage.getItem).mockReturnValue(savedJson);
      resetGameStateManager();
      const reloaded = GameStateManager.getInstance();
      expect(reloaded.getCurrentRun()?.biome).toBe(BiomeType.VOLCANIC_HIGHLANDS);
      expect(reloaded.getCurrentRun()?.seed).toBe('biome-volcanic-round-trip');
    });

    it('tolerates a null currentRun on load', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'biome-null-seed');
      const calls = vi.mocked(localStorage.setItem).mock.calls;
      const saved = JSON.parse(calls[calls.length - 1][1]);
      saved.currentRun = null;
      vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(saved));
      resetGameStateManager();
      expect(GameStateManager.getInstance().getCurrentRun()).toBeNull();
    });
  });

  describe('Singleton Pattern', () => {
    it('should return the same instance', () => {
      const instance1 = GameStateManager.getInstance();
      const instance2 = GameStateManager.getInstance();
      expect(instance1).toBe(instance2);
    });
  });

  describe('Run Management', () => {
    it('should start a new run with correct initial state', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed-123');

      const run = manager.getCurrentRun();
      expect(run).not.toBeNull();
      expect(run?.dinosaur).toBe(DinosaurType.DEINONYCHUS);
      expect(run?.seed).toBe('test-seed-123');
      const deinonychus = dinosaursData.find((d) => d.id === DinosaurType.DEINONYCHUS)!;
      expect(run?.health).toBe(deinonychus.baseStats.health); // data-driven, not a hardcoded 100
      expect(run?.stamina).toBe(deinonychus.baseStats.stamina);
      expect(run?.maxHpBonus).toBe(0);
      expect(run?.maxStaminaBonus).toBe(0);
      expect(run?.fossilsSpent).toBe(0);
      expect(run?.fossilsCollected).toBe(0);
      expect(run?.combatsWon).toBe(0);
      expect(run?.biome).toBe(BiomeType.COASTAL_WETLANDS);
      expect(run?.depth).toBe(0);
    });

    it('starts every dinosaur at its own base HP and stamina', () => {
      const manager = GameStateManager.getInstance();
      for (const dino of dinosaursData) {
        manager.startNewRun(dino.id as DinosaurType, `seed-${dino.id}`);
        const run = manager.getCurrentRun();
        expect(run?.health, `${dino.id} HP`).toBe(dino.baseStats.health);
        expect(run?.stamina, `${dino.id} stamina`).toBe(dino.baseStats.stamina);
      }
    });

    it('should increment totalRuns when starting a new run', () => {
      const manager = GameStateManager.getInstance();
      const initialRuns = manager.getMetaProgress().totalRuns;

      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      expect(manager.getMetaProgress().totalRuns).toBe(initialRuns + 1);
    });

    it('should end run with victory and update meta progress', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');
      manager.addFossils(50);

      const initialVictories = manager.getMetaProgress().victories;
      const initialFossils = manager.getMetaProgress().fossilFragments;

      manager.endRun(true);

      expect(manager.getMetaProgress().victories).toBe(initialVictories + 1);
      expect(manager.getMetaProgress().fossilFragments).toBe(initialFossils + 50);
      expect(manager.getCurrentRun()).toBeNull();
    });

    it('should end run with defeat and update death count', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      const initialDeaths = manager.getMetaProgress().totalDeaths;

      manager.endRun(false);

      expect(manager.getMetaProgress().totalDeaths).toBe(initialDeaths + 1);
      expect(manager.getCurrentRun()).toBeNull();
    });

    it('should clear current run using clearCurrentRun', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      expect(manager.getCurrentRun()).not.toBeNull();

      manager.clearCurrentRun();

      expect(manager.getCurrentRun()).toBeNull();
    });
  });

  describe('Player Stats', () => {
    it('should update health correctly', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      manager.updateHealth(75);

      expect(manager.getCurrentRun()?.health).toBe(75);
    });

    it('should update stamina correctly', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      manager.updateStamina(50);

      expect(manager.getCurrentRun()?.stamina).toBe(50);
    });

    it('should update both health and stamina with updatePlayerStats', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      manager.updatePlayerStats(80, 60);

      expect(manager.getCurrentRun()?.health).toBe(80);
      expect(manager.getCurrentRun()?.stamina).toBe(60);
    });

    it('should not update stats when no run is active', () => {
      const manager = GameStateManager.getInstance();

      // Should not throw
      manager.updateHealth(50);
      manager.updateStamina(50);
      manager.updatePlayerStats(50, 50);

      expect(manager.getCurrentRun()).toBeNull();
    });
  });

  describe('Resources', () => {
    it('should add fossils correctly', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      manager.addFossils(25);
      expect(manager.getCurrentRun()?.fossilsCollected).toBe(25);

      manager.addFossils(15);
      expect(manager.getCurrentRun()?.fossilsCollected).toBe(40);
    });

    it('should update resources (add fossils) correctly', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      manager.updateResources(30);
      expect(manager.getCurrentRun()?.fossilsCollected).toBe(30);

      manager.updateResources(20);
      expect(manager.getCurrentRun()?.fossilsCollected).toBe(50);
    });

    it('should not update resources when no run is active', () => {
      const manager = GameStateManager.getInstance();

      // Should not throw
      manager.updateResources(50);
      manager.addFossils(50);

      expect(manager.getCurrentRun()).toBeNull();
    });
  });

  describe('Rest sites', () => {
    it('spends fossils from the balance while leaving the lifetime stat untouched', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'rest-spend-seed');
      manager.addFossils(40);

      expect(manager.getFossilBalance()).toBe(40);
      expect(manager.spendFossils(REST_SITE.TRAIN_COST)).toBe(true);
      expect(manager.getFossilBalance()).toBe(25);
      expect(manager.getCurrentRun()?.fossilsCollected).toBe(40);
      expect(manager.getCurrentRun()?.fossilsSpent).toBe(REST_SITE.TRAIN_COST);

      const calls = vi.mocked(localStorage.setItem).mock.calls;
      vi.mocked(localStorage.getItem).mockReturnValue(calls[calls.length - 1][1]);
      resetGameStateManager();
      expect(GameStateManager.getInstance().getFossilBalance()).toBe(25);
    });

    it('refuses overspend and non-positive amounts without changing the run', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'rest-short-seed');
      manager.addFossils(10);

      expect(manager.spendFossils(REST_SITE.STUDY_COST)).toBe(false);
      expect(manager.spendFossils(-5)).toBe(false);
      expect(manager.spendFossils(Number.NaN)).toBe(false);
      expect(manager.getFossilBalance()).toBe(10);
      expect(manager.getCurrentRun()?.fossilsSpent).toBe(0);
      expect(manager.getCurrentRun()?.fossilsCollected).toBe(10);
    });

    it('treats old saves without fossilsSpent as a full balance', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'legacy-save-seed');
      manager.addFossils(25);

      const calls = vi.mocked(localStorage.setItem).mock.calls;
      const legacy = JSON.parse(calls[calls.length - 1][1]);
      delete legacy.currentRun.fossilsSpent;
      vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(legacy));
      resetGameStateManager();

      expect(GameStateManager.getInstance().getFossilBalance()).toBe(25);
    });

    it('flows addMaxStaminaBonus into getRunMaxStats', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'stamina-bonus-seed');
      const base = getRunMaxStats(manager.getCurrentRun()!).maxStamina;

      manager.addMaxStaminaBonus(REST_SITE.TRAIN_STAMINA_BONUS);

      expect(getRunMaxStats(manager.getCurrentRun()!).maxStamina).toBe(
        base + REST_SITE.TRAIN_STAMINA_BONUS
      );
    });

    it('keeps a rest node unvisited until completeRestNode commits the choice', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'rest-commit-seed');
      manager.setMapNodes([
        [{ id: '0-0', type: 'rest', visited: false, available: true, connections: ['1-0'] }],
        [{ id: '1-0', type: 'combat', visited: false, available: false, connections: [] }]
      ]);
      manager.setPendingRestNode('0-0');

      // Reload on the panel: pending choice survives, node is not committed.
      let calls = vi.mocked(localStorage.setItem).mock.calls;
      vi.mocked(localStorage.getItem).mockReturnValue(calls[calls.length - 1][1]);
      resetGameStateManager();
      let run = GameStateManager.getInstance().getCurrentRun();
      expect(run?.pendingRestNodeId).toBe('0-0');
      expect(run?.nodesVisited).not.toContain('0-0');
      expect(run?.mapNodes[0][0].available).toBe(true);
      expect(run?.mapNodes[1][0].available).toBe(false);

      GameStateManager.getInstance().completeRestNode('0-0');
      calls = vi.mocked(localStorage.setItem).mock.calls;
      vi.mocked(localStorage.getItem).mockReturnValue(calls[calls.length - 1][1]);
      resetGameStateManager();
      run = GameStateManager.getInstance().getCurrentRun();
      expect(run?.pendingRestNodeId).toBeUndefined();
      expect(run?.nodesVisited).toContain('0-0');
      expect(run?.depth).toBe(1);
      expect(run?.mapNodes[0][0].visited).toBe(true);
      expect(run?.mapNodes[0][0].available).toBe(false);
      expect(run?.mapNodes[1][0].available).toBe(true);
    });
  });

  describe('Traits', () => {
    it('should add traits correctly', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      manager.addTrait('swift_strike');

      expect(manager.getCurrentRun()?.traits).toContain('swift_strike');
    });

    it('should not add duplicate traits', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      manager.addTrait('swift_strike');
      manager.addTrait('swift_strike');

      expect(manager.getCurrentRun()?.traits.filter(t => t === 'swift_strike').length).toBe(1);
    });
  });

  describe('Map Management', () => {
    it('should set and get map nodes', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      const mockNodes = [
        [{ id: '0-0', type: 'start' }],
        [{ id: '1-0', type: 'combat' }, { id: '1-1', type: 'treasure' }]
      ];

      manager.setMapNodes(mockNodes);

      expect(manager.getMapNodes()).toEqual(mockNodes);
    });

    it('should return empty array when no run is active', () => {
      const manager = GameStateManager.getInstance();

      expect(manager.getMapNodes()).toEqual([]);
    });

    it('should visit nodes and track them', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      manager.visitNode('1-0');

      expect(manager.getCurrentRun()?.nodesVisited).toContain('1-0');
      expect(manager.getCurrentRun()?.currentNodeId).toBe('1-0');
    });

    it('should not add duplicate visited nodes', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      manager.visitNode('1-0');
      manager.visitNode('1-0');

      expect(manager.getCurrentRun()?.nodesVisited.filter(n => n === '1-0').length).toBe(1);
    });

    it('should set depth to the visited column plus one', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      manager.visitNode('0-0');
      expect(manager.getCurrentRun()?.depth).toBe(1);

      manager.visitNode('2-1');
      expect(manager.getCurrentRun()?.depth).toBe(3);

      manager.visitNode('4-0');
      expect(manager.getCurrentRun()?.depth).toBe(5);
    });

    it('should keep the deepest depth when revisiting an earlier column', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      manager.visitNode('3-0');
      manager.visitNode('1-0');

      expect(manager.getCurrentRun()?.depth).toBe(4);
    });
  });

  describe('Combat Progress', () => {
    it('should increment combatsWon for each combat victory', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      manager.recordCombatWin();
      manager.recordCombatWin();

      expect(manager.getCurrentRun()?.combatsWon).toBe(2);
    });
  });

  describe('Resume Eligibility', () => {
    it('should not offer a resume without an active run', () => {
      const manager = GameStateManager.getInstance();
      expect(manager.canResumeRun()).toBe(false);
    });

    it('should not offer a resume before the map has been generated', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');
      expect(manager.canResumeRun()).toBe(false);
    });

    it('should offer a resume once a saved map exists', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');
      manager.setMapNodes([[{ id: '0-0' }]]);
      expect(manager.canResumeRun()).toBe(true);
    });
  });

  describe('Meta Progress', () => {
    it('should unlock dinosaurs', () => {
      const manager = GameStateManager.getInstance();

      manager.unlockDinosaur(DinosaurType.TYRANNOSAURUS);

      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.TYRANNOSAURUS);
    });

    it('should not duplicate unlocked dinosaurs', () => {
      const manager = GameStateManager.getInstance();

      manager.unlockDinosaur(DinosaurType.DEINONYCHUS);
      manager.unlockDinosaur(DinosaurType.DEINONYCHUS);

      const count = manager.getMetaProgress().unlockedDinosaurs.filter(
        d => d === DinosaurType.DEINONYCHUS
      ).length;
      expect(count).toBe(1);
    });

    it('should unlock codex entries', () => {
      const manager = GameStateManager.getInstance();

      manager.unlockCodexEntry('dino_001');

      expect(manager.getMetaProgress().codexEntries).toContain('dino_001');
    });
  });

  describe('Settings', () => {
    it('should return default settings', () => {
      const manager = GameStateManager.getInstance();
      const settings = manager.getSettings();

      expect(settings.masterVolume).toBe(1);
      expect(settings.musicVolume).toBe(0.5);
      expect(settings.sfxVolume).toBe(0.8);
      expect(settings.accessibility.highContrast).toBe(false);
      expect(settings.accessibility.reducedMotion).toBe(false);
    });

    it('should update master volume', () => {
      const manager = GameStateManager.getInstance();

      manager.updateMasterVolume(0.7);

      expect(manager.getSettings().masterVolume).toBe(0.7);
    });

    it('should update music volume', () => {
      const manager = GameStateManager.getInstance();

      manager.updateMusicVolume(0.3);

      expect(manager.getSettings().musicVolume).toBe(0.3);
    });

    it('should update SFX volume', () => {
      const manager = GameStateManager.getInstance();

      manager.updateSfxVolume(0.6);

      expect(manager.getSettings().sfxVolume).toBe(0.6);
    });

    it('should toggle accessibility options', () => {
      const manager = GameStateManager.getInstance();

      manager.toggleAccessibility('highContrast', true);
      expect(manager.getSettings().accessibility.highContrast).toBe(true);

      manager.toggleAccessibility('reducedMotion', true);
      expect(manager.getSettings().accessibility.reducedMotion).toBe(true);

      manager.toggleAccessibility('highContrast', false);
      expect(manager.getSettings().accessibility.highContrast).toBe(false);
    });

    it('should update settings partially', () => {
      const manager = GameStateManager.getInstance();

      manager.updateSettings({
        musicVolume: 0.2,
        sfxVolume: 0.9
      });

      const settings = manager.getSettings();
      expect(settings.musicVolume).toBe(0.2);
      expect(settings.sfxVolume).toBe(0.9);
      expect(settings.masterVolume).toBe(1); // Unchanged
    });

    it('persists the how-to dismissal through settings', () => {
      const manager = GameStateManager.getInstance();
      expect(manager.hasSeenHowTo()).toBe(false);

      manager.markHowToSeen();
      expect(manager.hasSeenHowTo()).toBe(true);
      expect(manager.getSettings().onboarding.howToSeen).toBe(true);

      const calls = vi.mocked(localStorage.setItem).mock.calls;
      const savedJson = calls[calls.length - 1][1];
      vi.mocked(localStorage.getItem).mockReturnValue(savedJson);
      resetGameStateManager();

      expect(GameStateManager.getInstance().hasSeenHowTo()).toBe(true);
    });

    it('treats a save written before onboarding as unseen', () => {
      const legacy = {
        currentRun: null,
        metaProgress: GameStateManager.getInstance().getMetaProgress(),
        settings: {
          volume: 1,
          musicVolume: 0.5,
          sfxVolume: 0.8,
          masterVolume: 1,
          accessibility: {},
          graphics: {},
          controls: {}
        }
      };
      vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(legacy));
      resetGameStateManager();

      expect(GameStateManager.getInstance().hasSeenHowTo()).toBe(false);
    });
  });

  describe('Save/Load', () => {
    it('should call localStorage.setItem when saving', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'test-seed');

      expect(localStorage.setItem).toHaveBeenCalled();
    });

    it('should load saved state from localStorage', () => {
      const savedState = {
        currentRun: null,
        metaProgress: {
          fossilFragments: 100,
          unlockedDinosaurs: [DinosaurType.DEINONYCHUS, DinosaurType.TYRANNOSAURUS],
          unlockedTraits: [],
          codexEntries: [],
          achievements: [],
          totalRuns: 5,
          victories: 2,
          totalDeaths: 3,
          statistics: {
            totalPlayTime: 0,
            totalEncounters: 0,
            totalCombats: 0,
            deepestDepth: 0,
            mostFossilsInRun: 50,
            fastestVictory: 0,
            longestRun: 0,
            encountersByType: {},
            deathsByEnemy: {}
          }
        },
        settings: {
          volume: 1,
          musicVolume: 0.5,
          sfxVolume: 0.8,
          masterVolume: 1,
          accessibility: {
            highContrast: true,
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
          }
        }
      };

      vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify(savedState));
      resetGameStateManager();

      const manager = GameStateManager.getInstance();
      const metaProgress = manager.getMetaProgress();

      expect(metaProgress.fossilFragments).toBe(100);
      expect(metaProgress.totalRuns).toBe(5);
      expect(metaProgress.victories).toBe(2);
      expect(manager.getSettings().accessibility.highContrast).toBe(true);
    });

    it('should round-trip an active run through a save and reload', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'round-trip-seed');
      manager.setMapNodes([
        [{ id: '0-0', visited: true, available: false }],
        [{ id: '1-0', visited: false, available: true }]
      ]);
      manager.visitNode('0-0');
      manager.updatePlayerStats(42, 27);
      manager.addFossils(35);
      manager.recordCombatWin();

      const calls = vi.mocked(localStorage.setItem).mock.calls;
      const savedJson = calls[calls.length - 1][1];
      expect(savedJson).toBeTruthy();

      vi.mocked(localStorage.getItem).mockReturnValue(savedJson);
      resetGameStateManager();

      const reloaded = GameStateManager.getInstance();
      const run = reloaded.getCurrentRun();
      expect(reloaded.canResumeRun()).toBe(true);
      expect(run?.seed).toBe('round-trip-seed');
      expect(run?.dinosaur).toBe(DinosaurType.DEINONYCHUS);
      expect(run?.nodesVisited).toContain('0-0');
      expect(run?.currentNodeId).toBe('0-0');
      expect(run?.depth).toBe(1);
      expect(run?.health).toBe(42);
      expect(run?.stamina).toBe(27);
      expect(run?.fossilsCollected).toBe(35);
      expect(run?.combatsWon).toBe(1);
      expect(run?.mapNodes).toHaveLength(2);
      expect(run?.mapNodes[0][0].visited).toBe(true);
      expect(run?.mapNodes[1][0].available).toBe(true);
    });

    it('should leave a combat node unvisited until completeCombatNode commits it', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'combat-commit-seed');
      manager.setMapNodes([
        [{ id: '0-0', type: 'combat', visited: false, available: true, connections: ['1-0'] }],
        [{ id: '1-0', type: 'boss', visited: false, available: false, connections: [] }]
      ]);

      // Mid-fight reload: nothing about the node was committed.
      const calls = vi.mocked(localStorage.setItem).mock.calls;
      vi.mocked(localStorage.getItem).mockReturnValue(calls[calls.length - 1][1]);
      resetGameStateManager();
      let run = GameStateManager.getInstance().getCurrentRun();
      expect(run?.nodesVisited).not.toContain('0-0');
      expect(run?.mapNodes[0][0].visited).toBe(false);
      expect(run?.mapNodes[0][0].available).toBe(true);
      expect(run?.mapNodes[1][0].available).toBe(false);

      // Fight won: node visited, next column unlocked, persisted together.
      GameStateManager.getInstance().completeCombatNode('0-0');
      const after = vi.mocked(localStorage.setItem).mock.calls;
      vi.mocked(localStorage.getItem).mockReturnValue(after[after.length - 1][1]);
      resetGameStateManager();
      run = GameStateManager.getInstance().getCurrentRun();
      expect(run?.nodesVisited).toContain('0-0');
      expect(run?.depth).toBe(1);
      expect(run?.mapNodes[0][0].visited).toBe(true);
      expect(run?.mapNodes[0][0].available).toBe(false);
      expect(run?.mapNodes[1][0].available).toBe(true);
    });
  });

  describe('Species awards from committed progress', () => {
    it('banking, victory and new species share one save per endRun', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'award-save-count');
      manager.addFossils(100);
      manager.recordCombatWin();
      const before = vi.mocked(localStorage.setItem).mock.calls.length;
      manager.endRun(true);
      expect(vi.mocked(localStorage.setItem).mock.calls.length - before).toBe(1);
      expect(manager.getMetaProgress().victories).toBe(1);
      expect(manager.getMetaProgress().fossilFragments).toBe(100);
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.UTAHRAPTOR);
      expect(manager.consumeNewSpecies()).toEqual([DinosaurType.UTAHRAPTOR]);

      // A second endRun with no run must not duplicate anything.
      const after = vi.mocked(localStorage.setItem).mock.calls.length;
      manager.endRun(true);
      manager.endRun(false);
      expect(vi.mocked(localStorage.setItem).mock.calls.length).toBe(after);
      expect(manager.getMetaProgress().victories).toBe(1);
      expect(manager.getMetaProgress().fossilFragments).toBe(100);
      expect(manager.consumeNewSpecies()).toEqual([]);
    });

    it('does not replay already-earned awards as toasts after reload', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'award-reload');
      manager.addFossils(100);
      manager.endRun(true);
      expect(manager.consumeNewSpecies()).toContain(DinosaurType.UTAHRAPTOR);

      const calls = vi.mocked(localStorage.setItem).mock.calls;
      vi.mocked(localStorage.getItem).mockReturnValue(calls[calls.length - 1][1]);
      resetGameStateManager();
      const reloaded = GameStateManager.getInstance();
      expect(reloaded.getMetaProgress().victories).toBe(1);
      expect(reloaded.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.UTAHRAPTOR);
      expect(reloaded.consumeNewSpecies()).toEqual([]);
    });

    it('keeps the boss recovery path at one victory and one deposit', () => {
      const manager = GameStateManager.getInstance();
      manager.startNewRun(DinosaurType.DEINONYCHUS, 'award-boss-recovery');
      manager.setMapNodes([
        [{ id: '0-0', available: true }], [{ id: '1-0', available: false }],
        [{ id: '2-0', available: false }], [{ id: '3-0', available: false }],
        [{ id: '4-0', type: 'boss', available: false, connections: [] }]
      ]);
      for (let i = 0; i < 4; i++) manager.completeRestNode(`${i}-0`);
      manager.completeCombatNode('4-0'); // committed boss visit, no award yet
      manager.endRun(true);              // MapScene.goToVictory
      expect(manager.getMetaProgress().victories).toBe(1);
      expect(manager.getMetaProgress().statistics.deepestDepth).toBe(5);
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.SPINOSAURUS);
      expect(manager.getMetaProgress().unlockedDinosaurs).toContain(DinosaurType.TYRANNOSAURUS);
      expect(manager.getMetaProgress().unlockedDinosaurs).not.toContain(DinosaurType.THERIZINOSAURUS);
    });
  });
});
