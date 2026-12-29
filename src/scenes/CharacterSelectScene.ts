import Phaser from 'phaser';
import { SCENE_KEYS, GAME_CONFIG } from '../utils/Constants';
import { DinosaurType } from '../types/Dinosaur.types';
import { GameStateManager } from '../managers/GameStateManager';
import { drawSpecies } from '../art/DinoArt';
import dinosaursData from '../data/dinosaurs.json';
import { Sfx } from '../audio/Sfx';
import {
  enableMenuNavigation, type MenuNavItem, type MenuNavigation
} from '../input/menuNavigation';
import { refreshPortraitBinding } from '../ui/portraitShell';
import { speciesSelectionBinding } from '../utils/portraitSelectionBinding';
import { biomeCitationContent, habitatReadingLine, kitCardInspirationCopy } from '../utils/portraitContent';
import type { PortraitSceneBinding } from '../ui/portraitPanel';
import { biomeName, biomeAccentColor, SHIPPED_BIOMES } from '../systems/Biomes';
import { SUPPORTED_SPECIES } from '../systems/Species';
import { formatInspiration, getCitationsForSpecies } from '../systems/Citations';

/** Inner padding between a dinosaur card's edge and its content. */
const CARD_PADDING = 16;
/** Stable, data-ordered pages: 3/3/3/3/1 for the 13 shipped species. */
const PAGE_SIZE = 3;
/** Four seconds of nonblocking award feedback on the next selection entry. */
const BANNER_MS = 4000;
/** Banner survives a reload within the same browser session until it is shown/expired. */
const BANNER_STORAGE_KEY = 'primordial_swamp_unlock_banner';
const BANNER_PREFIX = 'Unlocked: ';

/**
 * Header layout. The title/banner sits high enough that even the two-line
 * worst case clears the biome toggle (whose top edge is BIOME_Y - 26) by at
 * least 16px. The divider sits in the gap, never touching either element.
 */
const TITLE_Y = 28;
const TITLE_FONT_SIZE = 36;
const BANNER_Y = 28;
const BANNER_FONT_SIZE = 18;
const DIVIDER_Y = 84;
const BIOME_Y = 118;
/** Card top edge = CARD_Y - 210; pager hit area starts at y=610. */
const CARD_Y = 388;

/**
 * Only canonical species names may appear in a restored banner. Crafted or
 * arbitrary sessionStorage values are ignored rather than rendered verbatim.
 */
export function validateStoredBanner(raw: string | null): string {
  if (!raw?.startsWith(BANNER_PREFIX)) return '';
  const names = raw.slice(BANNER_PREFIX.length).split(',').map((part) => part.trim());
  if (!names.length || names.some((name) => !name || !ALL_SPECIES.some((dino) => dino.name === name))) return '';
  return `${BANNER_PREFIX}${names.join(', ')}`;
}

type DinoData = {
  id: string;
  name: string;
  role: string;
  description: string;
  baseStats: { health: number; attack: number; defense: number; speed: number; stamina: number };
  unlockCondition?: { type: string; value?: number; description?: string };
};

const ALL_SPECIES = dinosaursData as unknown as DinoData[];

/** Human-readable, truthful requirement text straight from #5's data. */
export function requirementText(dino: DinoData): string {
  const condition = dino.unlockCondition;
  if (condition?.description) return condition.description;
  if (!condition || condition.type === 'always') return '';
  const type = condition.type.replace(/_/g, ' ');
  return `Unlock requirement: ${type}${condition.value !== undefined ? ` ${condition.value}` : ''}`;
}

