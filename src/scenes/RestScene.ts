import Phaser from 'phaser';
import {
  enableMenuNavigation,
  type MenuNavItem,
  type MenuNavigation,
} from '../input/menuNavigation';
import {
  GAME_CONFIG,
  REST_SITE,
  SCENE_KEYS,
  TYPOGRAPHY,
} from '../utils/Constants';
import { DinosaurType } from '../types/Dinosaur.types';
import { GameStateManager } from '../managers/GameStateManager';
import { getRunMaxStats } from '../utils/RunStats';
import { rollTraitOffer } from '../systems/TraitOffers';
import { createTraitOfferUI, type TraitOfferUI } from '../utils/TraitOfferUI';
import { Sfx } from '../audio/Sfx';
import { fadeInScene, fadeToScene } from '../utils/transition';
import {
  isCompactLandscape,
  refreshPortraitBinding,
} from '../ui/portraitShell';
import type { PortraitSceneBinding } from '../ui/portraitPanel';
import { getTrait } from '../systems/TraitEffects';

interface RestSceneData {
  dinosaur: DinosaurType;
  nodeId?: string;
}

/**
 * A rest site is a real trade-off: one free recovery, or fossils converted
 * into a permanent stamina bonus or a seeded trait offer. The node is only
 * committed after the choice, so a reload reopens the panel.
 */
export class RestScene extends Phaser.Scene {
  private sceneData!: RestSceneData;
  private nodeId = '';
  private optionObjects: Phaser.GameObjects.GameObject[] = [];
  private resolving = false;
  private finishing = false;
  private chosenTraitId?: string;
  private navActions: Array<{ name: string; y: number; enabled: boolean; activate: () => void }> = [];
  private navigation?: MenuNavigation;
  /** Readable copy of the canvas options, mirrored into the compact HTML deck. */
  private restOptions: Array<{
    id: string; title: string; detail: string; price: string;
    enabled: boolean; activate: () => void;
  }> = [];
  private traitOffer?: TraitOfferUI;

  constructor() {
    super({ key: SCENE_KEYS.REST });
  }

  init(data: RestSceneData): void {
    this.sceneData = data;
    this.nodeId = '';
    this.optionObjects = [];
    this.navActions = [];
    this.resolving = false;
    this.finishing = false;
    this.chosenTraitId = undefined;
    this.restOptions = [];
    this.traitOffer = undefined;
  }

  /**
   * Compact landscape suppresses the canvas rest-site copy, so the HTML deck
   * carries the same three choices and the seeded trait offer. Every action
   * routes to the exact handler the canvas option uses; no state is duplicated.
   */
  getPortraitBinding(): () => PortraitSceneBinding {
    return () => {
      const manager = GameStateManager.getInstance();
      const balance = manager.getFossilBalance();
      const studying = !!this.traitOffer;
      const actions = studying
        ? [
            ...(this.traitOffer?.ids ?? []).map((id) => {
              const trait = getTrait(id);
              return {
                id: `trait_${id}`,
                label: `${trait?.icon ?? ''} ${trait?.name ?? id}`.trim(),
                subLabel: `${trait?.rarity ?? ''} · ${trait?.description ?? ''}`.trim(),
                enabled: !this.chosenTraitId || this.chosenTraitId === id,
                activate: () => {
                  if (this.traitOffer?.choose(id)) this.chosenTraitId = id;
                }
              };
            }),
            {
              id: 'continue',
              label: 'CONTINUE',
              subLabel: this.chosenTraitId ? undefined : 'PICK A TRAIT FIRST (OR SKIP)',
              enabled: !!this.chosenTraitId,
              activate: () => this.finish()
            },
            {
              id: 'skip',
              label: 'SKIP TRAIT — KEEP FOSSILS',
              enabled: !this.chosenTraitId,
              activate: () => this.finish()
            }
          ]
        : this.restOptions.map((option) => ({
            id: option.id,
            label: option.title,
            subLabel: `${option.detail} ${option.price}`.trim(),
            enabled: option.enabled,
            activate: option.activate
          }));
      return {
        scene: SCENE_KEYS.REST,
        // The rest copy (option details, prices, the study offer) is only
        // carried by the deck in compact landscape; the portrait deck keeps
        // its original action-only binding, so it must not suppress the
        // canvas copy it does not replace.
        readable: isCompactLandscape(),
        title: studying ? 'STUDY FOSSILS' : 'REST SITE — CHOOSE ONE',
        decision: studying
          ? `Choose one trait, or skip and keep your ${balance} fossils.`
          : `You have ${balance} fossils. One free recovery, training, or a trait offer.`,
        actions
      };
    };
  }

