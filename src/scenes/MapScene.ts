import Phaser from 'phaser';
import { enableMenuNavigation, type MenuNavigation, type MenuNavItem } from '../input/menuNavigation';
import { SCENE_KEYS, GAME_CONFIG, hexToColorString } from '../utils/Constants';
import { DinosaurType } from '../types/Dinosaur.types';
import { NodeType } from '../types/Encounter.types';
import { GameStateManager } from '../managers/GameStateManager';
import { buildVictorySummary, isRunComplete } from '../utils/RunCompletion';
import { VictorySummary } from '../types/Victory.types';
import { getRunMaxStats } from '../utils/RunStats';
import { getTrait } from '../systems/TraitEffects';
import { drawMapNodeIcon } from '../art/MapIcons';
import {
  createMapBackdrop, updateBackdrop, type Backdrop
} from '../art/BiomeArt';
import { Sfx } from '../audio/Sfx';
import { createMuteButton } from '../input/muteButton';
import { fadeInScene, fadeToScene } from '../utils/transition';
import { generateMapLayout, getNodeData, SerializableMapNode } from '../utils/mapLayout';
import { refreshPortraitBinding, type PortraitSceneBinding } from '../ui/portraitShell';
import { portraitMapBinding } from '../utils/portraitMapBinding';
import { medicinalPlantsOutcome, nestOutcome, stormOutcome } from '../utils/mapEventOutcome';
import { biomeName, biomeAccentColor, normalizeBiome } from '../systems/Biomes';
import { canEnterNode, frontierColumn, isColumn, nodeColumn, retirePastColumns } from '../utils/mapProgress';

/** Long enough to read a one-line result such as "A sudden storm! Lose 2 HP." */
const OUTCOME_HOLD_MS = 3500;

// The right sidebar is three fixed bands inside y=16..704. Keeping the bands
// fixed (rather than growing with the trait list) is what stops a long run
// from pushing TRAITS off the bottom of the canvas.
const SIDEBAR_X = GAME_CONFIG.WIDTH - 200;
const SIDEBAR_W = 180;
const STATUS_TOP = 16;
const STATUS_H = 288;
const LEGEND_TOP = STATUS_TOP + STATUS_H + 12;
const LEGEND_H = 256;
const TRAITS_TOP = LEGEND_TOP + LEGEND_H + 12;
const TRAITS_H = GAME_CONFIG.HEIGHT - 16 - TRAITS_TOP;

interface MapNodeUI {
  id: string;
  type: NodeType;
  x: number;
  y: number;
  connections: string[];
  data: any;
  visual: Phaser.GameObjects.Container;
  visited: boolean;
  available: boolean;
}

export class MapScene extends Phaser.Scene {
  private selectedDinosaur!: DinosaurType;
  private currentDepth: number = 0;
  private currentColumn: number = 0;
  private nodes: MapNodeUI[][] = [];
  
  // State is now managed by GameStateManager, but we keep local copies for display
  private playerHealth: number = 100;
  private playerMaxHealth: number = 100;
  private playerStamina: number = 70;
  private playerMaxStamina: number = 70;
  private fossils: number = 0;
  private playerTraits: string[] = [];
  private redirectScene?: string;
  private connectionGraphics?: Phaser.GameObjects.Graphics;
  private reachableGraphics?: Phaser.GameObjects.Graphics;
  private edgePulse?: Phaser.Tweens.Tween;
  private availablePulse?: Phaser.Tweens.Tween;
  private backdrop?: Backdrop;
  private transitioning = false;
  /** What the last fossil/event node did, kept readable until the next move. */
  private lastOutcome = '';
  /** Guards the one-time shutdown hook so repeated create() calls (Phaser
   * reuses scene instances) never stack duplicate once-listeners. */
  private backdropShutdownHooked = false;
  private navigation?: MenuNavigation;

  constructor() {
    super({ key: SCENE_KEYS.MAP });
  }

  /** The live run is the single biome source, including after resume. */
  private liveBiomeName(): string {
    const run = GameStateManager.getInstance().getCurrentRun();
    return biomeName(normalizeBiome(run?.biome));
  }

  /**
   * Furthest column the live run has reached, read straight from the run so
   * every route (canvas, keyboard, portrait, HUD) shares one number while the
   * map animates ahead. It never decreases: the in-memory value is a floor.
   * Phaser reuses this scene instance, so a new run must reset that floor in
   * init() or its first column would be refused as "behind" the last run.
   */
  private liveFrontierColumn(): number {
    const run = GameStateManager.getInstance().getCurrentRun();
    const depthColumn = isColumn(run?.depth) ? run.depth - 1 : undefined;
    return frontierColumn([this.currentColumn, depthColumn, run?.currentNodeId]);
  }

  /** Portrait panel reads the live map state and routes through selectNode. */
  getPortraitBinding(): () => PortraitSceneBinding {
    return portraitMapBinding(
      () => ({
        sceneActive: this.scene.isActive() && !this.transitioning,
        depth: this.liveFrontierColumn() + 1,
        biome: this.liveBiomeName(),
        health: this.playerHealth,
        maxHealth: this.playerMaxHealth,
        stamina: this.playerStamina,
        maxStamina: this.playerMaxStamina,
        fossils: this.fossils,
        outcome: this.lastOutcome,
        nodes: this.nodes.flat().map((node) => ({
          id: node.id,
          type: node.type,
          available: node.available && !node.visited,
          // Same validated parser as the entry gate: a malformed id never
          // renders as "COLUMN NaN" and never passes as enterable.
          column: nodeColumn(node.id) ?? 0
        }))
      }),
      (id) => {
        const node = this.nodes.flat().find((candidate) => candidate.id === id);
        if (!node) return;
        // The panel's list is rebuilt from `available`, but a stale button a
        // caller kept across a refresh must still pass the shared gate.
        if (canEnterNode(node, node.id, this.liveFrontierColumn())) this.selectNode(node);
      },
      () => this.leaveMap(SCENE_KEYS.MENU),
      biomeAccentColor(normalizeBiome(GameStateManager.getInstance().getCurrentRun()?.biome))
    );
  }

