import Phaser from 'phaser';
import { SCENE_KEYS, GAME_CONFIG } from '../utils/Constants';
import {
  enableMenuNavigation, type MenuNavItem, type MenuNavigation
} from '../input/menuNavigation';
import { DinosaurType } from '../types/Dinosaur.types';
import { GameStateManager } from '../managers/GameStateManager';
import { createTraitOfferUI, type TraitOfferUI } from '../utils/TraitOfferUI';
import { getTrait } from '../systems/TraitEffects';
import { Sfx } from '../audio/Sfx';
import { fadeInScene, fadeToScene } from '../utils/transition';
import { refreshPortraitBinding, type PortraitSceneBinding } from '../ui/portraitShell';

interface RewardData {
  dinosaur: DinosaurType;
  /** Map node just won; seeds the trait offer. */
  nodeId?: string;
  enemyName: string;
  fossilsEarned: number;
  experienceGained: number;
  combatTurns: number;
}

export class RewardsScene extends Phaser.Scene {
  private rewardData!: RewardData;
  private traitOffer?: TraitOfferUI;
  private navigation?: MenuNavigation;

  constructor() {
    super({ key: SCENE_KEYS.REWARDS });
  }

  init(data: RewardData): void {
    this.rewardData = data;
  }

  /** Shared by the canvas Continue button and the portrait panel action. */
  private readonly continueExpedition = (): void => {
    Sfx.getInstance().play('uiClick');
    fadeToScene(this, SCENE_KEYS.MAP, { dinosaur: this.rewardData.dinosaur });
  };