  create(): void {
    const { WIDTH, HEIGHT } = GAME_CONFIG;
    const manager = GameStateManager.getInstance();
    const run = manager.getCurrentRun();
    const pending = manager.getPendingRestNode();

    if (!run || !pending || (this.sceneData.nodeId && this.sceneData.nodeId !== pending)) {
      this.scene.start(SCENE_KEYS.MAP, { dinosaur: this.sceneData.dinosaur });
      return;
    }

    this.nodeId = pending;
    fadeInScene(this, 300);
    this.add.rectangle(WIDTH / 2, HEIGHT / 2, WIDTH, HEIGHT, 0x14231f);
    this.add.text(WIDTH / 2, 70, '🔥 REST SITE — CHOOSE ONE', {
      fontFamily: TYPOGRAPHY.FONT_FAMILY,
      fontSize: TYPOGRAPHY.SIZE_3XL,
      color: '#ffd43b',
      fontStyle: 'bold'
    }).setOrigin(0.5).setName('restHeading');

    const balance = manager.getFossilBalance();
    this.add.text(WIDTH / 2, 120, `🦴 FOSSILS: ${balance}    (one choice per site)`, {
      fontFamily: TYPOGRAPHY.FONT_FAMILY,
      fontSize: TYPOGRAPHY.SIZE_MD,
      color: '#cccccc'
    }).setOrigin(0.5).setName('restFossilBalance');

    const maxStats = getRunMaxStats(run);
    const heal = Math.min(maxStats.maxHp, Math.ceil(maxStats.maxHp * REST_SITE.REST_HEAL_FRACTION));

    const canStudy = balance >= REST_SITE.STUDY_COST && rollTraitOffer(run, `${this.nodeId}:rest`).length > 0;

    this.addOption('rest_rest', 232, 'REST — FREE',
      `Heal ${heal} HP and refill stamina. No fossils spent.`, 'FREE', true,
      () => this.rest());
    this.addOption('rest_train', 372, `TRAIN — ${REST_SITE.TRAIN_COST} FOSSILS`,
      `+${REST_SITE.TRAIN_STAMINA_BONUS} max stamina for the rest of the run (and +${REST_SITE.TRAIN_STAMINA_BONUS} now).`,
      balance >= REST_SITE.TRAIN_COST
        ? 'AVAILABLE'
        : `NEED ${REST_SITE.TRAIN_COST} FOSSILS (HAVE ${balance})`,
      balance >= REST_SITE.TRAIN_COST, () => this.train());
    this.addOption('rest_study', 512, `STUDY FOSSILS — ${REST_SITE.STUDY_COST} FOSSILS`,
      'Reveal a seeded 1-of-3 trait offer. Picking a trait is optional.',
      balance < REST_SITE.STUDY_COST
        ? `NEED ${REST_SITE.STUDY_COST} FOSSILS (HAVE ${balance})`
        : (canStudy ? 'AVAILABLE' : 'NO TRAITS AVAILABLE'),
      canStudy, () => this.study());

    this.add.text(WIDTH / 2, HEIGHT - 42, 'A reload on this screen returns here — the site is not visited until you choose.', {
      fontFamily: TYPOGRAPHY.FONT_FAMILY,
      fontSize: TYPOGRAPHY.SIZE_SM,
      color: '#d0ded2'
    }).setOrigin(0.5);
    this.installNavigation();
  }

  /** Rebuild the shared keyboard/gamepad focus list for the visible options. */
  private installNavigation(): void {
    const { WIDTH } = GAME_CONFIG;
    const items: MenuNavItem[] = this.navActions.map((action) => ({
      id: action.name,
      x: WIDTH / 2,
      y: action.y,
      width: 940,
      height: 118,
      enabled: () => action.enabled,
      activate: action.activate
    }));
    this.navigation?.destroy();
    this.navigation = enableMenuNavigation(this, {
      items,
      initialIndex: Math.max(0, items.findIndex((item) => item.enabled?.() !== false)),
      hint: { x: GAME_CONFIG.WIDTH - 20, y: GAME_CONFIG.HEIGHT - 108 }
    });
  }

