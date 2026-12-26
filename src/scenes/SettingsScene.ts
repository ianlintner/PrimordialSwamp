import Phaser from 'phaser';
import { SCENE_KEYS, GAME_CONFIG, TYPOGRAPHY } from '../utils/Constants';
import {
  enableMenuNavigation, type MenuNavItem, type MenuNavigation
} from '../input/menuNavigation';
import { GameStateManager } from '../managers/GameStateManager';
import { Sfx } from '../audio/Sfx';

/**
 * Panel layout (x relative to the panel centre). The panel is 480 wide
 * (+-240). Labels start 30px in; controls are centred at +40 so the widest
 * label ('Reduced Motion', ~150px) ends well before the control, and the
 * `100%` readout / ON-OFF text end ~60px inside the right border.
 */
const PANEL_WIDTH = 480;
const PANEL_PADDING = 30;
const CONTROL_OFFSET = 40;

export class SettingsScene extends Phaser.Scene {
  private masterVolume: number = 1;
  private musicVolume: number = 0.5;
  private sfxVolume: number = 0.8;
  private muted: boolean = false;
  private highContrast: boolean = false;
  private reducedMotion: boolean = false;
  /** Id of the panel currently being built; tags members for the layout spec. */
  private currentPanel = '';
  private navigation?: MenuNavigation;
  /** Track extents per slider key; keyboard/gamepad steps reuse the drag handler. */
  private sliderTracks = new Map<string, { minX: number; maxX: number }>();

  constructor() {
    super({ key: SCENE_KEYS.SETTINGS });
  }

