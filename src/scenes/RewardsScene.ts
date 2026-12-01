import Phaser from 'phaser';
import { SCENE_KEYS, GAME_CONFIG } from '../utils/Constants';
import { DinosaurType } from '../types/Dinosaur.types';
import { GameStateManager } from '../managers/GameStateManager';
import { rollTraitOffer } from '../systems/TraitOffers';
import { getTrait } from '../systems/TraitEffects';
import { TraitRarity } from '../types/Trait.types';

const RARITY_COLORS: Record<TraitRarity, string> = {
  [TraitRarity.COMMON]: '#9aa5a0',
  [TraitRarity.RARE]: '#4a9dd9',
  [TraitRarity.LEGENDARY]: '#e8a735'
};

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
  private chosenTraitId?: string;
  private offerCards: { id: string; bg: Phaser.GameObjects.Rectangle; container: Phaser.GameObjects.Container; badge: Phaser.GameObjects.Text }[] = [];

  constructor() {
    super({ key: SCENE_KEYS.REWARDS });
  }

  init(data: RewardData): void {
    this.rewardData = data;
    this.chosenTraitId = undefined;
    this.offerCards = [];
  }

  create(): void {
    const { WIDTH, HEIGHT } = GAME_CONFIG;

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

    continueBtn.on('pointerdown', () => {
      this.scene.start(SCENE_KEYS.MAP, { dinosaur: this.rewardData.dinosaur });
    });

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
      fontSize: '14px',
      color: '#888888',
      fontFamily: 'Courier New, monospace',
      wordWrap: { width: 800 }
    }).setOrigin(0.5);
  }

  /** Three seeded trait cards; picking one is optional and permanent for the run. */
  private createTraitOffers(): void {
    const { WIDTH } = GAME_CONFIG;
    const manager = GameStateManager.getInstance();
    const run = manager.getCurrentRun();
    if (!run) return;

    const offer = rollTraitOffer(run, this.rewardData.nodeId ?? 'no-node');
    if (offer.length === 0) return;

    this.add.text(WIDTH / 2, 328, 'EVOLVE: CHOOSE A TRAIT (OPTIONAL)', {
      fontSize: '18px',
      color: '#e8e8e8',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5).setName('traitOfferHeader');

    const cardW = 340;
    const cardH = 170;
    const gap = 20;
    const startX = WIDTH / 2 - ((offer.length - 1) * (cardW + gap)) / 2;
    const y = 445;

    offer.forEach((id, index) => {
      const trait = getTrait(id);
      if (!trait) return;
      const x = startX + index * (cardW + gap);
      const rarityColor = RARITY_COLORS[trait.rarity] ?? '#ffffff';
      const color = Phaser.Display.Color.HexStringToColor(rarityColor).color;

      const container = this.add.container(x, y).setName(`traitCard_${id}`);
      const bg = this.add.rectangle(0, 0, cardW, cardH, 0x1f2f1f)
        .setStrokeStyle(2, color)
        .setName(`traitOffer_${id}`)
        .setInteractive({ useHandCursor: true });
      const title = this.add.text(0, -62, `${trait.icon ?? ''} ${trait.name}`.trim(), {
        fontSize: '20px',
        color: '#ffffff',
        fontFamily: 'Courier New, monospace',
        fontStyle: 'bold'
      }).setOrigin(0.5);
      const rarity = this.add.text(0, -34, trait.rarity.toUpperCase(), {
        fontSize: '13px',
        color: rarityColor,
        fontFamily: 'Courier New, monospace',
        fontStyle: 'bold'
      }).setOrigin(0.5);
      const desc = this.add.text(0, 8, trait.description, {
        fontSize: '15px',
        color: '#cccccc',
        fontFamily: 'Courier New, monospace',
        align: 'center',
        wordWrap: { width: cardW - 30 }
      }).setOrigin(0.5);
      const badge = this.add.text(0, 62, 'CLICK TO EVOLVE', {
        fontSize: '13px',
        color: '#4a9d5f',
        fontFamily: 'Courier New, monospace'
      }).setOrigin(0.5);
      container.add([bg, title, rarity, desc, badge]);

      bg.on('pointerover', () => {
        if (!this.chosenTraitId) bg.setFillStyle(0x2f4a2f);
      });
      bg.on('pointerout', () => {
        if (!this.chosenTraitId) bg.setFillStyle(0x1f2f1f);
      });
      bg.on('pointerdown', () => this.chooseTrait(id));

      this.offerCards.push({ id, bg, container, badge });
    });
  }

  private chooseTrait(id: string): void {
    if (this.chosenTraitId) return;
    this.chosenTraitId = id;
    GameStateManager.getInstance().addTrait(id);

    for (const card of this.offerCards) {
      card.bg.disableInteractive();
      if (card.id === id) {
        card.bg.setFillStyle(0x2f4a2f);
        card.badge.setText('✔ ACQUIRED').setColor('#ffffff');
      } else {
        card.container.setAlpha(0.35);
        card.badge.setText('');
      }
    }
  }
}