  private addOption(
    name: string,
    y: number,
    title: string,
    detail: string,
    price: string,
    enabled: boolean,
    onClick: () => void
  ): void {
    const { WIDTH } = GAME_CONFIG;
    const bg = this.add.rectangle(WIDTH / 2, y, 940, 118, enabled ? 0x253c34 : 0x222222, 0.98)
      .setStrokeStyle(2, enabled ? 0x6ab87a : 0x444444)
      .setName(name);
    const heading = this.add.text(WIDTH / 2 - 440, y - 34, title, {
      fontFamily: TYPOGRAPHY.FONT_FAMILY,
      fontSize: TYPOGRAPHY.SIZE_LG,
      color: enabled ? '#ffffff' : '#888888',
      fontStyle: 'bold'
    }).setOrigin(0, 0.5);
    const description = this.add.text(WIDTH / 2 - 440, y + 4, detail, {
      fontFamily: TYPOGRAPHY.FONT_FAMILY,
      fontSize: TYPOGRAPHY.SIZE_SM,
      color: enabled ? '#cccccc' : '#777777'
    }).setOrigin(0, 0.5);
    const priceText = this.add.text(WIDTH / 2 + 440, y, price, {
      fontFamily: TYPOGRAPHY.FONT_FAMILY,
      fontSize: TYPOGRAPHY.SIZE_MD,
      color: enabled ? '#ffd43b' : '#d94a3d',
      fontStyle: 'bold'
    }).setOrigin(1, 0.5).setName(`${name}_price`);

    this.optionObjects.push(bg, heading, description, priceText);
    this.navActions.push({ name, y, enabled, activate: onClick });
    this.restOptions.push({ id: name, title, detail, price, enabled, activate: onClick });

    if (!enabled) {
      bg.setAlpha(0.45);
      return;
    }

    bg.setInteractive({ useHandCursor: true });
    bg.on('pointerover', () => bg.setFillStyle(0x35574a));
    bg.on('pointerout', () => bg.setFillStyle(0x253c34));
    bg.on('pointerdown', () => {
      Sfx.getInstance().play('uiClick');
      onClick();
    });
  }

  private clearOptions(): void {
    for (const object of this.optionObjects) object.destroy();
    this.optionObjects = [];
  }

  private rest(): void {
    if (this.resolving) return;
    this.resolving = true;

    const manager = GameStateManager.getInstance();
    const run = manager.getCurrentRun();
    if (!run) return;

    const maxStats = getRunMaxStats(run);
    const healed = Math.min(maxStats.maxHp, run.health + Math.ceil(maxStats.maxHp * REST_SITE.REST_HEAL_FRACTION));
    manager.updatePlayerStats(healed, maxStats.maxStamina);
    this.finish();
  }

  private train(): void {
    if (this.resolving) return;
    this.resolving = true;

    const manager = GameStateManager.getInstance();
    if (!manager.spendFossils(REST_SITE.TRAIN_COST)) {
      this.resolving = false;
      return;
    }

    manager.addMaxStaminaBonus(REST_SITE.TRAIN_STAMINA_BONUS);
    const run = manager.getCurrentRun();
    if (run) {
      const maxStats = getRunMaxStats(run);
      manager.updatePlayerStats(
        run.health,
        Math.min(maxStats.maxStamina, run.stamina + REST_SITE.TRAIN_STAMINA_BONUS)
      );
    }
    this.finish();
  }