  create(): void {
    const { WIDTH, HEIGHT } = GAME_CONFIG;

    // A RewardsScene instance can be reused after a no-run state (save cleared
    // between fights). Drop any prior offer so stale trait buttons never leak
    // into the portrait binding when createTraitOffers() early-returns.
    this.traitOffer = undefined;

    fadeInScene(this, 300);

    // Background
    this.add.rectangle(WIDTH / 2, HEIGHT / 2, WIDTH, HEIGHT, 0x1a2a1a);

    // Victory banner
    this.add.text(WIDTH / 2, 45, '🏆 VICTORY! 🏆', {
      fontSize: '40px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);

    // Enemy defeated message
    this.add.text(WIDTH / 2, 95, `You defeated ${this.rewardData.enemyName}!`, {
      fontSize: '22px',
      color: '#ffffff',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5);

    // Rewards panel
    const panelX = WIDTH / 2;
    const panelY = 215;

    this.add.rectangle(panelX, panelY, 500, 170, 0x2a2a2a)
      .setStrokeStyle(3, 0x4a9d5f);

    this.add.text(panelX, panelY - 68, 'REWARDS', {
      fontSize: '22px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);

    // Rewards list
    const rewards = [
      { icon: '🦴', label: 'Fossils Earned', value: `+${this.rewardData.fossilsEarned}` },
      { icon: '⭐', label: 'Experience', value: `+${this.rewardData.experienceGained}` },
      { icon: '⚔️', label: 'Combat Turns', value: `${this.rewardData.combatTurns}` }
    ];

    rewards.forEach((reward, index) => {
      const y = panelY - 30 + (index * 40);

      this.add.text(panelX - 180, y, reward.icon, {
        fontSize: '26px'
      }).setOrigin(0.5);

      this.add.text(panelX - 100, y, reward.label, {
        fontSize: '18px',
        color: '#cccccc',
        fontFamily: 'Courier New, monospace'
      }).setOrigin(0, 0.5);

      this.add.text(panelX + 180, y, reward.value, {
        fontSize: '20px',
        color: '#4a9d5f',
        fontFamily: 'Courier New, monospace',
        fontStyle: 'bold'
      }).setOrigin(1, 0.5);
    });

    this.createTraitOffers();

    // Animate rewards appearing
    this.tweens.add({
      targets: this.children.list,
      alpha: { from: 0, to: 1 },
      duration: 500,
      ease: 'Power2'
    });

    // Continue button
    const continueBtn = this.add.text(WIDTH / 2, HEIGHT - 75, '▶ CONTINUE EXPEDITION', {
      fontSize: '24px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      backgroundColor: '#2a2a2a',
      padding: { x: 30, y: 10 }
    }).setOrigin(0.5).setInteractive({ useHandCursor: true });

    continueBtn.on('pointerover', () => {
      continueBtn.setColor('#ffffff');
      continueBtn.setBackgroundColor('#4a9d5f');
    });

    continueBtn.on('pointerout', () => {
      continueBtn.setColor('#4a9d5f');
      continueBtn.setBackgroundColor('#2a2a2a');
    });

    continueBtn.on('pointerdown', () => this.continueExpedition());

    // Fun paleontology fact
    const facts = [
      'T. rex could exert a bite force of 12,800 pounds!',
      'Velociraptors were only about the size of a turkey.',
      'The first dinosaur fossil was named in 1824.',
      'Dinosaurs lived on every continent, including Antarctica.',
      'Some dinosaurs had feathers for warmth and display.'
    ];
    const randomFact = Phaser.Math.RND.pick(facts);

    this.add.text(WIDTH / 2, HEIGHT - 25, `💡 ${randomFact}`, {
      fontSize: '16px',
      color: '#d9e6dc',
      fontFamily: 'Courier New, monospace',
      wordWrap: { width: 800 }
    }).setOrigin(0.5);

    const rewardOffer = this.traitOffer as TraitOfferUI | undefined;
    const items: MenuNavItem[] = (rewardOffer?.cards ?? []).map((card) => ({
      id: `reward-${card.id}`,
      x: card.container.x,
      y: card.container.y,
      width: 340,
      height: 170,
      enabled: () => !this.traitOffer?.chosenId,
      activate: () => this.traitOffer?.choose(card.id)
    }));
    items.push({
      id: 'reward-continue',
      x: continueBtn.x,
      y: continueBtn.y,
      width: 420,
      height: 64,
      activate: this.continueExpedition
    });
    this.navigation?.destroy();
    // A trait pick disables the cards; the resolver moves the ring onto the
    // still-enabled CONTINUE item so Enter keeps working without moving first.
    this.navigation = enableMenuNavigation(this, {
      items,
      initialIndex: 0,
      resolveIndex: (list) => {
        const first = list.findIndex((item) => item.enabled?.() !== false);
        return first < 0 ? 0 : first;
      },
      hint: { x: WIDTH / 2, y: HEIGHT - 118, originX: 0.5, originY: 0.5 }
    });
  }

  /** Three seeded trait cards; picking one is optional and permanent for the run. */
  private createTraitOffers(): void {
    const run = GameStateManager.getInstance().getCurrentRun();
    if (!run) return;

    this.traitOffer = createTraitOfferUI(this, run, this.rewardData.nodeId ?? 'no-node', {
      headerText: 'EVOLVE: CHOOSE A TRAIT (OPTIONAL)',
      onChoose: () => refreshPortraitBinding()
    });
  }

  /**
   * Portrait binding for the reward choice. The provider is re-read after a
   * pick so the panel mirrors the earned reward, the chosen trait's permanent
   * effect and the single-pick lock. Both trait picks and Continue call the
   * same handlers as the canvas cards/button.
   */
  getPortraitBinding(): () => PortraitSceneBinding {
    return () => {
      const chosen = this.traitOffer?.chosenId;
      const traits = this.traitOffer?.ids ?? [];
      return {
        scene: SCENE_KEYS.REWARDS,
        title: 'VICTORY',
        decision:
          `Fossils Earned +${this.rewardData.fossilsEarned} · ` +
          `Experience +${this.rewardData.experienceGained} · ` +
          `Combat Turns ${this.rewardData.combatTurns} · ` +
          (chosen
            ? `Trait acquired: ${getTrait(chosen)?.name ?? chosen} — ${getTrait(chosen)?.description ?? ''}`
            : 'Choose one trait to keep for the run (optional), then continue.'),
        actions: [
          ...traits.map((id, index) => {
            const trait = getTrait(id);
            return {
              id: `trait_${index}_${id}`,
              label: `${trait?.name ?? id} — ${trait?.description ?? ''}`,
              enabled: !chosen,
              activate: () => this.traitOffer?.choose(id)
            };
          }),
          {
            id: 'continue',
            label: 'CONTINUE EXPEDITION',
            enabled: true,
            activate: this.continueExpedition
          }
        ]
      };
    };
  }
}