  init(data: { dinosaur: DinosaurType }): void {
    // If passed from char select, we might use it, but prefer GameState
    const manager = GameStateManager.getInstance();
    const run = manager.getCurrentRun();
    // Phaser reuses this scene instance across runs, so the frontier floor is
    // re-derived from the run being entered. Carrying the previous run's
    // column forward would refuse the new run's first stop (0-0) as "behind".
    // `isColumn` is the same validated check the entry gate uses: a damaged
    // saved depth (NaN, Infinity, a float) is ignored rather than poisoning
    // the frontier for the whole run.
    const depthSource = isColumn(run?.depth) ? run.depth - 1 : undefined;
    this.currentColumn = frontierColumn([run?.currentNodeId, depthSource]);
    if (run) {
      this.selectedDinosaur = run.dinosaur;
      this.playerHealth = run.health;
      this.playerStamina = run.stamina;
      this.fossils = manager.getFossilBalance();
      this.playerTraits = run.traits;
      
      // Max vitals come from the single run-stat helper (base + traits + bonuses).
      const maxStats = getRunMaxStats(run);
      this.playerMaxHealth = maxStats.maxHp;
      this.playerMaxStamina = maxStats.maxStamina;
    } else if (data.dinosaur) {
      // Fallback if starting fresh (should have been created in CharSelect)
      this.selectedDinosaur = data.dinosaur;
    } else {
      // Error state, go back to menu
      this.redirectScene = SCENE_KEYS.MENU;
    }
  }

