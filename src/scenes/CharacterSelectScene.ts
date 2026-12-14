import Phaser from 'phaser';
import { SCENE_KEYS, GAME_CONFIG } from '../utils/Constants';
import { DinosaurType } from '../types/Dinosaur.types';
import { GameStateManager } from '../managers/GameStateManager';
import { drawSpecies } from '../art/DinoArt';
import dinosaursData from '../data/dinosaurs.json';
import { Sfx } from '../audio/Sfx';
import { refreshPortraitBinding } from '../ui/portraitShell';
import { speciesSelectionBinding } from '../utils/portraitSelectionBinding';
import type { PortraitSceneBinding } from '../ui/portraitPanel';
import { biomeName, SHIPPED_BIOMES } from '../systems/Biomes';

/** Inner padding between a dinosaur card's edge and its content. */
const CARD_PADDING = 16;

export class CharacterSelectScene extends Phaser.Scene {
  private selectedDinosaur: DinosaurType | null = null;
  private selectedBiome: typeof SHIPPED_BIOMES[number] = SHIPPED_BIOMES[0];
  private dinosaurCards: Map<DinosaurType, Phaser.GameObjects.Container> = new Map();
  private starting = false;
  private availableDinosaurs = dinosaursData.filter(dino =>
    dino.unlockCondition?.type === 'always'
  );

  constructor() {
    super({ key: SCENE_KEYS.CHARACTER_SELECT });
  }

  /**
   * Portrait companion binding. The provider re-reads the scene's selection on
   * every refresh, so the upright species copy, the check-mark selection state
   * and the disabled Start button mirror the canvas exactly. Every action
   * calls the same scene method as its canvas counterpart; no second store.
   */
  getPortraitBinding(): () => PortraitSceneBinding {
    return speciesSelectionBinding(
      {
        isActive: () => this.scene.isActive(),
        selectDinosaur: (id) => this.selectDinosaur(id as DinosaurType),
        selectedBiome: () => this.selectedBiome,
        toggleBiome: () => this.toggleBiome(),
        startRun: () => this.startRun(),
        back: () => this.backToMenu()
      },
      this.availableDinosaurs as any,
      () => this.selectedDinosaur
    );
  }

  /** Alternate the two named expedition choices without clearing the species. */
  toggleBiome(): void {
    if (this.starting) return;
    if (this.cameras.main.fadeEffect?.isRunning) return;
    const index = SHIPPED_BIOMES.indexOf(this.selectedBiome);
    this.selectedBiome = SHIPPED_BIOMES[(index + 1) % SHIPPED_BIOMES.length];
    this.refreshBiomeToggle();
    refreshPortraitBinding();
  }

  private biomeToggleLabel?: Phaser.GameObjects.Text;

  private refreshBiomeToggle(): void {
    const label = this.biomeToggleLabel;
    if (label) {
      label.setText(`BIOME: ${biomeName(this.selectedBiome)} ↔`);
      label.setColor(biomeName(this.selectedBiome) === 'Coastal Wetlands' ? '#59D9CA' : '#FFC15E');
    }
  }

  private backToMenu(): void {
    if (this.cameras.main.fadeEffect?.isRunning) return;
    this.cameras.main.fadeOut(300);
    this.cameras.main.once('camerafadeoutcomplete', () => {
      this.scene.start(SCENE_KEYS.MENU);
    });
  }

  create(): void {
    const { WIDTH, HEIGHT } = GAME_CONFIG;
    
    // Fade in
    this.cameras.main.fadeIn(300);
    this.starting = false;
    // Phaser reuses scene instances. A previous selection must not leak into
    // the rebuilt canvas or the portrait companion panel.
    this.selectedDinosaur = null;
    this.selectedBiome = SHIPPED_BIOMES[0];
    this.dinosaurCards.clear();
    
    // Atmospheric background
    this.createBackground(WIDTH, HEIGHT);
    
    // Title with glow
    this.createTitle(WIDTH);
    
    // Load available dinosaurs (the same list the portrait panel reads).
    const availableDinosaurs = this.availableDinosaurs;
    
    // Create dinosaur selection cards
    const cardWidth = 320;
    const cardSpacing = 40;
    const totalWidth = (cardWidth * availableDinosaurs.length) + (cardSpacing * (availableDinosaurs.length - 1));
    const startX = (WIDTH - totalWidth) / 2 + cardWidth / 2;
    const cardY = HEIGHT / 2 + 20;
    
    availableDinosaurs.forEach((dino, index) => {
      const x = startX + (index * (cardWidth + cardSpacing));
      const card = this.createDinosaurCard(x, cardY, dino as any);
      this.dinosaurCards.set(dino.id as DinosaurType, card);
      
      // Stagger card entrance
      card.setAlpha(0);
      card.y += 50;
      this.tweens.add({
        targets: card,
        alpha: 1,
        y: card.y - 50,
        duration: 400,
        delay: 200 + (index * 100),
        ease: 'Back.easeOut'
      });
    });
    
    // The biome toggle is created after every starter card so the first
    // non-Back/non-Start clickable on entry is always an enabled species.
    this.createBiomeToggle(WIDTH / 2, 118);

    // Back button
    this.createNavButton(100, HEIGHT - 60, 'BACK', 0x888888, () => {
      this.backToMenu();
    });
    
    // Start button (disabled until selection)
    const startButton = this.createNavButton(
      WIDTH - 100,
      HEIGHT - 60,
      'START RUN',
      0x4a9d5f,
      () => this.startRun(),
      false
    );
    startButton.setName('startButton');

    // Enter starts a run once a dinosaur is selected.
    this.input.keyboard?.on('keydown-ENTER', () => this.startRun());
  }

