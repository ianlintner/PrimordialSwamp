import Phaser from 'phaser';
import { SCENE_KEYS, GAME_CONFIG } from '../utils/Constants';
import { GameStateManager } from '../managers/GameStateManager';
import { Sfx } from '../audio/Sfx';
import { createMuteButton } from '../input/muteButton';
import { enableMenuNavigation, type MenuNavItem, type MenuNavigation } from '../input/menuNavigation';
import type { PortraitSceneBinding } from '../ui/portraitPanel';
import { isCompactLandscape } from '../ui/portraitShell';
import { portraitSoundAction } from '../utils/portraitSoundAction';
import {
  createMenuBackdrop, updateBackdrop, type Backdrop
} from '../art/BiomeArt';

export class MenuScene extends Phaser.Scene {
  private titleText!: Phaser.GameObjects.Text;
  private continueButton?: Phaser.GameObjects.Container;
  private startButton!: Phaser.GameObjects.Container;
  private codexButton!: Phaser.GameObjects.Container;
  private settingsButton!: Phaser.GameObjects.Container;
  private particles!: Phaser.GameObjects.Particles.ParticleEmitter;
  private backdrop?: Backdrop;
  private navigation?: MenuNavigation;
  /** Guards the one-time shutdown hook so repeated create() calls (Phaser
   * reuses scene instances) never stack duplicate once-listeners. */
  private backdropShutdownHooked = false;
  /** Canvas chrome the HTML deck replaces while compact landscape is active. */
  private deckReplacedChrome: Phaser.GameObjects.GameObject[] = [];

  /**
   * Compact landscape: the HTML deck carries every command, so hide the canvas
   * button bodies too (their labels are suppressed with the other text). An
   * unlabeled button rectangle is worse than none. The shell hides and
   * restores these around the suppression window.
   */
  compactCanvasChrome(): Phaser.GameObjects.GameObject[] {
    return this.deckReplacedChrome;
  }

  constructor() {
    super({ key: SCENE_KEYS.MENU });
  }

  /**
   * PS-BAR shell example: expose the title scene's existing start command to
   * the portrait companion panel. No game state is duplicated and no Phaser
   * pointer events are synthesised — the command is the same one the canvas
   * button uses. Only this scene opts in; other scenes keep their own path.
   */
  getPortraitBinding(): () => PortraitSceneBinding {
    // A provider (not a static snapshot) so a mute toggle on the deck can
    // re-render its own label without waiting for a scene change.
    return () => this.buildPortraitBinding();
  }

  private buildPortraitBinding(): PortraitSceneBinding {
    const manager = GameStateManager.getInstance();
    const canResume = manager.canResumeRun();
    return {
      scene: SCENE_KEYS.MENU,
      // Canvas-only extras (fun fact) stay visible in portrait; compact
      // landscape carries every menu command plus the sound toggle itself.
      readable: isCompactLandscape(),
      title: 'PRIMORDIAL SWAMP',
      decision: canResume
        ? 'A saved expedition is waiting. Starting a new run overwrites it.'
        : 'Begin a new expedition through the primordial swamp.',
      actions: [
        ...(canResume ? [{
          id: 'continue',
          label: 'CONTINUE RUN',
          enabled: true,
          activate: () => {
            if (this.scene.isActive()) this.continueRun();
          }
        }] : []),
        {
          id: 'start',
          label: 'START NEW RUN',
          enabled: true,
          activate: () => {
            if (this.scene.isActive()) this.startGame();
          }
        },
        {
          id: 'codex',
          label: 'CODEX',
          enabled: true,
          activate: () => {
            if (this.scene.isActive()) this.openCodex();
          }
        },
        {
          id: 'settings',
          label: 'SETTINGS',
          enabled: true,
          activate: () => {
            if (this.scene.isActive()) this.openSettings();
          }
        },
        // Compact landscape suppresses the canvas sound pill; the portrait
        // deck keeps its original action set (the canvas pill is still there).
        ...(isCompactLandscape() ? [portraitSoundAction()] : [])
      ]
    };
  }