export class CharacterSelectScene extends Phaser.Scene {
  private selectedDinosaur: DinosaurType | null = null;
  private selectedBiome: typeof SHIPPED_BIOMES[number] = SHIPPED_BIOMES[0];
  private dinosaurCards: Map<DinosaurType, Phaser.GameObjects.Container> = new Map();
  private starting = false;
  /** Explicit outgoing transition flag; an entry fadeIn is not a departure. */
  private leaving = false;
  private currentPage = 0;
  private unlockedIds = new Set<string>();
  private unlockBanner = '';
  private bannerTimer: Phaser.Time.TimerEvent | null = null;
  private pagerObjects: Phaser.GameObjects.GameObject[] = [];
  private pageText?: Phaser.GameObjects.Text;
  private titleShadow?: Phaser.GameObjects.Text;
  private titleMain?: Phaser.GameObjects.Text;
  private navigation?: MenuNavigation;
  /** Latest item list handed to the shared navigation, kept for focus lookups. */
  private navigationItems: MenuNavItem[] = [];

  constructor() {
    super({ key: SCENE_KEYS.CHARACTER_SELECT });
  }

  get pageCount(): number {
    return Math.ceil(ALL_SPECIES.length / PAGE_SIZE);
  }

  getActivePage(): number {
    return this.currentPage;
  }

  getEligibleIds(): DinosaurType[] {
    return ALL_SPECIES.filter((dino) => this.isSelectable(dino)).map((dino) => dino.id as DinosaurType);
  }

  private pageSpecies(): DinoData[] {
    return ALL_SPECIES.slice(this.currentPage * PAGE_SIZE, (this.currentPage + 1) * PAGE_SIZE);
  }

  /** Only shipped starters and genuinely saved unlocks may be fielded. */
  private isSelectable(dino: DinoData): boolean {
    if (!SUPPORTED_SPECIES.includes(dino.id as DinosaurType)) return false;
    if (dino.unlockCondition?.type === 'always') return true;
    return this.unlockedIds.has(dino.id);
  }

  /**
   * Portrait companion binding. The provider re-reads the scene's selection on
   * every refresh, including page and eligibility, so the upright copy mirrors
   * the canvas exactly. Every action calls the same scene method as its canvas
   * counterpart; no second store.
   */
  getPortraitBinding(): () => PortraitSceneBinding {
    const bind = speciesSelectionBinding(
      {
        isActive: () => this.scene.isActive(),
        selectDinosaur: (id) => this.selectDinosaur(id as DinosaurType),
        selectedBiome: () => this.selectedBiome,
        toggleBiome: () => this.toggleBiome(),
        startRun: () => this.startRun(),
        back: () => this.backToMenu()
      },
      (() => this.pageSpecies().map((dino) => ({
        ...dino,
        selectable: this.isSelectable(dino),
        unavailable: !SUPPORTED_SPECIES.includes(dino.id as DinosaurType)
      }))) as any,
      () => this.selectedDinosaur,
      {
        currentPage: () => ({ page: this.currentPage, total: this.pageCount }),
        pagePrev: () => this.changePage(-1),
        pageNext: () => this.changePage(1),
        unlockBanner: () => this.unlockBanner
      }
    );
    // The habitat paper is read from the live scene biome on every refresh,
    // exactly like the canvas toggle label; no second biome state is stored.
    return () => {
      const binding = bind();
      return {
        ...binding,
        decision: `${binding.decision} ${habitatReadingLine(this.selectedBiome)}`,
        content: [...(binding.content ?? []), biomeCitationContent(this.selectedBiome)]
      };
    };
  }

  /**
   * Only an outgoing fade may freeze interaction. Phaser's fadeIn also sets
   * fadeEffect.isRunning (with direction === false), so checking isRunning
   * alone silently swallows input for the whole 300ms entry fade — much longer
   * on slow software-WebGL devices. `direction === undefined` is kept for
   * legacy stubs that model an outgoing fade without a direction.
   */
  private isFadingOut(): boolean {
    const fade = this.cameras.main.fadeEffect;
    return this.leaving || this.starting || Boolean(fade?.isRunning && fade.direction !== false);
  }

