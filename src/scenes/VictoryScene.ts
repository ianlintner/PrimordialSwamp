import Phaser from 'phaser';
import { SCENE_KEYS, GAME_CONFIG } from '../utils/Constants';
import { GameStateManager } from '../managers/GameStateManager';
import { VictorySummary } from '../types/Victory.types';
import dinosaursData from '../data/dinosaurs.json';
import { Sfx } from '../audio/Sfx';
import { fadeToScene } from '../utils/transition';
import { portraitEndBinding } from '../utils/portraitEndBinding';
import { drawSpecies } from '../art/DinoArt';
import { END_SCREEN_BUTTON_COLORS, END_SCREEN_VICTORY_BG } from '../utils/endScreenColors';
import type { PortraitSceneBinding } from '../ui/portraitShell';
import {
  enableMenuNavigation, type MenuNavItem, type MenuNavigation
} from '../input/menuNavigation';

const hex = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/**
 * Terminal success scene. Mirrors GameOverScene's layout so victory and defeat
 * read as a matched pair.
 */
export class VictoryScene extends Phaser.Scene {
  private summary!: VictorySummary;
  private transitioning = false;
  private navigation?: MenuNavigation;

  constructor() {
    super({ key: SCENE_KEYS.VICTORY });
  }

  init(data: VictorySummary): void {
    this.summary = data ?? {
      dinosaur: 'deinonychus' as VictorySummary['dinosaur'],
      depth: 5,
      combatsWon: 0,
      fossilsCollected: 0,
      runDurationMs: 0,
    };
  }

  /** Portrait panel reads the exact canvas summary and reuses its handlers. */
  getPortraitBinding(): () => PortraitSceneBinding {
    return portraitEndBinding('victory', () => ({
      outcome: 'victory',
      detail: `Species: ${this.speciesName()}`,
      depth: this.summary?.depth ?? 0,
      combatsWon: this.summary?.combatsWon ?? 0,
      fossils: this.summary?.fossilsCollected ?? 0,
      duration: this.formatDuration(this.summary?.runDurationMs ?? 0),
      sceneActive: this.scene.isActive() && !this.transitioning
    }), () => this.newRun(), () => this.toMenu());
  }

  private speciesName(): string {
    const id = this.summary?.dinosaur;
    return (id && dinosaursData.find((dino) => dino.id === id)?.name) || String(id ?? 'Unknown');
  }

  /** Draw the actual victory species, never a generic T-Rex emoji stand-in. */
  private createSpeciesIcon(x: number, y: number): void {
    const id = this.summary?.dinosaur as string | undefined;
    try {
      const art = drawSpecies(this, id ?? 'deinonychus', { size: 36, facing: 'right' });
      art.add(this.add.zone(0, 0, 36, 36).setName('artBounds'));
      art.setPosition(x, y).setData('victorySpeciesArt', true);
    } catch (error) {
      // Surface the real cause (unknown id in getSpeciesArtSpec) during play
      // instead of hiding it behind a silent bone fallback.
      console.warn(`[VictoryScene] drawSpecies failed for ${id ?? 'undefined'}:`, error);
      this.add.text(x, y, '🦴', { fontSize: '28px' }).setOrigin(0.5).setName('victorySpeciesArt');
    }
  }

  private newRun(): void {
    if (this.transitioning) return;
    this.transitioning = true;
    Sfx.getInstance().play('uiClick');
    Sfx.getInstance().play('uiConfirm');
    fadeToScene(this, SCENE_KEYS.CHARACTER_SELECT);
  }

  private toMenu(): void {
    if (this.transitioning) return;
    this.transitioning = true;
    Sfx.getInstance().play('uiClick');
    fadeToScene(this, SCENE_KEYS.MENU);
  }

