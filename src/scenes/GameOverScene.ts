import Phaser from 'phaser';
import { SCENE_KEYS, GAME_CONFIG } from '../utils/Constants';
import {
  enableMenuNavigation, type MenuNavigation
} from '../input/menuNavigation';
import { GameStateManager } from '../managers/GameStateManager';
import { Sfx } from '../audio/Sfx';
import { fadeToScene } from '../utils/transition';
import { portraitEndBinding } from '../utils/portraitEndBinding';
import { END_SCREEN_BUTTON_COLORS, END_SCREEN_DEFEAT_BG } from '../utils/endScreenColors';
import type { PortraitSceneBinding } from '../ui/portraitShell';

const hex = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

interface GameOverData {
  enemyName: string;
  depth: number;
  combatsWon: number;
  fossilsCollected: number;
  turnsInCombat: number;
  runDuration: number;
}

export class GameOverScene extends Phaser.Scene {
  private gameOverData!: GameOverData;
  private transitioning = false;
  private navigation?: MenuNavigation;

  constructor() {
    super({ key: SCENE_KEYS.GAME_OVER });
  }

  init(data: GameOverData): void {
    this.gameOverData = data;
  }

  /** Portrait panel reads the exact canvas summary and reuses its handlers. */
  getPortraitBinding(): () => PortraitSceneBinding {
    return portraitEndBinding('defeat', () => ({
      outcome: 'defeat',
      detail: `Defeated by ${this.gameOverData?.enemyName ?? 'an unknown foe'}`,
      depth: this.gameOverData?.depth ?? 0,
      combatsWon: this.gameOverData?.combatsWon ?? 0,
      fossils: this.gameOverData?.fossilsCollected ?? 0,
      duration: this.formatDuration(this.gameOverData?.runDuration ?? 0),
      sceneActive: this.scene.isActive() && !this.transitioning
    }), () => this.retry(), () => this.toMenu());
  }