  /** Cycle through the shipped expedition biomes without clearing the species. */
  toggleBiome(): void {
    if (this.isFadingOut()) return;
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
      label.setColor(biomeAccentColor(this.selectedBiome));
    }
  }

  private backToMenu(): void {
    if (this.isFadingOut()) return;
    this.leaving = true;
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
    this.leaving = false;
    // Phaser reuses scene instances. A previous selection must not leak into
    // the rebuilt canvas or the portrait companion panel.
    this.selectedDinosaur = null;
    this.selectedBiome = SHIPPED_BIOMES[0];
    this.currentPage = 0;
    this.dinosaurCards.clear();
    this.pagerObjects = [];
    this.titleShadow = undefined;
    this.titleMain = undefined;
    this.navigation = undefined;
    this.navigationItems = [];
    this.clearBannerTimer();

    // Meta is re-read here, on scene entry, never at class construction.
    const manager = GameStateManager.getInstance();
    this.unlockedIds = new Set(manager.getMetaProgress().unlockedDinosaurs as string[]);
    // #5's session queue is consumed once on entry. Because the queue is
    // session-only, keep the composed message in sessionStorage until the
    // banner has actually been seen or expired: reloading inside the four
    // second window must not silently discard the one-shot notification.
    const awarded = manager.consumeNewSpecies().map((id) => {
      const dino = ALL_SPECIES.find((candidate) => candidate.id === id);
      return dino?.name ?? String(id);
    });
    let pending = awarded.length ? `${BANNER_PREFIX}${awarded.join(', ')}` : '';
    try {
      if (pending) sessionStorage.setItem(BANNER_STORAGE_KEY, pending);
      else pending = validateStoredBanner(sessionStorage.getItem(BANNER_STORAGE_KEY));
      if (!pending) sessionStorage.removeItem(BANNER_STORAGE_KEY);
    } catch {
      // Storage may be disabled; the in-memory message still works.
    }
    this.unlockBanner = validateStoredBanner(pending);
    if (this.unlockBanner) {
      this.bannerTimer = this.time.delayedCall(BANNER_MS, () => this.expireBanner());
    }
    // A Back exit inside the four-second window must cancel the timer so a
    // stale callback cannot fire after re-entry and wipe the new banner.
    (this as any).events?.once('shutdown', () => this.clearBannerTimer());

    // Atmospheric background
    this.createBackground(WIDTH, HEIGHT);

    // Title (or the one-shot unlock banner in its place for four seconds).
    this.createTitle(WIDTH);

    // Starter cards come before the toggle and pager so the first non-Back
    // clickable on entry is always an enabled species (#4 contract).
    this.rebuildCards();

    // Back button
    const backButton = this.createNavButton(100, HEIGHT - 60, 'BACK', 0x888888, () => {
      this.backToMenu();
    });
    backButton.setName('back');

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

    // The shared helper owns Enter/Space; no separate scene-level Enter handler
    // exists, so focus on BACK cannot accidentally start a run.
    this.installNavigation();
  }

  /** Shared keyboard/gamepad focus for cards, pager, biome, start and back. */
  private installNavigation(): void {
    const { WIDTH } = GAME_CONFIG;
    const species = this.pageSpecies();
    const cardWidth = 300;
    const cardSpacing = 40;
    const totalWidth = (cardWidth * species.length) + (cardSpacing * (species.length - 1));
    const startX = (WIDTH - totalWidth) / 2 + cardWidth / 2;
    const items: MenuNavItem[] = species.map((dino, i) => ({
      id: `species-${dino.id}`,
      x: startX + i * (cardWidth + cardSpacing),
      y: CARD_Y,
      width: cardWidth,
      height: 420,
      enabled: () => this.isSelectable(dino),
      activate: () => this.selectDinosaur(dino.id as DinosaurType)
    }));
    items.push(
      {
        id: 'species-prev',
        x: 400, y: 660, width: 160, height: 52,
        enabled: () => this.currentPage > 0,
        activate: () => this.changePage(-1)
      },
      {
        id: 'species-next',
        x: 880, y: 660, width: 160, height: 52,
        enabled: () => this.currentPage < this.pageCount - 1,
        activate: () => this.changePage(1)
      },
      {
        id: 'species-biome',
        x: WIDTH / 2, y: BIOME_Y, width: 360, height: 52,
        activate: () => this.toggleBiome()
      },
      {
        id: 'species-start',
        x: WIDTH - 100, y: GAME_CONFIG.HEIGHT - 60, width: 140, height: 40,
        enabled: () => Boolean(this.selectedDinosaur),
        activate: () => this.startRun()
      },
      {
        id: 'species-back',
        x: 100, y: GAME_CONFIG.HEIGHT - 60, width: 140, height: 40,
        activate: () => this.backToMenu()
      }
    );
    this.navigationItems = items;
    if (!this.navigation) {
      this.navigation = enableMenuNavigation(this, {
        items,
        initialIndex: Math.max(0, items.findIndex((item) => item.enabled?.() !== false)),
        back: () => this.backToMenu(),
        hint: { x: WIDTH / 2, y: 616, originX: 0.5, originY: 0.5 }
      });
    } else {
      this.navigation.setItems(items);
    }
  }

  /** Cancel any pending award timer and drop its reference. */
  private clearBannerTimer(): void {
    this.bannerTimer?.remove();
    this.bannerTimer = null;
  }

  /** Clear the banner, restore the normal title and forget the pending message. */
  private expireBanner(): void {
    this.bannerTimer = null;
    this.unlockBanner = '';
    try {
      sessionStorage.removeItem(BANNER_STORAGE_KEY);
    } catch {
      // Storage may be disabled; nothing to forget.
    }
    this.restoreTitle();
    refreshPortraitBinding();
  }

  private restoreTitle(): void {
    this.titleShadow
      ?.setText('SELECT YOUR DINOSAUR')
      .setFontSize(TITLE_FONT_SIZE)
      .setY(TITLE_Y + 3)
      .setColor('#1a1a1a')
      .setStroke('#1a1a1a', 0)
      .setName('titleShadow');
    this.titleMain
      ?.setText('SELECT YOUR DINOSAUR')
      .setFontSize(TITLE_FONT_SIZE)
      .setY(TITLE_Y)
      .setColor('#4a9d5f')
      .setStroke('#2a5a3a', 2)
      .setName('titleMain');
  }

  /** Read-only probe for the one-shot banner state (E2E and unit regressions). */
  public getUnlockBanner(): string {
    return this.unlockBanner;
  }

  /** Rebuild all cards and page controls for the current page. */
  private rebuildCards(): void {
    const { WIDTH } = GAME_CONFIG;
    // Cancel every prior tween and handler before discarding old card objects.
    for (const card of this.dinosaurCards.values()) {
      this.tweens.killTweensOf(card);
      card.removeAllListeners();
      this.children.remove(card, true);
    }
    this.dinosaurCards.clear();
    for (const object of this.pagerObjects) {
      this.tweens.killTweensOf(object);
      object.removeAllListeners();
      this.children.remove(object, true);
    }
    this.pagerObjects = [];
    this.biomeToggleLabel = undefined;

    const species = this.pageSpecies();
    const cardWidth = 300;
    const cardSpacing = 40;
    // Final page has one card, centred; all other pages are evenly spread.
    const totalWidth = (cardWidth * species.length) + (cardSpacing * (species.length - 1));
    const startX = (WIDTH - totalWidth) / 2 + cardWidth / 2;
    const cardY = CARD_Y;

    species.forEach((dino, index) => {
      const x = startX + (index * (cardWidth + cardSpacing));
      const card = this.createDinosaurCard(x, cardY, dino);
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

    // Pager below the cards: PREV (400,660), page label, NEXT (880,660).
    const pagerY = 660;
    const hit = { width: 100, height: 100 }; // >=44 CSS px at 844x390 FIT
    const prev = this.createNavButton(400, pagerY, 'PREV', 0x888888, () => this.changePage(-1), this.currentPage > 0, hit);
    prev.setName('pagePrev');
    prev.setSize(160, 52);
    const next = this.createNavButton(880, pagerY, 'NEXT', 0x888888, () => this.changePage(1), this.currentPage < this.pageCount - 1, hit);
    next.setName('pageNext');
    next.setSize(160, 52);
    this.pageText = this.add.text(WIDTH / 2, pagerY, `Page ${this.currentPage + 1}/${this.pageCount}`, {
      fontSize: '20px',
      color: '#cfdccf',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5);
    this.pageText.setName('pageLabel');
    this.pagerObjects.push(prev, next, this.pageText);

    // The biome toggle is created after every species card and pager so the
    // first non-Back/non-Start clickable on entry is always an enabled species.
    this.createBiomeToggle(WIDTH / 2, BIOME_Y);
  }

  /**
   * Move the shared keyboard/gamepad focus onto the named item. Returns false
   * when there is no navigation yet (e.g. a pick made before create() wires
   * it up) or the target is not currently activatable.
   */
  private focusNavItem(id: string): boolean {
    if (!this.navigation) return false;
    const index = this.navigationItems.findIndex((item) => item.id === id);
    if (index < 0 || this.navigationItems[index].enabled?.() === false) return false;
    this.navigation.focus(index);
    return true;
  }

  /**
   * Focus the first enabled card on a page, never a disabled/locked card.
   * When the whole page is locked, fall back to a live pager button by id:
   * index retention can otherwise leave the ring on disabled START (Enter
   * does nothing) or on BACK (Enter exits to the title). BACK is never used
   * as a fallback for a paging action.
   */
  private focusFirstEnabledCard(): void {
    const first = this.pageSpecies().find((dino) => this.isSelectable(dino));
    if (first && this.focusNavItem(`species-${first.id}`)) return;
    // Choose an enabled pager by id, never by retained index and never BACK.
    const pagerIds = this.currentPage < this.pageCount - 1
      ? ['species-next', 'species-prev']
      : ['species-prev', 'species-next'];
    for (const id of pagerIds) {
      if (this.focusNavItem(id)) return;
    }
  }

  /** A page change clears the selection, so canvas START must go dark too. */
  private resetStartButton(): void {
    const startButton = this.children.getByName('startButton') as Phaser.GameObjects.Container | null;
    if (!startButton) return;
    startButton.setData('enabled', false);
    startButton.setAlpha(0.5);
  }

  /** Non-wrapping page change: clears the stale selection but keeps the biome. */
  private changePage(delta: number): void {
    if (this.isFadingOut()) return;
    const target = this.currentPage + delta;
    if (target < 0 || target >= this.pageCount) return;
    this.currentPage = target;
    this.selectedDinosaur = null;
    this.resetStartButton();
    this.rebuildCards();
    this.installNavigation();
    // START is now disabled (no selection on the new page); an unattended
    // focus ring there would make Enter silently do nothing. Put it on the
    // first selectable card of the new page instead.
    this.focusFirstEnabledCard();
    refreshPortraitBinding();
  }

  /** Single centered 360x52 canvas toggle, built after the species cards. */
  private createBiomeToggle(x: number, y: number): void {
    const container = this.add.container(x, y).setName('biomeToggle');
    const bg = this.add.rectangle(0, 0, 360, 52, 0x1a2a28, 1);
    bg.setName('biomeToggle');
    bg.setStrokeStyle(2, 0x59d9ca);
    bg.setInteractive({ useHandCursor: true });
    const label = this.add.text(0, 0, `BIOME: ${biomeName(this.selectedBiome)} ↔`, {
      fontSize: '20px',
      color: biomeAccentColor(this.selectedBiome),
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
    label.setName('biomeToggleLabel');
    this.biomeToggleLabel = label;
    container.add([bg, label]);
    bg.on('pointerdown', () => this.toggleBiome());
    this.pagerObjects.push(container);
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
    const title = this.unlockBanner || 'SELECT YOUR DINOSAUR';
    const isBanner = Boolean(this.unlockBanner);
    const fontSize = isBanner ? BANNER_FONT_SIZE : TITLE_FONT_SIZE;
    const y = isBanner ? BANNER_Y : TITLE_Y;
    const shadow = this.add.text(width / 2 + 3, y + 3, title, {
      fontSize: `${fontSize}px`,
      color: '#1a1a1a',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
      wordWrap: { width: 1200 },
      align: 'center',
      lineSpacing: 2
    }).setOrigin(0.5, 0).setName('titleShadow');
    // Header occupies the top strip only; the biome toggle starts at y=92.
    const main = this.add.text(width / 2, y, title, {
      fontSize: `${fontSize}px`,
      color: isBanner ? '#ffd43b' : '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
      wordWrap: { width: 1200 },
      align: 'center',
      lineSpacing: 2
    }).setOrigin(0.5, 0).setName(isBanner ? 'unlockBanner' : 'titleMain');
    this.titleShadow = shadow;
    this.titleMain = main;
    if (!isBanner) main.setStroke('#2a5a3a', 2);

    // Decorative line sits in the clean gap below the header and above the toggle.
    const line = this.add.graphics();
    line.lineStyle(2, 0x4a9d5f, 0.5);
    line.lineBetween(width / 2 - 200, DIVIDER_Y, width / 2 + 200, DIVIDER_Y);
  }

  private createDinosaurCard(
    x: number,
    y: number,
    dinoData: DinoData
  ): Phaser.GameObjects.Container {
    const container = this.add.container(x, y);
    const cardWidth = 300;
    const cardHeight = 420;
    const selectable = this.isSelectable(dinoData);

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
    const iconBg = this.add.ellipse(0, -132, 88, 88, 0x2a3a2a, 1);
    const dinoGraphics = drawSpecies(this, dinoData.id, { size: 100, facing: 'right' });
    dinoGraphics.setPosition(0, -132);

    // Name with LOCKED/UNAVAILABLE prefix for inaccessible species.
    const prefix = !SUPPORTED_SPECIES.includes(dinoData.id as DinosaurType)
      ? 'UNAVAILABLE: '
      : (selectable ? '' : 'LOCKED: ');
    const name = this.add.text(0, -62, prefix + dinoData.name.toUpperCase(), {
      fontSize: prefix ? '16px' : '22px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
      align: 'center',
      wordWrap: { width: cardWidth - CARD_PADDING * 2 }
    }).setOrigin(0.5);

    // Role badge: show a human label (never a raw enum) and size the pill from
    // the rendered text so long roles cannot touch the border.
    const roleLabel = dinoData.role.replace(/_/g, ' ').toUpperCase();
    const role = this.add.text(0, -34, roleLabel, {
      fontSize: '12px',
      color: '#ffffff',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5);
    const roleWidth = Math.min(cardWidth - CARD_PADDING * 2, Math.max(100, role.width + 24));
    const roleBg = this.add.rectangle(0, -34, roleWidth, 22, this.getRoleColor(dinoData.role), 0.3);
    roleBg.setStrokeStyle(1, this.getRoleColor(dinoData.role));

    const innerWidth = cardWidth - CARD_PADDING * 2;
    // Locked cards replace the stat block with a wrapped truthful requirement.
    const detail = selectable
      ? this.createStatsDisplay([
          { label: 'HP', value: dinoData.baseStats.health, max: 150, color: 0x4a9d5f },
          { label: 'ATK', value: dinoData.baseStats.attack, max: 20, color: 0xd94a3d },
          { label: 'DEF', value: dinoData.baseStats.defense, max: 20, color: 0x4a8bd9 },
          { label: 'SPD', value: dinoData.baseStats.speed, max: 15, color: 0xffd43b },
          { label: 'STA', value: dinoData.baseStats.stamina, max: 100, color: 0x845ef7 }
        ], innerWidth, -6)
      : this.add.container(0, -6);

    const requirement = requirementText(dinoData);
    // One short author-year line documents the scientific reading behind the
    // kit. It is inspiration, not a source for the game's balance numbers.
    // Card-sized kit summaries keep the copy (and this line) inside the
    // four-line budget; full kit blurbs stay in SpeciesKits/combat UI.
    const inspiration = formatInspiration(getCitationsForSpecies(dinoData.id));
    const description = this.add.text(0, selectable ? 98 : 32,
      selectable ? kitCardInspirationCopy(dinoData.id, inspiration) : requirement, {
        fontSize: selectable ? '12px' : '14px',
        color: selectable ? '#d8e8db' : '#ffd43b',
        fontFamily: 'Courier New, monospace',
        wordWrap: { width: innerWidth },
        align: 'center',
        lineSpacing: 1
      })
      .setOrigin(0.5, 0)
      // Selection never resizes or moves the copy: at 16px it would leave the card.
      .setAlpha(1)
      .setName(`description:${dinoData.id}`);

    container.add([shadow, bg, accent, iconBg, dinoGraphics, name, roleBg, role, detail, description]);

    // Only selectable cards accept input. Locked cards have no input at all.
    if (!selectable) return container;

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
    const labelColumn = 42; // 'ATK' at 13px mono fits with padding
    const valueColumn = 42; // '150' at 13px mono fits with padding
    const barX = left + labelColumn;
    const barWidth = width - labelColumn - valueColumn;
    const barHeight = 8;
    const spacing = 19;

    stats.forEach((stat, index) => {
      const y = index * spacing;

      // Label
      const label = this.add.text(left, y, stat.label, {
        fontSize: '13px',
        color: '#d8e8db',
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
        fontSize: '13px',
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
    const normalized = role.toLowerCase().replace(/_/g, ' ');
    // Compound roles keep the colour of their dominant trait, e.g.
    // AQUATIC_HUNTER reads as hunter.
    return colors[normalized] || colors[normalized.split(' ').pop() ?? ''] || 0x4a9d5f;
  }

  private selectDinosaur(dinosaur: DinosaurType): void {
    // Once the run is starting the saved species and the scene-start payload
    // are fixed; a late tap must not change either during the fade.
    if (this.isFadingOut()) return;
    // The same eligibility check is used by click, portrait action and Start.
    const dino = ALL_SPECIES.find((candidate) => candidate.id === dinosaur);
    if (!dino || !this.isSelectable(dino)) return;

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

    // Start button is now live. Park the shared keyboard/gamepad focus on it
    // so the same confirm key that picked the species commits the run; a
    // player no longer has to walk past NEXT and the biome toggle, and a
    // premature Enter cannot silently change the biome.
    const startButton = this.children.getByName('startButton') as Phaser.GameObjects.Container;
    if (startButton) {
      startButton.setData('enabled', true);
      startButton.setAlpha(1);
    }
    this.focusNavItem('species-start');
    refreshPortraitBinding();
  }

  private createNavButton(
    x: number,
    y: number,
    text: string,
    color: number,
    callback: () => void,
    enabled: boolean = true,
    hitSize?: { width: number; height: number }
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
    let inputTarget: Phaser.GameObjects.Rectangle = bg;
    if (hitSize) {
      // Landscape FIT scaling shrinks the 160x52 visual below 44 CSS px; a
      // larger transparent hit target keeps the touch area reachable without
      // changing the visible button geometry.
      bg.disableInteractive();
      inputTarget = this.add.rectangle(0, 0, hitSize.width, hitSize.height, 0x000000, 0);
      container.add(inputTarget);
    }
    inputTarget.setInteractive({ useHandCursor: true });

    const isEnabled = () => container.getData('enabled') === true;

    inputTarget.on('pointerover', () => {
      if (!isEnabled()) return;
      bg.setFillStyle(color, 0.2);
      label.setColor('#ffffff');
    });
    inputTarget.on('pointerout', () => {
      bg.setFillStyle(0x1a1a1a, 1);
      label.setColor(`#${color.toString(16).padStart(6, '0')}`);
    });
    inputTarget.on('pointerdown', () => {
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
    if (this.isFadingOut()) return;
    if (!this.selectedDinosaur) return;
    const dino = ALL_SPECIES.find((candidate) => candidate.id === this.selectedDinosaur);
    if (!dino || !this.isSelectable(dino)) return;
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