  create(): void {
    // Phaser reuses scene instances; dispose any backdrop left by a prior
    // visit before this one builds a new one. The shutdown hook is registered
    // once per lifecycle and re-arms on fire so the next visit is covered too.
    this.disposeBackdrop();
    if (!this.backdropShutdownHooked) {
      this.backdropShutdownHooked = true;
      this.events.once('shutdown', () => {
        this.disposeBackdrop();
        this.backdropShutdownHooked = false;
      });
    }

    if (this.redirectScene) {
      this.scene.start(this.redirectScene);
      return;
    }

    const { WIDTH, HEIGHT, COLORS } = GAME_CONFIG;

    // A scene restart reuses the input plugin; make sure a fade-out from the
    // previous visit cannot leave the map unclickable.
    this.transitioning = false;
    this.lastOutcome = '';
    this.input.enabled = true;

    fadeInScene(this, 300);

    const biome = normalizeBiome(GameStateManager.getInstance().getCurrentRun()?.biome);
    const seed = GameStateManager.getInstance().getCurrentRun()?.seed ?? 'offline';
    this.backdrop = createMapBackdrop(this, {
      width: WIDTH, height: HEIGHT, seed, biome,
      reducedMotion: GameStateManager.getInstance().getSettings().accessibility.reducedMotion === true
    });

    // A light scrim preserves the named background layer the layout spec
    // checks while keeping node/path contrast high over the new backdrop.
    this.add.rectangle(WIDTH / 2, HEIGHT / 2, WIDTH, HEIGHT, COLORS.BACKGROUND, 0.2)
      .setName('mapBackground')
      .setDepth(0);

    // The HUD mute control is built first so the header can be centred in the
    // free band between it and the sidebar using real rendered bounds. Its
    // glyph width changes with the SOUND: ON/OFF state, so a hard-coded centre
    // can overlap the pill for the longest biome name (PS-AUDIT-6).
    const muteButton = createMuteButton(this, 100, 40);

    // Header: the full live biome name replaces the old "PRIMORDIAL SWAMP"
    // copy. Only this header's foreground changes with the chosen biome.
    const header = this.add.text(0, 40, `EXPEDITION · ${this.liveBiomeName()}`, {
      fontSize: '32px',
      color: biomeAccentColor(biome),
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5).setName('mapHeaderText');

    // Centre over the map area (after the mute pill, before the right
    // sidebar), never over the whole canvas. Measure both edges so the widest
    // biome name and the muted SOUND: OFF glyph still leave a clear gap.
    const headerHalf = () => header.width / 2;
    // Keep the header inside the map band: past the mute pill, short of the
    // sidebar (and of x=900, the composition bound asserted by visual proof).
    const minLeft = muteButton.getBounds().right + 16;
    const maxRight = Math.min(SIDEBAR_X, 900) - 16;
    const band = maxRight - minLeft;
    // The longest name ("Volcanic Highlands") does not fit at 32px once the
    // SOUND: OFF pill is measured. Shrink only that header, in one step, so
    // it clears the pill in both mute states.
    if (header.width > band && header.style.fontSize === '32px') {
      header.setFontSize(28);
    }
    header.x = Phaser.Math.Clamp(
      (minLeft + maxRight) / 2,
      minLeft + headerHalf(),
      maxRight - headerHalf()
    );
    
    // Stats panel
    this.createStatsPanel();
    this.createTraitsPanel();
    
    // Load or Generate map
    const run = GameStateManager.getInstance().getCurrentRun();
    if (run && run.mapNodes && run.mapNodes.length > 0) {
      this.loadMap(run.mapNodes);
    } else {
      this.generateMap();
    }
    // The HUD is built before the map is loaded, so refresh it with the
    // restored column/HP/stamina/fossils (otherwise a resumed run shows depth 1).
    this.updateStatsPanel();
    refreshPortraitBinding();

    // Boss defeated with no playable node left: finish the run instead of idling.
    if (isRunComplete(this.nodes)) {
      this.goToVictory();
      return;
    }

    // Back button
    this.createBackButton();
    this.createHelpButton();

    // The shared mute control is created above, before the header, so the
    // header can be positioned against its measured bounds.

    // Keyboard/gamepad parity for the map: arrows walk reachable nodes and
    // Enter/Space/A selects the focused one, so a whole run can be driven
    // without a pointer. enabled() is dynamic, so newly unlocked columns join
    // the same list without rebuilding it.
    const allNodes = this.nodes.flat();
    const items: MenuNavItem[] = allNodes.map((node) => ({
      id: `map-node-${node.id}`,
      x: node.x,
      y: node.y,
      width: 56,
      height: 56,
      // Scene activity is guarded by the shared navigation helper; checking it
      // here would disable every node during create() (the scene is not active
      // yet) and move the initial focus to BACK. Availability is read live so
      // a stop closed after create() cannot be activated by a stale index.
      enabled: () => canEnterNode(node, node.id, this.liveFrontierColumn()),
      activate: () => { if (this.scene.isActive()) this.selectNode(node); }
    }));
    items.push({
      id: 'map-back',
      x: 130,
      y: GAME_CONFIG.HEIGHT - 40,
      width: 200,
      height: 44,
      activate: () => this.leaveMap(SCENE_KEYS.MENU)
    });
    this.navigation?.destroy();
    this.navigation = undefined;
    this.navigation = enableMenuNavigation(this, {
      items,
      initialIndex: Math.max(0, items.findIndex((item) => item.enabled?.() !== false)),
      // No explicit resolver: the helper moves the ring to the nearest still
      // available sibling (searching forward then backward from where focus
      // was), so activating a node never teleports focus back to item 0.
      hint: { x: GAME_CONFIG.WIDTH - 24, y: GAME_CONFIG.HEIGHT - 24 }
    });

    // First-run field guide: the map is paused until the player dismisses it.
    this.maybeShowHowTo();
  }

  update(time: number, delta: number): void {
    if (this.backdrop && this.scene.isActive()) updateBackdrop(this.backdrop, time, delta);
  }

  /** Destroys the backdrop once; safe to call more than once. */
  private disposeBackdrop(): void {
    const backdrop = this.backdrop;
    this.backdrop = undefined;
    backdrop?.destroy();
  }

  private createHelpButton(): void {
    const button = this.add.text(GAME_CONFIG.WIDTH - 40, 40, '?', {
      fontSize: '24px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
      backgroundColor: '#2a2a2a',
      padding: { x: 10, y: 5 }
    }).setOrigin(0.5).setName('howtoButton').setInteractive({ useHandCursor: true });

    button.on('pointerover', () => {
      button.setColor('#ffffff');
      button.setBackgroundColor('#4a9d5f');
    });
    button.on('pointerout', () => {
      button.setColor('#4a9d5f');
      button.setBackgroundColor('#2a2a2a');
    });
    button.on('pointerdown', () => this.openHowTo());
  }

  private openHowTo(): void {
    this.scene.launch(SCENE_KEYS.HOWTO, { returnScene: SCENE_KEYS.MAP });
    this.scene.pause();
  }

  private maybeShowHowTo(): void {
    if (GameStateManager.getInstance().hasSeenHowTo()) return;
    this.openHowTo();
  }

  private goToVictory(): void {
    const manager = GameStateManager.getInstance();
    const run = manager.getCurrentRun();
    const summary: VictorySummary = run
      ? buildVictorySummary(run)
      : {
          dinosaur: this.selectedDinosaur,
          depth: 5,
          combatsWon: 0,
          fossilsCollected: this.fossils,
          runDurationMs: 0,
        };
    manager.endRun(true);
    this.leaveMap(SCENE_KEYS.VICTORY, summary);
  }

  private createSidebarPanel(id: string, top: number, height: number): void {
    this.add.rectangle(SIDEBAR_X + 3, top + height / 2 + 3, SIDEBAR_W, height, 0x000000, 0.3)
      .setData('panelExempt', true);
    this.add.rectangle(SIDEBAR_X, top + height / 2, SIDEBAR_W, height, 0x1a1a1a, 1)
      .setStrokeStyle(2, 0x4a9d5f)
      .setName(`panel:${id}`);
  }

  private createStatsPanel(): void {
    const x = SIDEBAR_X;
    this.createSidebarPanel('statusPanel', STATUS_TOP, STATUS_H);

    // STATUS header
    const headerBg = this.add.rectangle(x, STATUS_TOP + 24, 168, 26, 0x4a9d5f, 0.2);
    headerBg.setStrokeStyle(1, 0x4a9d5f, 0.5).setData('panel', 'statusPanel');
    this.add.text(x, STATUS_TOP + 24, 'STATUS', {
      fontSize: '16px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5).setName('statusHeaderText').setData('panel', 'statusPanel');

    // Dinosaur name
    const dinoName = this.selectedDinosaur.charAt(0).toUpperCase() +
                      this.selectedDinosaur.slice(1);
    this.add.text(x, STATUS_TOP + 58, dinoName, {
      fontSize: '15px',
      color: '#ffffff',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5).setName('dinoNameText').setData('panel', 'statusPanel');

    this.createMiniHealthBar(x, STATUS_TOP + 94, this.playerHealth, this.playerMaxHealth, 'HP', 'statusPanel');
    this.createMiniStaminaBar(x, STATUS_TOP + 138, this.playerStamina, this.playerMaxStamina, 'STA', 'statusPanel');

    // Depth progress with visual indicator
    const depthY = STATUS_TOP + 180;
    this.add.text(x - 70, depthY, 'PROGRESS', {
      fontSize: '11px',
      color: hexToColorString(GAME_CONFIG.COLORS.TEXT_MUTED),
      fontFamily: 'Courier New, monospace'
    }).setName('depthTitleText').setData('panel', 'statusPanel');

    const depthBarWidth = 140;
    const depthProgress = (this.liveFrontierColumn() + 1) / 5;
    this.add.rectangle(x, depthY + 20, depthBarWidth, 8, 0x2a2a2a)
      .setStrokeStyle(1, 0x4a9d5f)
      .setData('panel', 'statusPanel');
    this.add.rectangle(
      x - depthBarWidth / 2 + (depthProgress * depthBarWidth) / 2,
      depthY + 20,
      depthProgress * depthBarWidth,
      6,
      0x4a9d5f
    ).setName('depthFill').setData('panel', 'statusPanel');

    this.add.text(x, depthY + 35, `Depth ${this.liveFrontierColumn() + 1}/5`, {
      fontSize: '13px',
      color: '#ffffff',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5).setName('depthText').setData('panel', 'statusPanel');

    // Spendable fossil balance (collected minus fossils spent at rest sites)
    const fossilBg = this.add.rectangle(x, depthY + 62, 100, 22, 0xffd43b, 0.1);
    fossilBg.setStrokeStyle(1, 0xffd43b, 0.3).setData('panel', 'statusPanel');
    this.add.text(x, depthY + 62, `${this.fossils} Fossils`, {
      fontSize: '13px',
      color: '#ffd43b',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5).setName('fossilText').setData('panel', 'statusPanel');
    
    // Map legend in its own bounded panel
    this.createSidebarPanel('legendPanel', LEGEND_TOP, LEGEND_H);
    const legendHeaderBg = this.add.rectangle(x, LEGEND_TOP + 22, 168, 22, 0x4a9d5f, 0.1);
    legendHeaderBg.setStrokeStyle(1, 0x4a9d5f, 0.3).setData('panel', 'legendPanel');
    this.add.text(x, LEGEND_TOP + 22, 'MAP LEGEND', {
      fontSize: '13px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5).setName('legendHeaderText').setData('panel', 'legendPanel');

    const legendItems: { type: NodeType; label: string; color: number }[] = [
      { type: NodeType.COMBAT, label: 'Combat', color: 0x4a9d5f },
      { type: NodeType.RESOURCE, label: 'Fossil', color: 0x5f9d4a },
      { type: NodeType.EVENT, label: 'Event', color: 0x9d7a4a },
      { type: NodeType.ELITE, label: 'Elite', color: 0x9d4a4a },
      { type: NodeType.REST, label: 'Rest', color: 0x4a7a9d },
      { type: NodeType.BOSS, label: 'Boss', color: 0x9d4a9d }
    ];

    legendItems.forEach((item, index) => {
      const itemY = LEGEND_TOP + 50 + index * 26;
      const icon = this.add.graphics().setData('panel', 'legendPanel');
      drawMapNodeIcon(icon, item.type, item.color, 0.55);
      icon.setPosition(x - 60, itemY);
      const labelText = this.add.text(x - 43, itemY, item.label, {
        fontSize: '12px',
        color: `#${item.color.toString(16).padStart(6, '0')}`,
        fontFamily: 'Courier New, monospace'
      }).setOrigin(0, 0.5).setData('panel', 'legendPanel');
      if (item.type === NodeType.BOSS) labelText.setName('legendBossText');
    });

    this.add.text(x, LEGEND_TOP + 224, 'Click a lit node\nto continue', {
      fontSize: '11px',
      color: '#a8bdae',
      fontFamily: 'Courier New, monospace',
      align: 'center'
    }).setOrigin(0.5).setName('mapHintText').setData('panel', 'legendPanel');
  }

  /** Compact, names-only list of the traits the run owns, clipped to its panel. */
  private createTraitsPanel(): void {
    const x = SIDEBAR_X;
    this.createSidebarPanel('traitsPanel', TRAITS_TOP, TRAITS_H);
    this.add.text(x, TRAITS_TOP + 16, `TRAITS (${this.playerTraits.length})`, {
      fontSize: '13px',
      color: '#ffd43b',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5).setName('traitsHeaderText').setData('panel', 'traitsPanel');

    const owned = this.playerTraits.map((id) => getTrait(id)?.name ?? id);
    const maxLines = 4;
    const maxChars = 21;
    const lines = owned.slice(0, maxLines).map((name) =>
      name.length > maxChars ? `${name.slice(0, maxChars - 3)}...` : name
    );
    if (owned.length > maxLines) {
      lines.push(`+${owned.length - maxLines} more`);
    }
    this.add.text(x - 78, TRAITS_TOP + 34, lines.length ? lines.join('\n') : 'None yet', {
      fontSize: '11px',
      color: owned.length ? '#ffffff' : '#9fb0a2',
      fontFamily: 'Courier New, monospace',
      lineSpacing: 2,
      wordWrap: { width: 156 }
    }).setName('traitsHudText').setData('panel', 'traitsPanel');
  }

  private createMiniHealthBar(
    x: number, y: number, current: number, max: number, label: string, panelId: string
  ): void {
    const barWidth = 140;
    const barHeight = 16;
    const percentage = current / max;

    this.add.text(x - 70, y - 10, label, {
      fontSize: '12px',
      color: '#888888',
      fontFamily: 'Courier New, monospace'
    }).setData('panel', panelId);

    this.add.rectangle(x, y + 8, barWidth, barHeight, 0x2a2a2a)
      .setStrokeStyle(1, 0x4a9d5f)
      .setData('panel', panelId);

    let fillColor = 0x4a9d5f;
    if (percentage < 0.3) fillColor = 0xd94a3d;
    else if (percentage < 0.6) fillColor = 0xe8a735;

    this.add.rectangle(
      x - barWidth / 2 + (percentage * barWidth) / 2,
      y + 8,
      percentage * barWidth,
      barHeight - 2,
      fillColor
    ).setName('hpFill').setData('panel', panelId);

    this.add.text(x, y + 8, `${current}/${max}`, {
      fontSize: '11px',
      color: '#ffffff',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5).setName('hpText').setData('panel', panelId);
  }

  private createMiniStaminaBar(
    x: number, y: number, current: number, max: number, label: string, panelId: string
  ): void {
    const barWidth = 140;
    const barHeight = 14;
    const percentage = current / max;

    this.add.text(x - 70, y - 10, label, {
      fontSize: '12px',
      color: '#888888',
      fontFamily: 'Courier New, monospace'
    }).setData('panel', panelId);

    this.add.rectangle(x, y + 7, barWidth, barHeight, 0x2a2a2a)
      .setStrokeStyle(1, 0x4a8bd9)
      .setData('panel', panelId);

    this.add.rectangle(
      x - barWidth / 2 + (percentage * barWidth) / 2,
      y + 7,
      percentage * barWidth,
      barHeight - 2,
      0x4a8bd9
    ).setName('staFill').setData('panel', panelId);

    this.add.text(x, y + 7, `${current}/${max}`, {
      fontSize: '10px',
      color: '#ffffff',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5).setName('staText').setData('panel', panelId);
  }

  private getDinosaurEmoji(id: string): string {
    const emojiMap: Record<string, string> = {
      deinonychus: '🦖',
      ankylosaurus: '🦕',
      pteranodon: '🦅',
      tyrannosaurus: '👑🦖'
    };
    return emojiMap[id] || '🦴';
  }

  private generateMap(): void {
    const run = GameStateManager.getInstance().getCurrentRun();
    const seed = run?.seed ? `${run.seed}:map` : `MAP-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    const layout = generateMapLayout(seed);
    const COLUMNS = layout.length;

    // A fresh map for a fresh run starts at its first column. The scene
    // instance is reused between runs, so any frontier from a previous run is
    // dropped here: only the first column's stops are lit, and nothing behind
    // them exists to refuse.
    this.currentColumn = 0;

    // Generate node visuals from the deterministic layout.
    this.nodes = layout.map((column) =>
      column.map((layoutNode) => {
        const node: MapNodeUI = {
          ...layoutNode,
          data: getNodeData(layoutNode.type),
          visual: this.add.container(0, 0)
        };
        this.createNodeVisual(node);
        return node;
      })
    );

    // Draw all connection lines
    this.drawConnections();

    // Save the generated map to GameStateManager
    const serializableNodes: SerializableMapNode[][] = this.nodes.map(col =>
      col.map(({ visual: _visual, ...serializableNode }) => serializableNode)
    );
    GameStateManager.getInstance().setMapNodes(serializableNodes);

    console.log('🗺 Map generated with', COLUMNS, 'columns');
  }
  private createNodeVisual(node: MapNodeUI): void {
    const container = node.visual;
    container.setPosition(node.x, node.y).setDepth(2);

    const circle = this.add.circle(0, 0, 31, 0x1d2620, 1);
    circle.setStrokeStyle(4, this.getNodeColor(node.type));

    const icon = drawMapNodeIcon(
      this.add.graphics(), node.type, this.getNodeColor(node.type), 1.3
    );

    container.add([circle, icon]);
    container.setName(node.id);

    // Bright halo for destinations the player can actually enter. Its alpha
    // is static when reducedMotion is on.
    if (node.available && !node.visited) this.addAvailableRing(container, node);

    if (node.available) {
      circle.setInteractive({ useHandCursor: true });

      circle.on('pointerover', () => {
        circle.setFillStyle(0x30412f);
        circle.setScale(1.1);
        this.showNodeTooltip(node);
      });

      circle.on('pointerout', () => {
        circle.setFillStyle(0x1d2620);
        circle.setScale(1.0);
        this.hideNodeTooltip();
      });

      circle.on('pointerdown', () => {
        this.selectNode(node);
      });
    } else if (!node.visited) {
      // Future nodes stay legible: 0.82 rather than the old near-invisible 0.5.
      container.setAlpha(0.82);
    }
  }

  /** A wide luminous ring drawn under the node marker; pulses when allowed. */
  private addAvailableRing(container: Phaser.GameObjects.Container, node: MapNodeUI): void {
    if (container.getByName(`ring:${node.id}`)) return;
    const ring = this.add.circle(0, 0, 41);
    ring.setStrokeStyle(3, 0xd8ffe4, 0.95).setName(`ring:${node.id}`);
    // The ring has no fill, so it can be added last without covering the
    // marker; keeping the circle at index 0 preserves the selectNode helpers.
    container.add(ring);
    if (!this.availablePulse) {
      const reducedMotion =
        GameStateManager.getInstance().getSettings().accessibility.reducedMotion === true;
      if (!reducedMotion) {
        ring.setAlpha(0.55);
        this.availablePulse = this.tweens.add({
          targets: ring,
          alpha: 1,
          duration: 720,
          yoyo: true,
          repeat: -1,
          ease: 'Sine.easeInOut'
        });
      }
    }
  }

  private getNodeColor(type: NodeType): number {
    switch (type) {
      case NodeType.COMBAT: return 0x4a9d5f;
      case NodeType.RESOURCE: return 0x5f9d4a;
      case NodeType.EVENT: return 0x9d7a4a;
      case NodeType.ELITE: return 0x9d4a4a;
      case NodeType.REST: return 0x4a7a9d;
      case NodeType.BOSS: return 0x9d4a9d;
      default: return 0x666666;
    }
  }
  
  private findNode(id: string): MapNodeUI | undefined {
    const [col, row] = id.split('-').map(Number);
    return this.nodes[col]?.[row];
  }

  /**
   * Redraw the web above the background but below the nodes. Edges are split
   * into a base layer (visited / future) and a lit layer (reachable from the
   * current node) so the latter can pulse when motion is allowed.
   */
  private drawConnections(): void {
    this.edgePulse?.remove();
    this.connectionGraphics?.destroy();
    this.reachableGraphics?.destroy();

    const base = this.add.graphics().setName('connectionGraphics').setDepth(1);
    const lit = this.add.graphics().setName('reachableEdges').setDepth(1);

    const currentNodeId = GameStateManager.getInstance().getCurrentRun()?.currentNodeId;
    const currentNode = currentNodeId ? this.findNode(currentNodeId) : undefined;
    const reachable = new Set<string>();
    if (currentNode) {
      currentNode.connections.forEach((id) => reachable.add(id));
    } else {
      this.nodes[0]?.forEach((node) => {
        if (node.available) node.connections.forEach((id) => reachable.add(id));
      });
    }

    // An edge lights up only when its target is a stop the player can really
    // enter right now (same gate as selectNode). A route into a retired stop,
    // or into a future stop that is merely unvisited, stays on the base layer
    // so the drawing never promises a move the game will refuse.
    const frontier = this.liveFrontierColumn();
    const enterable = (node: MapNodeUI) => canEnterNode(node, node.id, frontier);

    for (const column of this.nodes) {
      for (const node of column) {
        for (const connectionId of node.connections) {
          const target = this.findNode(connectionId);
          if (!target) continue;

          if (node.visited && target.visited) {
            base.lineStyle(3, 0x7fe0a0, 0.95);
            base.lineBetween(node.x, node.y, target.x, target.y);
          } else if (
            (node.id === currentNodeId || (!currentNode && node.available)) &&
            reachable.has(target.id) &&
            enterable(target)
          ) {
            lit.lineStyle(4, 0xb6ffca, 1);
            lit.lineBetween(node.x, node.y, target.x, target.y);
          } else {
            base.lineStyle(2, 0x6f9c7a, 0.55);
            base.lineBetween(node.x, node.y, target.x, target.y);
          }
        }
      }
    }

    this.connectionGraphics = base;
    this.reachableGraphics = lit;

    const reducedMotion =
      GameStateManager.getInstance().getSettings().accessibility.reducedMotion;
    if (reducedMotion || lit.commandBuffer.length === 0) return;

    lit.setAlpha(0.55);
    this.edgePulse = this.tweens.add({
      targets: lit,
      alpha: 1,
      duration: 750,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut'
    });
  }

  private showNodeTooltip(node: MapNodeUI): void {
    // Remove existing tooltip
    this.hideNodeTooltip();
    
    const tooltipInfo = this.getNodeTooltipInfo(node.type);
    const tooltip = this.add.container(node.x, node.y - 70);
    tooltip.setName('tooltip');
    tooltip.setDepth(50);
    
    // Calculate tooltip size
    const padding = 12;
    const width = 200;
    const hasWarning = !!tooltipInfo.warning;
    const height = hasWarning ? 90 : 70;
    
    // Background
    const bg = this.add.rectangle(0, 0, width, height, 0x1a1a1a, 0.95);
    bg.setStrokeStyle(2, this.getNodeColor(node.type));
    
    // Title
    const title = this.add.text(0, -height/2 + padding + 8, tooltipInfo.title, {
      fontSize: '16px',
      color: '#' + this.getNodeColor(node.type).toString(16).padStart(6, '0'),
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
    
    // Description
    const desc = this.add.text(0, 5, tooltipInfo.description, {
      fontSize: '12px',
      color: '#cccccc',
      fontFamily: 'Courier New, monospace',
      wordWrap: { width: width - padding * 2 },
      align: 'center'
    }).setOrigin(0.5);
    
    tooltip.add([bg, title, desc]);
    
    // Warning for elite/boss nodes
    if (tooltipInfo.warning) {
      const warning = this.add.text(0, height/2 - padding - 8, `⚠ ${tooltipInfo.warning}`, {
        fontSize: '11px',
        color: '#e8a735',
        fontFamily: 'Courier New, monospace'
      }).setOrigin(0.5);
      tooltip.add(warning);
    }
    
    // Constrain tooltip to screen
    if (tooltip.x - width/2 < 10) tooltip.x = width/2 + 10;
    if (tooltip.x + width/2 > GAME_CONFIG.WIDTH - 10) tooltip.x = GAME_CONFIG.WIDTH - width/2 - 10;
    if (tooltip.y - height/2 < 10) tooltip.y = node.y + 70; // Show below instead
    
    // Fade in
    tooltip.setAlpha(0);
    this.tweens.add({
      targets: tooltip,
      alpha: 1,
      duration: 100,
      ease: 'Power2'
    });
  }
  
  private getNodeTooltipInfo(type: NodeType): { title: string; description: string; warning?: string } {
    switch (type) {
      case NodeType.COMBAT:
        return {
          title: 'Combat Encounter',
          description: 'Face a dinosaur in battle to earn fossils.'
        };
      case NodeType.RESOURCE:
        return {
          title: 'Resource Site',
          description: 'Gather fossil fragments and supplies.'
        };
      case NodeType.EVENT:
        return {
          title: 'Random Event',
          description: 'Unpredictable outcomes await...'
        };
      case NodeType.ELITE:
        return {
          title: 'Elite Enemy',
          description: 'A powerful foe with greater rewards.',
          warning: 'Dangerous!'
        };
      case NodeType.REST:
        return {
          title: 'Rest Site',
          description: 'Recover HP and restore stamina.'
        };
      case NodeType.BOSS:
        return {
          title: 'Boss Encounter',
          description: 'Defeat the boss to finish this expedition.',
          warning: 'Point of no return'
        };
      default:
        return {
          title: 'Unknown',
          description: 'Mysterious location.'
        };
    }
  }
  
  private hideNodeTooltip(): void {
    const tooltip = this.children.getByName('tooltip');
    if (tooltip) {
      tooltip.destroy();
    }
  }
  
  private getNodeName(type: NodeType): string {
    switch (type) {
      case NodeType.COMBAT: return 'Combat';
      case NodeType.RESOURCE: return 'Resource';
      case NodeType.EVENT: return 'Event';
      case NodeType.ELITE: return 'Elite Enemy';
      case NodeType.REST: return 'Rest Site';
      case NodeType.BOSS: return 'Boss Fight';
      default: return 'Unknown';
    }
  }
  
  /** Lock map input before a fade so a second click cannot run node side effects. */
  private leaveMap(key: string, data?: object): void {
    if (this.transitioning) return;
    this.transitioning = true;
    this.input.enabled = false;
    fadeToScene(this, key, data);
  }

  private selectNode(node: MapNodeUI): void {
    if (this.transitioning) return;
    // Every entry path (mouse, touch, keyboard, portrait panel) reaches this
    // method; a stale route from an earlier column must never move the run.
    // The frontier is read live, so a stop passed while the map was open is
    // refused even if its own handler has not been rebuilt yet.
    if (!canEnterNode(node, node.id, this.liveFrontierColumn())) return;
    console.log('🎯 Selected node:', node.id, node.type);
    Sfx.getInstance().play('nodeSelect');

    // Persist the player's vitals before any scene change or reload.
    GameStateManager.getInstance().updatePlayerStats(this.playerHealth, this.playerStamina);

    // Combat, elite, boss and rest nodes stay UNVISITED until the encounter is
    // actually committed (fight won / rest choice made). The old order marked
    // a node visited, unlocked the next column and saved the map BEFORE the
    // scene change, so reloading mid-fight skipped the encounter entirely —
    // and on the boss node CONTINUE RUN handed out a free victory. Leaving
    // these nodes available means a reload sends the player back to the
    // encounter, and the save written here keeps that one stop lit.
    const isDeferred =
      node.type === NodeType.COMBAT ||
      node.type === NodeType.ELITE ||
      node.type === NodeType.BOSS ||
      node.type === NodeType.REST;
    const takenColumn = nodeColumn(node.id);
    // Close the unchosen stops in this column and every earlier column for
    // mouse, touch, keyboard and portrait routes: all four read the shared
    // `available` flag, and only the taken stop stays lit.
    const retired: MapNodeUI[] = [];
    if (takenColumn !== undefined && retirePastColumns(this.nodes, takenColumn, node.id)) {
      for (let col = 0; col <= takenColumn && col < this.nodes.length; col++) {
        for (const stop of this.nodes[col] ?? []) {
          if (!stop.available && !stop.visited) retired.push(stop);
        }
      }
    }
    if (!isDeferred) {
      // Mark as visited
      node.visited = true;
      node.available = false;

      // Make next column available
      if (takenColumn !== undefined && takenColumn + 1 < this.nodes.length) {
        // Only make connected nodes available
        for (const connectionId of node.connections) {
          const nextNode = this.findNode(connectionId);
          if (!nextNode || nextNode.available || nextNode.visited) continue;
          nextNode.available = true;
          this.lightStop(nextNode);
        }
      }

      // The taken stop itself is dark: drop its ring and input before saving.
      this.forgetStop(node);

      // Visit, depth, successor unlock and save happen as ONE mutation: an
      // interrupted save between "column closed" and "successor lit" left a
      // non-victory run with no playable route at all.
      GameStateManager.getInstance().completeNode(node.id);
    } else {
      // Keep the uncommitted stop lit in the save so a reload mid-fight or
      // mid-rest returns to it; every other stop behind us is already dark.
      this.saveMapState();
    }

    // The frontier floor is now the run's own depth: it never moves backwards.
    this.currentColumn = this.liveFrontierColumn();
    // Only the unchosen stops that were passed are darkened, so a stop that is
    // merely ahead of the run keeps its future-node look.
    this.syncStopVisuals(retired);
    // Redraw edges (only into still-enterable stops light up) and refresh the
    // portrait list from the new state.
    this.drawConnections();
    this.updateStatsPanel();
    refreshPortraitBinding();

    // Handle node type
    this.handleNodeEncounter(node);
  }

  /**
   * Drive the live visuals of retired stops to match `available`: a passed
   * stop dims to 0.6 and refuses pointer input. Stops that are only ahead of
   * the run are never touched here, so their future-node alpha (0.82) stays.
   */
  private syncStopVisuals(retired: MapNodeUI[]): void {
    for (const node of retired) {
      this.forgetStop(node);
      node.visual.setAlpha(0.6);
    }
  }

  /** Drop the glow ring and pointer input of a stop that can no longer be entered. */
  private forgetStop(node: MapNodeUI): void {
    const ring = node.visual.getByName(`ring:${node.id}`);
    ring?.destroy();
    const circle = node.visual.getAt(0) as Phaser.GameObjects.Arc | undefined;
    circle?.disableInteractive();
  }

  private lightStop(node: MapNodeUI): void {
    node.visual.setAlpha(1);
    this.addAvailableRing(node.visual, node);
    const circle = node.visual.getAt(0) as Phaser.GameObjects.Arc;
    circle.setInteractive({ useHandCursor: true });
    circle.on('pointerover', () => {
      circle.setFillStyle(0x3a3a3a);
      circle.setScale(1.1);
      this.showNodeTooltip(node);
    });
    circle.on('pointerout', () => {
      circle.setFillStyle(0x2a2a2a);
      circle.setScale(1.0);
      this.hideNodeTooltip();
    });
    circle.on('pointerdown', () => {
      this.selectNode(node);
    });
  }

  private saveMapState(): void {
    // Serialize and save current node states
    const serializableNodes = this.nodes.map(col => 
      col.map(node => {
        const { visual, ...serializableNode } = node;
        return serializableNode;
      })
    );
    GameStateManager.getInstance().setMapNodes(serializableNodes);
  }
  
  private handleNodeEncounter(node: MapNodeUI): void {
    switch (node.type) {
      case NodeType.COMBAT:
      case NodeType.ELITE:
      case NodeType.BOSS:
        this.leaveMap(SCENE_KEYS.COMBAT, {
          dinosaur: this.selectedDinosaur,
          enemy: node.data.enemy,
          nodeType: node.type,
          nodeId: node.id,
          traits: this.playerTraits
        });
        break;
        
      case NodeType.RESOURCE:
        this.handleResourceNode(node);
        break;
        
      case NodeType.EVENT:
        this.handleEventNode(node);
        break;
        
      case NodeType.REST:
        this.handleRestNode(node);
        break;
    }
  }
  
  private handleResourceNode(node: MapNodeUI): void {
    // Grant resources
    const fossilsGained = 5 + Math.floor(Math.random() * 5);
    this.fossils += fossilsGained;
    
    // Update GameStateManager
    GameStateManager.getInstance().updateResources(fossilsGained);
    
    this.showMessage(`Found ${fossilsGained} fossil fragments!`, '#5f9d4a');
    this.updateStatsPanel();
    // The panel was last drawn before the fossils were added.
    refreshPortraitBinding();
  }
  
  private handleEventNode(node: MapNodeUI): void {
    // Random event (simplified for now). Each effect resolves its own clamped
    // result so the announcement always matches the HP/fossils actually shown.
    const events = [
      {
        run: () => {
          const outcome = nestOutcome(this.fossils);
          this.fossils = outcome.fossils;
          GameStateManager.getInstance().updateResources(10);
          return outcome.text;
        }
      },
      {
        run: () => {
          const { health, text } = stormOutcome(this.playerHealth);
          this.playerHealth = health;
          GameStateManager.getInstance().updatePlayerStats(this.playerHealth, this.playerStamina);
          return text;
        }
      },
      {
        run: () => {
          const { health, text } = medicinalPlantsOutcome(this.playerHealth, this.playerMaxHealth);
          this.playerHealth = health;
          GameStateManager.getInstance().updatePlayerStats(this.playerHealth, this.playerStamina);
          return text;
        }
      }
    ];

    const event = events[Math.floor(Math.random() * events.length)];
    this.showMessage(event.run(), '#9d7a4a');
    this.updateStatsPanel();
    refreshPortraitBinding();
  }
  
  private handleRestNode(node: MapNodeUI): void {
    // The choice happens in RestScene; committing the node here would skip it
    // on reload. RestScene calls completeRestNode only after one choice.
    GameStateManager.getInstance().setPendingRestNode(node.id);
    this.leaveMap(SCENE_KEYS.REST, { dinosaur: this.selectedDinosaur, nodeId: node.id });
  }
  
  /**
   * Say what a node did. The banner used to start fading at once, so a storm
   * that cost HP was unreadable within a second and never reached the portrait
   * panel at all. It now holds before fading, and the panel keeps the line.
   */
  private showMessage(text: string, color: string): void {
    this.lastOutcome = text;
    this.children.getByName('mapOutcome')?.destroy();
    const message = this.add.text(GAME_CONFIG.WIDTH / 2, 100, text, {
      fontSize: '26px',
      color: color,
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
      backgroundColor: '#1a1a1a',
      padding: { x: 20, y: 10 }
    }).setOrigin(0.5).setDepth(50).setName('mapOutcome');

    this.tweens.add({
      targets: message,
      alpha: 0,
      delay: OUTCOME_HOLD_MS,
      duration: 600,
      onComplete: () => message.destroy()
    });
  }
  
  private updateStatsPanel(): void {
    // Keep HUD and clamps on the run's current maxima, not stale base stats.
    const manager = GameStateManager.getInstance();
    const run = manager.getCurrentRun();
    if (run) {
      const maxStats = getRunMaxStats(run);
      this.playerMaxHealth = maxStats.maxHp;
      this.playerMaxStamina = maxStats.maxStamina;
      this.fossils = manager.getFossilBalance();
    }
    const x = GAME_CONFIG.WIDTH - 200;
    const barWidth = 140;
    
    // Update HP bar
    const hpFill = this.children.getByName('hpFill') as Phaser.GameObjects.Rectangle;
    const hpText = this.children.getByName('hpText') as Phaser.GameObjects.Text;
    if (hpFill && hpText) {
      const hpPercent = this.playerHealth / this.playerMaxHealth;
      const newWidth = hpPercent * barWidth;
      hpFill.setSize(newWidth, 14);
      hpFill.x = x - barWidth/2 + newWidth/2;
      
      // Change color based on HP level
      if (hpPercent < 0.3) hpFill.setFillStyle(0xd94a3d);
      else if (hpPercent < 0.6) hpFill.setFillStyle(0xe8a735);
      else hpFill.setFillStyle(0x4a9d5f);
      
      hpText.setText(`${this.playerHealth}/${this.playerMaxHealth}`);
    }
    
    // Update Stamina bar
    const staFill = this.children.getByName('staFill') as Phaser.GameObjects.Rectangle;
    const staText = this.children.getByName('staText') as Phaser.GameObjects.Text;
    if (staFill && staText) {
      const staPercent = this.playerStamina / this.playerMaxStamina;
      const newWidth = staPercent * barWidth;
      staFill.setSize(newWidth, 12);
      staFill.x = x - barWidth/2 + newWidth/2;
      staText.setText(`${this.playerStamina}/${this.playerMaxStamina}`);
    }
    
    // Update depth
    const depthFill = this.children.getByName('depthFill') as Phaser.GameObjects.Rectangle;
    const depthText = this.children.getByName('depthText') as Phaser.GameObjects.Text;
    if (depthFill && depthText) {
      const depthPercent = (this.liveFrontierColumn() + 1) / 5;
      const newWidth = depthPercent * barWidth;
      depthFill.setSize(newWidth, 6);
      depthFill.x = x - barWidth/2 + newWidth/2;
      depthText.setText(`Depth ${this.liveFrontierColumn() + 1}/5`);
    }
    
    // Update fossils
    const fossilText = this.children.getByName('fossilText') as Phaser.GameObjects.Text;
    if (fossilText) {
      fossilText.setText(`${this.fossils} Fossils`);
    }
  }

  private createBackButton(): void {
    const button = this.add.text(40, GAME_CONFIG.HEIGHT - 40, '← BACK TO MENU', {
      fontSize: '20px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      backgroundColor: '#2a2a2a',
      padding: { x: 15, y: 8 }
    }).setInteractive({ useHandCursor: true });
    
    button.on('pointerover', () => {
      button.setColor('#ffffff');
      button.setBackgroundColor('#4a9d5f');
    });
    
    button.on('pointerout', () => {
      button.setColor('#4a9d5f');
      button.setBackgroundColor('#2a2a2a');
    });
    
    button.on('pointerdown', () => {
      this.leaveMap(SCENE_KEYS.MENU);
    });
  }

  private loadMap(savedNodes: any[][]): void {
    console.log('🗺 Loading map from save...');
    
    this.nodes = [];
    
    for (let col = 0; col < savedNodes.length; col++) {
      this.nodes[col] = [];
      for (let row = 0; row < (savedNodes[col]?.length ?? 0); row++) {
        const savedNode = savedNodes[col][row];
        if (!savedNode) continue;
        
        const node: MapNodeUI = {
          ...savedNode,
          // Older saves may omit ids; the grid position is the same column.
          id: typeof savedNode.id === 'string' ? savedNode.id : `${col}-${row}`,
          visual: this.add.container(0, 0) // Recreate container
        };
        
        this.nodes[col].push(node);
      }
    }

    // Saves written before the one-way rule may still carry lit stops behind
    // the committed node. One repair, from the same validated parsers as the
    // entry gate, before any visual or input binding is built. Only the run's
    // own position counts — node ids would push the frontier to the map's
    // last column. Unreadable sources fall back to the in-memory value.
    const run = GameStateManager.getInstance().getCurrentRun();
    const depthColumn = isColumn(run?.depth) ? run.depth - 1 : undefined;
    const committed = nodeColumn(run?.currentNodeId);
    const frontier = frontierColumn([depthColumn, committed], this.currentColumn);
    retirePastColumns(this.nodes, frontier);
    this.currentColumn = frontier;

    // Now create visuals with proper interactivity
    for (const column of this.nodes) {
      for (const node of column) {
        this.createNodeVisualWithState(node);
      }
    }

    this.drawConnections();
  }
  
  private createNodeVisualWithState(node: MapNodeUI): void {
    const container = node.visual;
    container.setPosition(node.x, node.y).setDepth(2);
    
    // Node circle background
    const circle = this.add.circle(0, 0, 31, node.visited ? 0x141814 : 0x1d2620, 1);
    circle.setStrokeStyle(4, this.getNodeColor(node.type));

    const icon = drawMapNodeIcon(
      this.add.graphics(), node.type, this.getNodeColor(node.type), 1.3
    );

    container.add([circle, icon]);
    container.setName(node.id);

    if (node.available && !node.visited) this.addAvailableRing(container, node);

    // Set alpha based on availability (future nodes stay clearly legible).
    if (node.visited) {
      container.setAlpha(0.6);
    } else if (!node.available) {
      container.setAlpha(0.82);
    }

    // Make interactive if available and not visited
    if (node.available && !node.visited) {
      circle.setInteractive({ useHandCursor: true });
      
      circle.on('pointerover', () => {
        circle.setFillStyle(0x30412f);
        circle.setScale(1.1);
        this.showNodeTooltip(node);
      });
      
      circle.on('pointerout', () => {
        circle.setFillStyle(0x1d2620);
        circle.setScale(1.0);
        this.hideNodeTooltip();
      });
      
      circle.on('pointerdown', () => {
        this.selectNode(node);
      });
    }
  }
}