  private study(): void {
    if (this.resolving) return;
    this.resolving = true;

    const run = GameStateManager.getInstance().getCurrentRun();
    if (!run) return;

    this.clearOptions();
    // The choice panel owns the y=70 heading slot. Remove its heading (and
    // the balance line that belongs to it) before drawing the study heading,
    // so the two gold titles do not stack on the same line.
    for (const name of ['restHeading', 'restFossilBalance']) {
      this.children.getByName(name)?.destroy();
    }
    const { WIDTH, HEIGHT } = GAME_CONFIG;
    this.add.text(WIDTH / 2, 70, '🔥 STUDY FOSSILS', {
      fontFamily: TYPOGRAPHY.FONT_FAMILY,
      fontSize: TYPOGRAPHY.SIZE_3XL,
      color: '#ffd43b',
      fontStyle: 'bold'
    }).setOrigin(0.5).setName('studyHeading');

    // Nothing is charged or granted until CONTINUE: reloading on the offer
    // simply reopens the choice panel with the balance untouched.
    const offer = createTraitOfferUI(this, run, `${this.nodeId}:rest`, {
      headerY: 170,
      cardY: 380,
      headerText: 'CHOOSE ONE TRAIT',
      deferCommit: true,
      onChoose: (id) => {
        this.chosenTraitId = id;
        refreshPortraitBinding();
        continueBtn.setAlpha(1).setInteractive({ useHandCursor: true });
        // Do NOT destroy/rebuild navigation from inside MenuNavigation.activate()
        // — the old instance's post-activate focus move would run against a
        // destroyed instance. The installed items read `this.chosenTraitId`
        // through their `enabled()` closures, so after this returns the
        // activated card is disabled and the helper's own resolver moves the
        // ring to the nearest still-enabled sibling (CONTINUE).
      }
    });

    const continueBtn = this.add.text(WIDTH / 2, HEIGHT - 70, '▶ CONTINUE', {
      fontFamily: TYPOGRAPHY.FONT_FAMILY,
      fontSize: TYPOGRAPHY.SIZE_XL,
      color: '#4a9d5f',
      backgroundColor: '#2a2a2a',
      padding: { x: 30, y: 10 }
    }).setOrigin(0.5).setAlpha(0.45).setName('rest_continue');
    continueBtn.on('pointerdown', () => {
      if (this.finishing || !this.chosenTraitId) return;
      // Disable the button before charging so a fast second tap cannot
      // spend fossils twice while the scene fades out.
      if (GameStateManager.getInstance().getFossilBalance() < REST_SITE.STUDY_COST) return;
      continueBtn.disableInteractive().setAlpha(0.45);
      Sfx.getInstance().play('uiClick');
      this.finish();
    });
    this.traitOffer = offer;
    refreshPortraitBinding();
    this.installStudyNavigation(offer.cards.map((card) => card.id), offer);
  }

  /**
   * Study-offer navigation. `offer` is the live TraitOfferUI handle: its card
   * backgrounds live inside containers (Container.add removes them from the
   * scene display list), so a scene-level getByName never finds them. Call
   * offer.choose(id) directly, exactly as RewardsScene does.
   */
  private installStudyNavigation(ids: string[], offer: TraitOfferUI): void {
    const { WIDTH } = GAME_CONFIG;
    const items: MenuNavItem[] = ids.map((id, i) => ({
      id: `rest-trait-${id}`,
      x: WIDTH / 2 + (i - (ids.length - 1) / 2) * 360,
      y: 380,
      width: 340,
      height: 170,
      enabled: () => !this.chosenTraitId,
      activate: () => offer.choose(id)
    }));
    items.push({
      id: 'rest-continue',
      x: WIDTH / 2,
      y: GAME_CONFIG.HEIGHT - 70,
      width: 320,
      height: 60,
      enabled: () => Boolean(this.chosenTraitId),
      activate: () => {
        if (this.finishing || !this.chosenTraitId) return;
        if (GameStateManager.getInstance().getFossilBalance() < REST_SITE.STUDY_COST) return;
        this.finish();
      }
    });
    this.navigation?.destroy();
    // A pick lands on the now-enabled CONTINUE item instead of leaving the
    // ring on a disabled card (the reinstall happens inside choose()).
    this.navigation = enableMenuNavigation(this, {
      items,
      initialIndex: Math.max(0, items.findIndex((item) => item.enabled?.() !== false))
    });
  }

  private finish(): void {
    if (this.finishing) return;
    this.finishing = true;
    Sfx.getInstance().play('uiConfirm');
    const manager = GameStateManager.getInstance();
    if (this.chosenTraitId) {
      // The offer is a purchase: charge and grant exactly once, at commit.
      if (!manager.spendFossils(REST_SITE.STUDY_COST)) return;
      manager.addTrait(this.chosenTraitId);
    }
    manager.completeRestNode(this.nodeId);
    fadeToScene(this, SCENE_KEYS.MAP, { dinosaur: this.sceneData.dinosaur });
  }
}