  /** Single centered 360x52 canvas toggle, built only after the species cards. */
  private createBiomeToggle(x: number, y: number): void {
    const container = this.add.container(x, y).setName('biomeToggle');
    const bg = this.add.rectangle(0, 0, 360, 52, 0x1a2a28, 1);
    bg.setName('biomeToggle');
    bg.setStrokeStyle(2, 0x59d9ca);
    bg.setInteractive({ useHandCursor: true });
    const label = this.add.text(0, 0, `BIOME: ${biomeName(this.selectedBiome)} ↔`, {
      fontSize: '20px',
      color: '#59D9CA',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
    label.setName('biomeToggleLabel');
    this.biomeToggleLabel = label;
    container.add([bg, label]);
    bg.on('pointerdown', () => this.toggleBiome());
  }

  private createBackground(width: number, height: number): void {
    const graphics = this.add.graphics();
    
    // Gradient background
    for (let i = 0; i < 20; i++) {
      const t = i / 20;
      const r = Math.floor(20 + (10 * t));
      const g = Math.floor(20 + (25 * t));
      const b = Math.floor(20 + (15 * t));
      graphics.fillStyle(Phaser.Display.Color.GetColor(r, g, b), 1);
      graphics.fillRect(0, (height / 20) * i, width, height / 20 + 1);
    }
    
    // Subtle grid pattern
    graphics.lineStyle(1, 0x4a9d5f, 0.05);
    for (let x = 0; x < width; x += 40) {
      graphics.lineBetween(x, 0, x, height);
    }
    for (let y = 0; y < height; y += 40) {
      graphics.lineBetween(0, y, width, y);
    }
  }

  private createTitle(width: number): void {
    // Shadow
    this.add.text(width / 2 + 3, 63, 'SELECT YOUR DINOSAUR', {
      fontSize: '42px',
      color: '#1a1a1a',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
    
    // Main title
    this.add.text(width / 2, 60, 'SELECT YOUR DINOSAUR', {
      fontSize: '42px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
      stroke: '#2a5a3a',
      strokeThickness: 2
    }).setOrigin(0.5);
    
    // Decorative line
    const line = this.add.graphics();
    line.lineStyle(2, 0x4a9d5f, 0.5);
    line.lineBetween(width / 2 - 200, 90, width / 2 + 200, 90);
  }

  private createDinosaurCard(
    x: number,
    y: number,
    dinoData: any
  ): Phaser.GameObjects.Container {
    const container = this.add.container(x, y);
    const cardWidth = 300;
    const cardHeight = 420;
    
    // Card shadow
    const shadow = this.add.rectangle(5, 5, cardWidth, cardHeight, 0x000000, 0.3);
    shadow.setData('panelExempt', true); // drop shadow: canvas check only
    
    // Card background with gradient effect. Named `panel:<id>` so the
    // layout-bounds e2e spec can check every card child against it.
    const bg = this.add.rectangle(0, 0, cardWidth, cardHeight, 0x1a1a1a, 1);
    bg.setStrokeStyle(2, 0x4a9d5f);
    bg.setName(`panel:card-${dinoData.id}`);
    container.setData('panel', `card-${dinoData.id}`);
    
    // Top accent bar
    const accent = this.add.rectangle(0, -cardHeight/2 + 15, cardWidth - 4, 26, 0x4a9d5f, 0.2);
    
    // Dinosaur silhouette/icon area. The shared art fits inside the 120x100
    // ellipse and stays well within the card panel.
    const iconBg = this.add.ellipse(0, -120, 120, 100, 0x2a3a2a, 1);
    const dinoGraphics = drawSpecies(this, dinoData.id, { size: 100, facing: 'right' });
    dinoGraphics.setPosition(0, -120);
    
    // Name
    const name = this.add.text(0, -40, dinoData.name.toUpperCase(), {
      fontSize: '22px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
    
    // Role badge
    const roleBg = this.add.rectangle(0, -10, 100, 22, this.getRoleColor(dinoData.role), 0.3);
    roleBg.setStrokeStyle(1, this.getRoleColor(dinoData.role));
    const role = this.add.text(0, -10, dinoData.role.toUpperCase(), {
      fontSize: '12px',
      color: '#ffffff',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5);
    
    // Stats with visual bars
    const statsY = 22;
    const stats = [
      { label: 'HP', value: dinoData.baseStats.health, max: 150, color: 0x4a9d5f },
      { label: 'ATK', value: dinoData.baseStats.attack, max: 20, color: 0xd94a3d },
      { label: 'DEF', value: dinoData.baseStats.defense, max: 20, color: 0x4a8bd9 },
      { label: 'SPD', value: dinoData.baseStats.speed, max: 15, color: 0xffd43b },
      { label: 'STA', value: dinoData.baseStats.stamina, max: 100, color: 0x845ef7 }
    ];
    
    // Everything below the header lives inside the card's inner column,
    // CARD_PADDING px in from each edge.
    const innerWidth = cardWidth - CARD_PADDING * 2;
    const statsContainer = this.createStatsDisplay(stats, innerWidth, statsY);
    
    // Description: top-anchored below the stat rows, with a clear gap
    // (rows end at statsY + 4 * 18 + 11 = 105; text starts at 122).
    const description = this.add.text(0, 122, dinoData.description, {
      fontSize: '12px',
      color: '#888888',
      fontFamily: 'Courier New, monospace',
      wordWrap: { width: innerWidth },
      align: 'center',
      lineSpacing: 4
    }).setOrigin(0.5, 0);
    
    container.add([shadow, bg, accent, iconBg, dinoGraphics, name, roleBg, role, statsContainer, description]);
    
    // Make interactive
    bg.setInteractive({ useHandCursor: true });
    bg.on('pointerover', () => {
      if (this.selectedDinosaur !== dinoData.id) {
        bg.setStrokeStyle(3, 0xffffff);
        this.tweens.add({
          targets: container,
          scaleX: 1.03,
          scaleY: 1.03,
          duration: 150,
          ease: 'Power2'
        });
      }
    });
    
    bg.on('pointerout', () => {
      if (this.selectedDinosaur !== dinoData.id) {
        bg.setStrokeStyle(2, 0x4a9d5f);
      }
      this.tweens.add({
        targets: container,
        scaleX: 1,
        scaleY: 1,
        duration: 150,
        ease: 'Power2'
      });
    });
    
    bg.on('pointerdown', () => {
      Sfx.getInstance().play('uiClick');
      this.selectDinosaur(dinoData.id as DinosaurType);
    });
    
    return container;
  }

  /**
   * Stat rows laid out left to right inside a column `width` wide, centred on
   * x = 0: label | bar | value. The bar sits between the label and the
   * right-aligned value, so nothing can cross the column edges.
   */
  private createStatsDisplay(stats: Array<{label: string, value: number, max: number, color: number}>, width: number, startY: number): Phaser.GameObjects.Container {
    const container = this.add.container(0, startY);
    const left = -width / 2;
    const right = width / 2;
    const labelColumn = 36; // 'ATK' at 11px mono is ~20px wide
    const valueColumn = 36; // '150' is ~20px wide
    const barX = left + labelColumn;
    const barWidth = width - labelColumn - valueColumn;
    const barHeight = 8;
    const spacing = 18;
    
    stats.forEach((stat, index) => {
      const y = index * spacing;
      
      // Label
      const label = this.add.text(left, y, stat.label, {
        fontSize: '11px',
        color: '#888888',
        fontFamily: 'Courier New, monospace'
      });
      
      // Bar background
      const barBg = this.add.rectangle(barX, y + 6, barWidth, barHeight, 0x2a2a2a, 1);
      barBg.setStrokeStyle(1, 0x3a3a3a);
      barBg.setOrigin(0, 0.5);
      barBg.setName(`statBarBg:${stat.label}`);
      
      // Bar fill (never wider than the track, even for out-of-range stats)
      const fillWidth = Math.min(1, Math.max(0, stat.value / stat.max)) * barWidth;
      const fill = this.add.rectangle(barX, y + 6, Math.max(1, fillWidth), barHeight - 2, stat.color, 1);
      fill.setOrigin(0, 0.5);
      fill.setName(`statBarFill:${stat.label}`);
      
      // Value text
      const value = this.add.text(right, y, stat.value.toString(), {
        fontSize: '11px',
        color: '#ffffff',
        fontFamily: 'Courier New, monospace'
      }).setOrigin(1, 0);
      
      container.add([label, barBg, fill, value]);
    });
    
    return container;
  }

  private getRoleColor(role: string): number {
    const colors: Record<string, number> = {
      hunter: 0xd94a3d,
      tank: 0x4a8bd9,
      scout: 0xffd43b,
      apex: 0x9d4a9d
    };
    return colors[role.toLowerCase()] || 0x4a9d5f;
  }

  private selectDinosaur(dinosaur: DinosaurType): void {
    // Once the run is starting the saved species and the scene-start payload
    // are fixed; a late tap must not change either during the fade.
    if (this.starting) return;

    if (this.selectedDinosaur) {
      const prevCard = this.dinosaurCards.get(this.selectedDinosaur);
      if (prevCard) {
        const bg = prevCard.getAt(1) as Phaser.GameObjects.Rectangle;
        bg.setStrokeStyle(2, 0x4a9d5f);
        bg.setFillStyle(0x1a1a1a, 1);
      }
    }
    
    // Select new
    this.selectedDinosaur = dinosaur;
    const card = this.dinosaurCards.get(dinosaur);
    if (card) {
      const bg = card.getAt(1) as Phaser.GameObjects.Rectangle;
      bg.setStrokeStyle(3, 0x4a9d5f);
      bg.setFillStyle(0x1a3a2a, 1);
      
      // Pulse animation
      this.tweens.add({
        targets: card,
        scaleX: 1.02,
        scaleY: 1.02,
        duration: 200,
        yoyo: true,
        ease: 'Power2'
      });
    }
    
    // Enable start button
    const startButton = this.children.getByName('startButton') as Phaser.GameObjects.Container;
    if (startButton) {
      startButton.setData('enabled', true);
      startButton.setAlpha(1);
    }
    refreshPortraitBinding();
  }

  private createNavButton(
    x: number,
    y: number,
    text: string,
    color: number,
    callback: () => void,
    enabled: boolean = true
  ): Phaser.GameObjects.Container {
    const container = this.add.container(x, y);
    const buttonWidth = 140;
    const buttonHeight = 40;
    
    const shadow = this.add.rectangle(3, 3, buttonWidth, buttonHeight, 0x000000, 0.3);
    const bg = this.add.rectangle(0, 0, buttonWidth, buttonHeight, 0x1a1a1a, 1);
    bg.setStrokeStyle(2, color);
    
    const label = this.add.text(0, 0, text, {
      fontSize: '16px',
      color: `#${color.toString(16).padStart(6, '0')}`,
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
    
    container.add([shadow, bg, label]);
    container.setSize(buttonWidth, buttonHeight);
    
    container.setData('enabled', enabled);
    bg.setInteractive({ useHandCursor: true });

    const isEnabled = () => container.getData('enabled') === true;

    bg.on('pointerover', () => {
      if (!isEnabled()) return;
      bg.setFillStyle(color, 0.2);
      label.setColor('#ffffff');
    });

    bg.on('pointerout', () => {
      bg.setFillStyle(0x1a1a1a, 1);
      label.setColor(`#${color.toString(16).padStart(6, '0')}`);
    });

    bg.on('pointerdown', () => {
      if (isEnabled()) Sfx.getInstance().play('uiClick');
      if (isEnabled()) callback();
    });

    if (!enabled) {
      container.setAlpha(0.5);
    }
    
    return container;
  }

  private startRun(): void {
    // Back already guards against a fade in progress; Start must do the same
    // so the two cannot both fire a scene start off one transition.
    if (this.cameras.main.fadeEffect?.isRunning) return;
    if (!this.selectedDinosaur || this.starting) return;
    this.starting = true;

    // Capture the species now: scene.start runs after the fade and must not
    // observe a later change even if selection locking is bypassed.
    const dinosaur = this.selectedDinosaur;
    const biome = this.selectedBiome;
    Sfx.getInstance().play('uiConfirm');
    
    // Initialize game state
    const seed = new URLSearchParams(window.location.search).get('seed')
      || Math.random().toString(36).substring(7);
    GameStateManager.getInstance().startNewRun(dinosaur, seed, biome);

    this.cameras.main.fadeOut(300);
    this.cameras.main.once('camerafadeoutcomplete', () => {
      this.scene.start(SCENE_KEYS.MAP, { dinosaur });
    });
  }
}