  create(): void {
    const { WIDTH, HEIGHT, COLORS } = GAME_CONFIG;
    
    // Gradient background with atmosphere
    this.createAtmosphericBackground(WIDTH, HEIGHT);
    
    // Floating particles for ambiance (spores come from the backdrop layer).
    if (!this.reducedMotion) this.createAmbientParticles(WIDTH, HEIGHT);

    // Title with glow effect
    this.createPolishedTitle(WIDTH);
    
    // Menu buttons with polish. A saved run adds CONTINUE RUN above START and
    // shifts the stack up so everything still fits above the fact bar.
    const canResume = GameStateManager.getInstance().canResumeRun();
    const buttonY = canResume ? 345 : 400;
    const buttonSpacing = 75;
    const buttons: Phaser.GameObjects.Container[] = [];
    const startY = buttonY + (canResume ? buttonSpacing : 0);

    if (canResume) {
      this.continueButton = this.createPolishedButton(
        WIDTH / 2,
        buttonY,
        'CONTINUE RUN',
        0xd9a441,
        () => this.continueRun()
      );
      buttons.push(this.continueButton);

      this.add.text(WIDTH / 2, buttonY - 42, 'Starting a new run overwrites the saved expedition.', {
        fontSize: '18px',
        color: '#d9e6dc',
        fontFamily: 'Courier New, monospace'
        }).setOrigin(0.5);
    }

    this.startButton = this.createPolishedButton(
      WIDTH / 2,
      startY,
      'START NEW RUN',
      0x7fe0a0,
      () => this.startGame(),
      true
    );
    buttons.push(this.startButton);

    this.codexButton = this.createPolishedButton(
      WIDTH / 2,
      startY + buttonSpacing,
      'CODEX',
      0x8fd2a6,
      () => this.openCodex()
    );
    buttons.push(this.codexButton);

    this.settingsButton = this.createPolishedButton(
      WIDTH / 2,
      startY + buttonSpacing * 2,
      'SETTINGS',
      0x8fd2a6,
      () => this.openSettings()
    );
    buttons.push(this.settingsButton);

    // One shared keyboard/gamepad controller for the whole title menu.
    // START NEW RUN is highlighted on entry; Arrow/W/S and D-pad move the
    // highlight, Enter/Space/A activate, Escape/B goes back to a menu that
    // has no parent (a no-op here, as on every first screen).
    const navItems: MenuNavItem[] = buttons.map((button, i) => {
      const setHighlight = button.getData('setHighlight') as (on: boolean) => void;
      const activate = button.getData('activate') as () => void;
      return {
        id: `menu-${i}`,
        x: button.x,
        y: button.y,
        width: button.width,
        height: button.height,
        activate,
        onFocus: () => setHighlight(true),
        onBlur: () => setHighlight(false)
      };
    });
    this.navigation?.destroy();
    this.navigation = enableMenuNavigation(this, {
      items: navItems,
      initialIndex: buttons.indexOf(this.startButton),
      hint: { x: WIDTH / 2, y: HEIGHT - 112, originX: 0.5, originY: 0.5 }
    });

    // Stagger button entrance animation
    this.animateButtonEntrance(buttons);
    
    // Version info with subtle styling
    this.add.text(WIDTH - 20, HEIGHT - 20, 'v0.1.0', {
      fontSize: '16px',
      color: '#b8c8ba',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(1);

    // Mute stays in the top-left safe area: clear of the title, buttons and
    // the bottom fact bar at both desktop and phone viewport sizes.
    const muteButton = createMuteButton(this, 110, 40);
    // Canvas chrome the HTML deck replaces in compact landscape.
    this.deckReplacedChrome = [...buttons, muteButton];

    // Fun fact at bottom
    this.displayRandomFact();

    // Phaser reuses scene instances. Release the backdrop's Graphics on
    // shutdown so a later create() cannot animate graphics from this visit,
    // and re-arm the guard so the next lifecycle registers a fresh listener.
    if (!this.backdropShutdownHooked) {
      this.backdropShutdownHooked = true;
      this.events.once('shutdown', () => {
        this.disposeBackdrop();
        this.backdropShutdownHooked = false;
      });
    }
  }

  /** Destroys the backdrop once; safe to call more than once. */
  private disposeBackdrop(): void {
    const backdrop = this.backdrop;
    this.backdrop = undefined;
    backdrop?.destroy();
  }

  update(time: number, delta: number): void {
    if (this.backdrop && this.scene.isActive()) updateBackdrop(this.backdrop, time, delta);
  }

  private createAtmosphericBackground(width: number, height: number): void {
    this.disposeBackdrop();
    const reducedMotion =
      GameStateManager.getInstance().getSettings().accessibility.reducedMotion === true;
    this.backdrop = createMenuBackdrop(this, {
      width,
      height,
      seed: 'primordial-swamp-menu',
      reducedMotion
    });
  }

  private get reducedMotion(): boolean {
    return GameStateManager.getInstance().getSettings().accessibility.reducedMotion === true;
  }

  private createAmbientParticles(width: number, height: number): void {
    // Create floating dust particles
    this.particles = this.add.particles(width / 2, height / 2, 'pixel', {
      x: { min: 0, max: width },
      y: { min: 0, max: height },
      speed: { min: 5, max: 20 },
      angle: { min: 260, max: 280 },
      scale: { start: 0.5, end: 0.1 },
      alpha: { start: 0.3, end: 0 },
      lifespan: 8000,
      frequency: 200,
      quantity: 1,
      tint: [0x4a9d5f, 0x3d7a4d, 0xffffff]
    });
  }

  private createPolishedTitle(width: number): void {
    // Title shadow for depth
    const shadowText = this.add.text(width / 2 + 4, 154, 'PRIMORDIAL SWAMP', {
      fontSize: '68px',
      color: '#1a1a1a',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
    
    // Main title with gradient-like effect
    this.titleText = this.add.text(width / 2, 150, 'PRIMORDIAL SWAMP', {
      fontSize: '68px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
      stroke: '#2a5a3a',
      strokeThickness: 3
    }).setOrigin(0.5);
    
    // Subtitle with elegant styling
    this.add.text(width / 2, 225, 'A Paleontological Roguelite', {
      fontSize: '22px',
      color: '#6ab87a',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'italic'
    }).setOrigin(0.5);
    
    // Decorative line under subtitle
    const line = this.add.graphics();
    line.lineStyle(2, 0x4a9d5f, 0.5);
    line.lineBetween(width / 2 - 180, 255, width / 2 + 180, 255);
    
    // Animate title with gentle float (disabled under reducedMotion).
    if (!this.reducedMotion) {
      this.tweens.add({
        targets: [this.titleText, shadowText],
        y: '+=8',
        duration: 3000,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut'
      });
    }
  }

  private createPolishedButton(
    x: number,
    y: number,
    text: string,
    color: number,
    callback: () => void,
    primary = false
  ): Phaser.GameObjects.Container {
    const container = this.add.container(x, y);
    const buttonWidth = 280;
    const buttonHeight = 50;

    // Button shadow
    const shadow = this.add.rectangle(4, 4, buttonWidth, buttonHeight, 0x000000, 0.3);
    shadow.setStrokeStyle(0);

    // Primary CTA gets a filled accent plate; secondaries share a quieter
    // frame. Bounds are identical, so every existing E2E selector still works.
    const bg = this.add.rectangle(
      0, 0, buttonWidth, buttonHeight, primary ? color : 0x18221c, primary ? 0.92 : 1
    );
    bg.setStrokeStyle(primary ? 3 : 2, color, primary ? 1 : 0.85);

    // Button highlight (top edge)
    const highlight = this.add.rectangle(
      0, -buttonHeight/2 + 2, buttonWidth - 4, primary ? 4 : 2, color, primary ? 0.9 : 0.35
    );
    
    // Button text
    const labelColor = primary ? '#102418' : `#${color.toString(16).padStart(6, '0')}`;
    const label = this.add.text(0, 0, text, {
      fontSize: '22px',
      color: labelColor,
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
    
    container.add([shadow, bg, highlight, label]);
    container.setSize(buttonWidth, buttonHeight);

    const setHighlight = (on: boolean): void => {
      this.tweens.add({
        targets: container,
        scaleX: on ? 1.05 : 1,
        scaleY: on ? 1.05 : 1,
        duration: 100,
        ease: 'Power2'
      });
      bg.setFillStyle(on ? (primary ? 0x9ff0b8 : 0x2a3a2e) : (primary ? color : 0x18221c), on ? 1 : (primary ? 0.92 : 1));
      label.setColor(on ? (primary ? '#0c1c12' : '#ffffff') : labelColor);
    };
    container.setData('setHighlight', setHighlight);
    container.setData('activate', callback);
    
    // Make interactive
    bg.setInteractive({ useHandCursor: true });
    
    bg.on('pointerover', () => setHighlight(true));
    bg.on('pointerout', () => setHighlight(false));
    
    bg.on('pointerdown', () => {
      Sfx.getInstance().play('uiClick');
      this.tweens.add({
        targets: container,
        scaleX: 0.95,
        scaleY: 0.95,
        duration: 50,
        yoyo: true,
        onComplete: callback
      });
    });
    
    return container;
  }

  private animateButtonEntrance(buttons: Phaser.GameObjects.Container[]): void {
    buttons.forEach((button, index) => {
      button.setAlpha(0);
      button.x += 100;
      
      this.tweens.add({
        targets: button,
        x: button.x - 100,
        alpha: 1,
        duration: 400,
        delay: 200 + (index * 100),
        ease: 'Back.easeOut'
      });
    });
  }

  private startGame(): void {
    Sfx.getInstance().play('uiConfirm');
    // Fade out effect
    this.cameras.main.fadeOut(300, 0, 0, 0);
    this.cameras.main.once('camerafadeoutcomplete', () => {
      this.scene.start(SCENE_KEYS.CHARACTER_SELECT);
    });
  }

  private continueRun(): void {
    const run = GameStateManager.getInstance().getCurrentRun();
    if (!run) return;

    this.cameras.main.fadeOut(300, 0, 0, 0);
    this.cameras.main.once('camerafadeoutcomplete', () => {
      // MapScene.init() reads the persisted run from GameStateManager.
      this.scene.start(SCENE_KEYS.MAP, { dinosaur: run.dinosaur });
    });
  }

  private openCodex(): void {
    this.cameras.main.fadeOut(300, 0, 0, 0);
    this.cameras.main.once('camerafadeoutcomplete', () => {
      this.scene.start(SCENE_KEYS.CODEX);
    });
  }

  private openSettings(): void {
    this.cameras.main.fadeOut(300, 0, 0, 0);
    this.cameras.main.once('camerafadeoutcomplete', () => {
      this.scene.start(SCENE_KEYS.SETTINGS);
    });
  }

  private displayRandomFact(): void {
    const facts = [
      'Did you know? T. rex lived closer in time to humans than to Stegosaurus!',
      'Dinosaurs ruled Earth for over 165 million years.',
      'Not all dinosaurs went extinct - birds are their descendants!',
      'The word "dinosaur" means "terrible lizard" in Greek.',
      'Some dinosaurs had hollow bones, like modern birds.',
      'Velociraptors were actually the size of turkeys, not as shown in movies.',
      'The largest dinosaur eggs were about the size of basketballs.',
      'Pteranodons had wingspans of up to 25 feet!'
    ];
    
    const randomFact = Phaser.Math.RND.pick(facts);
    
    // Fact container with subtle background
    const factBg = this.add.rectangle(
      GAME_CONFIG.WIDTH / 2,
      GAME_CONFIG.HEIGHT - 60,
      700,
      40,
      0x1a1a1a,
      0.8
    );
    factBg.setStrokeStyle(1, 0x4a9d5f, 0.3);
    
    this.add.text(GAME_CONFIG.WIDTH / 2, GAME_CONFIG.HEIGHT - 56, randomFact, {
      fontSize: '18px',
      color: '#d9e6dc',
      fontFamily: 'Courier New, monospace',
      align: 'center',
      fontStyle: 'italic',
      wordWrap: { width: 680 }
    }).setOrigin(0.5);
  }
}