  create(): void {
    this.transitioning = false;
    this.navigation?.destroy();
    this.navigation = undefined;
    const { WIDTH, HEIGHT } = GAME_CONFIG;
    const summary = this.summary;

    // Dark background
    this.add.rectangle(WIDTH / 2, HEIGHT / 2, WIDTH, HEIGHT, END_SCREEN_VICTORY_BG);

    // Victory banner
    this.add.text(WIDTH / 2, 80, '🏆 EXPEDITION COMPLETE 🏆', {
      fontSize: '44px',
      color: '#51cf66',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
    }).setOrigin(0.5);

    this.add.text(
      WIDTH / 2,
      140,
      'You defeated the apex of the swamp and made it out alive!',
      {
        fontSize: '22px',
        color: '#cccccc',
        fontFamily: 'Courier New, monospace',
      }
    ).setOrigin(0.5);

    // Stats panel
    const panelX = WIDTH / 2;
    const panelY = HEIGHT / 2 - 20;

    this.add.rectangle(panelX, panelY, 550, 320, 0x2a2a2a)
      .setStrokeStyle(3, 0x51cf66);

    this.add.text(panelX, panelY - 130, 'EXPEDITION SUMMARY', {
      fontSize: '28px',
      color: '#51cf66',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
    }).setOrigin(0.5);

    const dinosaurName = this.speciesName();

    const stats = [
      { icon: '', label: 'Dinosaur', value: dinosaurName },
      { icon: '🗺️', label: 'Depth Reached', value: `Level ${summary.depth}` },
      { icon: '⚔️', label: 'Combats Won', value: `${summary.combatsWon}` },
      { icon: '🦴', label: 'Fossils This Run', value: `${summary.fossilsCollected}` },
      {
        icon: '⏱️',
        label: 'Run Duration',
        value: this.formatDuration(summary.runDurationMs),
      },
    ];

    stats.forEach((stat, index) => {
      const y = panelY - 85 + index * 44;

      if (index === 0) {
        // The real species art replaces the inaccurate 🦖 stand-in.
        this.createSpeciesIcon(panelX - 220, y);
      } else {
        this.add.text(panelX - 220, y, stat.icon, { fontSize: '28px' }).setOrigin(0.5);
      }

      this.add.text(panelX - 150, y, stat.label, {
        fontSize: '20px',
        color: '#cccccc',
        fontFamily: 'Courier New, monospace',
      }).setOrigin(0, 0.5);

      this.add.text(panelX + 200, y, stat.value, {
        fontSize: '22px',
        color: '#ffffff',
        fontFamily: 'Courier New, monospace',
        fontStyle: 'bold',
      }).setOrigin(1, 0.5);
    });

    // Meta-progress line
    const metaProgress = GameStateManager.getInstance().getMetaProgress();
    this.add.text(
      WIDTH / 2,
      panelY + 135,
      `Expeditions Won: ${metaProgress.victories} 🏆   Lifetime Fossil Bank: ${metaProgress.fossilFragments} 🦴`,
      {
        fontSize: '18px',
        color: '#b0c2b4',
        fontFamily: 'Courier New, monospace',
      }
    ).setOrigin(0.5);

    // Buttons
    const buttonY = HEIGHT - 120;

    const newRunColors = END_SCREEN_BUTTON_COLORS.retry;
    const newRunBtn = this.add.text(WIDTH / 2 - 150, buttonY, '🔄 NEW RUN', {
      fontSize: '24px',
      color: hex(newRunColors.label),
      fontFamily: 'Courier New, monospace',
      backgroundColor: hex(newRunColors.fill),
      padding: { x: 25, y: 12 },
      align: 'center',
    }).setOrigin(0.5).setFixedSize(260, 64).setInteractive({ useHandCursor: true }).setName('victory-new-run');

    newRunBtn.on('pointerover', () => {
      newRunBtn.setColor(hex(newRunColors.hoverLabel));
      newRunBtn.setBackgroundColor(hex(newRunColors.hoverFill));
    });
    newRunBtn.on('pointerout', () => {
      newRunBtn.setColor(hex(newRunColors.label));
      newRunBtn.setBackgroundColor(hex(newRunColors.fill));
    });
    newRunBtn.on('pointerdown', () => this.newRun());

    const menuColors = END_SCREEN_BUTTON_COLORS.menu;
    const menuBtn = this.add.text(WIDTH / 2 + 150, buttonY, '🏠 MAIN MENU', {
      fontSize: '24px',
      color: hex(menuColors.label),
      fontFamily: 'Courier New, monospace',
      backgroundColor: hex(menuColors.fill),
      padding: { x: 25, y: 12 },
      align: 'center',
    }).setOrigin(0.5).setFixedSize(260, 64).setInteractive({ useHandCursor: true }).setName('victory-menu');

    menuBtn.on('pointerover', () => {
      menuBtn.setColor(hex(menuColors.hoverLabel));
      menuBtn.setBackgroundColor(hex(menuColors.hoverFill));
    });
    menuBtn.on('pointerout', () => {
      menuBtn.setColor(hex(menuColors.label));
      menuBtn.setBackgroundColor(hex(menuColors.fill));
    });
    menuBtn.on('pointerdown', () => this.toMenu());

    // Keyboard/gamepad parity with GameOverScene: arrows/D-pad move, Enter,
    // Space or A activates, Escape or B returns to the menu. The New Run
    // button still owns pointer input; `activate` calls the same handler.
    const items: MenuNavItem[] = [
      {
        id: 'victory-new-run',
        x: newRunBtn.x,
        y: newRunBtn.y,
        width: 260,
        height: 64,
        activate: () => this.newRun()
      },
      {
        id: 'victory-menu',
        x: menuBtn.x,
        y: menuBtn.y,
        width: 260,
        height: 64,
        activate: () => this.toMenu()
      }
    ];
    this.navigation = enableMenuNavigation(this, {
      items,
      initialIndex: 0,
      back: () => this.toMenu(),
      hint: { x: WIDTH / 2, y: HEIGHT - 174, originX: 0.5, originY: 0.5 }
    });

    this.add.text(
      WIDTH / 2,
      HEIGHT - 40,
      '🔬 Birds are living dinosaurs — the lineage never truly ended.',
      {
        fontSize: '14px',
        color: '#b0c2b4',
        fontFamily: 'Courier New, monospace',
        wordWrap: { width: 800 },
      }
    ).setOrigin(0.5);

    this.cameras.main.fadeIn(1000, 0, 0, 0);
  }

  private formatDuration(ms: number): string {
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
  }
}
