import Phaser from 'phaser';
import { enableMenuNavigation } from '../input/menuNavigation';
import { GAME_CONFIG, SCENE_KEYS } from '../utils/Constants';
import { GameStateManager } from '../managers/GameStateManager';
import { Sfx } from '../audio/Sfx';
import { howToPortraitBinding } from '../utils/portraitHowToBinding';
import type { PortraitSceneBinding } from '../ui/portraitPanel';

interface HowToData {
  returnScene: string;
}

/**
 * Modal first-run field guide. Launched on top of MapScene (or CombatScene)
 * while that scene is paused; any click or Enter dismisses it and returns.
 */
export class HowToScene extends Phaser.Scene {
  private returnScene: string = SCENE_KEYS.MAP;
  private createdAt = 0;
  private dismissing = false;

  constructor() {
    super({ key: SCENE_KEYS.HOWTO });
  }

  init(data: HowToData): void {
    this.returnScene = data?.returnScene || SCENE_KEYS.MAP;
    this.dismissing = false;
  }

  /**
   * Upright field guide. The panel's content body scrolls independently of the
   * canvas, so a read/scroll gesture cannot dismiss the modal. Continue calls
   * the same dismiss() method as Enter and the desktop backdrop.
   */
  getPortraitBinding(): PortraitSceneBinding {
    return howToPortraitBinding({
      isActive: () => this.scene.isActive(),
      dismiss: () => this.dismiss(),
      returnScene: () => this.returnScene
    });
  }

  create(): void {
    this.createdAt = this.time.now;
    // Shared menu navigation treats scenes above this one as modal: their
    // confirm/back must never leak into the scene underneath.
    this.data.set('modal', true);
    const { WIDTH, HEIGHT } = GAME_CONFIG;
    const left = WIDTH / 2 - 380;

    const backdrop = this.add.rectangle(WIDTH / 2, HEIGHT / 2, WIDTH, HEIGHT, 0x050a05, 0.88);
    backdrop.setName('howtoBackdrop');
    backdrop.setInteractive({ useHandCursor: true });

    const panel = this.add.rectangle(WIDTH / 2, HEIGHT / 2, 860, 600, 0x142014, 1);
    panel.setName('panel:howto');
    panel.setStrokeStyle(2, 0x4a9d5f);

    const mono = 'Courier New, monospace';
    const title = this.add.text(WIDTH / 2, 95, 'HOW TO PLAY', {
      fontSize: '28px',
      color: '#4a9d5f',
      fontFamily: mono,
      fontStyle: 'bold'
    }).setOrigin(0.5, 0);
    title.setName('howToTitle');
    title.setData('panel', 'howto');

    this.add.text(WIDTH / 2, 135, 'A FIELD GUIDE FOR NEW EXPLORERS', {
      fontSize: '12px',
      color: '#8fae8f',
      fontFamily: mono
    }).setOrigin(0.5, 0).setData('panel', 'howto');

    const section = (y: number, label: string): void => {
      this.add.text(left, y, label, {
        fontSize: '16px',
        color: '#ffd43b',
        fontFamily: mono,
        fontStyle: 'bold'
      }).setData('panel', 'howto');
    };
    const line = (y: number, text: string, color = '#dddddd'): void => {
      this.add.text(left, y, text, {
        fontSize: '15px',
        color,
        fontFamily: mono
      }).setData('panel', 'howto');
    };

    section(180, 'GOAL');
    line(205, 'Cross 5 depths and defeat the boss at depth 5.');

    section(250, 'MAP');
    line(275, 'Click a lit node to travel. Claws = combat, bone = fossil,');
    line(300, 'scroll = event, horned skull = elite, campfire = rest,');
    line(325, 'crown = boss. Only lit nodes can be entered.');
    line(340, 'Stops behind you close for good. There is no going back.');

    section(355, 'COMBAT');
    line(370, 'ATTACK costs 10 stamina. DEFEND restores 15 stamina and raises');
    line(395, 'defense 50% against the next hit. Your species ABILITY costs');
    line(420, '15–30 stamina and has a 2–3 turn cooldown.');
    line(445, 'FLEE is not allowed against a boss. HP 0 ends the run.');
    line(470, 'Keys 1-4 (or A/D/S/F) do the same actions as the buttons.', '#8fae8f');
    line(490, "Watch the enemy's INTENT: DEFEND blocks HEAVY hits.", '#ffb453');

    section(520, 'LOSING');
    line(545, 'If your HP reaches 0, the expedition ends. Try a new run!');

    this.add.text(WIDTH / 2, 605, 'Click anywhere or press ENTER to continue', {
      fontSize: '14px',
      color: '#8fae8f',
      fontFamily: mono
    }).setOrigin(0.5, 0).setData('panel', 'howto');

    // The opening click may still be in flight; ignore it for a moment so a
    // '?' button press does not immediately dismiss the card it just opened.
    this.input.on('pointerdown', () => {
      if (this.time.now - this.createdAt < 250) return;
      this.dismiss();
    });
    this.input.keyboard?.on('keydown-ENTER', () => this.dismiss());
    // Same shared input contract for Space / gamepad A. No visible chrome:
    // the field guide already says "press any key or click to continue".
    enableMenuNavigation(this, {
      items: [{ id: 'howto-dismiss', x: 0, y: 0, width: 1, height: 1, activate: () => this.dismiss() }],
      visual: false
    });
  }

  private dismiss(): void {
    if (this.dismissing) return;
    this.dismissing = true;
    Sfx.getInstance().play('uiConfirm');

    GameStateManager.getInstance().markHowToSeen();
    this.scene.resume(this.returnScene);
    this.scene.stop();
  }
}