  private retry(): void {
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
    const { WIDTH, HEIGHT } = GAME_CONFIG;

    // Dark background
    this.add.rectangle(WIDTH / 2, HEIGHT / 2, WIDTH, HEIGHT, END_SCREEN_DEFEAT_BG);
    
    // Defeat banner
    this.add.text(WIDTH / 2, 80, '💀 EXPEDITION FAILED 💀', {
      fontSize: '48px',
      color: '#d94a3d',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);

    // Cause of death
    this.add.text(WIDTH / 2, 140, `Defeated by ${this.gameOverData.enemyName}`, {
      fontSize: '24px',
      color: '#cccccc',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5);

    // Stats panel
    const panelX = WIDTH / 2;
    const panelY = HEIGHT / 2 - 20;
    
    this.add.rectangle(panelX, panelY, 550, 320, 0x2a2a2a)
      .setStrokeStyle(3, 0xd94a3d);

    this.add.text(panelX, panelY - 130, 'EXPEDITION SUMMARY', {
      fontSize: '28px',
      color: '#d94a3d',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);

    // Stats list
    const stats = [
      { icon: '🗺️', label: 'Depth Reached', value: `Level ${this.gameOverData.depth}` },
      { icon: '⚔️', label: 'Combats Won', value: `${this.gameOverData.combatsWon}` },
      { icon: '🦴', label: 'Fossils This Run', value: `${this.gameOverData.fossilsCollected}` },
      { icon: '⏱️', label: 'Run Duration', value: this.formatDuration(this.gameOverData.runDuration) }
    ];

    stats.forEach((stat, index) => {
      const y = panelY - 70 + (index * 50);
      
      this.add.text(panelX - 220, y, stat.icon, {
        fontSize: '32px'
      }).setOrigin(0.5);
      
      this.add.text(panelX - 150, y, stat.label, {
        fontSize: '20px',
        color: '#cccccc',
        fontFamily: 'Courier New, monospace'
      }).setOrigin(0, 0.5);
      
      this.add.text(panelX + 200, y, stat.value, {
        fontSize: '22px',
        color: '#ffffff',
        fontFamily: 'Courier New, monospace',
        fontStyle: 'bold'
      }).setOrigin(1, 0.5);
    });

    // Meta-progress update
    const metaProgress = GameStateManager.getInstance().getMetaProgress();
    
    this.add.text(WIDTH / 2, panelY + 130, `Lifetime Fossil Bank: ${metaProgress.fossilFragments} 🦴`, {
      fontSize: '18px',
      color: '#b0c2b4',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5);

    // Buttons
    const buttonY = HEIGHT - 120;
    
    // Try Again button
    const tryAgainColors = END_SCREEN_BUTTON_COLORS.retry;
    const tryAgainBtn = this.add.text(WIDTH / 2 - 150, buttonY, '🔄 TRY AGAIN', {
      fontSize: '24px',
      color: hex(tryAgainColors.label),
      fontFamily: 'Courier New, monospace',
      backgroundColor: hex(tryAgainColors.fill),
      padding: { x: 25, y: 12 }
    }).setOrigin(0.5).setInteractive({ useHandCursor: true });

    tryAgainBtn.on('pointerover', () => {
      tryAgainBtn.setColor(hex(tryAgainColors.hoverLabel));
      tryAgainBtn.setBackgroundColor(hex(tryAgainColors.hoverFill));
    });

    tryAgainBtn.on('pointerout', () => {
      tryAgainBtn.setColor(hex(tryAgainColors.label));
      tryAgainBtn.setBackgroundColor(hex(tryAgainColors.fill));
    });

    tryAgainBtn.on('pointerdown', () => this.retry());

    // Return to Menu button
    const menuColors = END_SCREEN_BUTTON_COLORS.menu;
    const menuBtn = this.add.text(WIDTH / 2 + 150, buttonY, '🏠 MAIN MENU', {
      fontSize: '24px',
      color: hex(menuColors.label),
      fontFamily: 'Courier New, monospace',
      backgroundColor: hex(menuColors.fill),
      padding: { x: 25, y: 12 }
    }).setOrigin(0.5).setInteractive({ useHandCursor: true });

    menuBtn.on('pointerover', () => {
      menuBtn.setColor(hex(menuColors.hoverLabel));
      menuBtn.setBackgroundColor(hex(menuColors.hoverFill));
    });

    menuBtn.on('pointerout', () => {
      menuBtn.setColor(hex(menuColors.label));
      menuBtn.setBackgroundColor(hex(menuColors.fill));
    });

    menuBtn.on('pointerdown', () => this.toMenu());

    // Educational fact about extinction
    const extinctionFacts = [
      'The dinosaurs went extinct 66 million years ago after an asteroid impact.',
      'Not all dinosaurs died out - birds are living dinosaurs!',
      'Mass extinctions have happened 5 times in Earth\'s history.',
      'The asteroid that killed the dinosaurs was about 6 miles wide.',
      'Some species survived the extinction, including crocodiles and turtles.'
    ];
    const randomFact = Phaser.Math.RND.pick(extinctionFacts);

    this.add.text(WIDTH / 2, HEIGHT - 40, `🔬 ${randomFact}`, {
      fontSize: '16px',
      color: '#d9e6dc',
      fontFamily: 'Courier New, monospace',
      wordWrap: { width: 800 }
    }).setOrigin(0.5);

    this.navigation?.destroy();
    this.navigation = enableMenuNavigation(this, {
      initialIndex: 0,
      items: [
        {
          id: 'gameover-retry',
          x: tryAgainBtn.x,
          y: tryAgainBtn.y,
          width: 280,
          height: 64,
          activate: () => this.retry()
        },
        {
          id: 'gameover-menu',
          x: menuBtn.x,
          y: menuBtn.y,
          width: 280,
          height: 64,
          activate: () => this.toMenu()
        }
      ],
      back: () => this.toMenu(),
      hint: { x: WIDTH / 2, y: HEIGHT - 174, originX: 0.5, originY: 0.5 }
    });

    // Fade in animation
    this.cameras.main.fadeIn(1000, 0, 0, 0);
  }

  private formatDuration(ms: number): string {
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
  }
}