  create(): void {
    const { WIDTH, HEIGHT } = GAME_CONFIG;

    // Load current settings
    const settings = GameStateManager.getInstance().getSettings();
    this.masterVolume = settings.masterVolume;
    this.musicVolume = settings.musicVolume;
    this.sfxVolume = settings.sfxVolume;
    this.muted = GameStateManager.getInstance().isMuted();
    this.highContrast = settings.accessibility.highContrast;
    this.reducedMotion = settings.accessibility.reducedMotion;

    // Background
    this.add.rectangle(WIDTH / 2, HEIGHT / 2, WIDTH, HEIGHT, 0x1a1a1a);

    // Title
    this.add.text(WIDTH / 2, 60, '⚙ SETTINGS', {
      fontSize: '48px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);

    // Settings panels
    const panelStartY = 150;
    const panelSpacing = 220;

    // Audio Settings Panel. Four rows (three sliders + mute) fit when the
    // audio panel uses tighter spacing; accessibility keeps the original.
    this.createPanel(WIDTH / 2 - 300, panelStartY, 'AUDIO', [
      { label: 'Master Volume', type: 'slider', key: 'masterVolume', value: this.masterVolume },
      { label: 'Music Volume', type: 'slider', key: 'musicVolume', value: this.musicVolume },
      { label: 'SFX Volume', type: 'slider', key: 'sfxVolume', value: this.sfxVolume },
      { label: 'Mute', type: 'toggle', key: 'muted', value: this.muted }
    ], 56);

    // Accessibility Settings Panel
    this.createPanel(WIDTH / 2 + 300, panelStartY, 'ACCESSIBILITY', [
      { label: 'High Contrast', type: 'toggle', key: 'highContrast', value: this.highContrast },
      { label: 'Reduced Motion', type: 'toggle', key: 'reducedMotion', value: this.reducedMotion }
    ]);

    // Back button
    const backBtn = this.add.text(WIDTH / 2, HEIGHT - 80, '← BACK TO MENU', {
      fontSize: '28px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      backgroundColor: '#2a2a2a',
      padding: { x: 30, y: 15 }
    }).setOrigin(0.5).setInteractive({ useHandCursor: true });

    backBtn.on('pointerover', () => {
      backBtn.setColor('#ffffff');
      backBtn.setBackgroundColor('#4a9d5f');
    });

    backBtn.on('pointerout', () => {
      backBtn.setColor('#4a9d5f');
      backBtn.setBackgroundColor('#2a2a2a');
    });

    backBtn.on('pointerdown', () => {
      Sfx.getInstance().play('uiClick');
      Sfx.getInstance().play('uiConfirm');
      this.saveSettings();
      this.scene.start(SCENE_KEYS.MENU);
    });

    // Keyboard/gamepad parity: arrows walk the six controls plus Back,
    // Enter/Space/A clicks the focused control through the same handler the
    // pointer uses, and Escape/B saves and returns to the menu.
    const keys = ['masterVolume', 'musicVolume', 'sfxVolume', 'muted', 'highContrast', 'reducedMotion'];
    const items: MenuNavItem[] = keys.map((key) => {
      const control = this.children.getByName(`settings:${key}`) as Phaser.GameObjects.GameObject & {
        x: number; y: number; emit: (event: string, ...args: unknown[]) => void;
      };
      const isSlider = this.sliderTracks.has(key);
      // The slider's interactive object is the knob, which sits wherever the
      // current value is. The focus ring must frame the whole 150px track
      // centred on the control column (CONTROL_OFFSET), not the knob.
      const track = this.sliderTracks.get(key);
      const centerX = track ? (track.minX + track.maxX) / 2 : control.x;
      return {
        // Item ids double as pointer-hover target names: the controls are
        // already named `settings:<key>` for the layout spec, so the shared
        // helper's default `getByName(id)` finds them.
        id: `settings:${key}`,
        x: isSlider ? centerX : control.x,
        y: control.y,
        width: isSlider ? 180 : 80,
        height: 40,
        activate: () => {
          if (!isSlider) {
            control.emit('pointerdown');
            return;
          }
          // Sliders: cycle the value in 10% steps (wrapping at 100%) and feed
          // the resulting knob position to the same drag handler the pointer
          // uses. The handler clamps to the track and updates the fill and
          // the readout, so keyboard, gamepad and pointer never disagree.
          const current = (this as unknown as Record<string, number>)[key];
          const value = current >= 0.99 ? 0 : Math.min(1, Math.round((current + 0.1) * 100) / 100);
          const minX = track?.minX ?? control.x - 75;
          const maxX = track?.maxX ?? control.x + 75;
          control.emit('drag', undefined as never, minX + value * (maxX - minX));
        }
      };
    });
    items.push({
      id: 'settings-back',
      x: backBtn.x,
      y: backBtn.y,
      width: 320,
      height: 60,
      activate: () => {
        this.saveSettings();
        this.scene.start(SCENE_KEYS.MENU);
      }
    });
    this.navigation?.destroy();
    this.navigation = enableMenuNavigation(this, {
      items,
      initialIndex: 0,
      back: () => {
        this.saveSettings();
        this.scene.start(SCENE_KEYS.MENU);
      }
    });
  }

  private createPanel(x: number, y: number, title: string, options: any[], spacing = 70): void {
    const panelWidth = PANEL_WIDTH;
    const panelHeight = 300;

    // Panel background, named `panel:<id>` for the layout-bounds e2e spec.
    this.currentPanel = `settings-${title.toLowerCase()}`;
    this.add.rectangle(x, y + panelHeight / 2, panelWidth, panelHeight, 0x2a2a2a)
      .setStrokeStyle(2, 0x4a9d5f)
      .setName(`panel:${this.currentPanel}`);

    // Panel title
    this.add.text(x, y + 30, title, {
      fontSize: '24px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5).setData('panel', this.currentPanel);

    // Options
    options.forEach((option, index) => {
      const optionY = y + 82 + (index * spacing);

      this.add.text(x - PANEL_WIDTH / 2 + PANEL_PADDING, optionY, option.label, {
        fontSize: '18px',
        color: '#cccccc',
        fontFamily: 'Courier New, monospace'
      }).setOrigin(0, 0.5).setData('panel', this.currentPanel);

      if (option.type === 'slider') {
        this.createSlider(x + CONTROL_OFFSET, optionY, option.key, option.value);
      } else if (option.type === 'toggle') {
        this.createToggle(x + CONTROL_OFFSET, optionY, option.key, option.value);
      }
    });
  }

  private createSlider(x: number, y: number, key: string, initialValue: number): void {
    const sliderWidth = 150;
    const sliderHeight = 20;
    const accessibleName = `settings:${key}`;
    this.sliderTracks.set(key, { minX: x - sliderWidth / 2, maxX: x + sliderWidth / 2 });

    // Background track
    const track = this.add.rectangle(x, y, sliderWidth, 8, 0x444444);
    track.setStrokeStyle(1, 0x666666);
    track.setData('panel', this.currentPanel);
    track.setName(`${accessibleName}:track`);

    // Fill (based on value)
    const fillWidth = initialValue * sliderWidth;
    const fill = this.add.rectangle(
      x - sliderWidth / 2 + fillWidth / 2,
      y,
      fillWidth,
      6,
      0x4a9d5f
    );
    fill.setData('panel', this.currentPanel);
    fill.setName(`${accessibleName}:fill`);

    // Handle — the interactive control carries the descriptive accessible name.
    const handle = this.add.circle(
      x - sliderWidth / 2 + (initialValue * sliderWidth),
      y,
      12,
      0x4a9d5f
    ).setStrokeStyle(2, 0xffffff).setInteractive({ useHandCursor: true, draggable: true });
    handle.setData('panel', this.currentPanel);
    handle.setName(accessibleName);

    // Value text
    const valueText = this.add.text(x + sliderWidth / 2 + 24, y, `${Math.round(initialValue * 100)}%`, {
      fontSize: '16px',
      color: '#ffffff',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0, 0.5);
    valueText.setData('panel', this.currentPanel);
    valueText.setName(`${accessibleName}:value`);

    // Drag handling
    handle.on('drag', (pointer: Phaser.Input.Pointer, dragX: number) => {
      const minX = x - sliderWidth / 2;
      const maxX = x + sliderWidth / 2;
      const clampedX = Phaser.Math.Clamp(dragX, minX, maxX);
      
      handle.x = clampedX;
      
      const value = (clampedX - minX) / sliderWidth;
      (this as any)[key] = value;
      
      // Update fill
      fill.width = value * sliderWidth;
      fill.x = minX + (value * sliderWidth) / 2;
      
      // Update text
      valueText.setText(`${Math.round(value * 100)}%`);
    });
  }

  private createToggle(x: number, y: number, key: string, initialValue: boolean): void {
    const toggleWidth = 60;
    const toggleHeight = 30;
    const accessibleName = `settings:${key}`;

    // Background — the interactive control carries the descriptive name.
    const bg = this.add.rectangle(x, y, toggleWidth, toggleHeight, initialValue ? 0x4a9d5f : 0x444444)
      .setStrokeStyle(2, 0x666666)
      .setInteractive({ useHandCursor: true })
      .setName(accessibleName);
    bg.setData('panel', this.currentPanel);

    // Handle
    const handle = this.add.circle(
      initialValue ? x + toggleWidth / 4 : x - toggleWidth / 4,
      y,
      12,
      0xffffff
    );
    handle.setData('panel', this.currentPanel);
    handle.setName(`${accessibleName}:handle`);

    // Status text
    const statusText = this.add.text(x + toggleWidth / 2 + 15, y, initialValue ? 'ON' : 'OFF', {
      fontSize: '16px',
      color: initialValue ? '#4a9d5f' : '#888888',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0, 0.5);
    statusText.setData('panel', this.currentPanel);
    statusText.setName(`${accessibleName}:status`);
    if (key === 'muted') {
      // M key and HUD button can change mute while this scene is open.
      const sync = (): void => {
        const muted = GameStateManager.getInstance().isMuted();
        if (muted === (this as any)[key]) return;
        (this as any)[key] = muted;
        bg.setFillStyle(muted ? 0x4a9d5f : 0x444444);
        statusText.setText(muted ? 'ON' : 'OFF');
        statusText.setColor(muted ? '#4a9d5f' : '#888888');
        this.tweens.add({
          targets: handle,
          x: muted ? x + toggleWidth / 4 : x - toggleWidth / 4,
          duration: 150,
          ease: 'Power2'
        });
      };
      this.events.on(Phaser.Scenes.Events.UPDATE, sync);
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
        this.events.off(Phaser.Scenes.Events.UPDATE, sync);
      });
    }

    // Toggle on click
    bg.on('pointerdown', () => {
      Sfx.getInstance().play('uiClick');
      const newValue = !(this as any)[key];
      (this as any)[key] = newValue;
      if (key === 'muted') {
        // Single source of truth: Sfx.setMuted writes + saves through
        // GameStateManager and also stops/resumes the music bed.
        Sfx.getInstance().setMuted(newValue);
      }

      // Animate toggle
      this.tweens.add({
        targets: handle,
        x: newValue ? x + toggleWidth / 4 : x - toggleWidth / 4,
        duration: 150,
        ease: 'Power2'
      });

      bg.setFillStyle(newValue ? 0x4a9d5f : 0x444444);
      statusText.setText(newValue ? 'ON' : 'OFF');
      statusText.setColor(newValue ? '#4a9d5f' : '#888888');
    });
  }

  private saveSettings(): void {
    const manager = GameStateManager.getInstance();
    
    manager.updateMasterVolume(this.masterVolume);
    manager.updateMusicVolume(this.musicVolume);
    manager.updateSfxVolume(this.sfxVolume);
    Sfx.getInstance().applySettings();
    // Mute is owned by GameStateManager/Sfx: honour any M-key change made
    // while this panel was open instead of restoring a stale local copy.
    Sfx.getInstance().setMuted(GameStateManager.getInstance().isMuted());
    manager.toggleAccessibility('highContrast', this.highContrast);
    manager.toggleAccessibility('reducedMotion', this.reducedMotion);
  }
}
