import Phaser from 'phaser';
import { GAME_CONFIG, TYPOGRAPHY } from './Constants';
import { rollTraitOffer } from '../systems/TraitOffers';
import { getTrait } from '../systems/TraitEffects';
import { TraitRarity } from '../types/Trait.types';
import { GameStateManager } from '../managers/GameStateManager';
import { Sfx } from '../audio/Sfx';

const RARITY_COLORS: Record<TraitRarity, string> = {
  [TraitRarity.COMMON]: '#9aa5a0',
  [TraitRarity.RARE]: '#4a9dd9',
  [TraitRarity.LEGENDARY]: '#e8a735'
};

export interface TraitOfferCard {
  id: string;
  bg: Phaser.GameObjects.Rectangle;
  container: Phaser.GameObjects.Container;
  badge: Phaser.GameObjects.Text;
}

export interface TraitOfferUI {
  ids: string[];
  cards: TraitOfferCard[];
  chosenId?: string;
  choose: (id: string) => boolean;
}

export interface TraitOfferUIOptions {
  headerY?: number;
  headerText?: string;
  cardY?: number;
  cardWidth?: number;
  cardHeight?: number;
  cardGap?: number;
  /** Let the caller grant the trait at commit time (rest site reload safety). */
  deferCommit?: boolean;
  onChoose?: (id: string) => void;
}

/**
 * The shared seeded 1-of-3 trait card UI. Post-combat rewards and a rest
 * site's STUDY FOSSILS option use the same cards and the same single-pick
 * behaviour; the seeded offer is keyed by the caller's nodeId.
 */
export function createTraitOfferUI(
  scene: Phaser.Scene,
  run: { seed: string; traits?: string[] },
  nodeId: string,
  options: TraitOfferUIOptions = {}
): TraitOfferUI {
  const { WIDTH } = GAME_CONFIG;
  const ids = rollTraitOffer(run, nodeId);
  const ui: TraitOfferUI = { ids, cards: [], choose: () => false };
  if (ids.length === 0) return ui;

  scene.add
    .text(WIDTH / 2, options.headerY ?? 328, options.headerText ?? 'CHOOSE A TRAIT (OPTIONAL)', {
      fontSize: TYPOGRAPHY.SIZE_MD,
      color: '#e8e8e8',
      fontFamily: TYPOGRAPHY.FONT_FAMILY,
      fontStyle: 'bold'
    })
    .setOrigin(0.5)
    .setName('traitOfferHeader');

  const cardWidth = options.cardWidth ?? 340;
  const cardHeight = options.cardHeight ?? 170;
  const gap = options.cardGap ?? 20;
  const startX = WIDTH / 2 - ((ids.length - 1) * (cardWidth + gap)) / 2;
  const y = options.cardY ?? 445;

  ids.forEach((id, index) => {
    const trait = getTrait(id);
    if (!trait) return;

    const rarityColor = RARITY_COLORS[trait.rarity] ?? '#ffffff';
    const color = Phaser.Display.Color.HexStringToColor(rarityColor).color;
    const container = scene.add
      .container(startX + index * (cardWidth + gap), y)
      .setName(`traitCard_${id}`);
    const bg = scene.add
      .rectangle(0, 0, cardWidth, cardHeight, 0x1f2f1f)
      .setStrokeStyle(2, color)
      .setName(`traitOffer_${id}`)
      .setInteractive({ useHandCursor: true });
    const title = scene.add
      .text(0, -62, `${trait.icon ?? ''} ${trait.name}`.trim(), {
        fontSize: TYPOGRAPHY.SIZE_LG,
        color: '#ffffff',
        fontFamily: TYPOGRAPHY.FONT_FAMILY,
        fontStyle: 'bold'
      })
      .setOrigin(0.5);
    const rarity = scene.add
      .text(0, -34, trait.rarity.toUpperCase(), {
        fontSize: TYPOGRAPHY.SIZE_XS,
        color: rarityColor,
        fontFamily: TYPOGRAPHY.FONT_FAMILY,
        fontStyle: 'bold'
      })
      .setOrigin(0.5);
    const description = scene.add
      .text(0, 8, trait.description, {
        fontSize: TYPOGRAPHY.SIZE_SM,
        color: '#cccccc',
        fontFamily: TYPOGRAPHY.FONT_FAMILY,
        align: 'center',
        wordWrap: { width: cardWidth - 30 }
      })
      .setOrigin(0.5);
    const badge = scene.add
      .text(0, 62, 'CLICK TO EVOLVE', {
        fontSize: TYPOGRAPHY.SIZE_XS,
        color: '#4a9d5f',
        fontFamily: TYPOGRAPHY.FONT_FAMILY
      })
      .setOrigin(0.5);

    container.add([bg, title, rarity, description, badge]);

    bg.on('pointerover', () => {
      if (!ui.chosenId) bg.setFillStyle(0x2f4a2f);
    });
    bg.on('pointerout', () => {
      if (!ui.chosenId) bg.setFillStyle(0x1f2f1f);
    });
    bg.on('pointerdown', () => ui.choose(id));

    ui.cards.push({ id, bg, container, badge });
  });

  ui.choose = (id: string): boolean => {
    if (ui.chosenId) return false;
    const chosen = ui.cards.find((card) => card.id === id);
    if (!chosen) return false;

    ui.chosenId = id;
    Sfx.getInstance().play('uiConfirm');
    if (!options.deferCommit) GameStateManager.getInstance().addTrait(id);

    for (const card of ui.cards) {
      card.bg.disableInteractive();
      if (card.id === id) {
        card.bg.setFillStyle(0x2f4a2f);
        card.badge.setText('✔ ACQUIRED').setColor('#ffffff');
      } else {
        card.container.setAlpha(0.35);
        card.badge.setText('');
      }
    }

    options.onChoose?.(id);
    return true;
  };

  return ui;
}
