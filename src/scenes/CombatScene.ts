import Phaser from 'phaser';
import { SCENE_KEYS, GAME_CONFIG, hexToColorString } from '../utils/Constants';
import { DinosaurType } from '../types/Dinosaur.types';
import { NodeType, BiomeType } from '../types/Encounter.types';
import { StatusEffect, StatusEffectType } from '../types/Combat.types';
import dinosaursData from '../data/dinosaurs.json';
import { GameStateManager } from '../managers/GameStateManager';
import { drawSpecies } from '../art/DinoArt';
import {
  createCombatBackdrop, drawContactShadow, updateBackdrop, type Backdrop
} from '../art/BiomeArt';
import { COMBAT_TOOLTIPS, layoutCombatTooltip } from '../utils/TooltipHelper';
import { buildVictorySummary, depthFromNodeId } from '../utils/RunCompletion';
import { VictorySummary } from '../types/Victory.types';
import { getRunMaxStats } from '../utils/RunStats';
import { SeededRandom } from '../utils/SeededRandom';
import { createCombatRng } from '../utils/CombatRandom';
import { Sfx } from '../audio/Sfx';
import { damageNumberContent } from '../utils/damageNumbers';
import { fadeInScene, fadeToScene } from '../utils/transition';
import { refreshPortraitBinding,
  isCompactLandscape,
  isPortraitCompanionActive,
  onPortraitCompanionChange,
  type PortraitSceneBinding
} from '../ui/portraitShell';
import { portraitSoundAction } from '../utils/portraitSoundAction';
import { portraitGuideAction } from '../utils/portraitGuideAction';
import { scaleEnemy, selectEnemy } from '../systems/EnemySelection';
import { normalizeBiome, biomeAccentColor, biomeName, biomeShortLabel, SHIPPED_BIOMES } from '../systems/Biomes';
import {
  defendStaminaBonus as ecologyDefendStaminaBonus,
  effectiveAttack as ecologyEffectiveAttack,
  fossilPayout,
  normalizeStatusTicks,
  shouldStrikeSulfurAsh,
  shouldWarnSulfurAsh,
  sulfurAshDamage,
  SULFUR_ASH_GUARD_LOG,
  SULFUR_ASH_HIT_LOG,
  SULFUR_ASH_HUD,
  SULFUR_ASH_BIOME_BADGE,
  SULFUR_ASH_OPENING_LOG,
  SULFUR_ASH_WARNING,
} from '../systems/BiomeEcology';
import {
  abilityDamage,
  chooseIntent,
  defendedDefense,
  formatIntentLabel,
  HEAVY_MULTIPLIER,
  DAMAGE_VARIANCE_MIN,
  DAMAGE_VARIANCE_MAX,
  previewDamage,
  defendedDamage,
  restHeal,
  rollDamage,
  ABILITY_BLEED_CHANCE,
  ABILITY_COOLDOWN_TURNS,
  ABILITY_STAMINA_COST,
  ATTACK_STAMINA_COST,
  DEFEND_STAMINA_RECOVERY,
  STATUS_DURATION,
  STUN_DURATION,
  STATUS_TICK_DAMAGE,
  tickStatuses,
  type CombatStatusType,
  type EnemyIntent,
} from '../systems/CombatRules';
import { getSpeciesKit, resolveAbilityAttack } from '../systems/SpeciesKits';
import {
  APEX_CADENCE,
  EXPOSED_DURATION,
  exposedDefense,
  getBossPhase,
  hasBossPhase2,
  nextBossIntent,
  resolveStunnedBossIntent,
  shouldEnterPhase2,
  type BossPhaseState,
} from '../systems/BossPhases';
import {
  passiveStatBonuses,
  resolveAttackValue,
  resolveOnAttack,
  resolveOnHit,
  resolveOnKillHeal,
  resolveTurnStartHeal,
} from '../systems/TraitEffects';

/** Combat log panel geometry (PS-LOOK 4/5): clear of the art, bars and buttons. */
const LOG_PANEL = { x: 48, y: 92, width: 392, height: 116 } as const;
const LOG_TEXT_X = 60;
const LOG_TEXT_Y = 122;
/** Rendered log text may be at most this tall (bottom <= 200, inside the panel). */
const LOG_MAX_TEXT_HEIGHT = 78;
/** Raw history kept in memory; what is shown is trimmed by measured height. */
const LOG_HISTORY_LIMIT = 30;
/** Species art box (px) and its centre y for both combatants. */
const ART_SIZE = 188;
const ART_Y = 324;

/**
 * Intent telegraph posture. Deterministic and pure so both the scene and the
 * live Phaser e2e checks can verify the same geometry. All poses stay inside
 * the locked y = 208..435 HUD corridor.
 */
export function intentPosture(
  intent: EnemyIntent | 'apex',
  reducedMotion: boolean,
): { scaleY: number; leanX: number; sway: boolean } {
  if (reducedMotion) return { scaleY: 1, leanX: 0, sway: false };
  switch (intent) {
    case 'heavy':
    case 'apex':
      // Forward charging lean (applied to the child pivot so it follows the
      // mirrored, left-facing enemy toward the player).
      return { scaleY: 0.94, leanX: 7, sway: false };
    case 'defend':
      // Hunkered crouch: no breathing until the posture clears.
      return { scaleY: 0.94, leanX: 0, sway: false };
    case 'rest':
      return { scaleY: 0.94, leanX: 0, sway: true };
    default:
      // Attack and every unknown intent keep the normal breathing cycle.
      return { scaleY: 0.94, leanX: 0, sway: false };
  }
}

/**
 * Rejection messages are deduplicated per turn: repeating a cooldown / low
 * stamina / boss-flee click must not push the real combat log off screen.
 * The first occurrence stays verbatim; later ones append a compact (xN).
 */
export function dedupeRejectionLog(entries: string[], message: string, turn: number): string[] {
  const tagged = `[T${turn}] ${message}`;
  const base = tagged.replace(/( \(x\d+\))?$/, '');
  const last = entries[entries.length - 1];
  if (last && last.replace(/( \(x\d+\))?$/, '') === base) {
    const countMatch = /(?: \(x(\d+)\))?$/.exec(last);
    const count = countMatch?.[1] ? Number(countMatch[1]) : 1;
    return [...entries.slice(0, -1), `${base} (x${count + 1})`];
  }
  return [...entries, tagged];
}

interface Combatant {
  id?: string;
  /** Enemy tier from enemies.json (basic/advanced/elite/boss). */
  tier?: string;
  name: string;
  hp: number;
  maxHp: number;
  attack: number;
  defense: number;
  speed: number;
  stamina: number;
  maxStamina: number;
  emoji: string;
  statusEffects: StatusEffect[];
  abilityCooldown: number;
  traits: string[];
}

export class CombatScene extends Phaser.Scene {
  private playerDinosaur!: DinosaurType;
  private enemyId?: string;
  private nodeType!: NodeType;
  private nodeId?: string;
  /** One-based encounter depth from the node id, used for pools and scaling. */
  private depth: number = 1;
  /** Deterministic fossil payout from the selected enemy's rewards.fossils. */
  private enemyFossilReward: number = 0;
  private difficultyLabel: string = '';
  private difficultyColor: number = 0x4a9d5f;
  private biome: BiomeType = BiomeType.COASTAL_WETLANDS;
  private difficultyText?: Phaser.GameObjects.Text;
  /** Per-fight deterministic stream: `${run.seed}:${nodeId}`. */
  private rng!: SeededRandom;
  
  private player!: Combatant;
  private enemy!: Combatant;
  
  private turn: number = 1;
  private combatLog: string[] = [];
  private playerDefending: boolean = false;
  private enemyDefending: boolean = false;
  /** Shared by buttons and hotkeys so neither can act during the enemy turn. */
  private playerCanAct: boolean = true;
  /**
   * Source-backed count of committed player actions in this fight. Incremented
   * exactly once per accepted action (after the lock and cost guards), never
   * by a disabled/duplicate click. Portrait/touch coverage reads this to prove
   * that a locked-phase click cannot issue a second action.
   */
  public playerActionCount: number = 0;
  /**
   * One-shot E2E seam: the next enemy action is a telegraphed attack. Setting
   * it also rewrites the visible label, so the telegraph never lies.
   */
  private _forceNextEnemyAttack: boolean = false;
  public get forceNextEnemyAttack(): boolean {
    return this._forceNextEnemyAttack;
  }
  public set forceNextEnemyAttack(value: boolean) {
    this._forceNextEnemyAttack = value;
    if (value) {
      this.intent = 'attack';
      this.updateIntentText();
    }
  }
  /** Species kit for this fight's signature ability and passive. */
  private kit = getSpeciesKit('deinonychus');
  /** T. rex Apex Predator: first heavy/apex of a combat is weakened. */
  private apexIntimidateUsed = false;
  /** Two-phase boss state (Phase 2, pending first apex, apex cadence). */
  private bossPhase: BossPhaseState = { bossPhase2: false, pendingFirstApex: false, turnsSinceApex: 0 };
  private bossPhaseBanner?: Phaser.GameObjects.Text;
  /** Baryonyx Patience Predator: brace charges the next attack/ability. */
  private counterReady = false;
  /** The action currently shown above the enemy, executed verbatim next turn. */
  private intent: EnemyIntent = 'attack';
  private enemyIntentText?: Phaser.GameObjects.Text;
  private playerSprite?: Phaser.GameObjects.Container;
  private enemySprite?: Phaser.GameObjects.Container;
  private enemyPoseTween?: Phaser.Tweens.Tween;
  private enemyBreathTween?: Phaser.Tweens.Tween;
  private backdrop?: Backdrop;
  /** Guards the one-time shutdown hook so repeated create() calls (Phaser
   * reuses scene instances) never stack duplicate once-listeners. */
  private backdropShutdownHooked = false;
  private actionCallbacks: Record<string, () => void> = {};
  /** True once the combat gamepad poll is attached to this scene instance. */
  private gamepadPollInstalled = false;
  /** PS-AUDIT-5: unsubscribe from portrait-shell changes on scene shutdown. */
  private unsubscribePortrait?: () => void;

  constructor() {
    super({ key: SCENE_KEYS.COMBAT });
  }

  init(data: { dinosaur: DinosaurType; enemy?: string; nodeType?: NodeType; nodeId?: string; traits?: string[] }): void {
    this.playerDinosaur = data.dinosaur;
    // A missing/empty id means the live node type, tier and biome decide the
    // enemy; it must never imply a specific hard-coded species.
    this.enemyId = data.enemy || 'random';
    this.nodeType = data.nodeType || NodeType.COMBAT;
    this.nodeId = data.nodeId;
    // Phaser reuses scene instances: every fight must start at turn 1 with
    // clean defensive flags, otherwise a new run inherits "Turn 285".
    this.turn = 1;
    this.playerDefending = false;
    this.enemyDefending = false;
    this.playerCanAct = true;
    this.playerActionCount = 0;
    this.combatLog = [];
    this.forceNextEnemyAttack = false;
    this.apexIntimidateUsed = false;
    this.counterReady = false;
    this.kit = getSpeciesKit(data.dinosaur);
    this.intent = 'attack';
    this.bossPhase = { bossPhase2: false, pendingFirstApex: false, turnsSinceApex: 0 };
    this.bossPhaseBanner = undefined;
    this.enemyIntentText = undefined;

    const run = GameStateManager.getInstance().getCurrentRun();
    this.biome = normalizeBiome(run?.biome);
    this.rng = createCombatRng(run?.seed ?? 'offline', this.nodeId ?? 'no-node');
    this.depth = this.nodeId ? depthFromNodeId(this.nodeId) : (run?.depth ?? 1);
    this.difficultyText = undefined;
    
    // Initialize player from dinosaur data
    const dinoData = dinosaursData.find(d => d.id === this.playerDinosaur);
    if (dinoData) {
      const maxStats = run
        ? getRunMaxStats(run)
        : { maxHp: dinoData.baseStats.health, maxStamina: dinoData.baseStats.stamina };
      this.player = {
        name: dinoData.name,
        hp: run ? Phaser.Math.Clamp(run.health, 0, maxStats.maxHp) : maxStats.maxHp,
        maxHp: maxStats.maxHp,
        attack: dinoData.baseStats.attack,
        defense: dinoData.baseStats.defense,
        speed: dinoData.baseStats.speed,
        stamina: run ? Phaser.Math.Clamp(run.stamina, 0, maxStats.maxStamina) : maxStats.maxStamina,
        maxStamina: maxStats.maxStamina,
        emoji: this.getDinosaurEmoji(this.playerDinosaur),
        statusEffects: [],
        abilityCooldown: 0,
        traits: data.traits || run?.traits || []
      };
      
      // Vital maxima already include passive traits via getRunMaxStats; without
      // a run, fall back to the old full-HP + passive-bonus behaviour.
      this.applyPassiveTraits(this.player, !run);
    }
    
    // Depth-tiered pick + depth-only scaling. The old random-tier branch and
    // flat 5..14 fossil roll both lived here; selection and rewards now share
    // the fight's seeded stream and the enemy's own rewards.fossils.
    const enemyData = selectEnemy(
      this.depth,
      this.nodeType,
      this.rng,
      this.enemyId,
      normalizeBiome(run?.biome)
    );
    const scaled = scaleEnemy(enemyData, run, this.depth);
    this.enemyFossilReward = scaled.fossilReward;
    this.difficultyLabel = scaled.description;
    this.difficultyColor = scaled.color;

    this.enemy = {
      id: enemyData.id,
      tier: enemyData.tier,
      name: enemyData.name,
      hp: scaled.stats.hp,
      maxHp: scaled.stats.hp,
      attack: scaled.stats.attack,
      defense: scaled.stats.defense,
      speed: scaled.stats.speed,
      stamina: 50, // Enemies have fixed stamina for now
      maxStamina: 50,
      emoji: enemyData.emoji,
      statusEffects: [],
      abilityCooldown: 0,
      traits: []
    };
  }
  
  private getDinosaurEmoji(id: DinosaurType): string {
    const emojiMap: Record<string, string> = {
      deinonychus: '🦖',
      ankylosaurus: '🦕',
      pteranodon: '🦅',
      tyrannosaurus: '🦖'
    };
    return emojiMap[id] || '🦴';
  }

  create(): void {
    const { WIDTH, HEIGHT } = GAME_CONFIG;
    // Phaser reuses scene instances; never inherit a lock or action count from
    // a prior fight.
    this.playerCanAct = true;
    this.playerActionCount = 0;
    this.combatLog = [];
    // Guard as well as init(): create() may run after a restart without init.
    this.turn = 1;
    this.playerDefending = false;
    this.enemyDefending = false;
    
    // Fade in (kept short so clickable controls stay above the helper's alpha cut-off).
    fadeInScene(this, 300);

    // Phaser reuses scene instances; release the previous fight's backdrop
    // graphics and stop future update() calls from touching destroyed objects.
    // The shutdown hook re-arms on fire so every lifecycle is covered.
    this.disposeBackdrop();
    if (!this.backdropShutdownHooked) {
      this.backdropShutdownHooked = true;
      this.events.once('shutdown', () => {
        this.disposeBackdrop();
        this.backdropShutdownHooked = false;
        this.unsubscribePortrait?.();
        this.unsubscribePortrait = undefined;
      });
    }
    // The portrait panel owns the touch deck while active; its visibility hook
    // restores the canvas HUD immediately on rotation or scene exit.
    if (!this.unsubscribePortrait) {
      this.unsubscribePortrait = onPortraitCompanionChange(() => this.syncPortraitHud());
    }

    // Atmospheric combat background
    this.createCombatBackground(WIDTH, HEIGHT);
    
    // Combat title with polish
    this.createCombatTitle(WIDTH);
    this.createDifficultyText(WIDTH);
    
    // Player side (left)
    this.createCombatant(
      250,
      HEIGHT / 2,
      this.player,
      true
    );
    
    // Enemy side (right)
    this.createCombatant(
      WIDTH - 250,
      HEIGHT / 2,
      this.enemy,
      false
    );

    // Telegraph the first action before the player commits to a move.
    this.intent = chooseIntent(
      { hp: this.enemy.hp, maxHp: this.enemy.maxHp, previousIntent: null },
      this.rng
    );
    this.createEnemyIntentText(HEIGHT);

    // VS separator with style
    this.createVsSeparator(WIDTH, HEIGHT);
    
    // Action buttons (also binds the 1-4 / A-D-S-F hotkeys)
    this.createActionButtons();

    // Always-reachable field guide, including mid-combat
    this.createHelpButton();

    // Reflect initial availability (cooldown/stamina/boss) before first input.
    this.updateActionButtons();
    refreshPortraitBinding();

    // Combat log
    this.createCombatLog();
    
    // Turn indicator
    this.createTurnIndicator(WIDTH, HEIGHT);
    
    // Add initial log entry
    this.addLog(`Combat begins! ${this.player.name} vs ${this.enemy.name}`);
    // Volcanic Highlands announces Sulfur Ash up front (desktop + portrait
    // readout), not only on the turn-3 warning.
    if (this.biome === BiomeType.VOLCANIC_HIGHLANDS) this.addLog(SULFUR_ASH_OPENING_LOG);
    this.syncPortraitHud();
  }

  /**
   * PS-AUDIT-5: the portrait panel is the single authoritative mobile deck.
   * While it renders this scene's actions, hide the tiny duplicated desktop
   * buttons, hotkey hints and Turn pill on the canvas. The stage (species art,
   * backdrop, enemy intent and vital bars) stays untouched.
   */
  private syncPortraitHud(): void {
    const hidden = isPortraitCompanionActive(SCENE_KEYS.COMBAT);
    type Visible = Phaser.GameObjects.GameObject & { setVisible: (value: boolean) => unknown };
    const hide = (name: string): void => {
      const object = this.children.getByName(name) as Visible | null;
      if (object) object.setVisible(!hidden);
    };
    for (const action of ['attack', 'defend', 'ability', 'flee']) hide(`btn_${action}`);
    hide('turnPill');
    hide('turnText');
    for (const object of this.children.list as Visible[]) {
      if (object.name === 'keyboardHint') object.setVisible(!hidden);
    }
  }

  private createCombatBackground(width: number, height: number): void {
    const run = GameStateManager.getInstance().getCurrentRun();
    this.backdrop = createCombatBackdrop(this, {
      width,
      height,
      seed: `${run?.seed ?? 'offline'}:${this.nodeId ?? 'no-node'}`,
      biome: this.biome,
      reducedMotion: this.reducedMotion
    });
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

  private createCombatTitle(width: number): void {
    // Title background
    const titleBg = this.add.rectangle(width / 2, 35, 400, 50, 0x1a1a1a, 0.8);
    titleBg.setStrokeStyle(2, 0xd94a3d, 0.5);
    
    // Title text (no emojis)
    this.add.text(width / 2, 35, 'COMBAT ENCOUNTER', {
      fontSize: '32px',
      color: '#d94a3d',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
  }

  /** Depth-only difficulty readout, kept next to the combat title. */
  private createDifficultyText(width: number): void {
    const color = `#${this.difficultyColor.toString(16).padStart(6, '0')}`;
    this.difficultyText = this.add.text(width / 2, 72, this.difficultyLabel, {
      fontSize: '16px',
      color,
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
      backgroundColor: '#111811',
      padding: { x: 8, y: 3 }
    }).setOrigin(0.5).setName('difficultyText').setDepth(8);
  }

  /** Fixed above the enemy silhouette: the exact move it will use next. */
  private createEnemyIntentText(height: number): void {
    this.enemyIntentText = this.add.text(
      GAME_CONFIG.WIDTH - 250,
      height / 2 - 168, // 192; bottom ~206, clear of sprite peak top 227
      'INTENT:',
      {
        fontSize: '19px',
        color: '#ffffff',
        fontFamily: 'Courier New, monospace',
        fontStyle: 'bold',
        backgroundColor: '#111811',
        padding: { x: 8, y: 4 }
      }
    ).setOrigin(0.5).setName('enemyIntentText').setDepth(8);
    this.updateIntentText();
  }

  private updateIntentText(): void {
    if (!this.enemyIntentText || !this.enemy || !this.player) return;
    const profile = this.bossProfile();
    this.enemyIntentText.setText(
      formatIntentLabel(
        this.intent,
        this.enemy.attack,
        this.player.defense,
        this.playerDefending,
        profile
          ? { apexMultiplier: profile.apexMultiplier, apexTag: profile.apexTag }
          : undefined
      )
    );
    const threatColors: Record<EnemyIntent, string> = {
      attack: '#ffb453',
      heavy: '#ff4d4d',
      defend: '#5fa8ff',
      rest: '#73d99a',
      apex: '#ff2e63'
    };
    this.enemyIntentText.setColor(threatColors[this.intent]);
    if (shouldWarnSulfurAsh({ biome: this.biome, turn: this.turn })) {
      this.enemyIntentText.setText(`${this.enemyIntentText.text}\n${SULFUR_ASH_HUD}`);
      this.enemyIntentText.setColor('#FF7A45');
    }
    this.applyIntentPosture();
    refreshPortraitBinding();
  }

  /** Profile for this fight's boss, if it is one of the four apex encounters. */
  private bossProfile() {
    if (this.nodeType !== NodeType.BOSS || !this.enemy) return undefined;
    return hasBossPhase2(this.enemy.id) ? getBossPhase(this.enemy.id) : undefined;
  }

  /**
   * One-time, damage-source-agnostic Phase 2 trigger. Called after every hp
   * mutation; never clears a stun and never rewrites the live telegraph.
   */
  private checkBossPhase2(): void {
    const boss = this.bossProfile();
    if (!boss || this.enemy.hp <= 0) return;
    if (!shouldEnterPhase2(
      { id: this.enemy.id, isBoss: this.nodeType === NodeType.BOSS, hp: this.enemy.hp, maxHp: this.enemy.maxHp },
      this.bossPhase
    )) return;
    this.bossPhase = { bossPhase2: true, pendingFirstApex: true, turnsSinceApex: 0 };
    Sfx.getInstance().play('bossPhase');
    this.addLog(`${this.enemy.name} enters Phase 2: ${boss.phase2Name}!`);
    this.showPhase2Banner(boss.phase2Name);
  }

  /** Banner sits at y=250: clear of LOG_PANEL.bottom=208 and nameBg.top=435. */
  private showPhase2Banner(name: string): void {
    if (this.bossPhaseBanner) return;
    this.bossPhaseBanner = this.add.text(GAME_CONFIG.WIDTH / 2, 250, `PHASE 2 · ${name}`, {
      fontSize: '26px',
      color: '#ff2e63',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
      backgroundColor: '#151015',
      padding: { x: 12, y: 6 }
    }).setOrigin(0.5).setName('bossPhaseBanner').setDepth(9);
    if (this.bossPhaseBanner && !this.reducedMotion) {
      this.tweens.add({
        targets: this.bossPhaseBanner,
        alpha: { from: 0.55, to: 1 },
        duration: 700,
        yoyo: true,
        repeat: 2
      });
    }
  }

  /**
   * Visible 50% notch on the boss HP bar, drawn once per fight.
   *
   * The bar is 200px wide and its halfway mark is x itself. The 14px HP
   * readout (`enemyHealthText`) is centred on the same x, so a vertical line
   * through x would cross the digits. Instead the notch is two 5px tall ticks
   * at `y - 13` and `y + 13`: they straddle the bar (20px tall, y +/- 10) just
   * outside the readout's ~y +/- 9 band, so they mark the midpoint without
   * covering the numbers.
   */
  private drawBossPhaseNotch(x: number, y: number): void {
    if (!this.bossProfile()) return;
    const tickHeight = 5;
    const top = this.add.rectangle(x, y - 13, 3, tickHeight, 0xffffff, 0.95)
      .setName('bossPhaseNotch').setDepth(4);
    top.setData('notchFraction', 0.5).setData('notchX', x).setData('notchY', y - 13);
    const low = this.add.rectangle(x, y + 13, 3, tickHeight, 0xffffff, 0.95)
      .setName('bossPhaseNotchLow').setDepth(4);
    low.setData('notchFraction', 0.5).setData('notchX', x).setData('notchY', y + 13);
  }

  private createVsSeparator(width: number, height: number): void {
    // VS circle background
    const vsBg = this.add.circle(width / 2, height / 2 - 40, 35, 0x1a1a1a, 1);
    vsBg.setStrokeStyle(3, 0x4a4a4a);
    vsBg.setName('vsSeparator');
    
    // VS text
    this.add.text(width / 2, height / 2 - 40, 'VS', {
      fontSize: '28px',
      color: '#888888',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
  }

  private createTurnIndicator(width: number, height: number): void {
    const turnBg = this.add.rectangle(width / 2, height - 40, 120, 35, 0x1a1a1a, 0.8);
    turnBg.setStrokeStyle(1, 0x4a9d5f, 0.5);
    turnBg.setName('turnPill');
    
    this.add.text(width / 2, height - 40, `Turn ${this.turn}`, {
      fontSize: '20px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5).setName('turnText');
  }

  private createCombatant(
    x: number,
    y: number,
    combatant: Combatant,
    isPlayer: boolean
  ): void {
    const color = isPlayer ? 0x4a9d5f : 0xd94a3d;
    
    // Grounded contact shadows directly under each combatant's feet (the old
    // floating ellipse sat below the nameplate and read as a platform).
    const shadow = this.add.graphics().setName(isPlayer ? 'playerShadow' : 'enemyShadow');
    const shadowY = ART_Y + ART_SIZE / 2 - 4; // 414; sprite feet at 418
    drawContactShadow(shadow, x, shadowY, ART_SIZE * 0.95, color);
    // Expose the drawn contact point so layout/e2e checks can verify the
    // shadow is grounded at the combatant's feet, not floating by its HUD.
    shadow.setData('contactX', x).setData('contactY', shadowY);
    
    // Shared procedural species art; the enemy is mirrored to face the player.
    const art = this.createSpeciesArt(x, isPlayer);
    if (isPlayer) this.playerSprite = art;
    else {
      this.enemySprite = art;
      this.applyIntentPosture();
    }
    
    // Name with background
    const nameBg = this.add.rectangle(x, y + 90, 180, 30, 0x1a1a1a, 0.8);
    nameBg.setStrokeStyle(1, color, 0.5);
    nameBg.setName(isPlayer ? 'playerNameBg' : 'enemyNameBg');
    
    this.add.text(x, y + 90, combatant.name.toUpperCase(), {
      fontSize: '18px',
      color: isPlayer ? '#4a9d5f' : '#d94a3d',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
    
    // Status Effects Text. The enemy's EXPOSED badge is hoverable (and
    // tappable) so the TooltipHelper counterplay copy is actually reachable.
    // It owns its dismissal: pointerout hides it, and updateCombatUI drops it
    // the moment EXPOSED ends, so a keyboard player cannot keep stale copy.
    const statusText = this.add.text(x, y + 115, '', {
      fontSize: '12px',
      color: '#ffd43b',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5).setName(isPlayer ? 'playerStatusText' : 'enemyStatusText');
    if (!isPlayer) {
      statusText.setInteractive({ useHandCursor: true });
      const showExposed = () => {
        if (this.enemy.statusEffects.some((e) => e.type === StatusEffectType.EXPOSED)) {
          this.showActionTooltip(statusText.x, statusText.y, 'exposed');
        }
      };
      statusText.on('pointerover', showExposed);
      statusText.on('pointerdown', showExposed);
      statusText.on('pointerout', () => this.hideExposedTooltip());
    }
    
    // Health bar
    this.createHealthBar(x, y + 135, combatant.hp, combatant.maxHp, isPlayer);
    
    if (isPlayer) {
      // Stamina bar
      this.createStaminaBar(x, y + 160, combatant.stamina, combatant.maxStamina);
    }
  }

  private createSpeciesArt(x: number, isPlayer: boolean): Phaser.GameObjects.Container {
    const fallback = isPlayer ? 'deinonychus' : 'allosaurus';
    const id = isPlayer ? this.playerDinosaur : (this.enemy.id ?? this.enemyId ?? 'random');
    let art: Phaser.GameObjects.Container;
    try {
      art = drawSpecies(this, id, { size: ART_SIZE, facing: isPlayer ? 'right' : 'left' });
    } catch {
      // Unknown ids must never break a fight; draw the clade stand-in instead.
      art = drawSpecies(this, fallback, { size: ART_SIZE, facing: isPlayer ? 'right' : 'left' });
    }
    // Graphics report no bounds in Phaser; a zone gives the container a real
    // getBounds() box matching the declared art size.
    art.add(this.add.zone(0, 0, ART_SIZE, ART_SIZE).setName('artBounds'));
    art.setPosition(x, ART_Y);
    art.setAlpha(1);
    art.setName(isPlayer ? 'playerSprite' : 'enemySprite');
    art.setData('homeX', x);
    // A child pivot carries posture lean/sway so it never fights the outer
    // sprite's attack lunge and hit-recoil x tweens (which target art.x).
    const sourceChildren = Array.isArray(art.list) ? art.list.slice() : [];
    if (sourceChildren.length > 0) {
      const pivot = this.add.container(0, 0).setName('posturePivot');
      pivot.add(sourceChildren);
      art.add(pivot);
      art.setData('posturePivot', pivot);
    }
    art.setData('facing', isPlayer ? 1 : -1);

    if (isPlayer && !this.reducedMotion) {
      // Idle breathing; the enemy's breathing is driven by its intent posture.
      this.tweens.add({
        targets: art,
        scaleY: 1.03,
        duration: 1400,
        ease: 'Sine.easeInOut',
        yoyo: true,
        repeat: -1,
        delay: 0
      });
    }
    return art;
  }

  /**
   * Telegraph the enemy's next move through posture, without changing the
   * locked HUD geometry. Reduced motion disables every cue, including the
   * breathing animation, so the sprite stays at its declared bounds.
   */
  private applyIntentPosture(): void {
    const art = this.enemySprite;
    if (!art || typeof art.setScale !== 'function' || typeof art.getData !== 'function') return;
    if (this.enemyPoseTween) {
      this.enemyPoseTween.stop();
      this.enemyPoseTween = undefined;
    }
    if (this.enemyBreathTween) {
      this.enemyBreathTween.stop();
      this.enemyBreathTween = undefined;
    }
    // Never overwrite scaleX: drawSpecies mirrors the enemy with scaleX=-1.
    // Scale only the vertical axis so the creature keeps facing the player.
    const facing = typeof art.getData('facing') === 'number'
      ? art.getData('facing') as number
      : (art.scaleX < 0 ? -1 : 1);
    if (Number.isFinite(facing)) art.setScale(facing < 0 ? -1 : 1, art.scaleY);
    const pivot = art.getData('posturePivot');
    const poseTarget: Phaser.GameObjects.Container =
      pivot instanceof Phaser.GameObjects.Container ? pivot : art;
    poseTarget.x = 0;
    const pose = intentPosture(this.intent ?? 'attack', this.reducedMotion);
    art.setScale(art.scaleX, pose.scaleY);
    if (pose.sway) {
      this.enemyPoseTween = this.tweens.add({
        targets: poseTarget, x: 4, duration: 1300,
        ease: 'Sine.easeInOut', yoyo: true, repeat: -1
      });
    } else if (pose.leanX > 0) {
      // Forward charging lean: a small horizontal shift on the child pivot,
      // never on the outer container that owns lunge/recoil tweens.
      this.enemyPoseTween = this.tweens.add({
        targets: poseTarget, x: pose.leanX, duration: 900,
        ease: 'Sine.easeInOut', yoyo: true, repeat: -1
      });
    }
    if (!this.reducedMotion && this.intent !== 'defend') {
      // Breathing runs on every non-defend intent, including heavy/apex:
      // a full 0.94 -> 1.03 yoyo cycle rather than a 1.03 -> 1.03 no-op.
      this.enemyBreathTween = this.tweens.add({
        targets: art, scaleY: 1.03, duration: 1400,
        ease: 'Sine.easeInOut', yoyo: true, repeat: -1
      });
    }
  }

  private get reducedMotion(): boolean {
    return GameStateManager.getInstance().getSettings().accessibility.reducedMotion === true;
  }

  /**
   * PS-FEEL 4/4: short-lived floating text above the affected combatant.
   * Non-interactive so it never steals a click from the action buttons, and
   * placed above the art (y ~255) well clear of the button row at y ~540.
   */
  private spawnDamageNumber(target: 'player' | 'enemy', amount: number, heal = false): void {
    const content = damageNumberContent(amount, heal);
    if (!content) return;

    const x = target === 'player' ? 250 : GAME_CONFIG.WIDTH - 250;
    const text = this.add.text(x, ART_Y - 55, content.text, {
      fontSize: heal ? '26px' : '30px',
      color: content.color,
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
      stroke: '#111811',
      strokeThickness: 4
    })
      .setOrigin(0.5)
      .setDepth(30)
      .setName('damageNumber');

    const duration = 650;
    this.tweens.add({
      targets: text,
      alpha: 0,
      y: this.reducedMotion ? text.y : text.y - 34,
      duration,
      ease: 'Quad.easeOut',
      onComplete: () => text.destroy()
    });
  }

  private spriteFor(who: 'player' | 'enemy'): Phaser.GameObjects.Container | undefined {
    const sprite = who === 'player' ? this.playerSprite : this.enemySprite;
    return sprite && sprite.active ? sprite : undefined;
  }

  /** Brief coloured overlay over the art (Graphics/Containers have no tint). */
  private flashArt(sprite: Phaser.GameObjects.Container, color: number, duration = 180): void {
    const flash = this.add.ellipse(0, 0, ART_SIZE * 0.8, ART_SIZE * 0.6, color, 0.45);
    sprite.add(flash);
    this.tweens.add({
      targets: flash,
      alpha: 0,
      duration,
      ease: 'Quad.easeOut',
      onComplete: () => flash.destroy()
    });
  }

  /** Short x tween that always returns the art to its home position. */
  private nudgeArt(sprite: Phaser.GameObjects.Container, dx: number, duration: number): void {
    const homeX = sprite.getData('homeX') as number;
    sprite.x = homeX;
    this.tweens.add({
      targets: sprite,
      x: homeX + dx,
      duration,
      yoyo: true,
      ease: 'Power1',
      onComplete: () => { sprite.x = homeX; }
    });
  }

  private playDefendEffect(defender: 'player' | 'enemy'): void {
    const sprite = this.spriteFor(defender);
    if (!sprite) return;
    if (this.reducedMotion) {
      this.flashArt(sprite, 0x5fa8ff);
      return;
    }
    // Shield shimmer: an outline ellipse that swells slightly and fades.
    const shield = this.add.ellipse(0, 0, ART_SIZE * 0.9, ART_SIZE * 0.8);
    shield.setStrokeStyle(3, 0x5fa8ff, 0.9);
    sprite.add(shield);
    this.tweens.add({
      targets: shield,
      alpha: 0,
      scaleX: 1.1,
      scaleY: 1.1,
      duration: 420,
      ease: 'Sine.easeOut',
      onComplete: () => shield.destroy()
    });
  }

  private createHealthBar(
    x: number,
    y: number,
    current: number,
    max: number,
    isPlayer: boolean
  ): void {
    const width = 200;
    const height = 20;
    
    // Background
    const bg = this.add.rectangle(x, y, width, height, 0x2a2a2a);
    bg.setStrokeStyle(2, 0x4a9d5f);
    bg.setName(isPlayer ? 'playerHealthPanel' : 'enemyHealthPanel');
    
    // Fill
    const fillWidth = (current / max) * width;
    const fill = this.add.rectangle(
      x - width / 2 + fillWidth / 2,
      y,
      fillWidth,
      height - 4,
      isPlayer ? 0x4a9d5f : 0xd94a3d
    );
    fill.setName(isPlayer ? 'playerHealthFill' : 'enemyHealthFill');
    
    // Text
    this.add.text(x, y, `${current}/${max}`, {
      fontSize: '14px',
      color: '#ffffff',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5).setName(isPlayer ? 'playerHealthText' : 'enemyHealthText');

    if (!isPlayer) this.drawBossPhaseNotch(x, y);
  }

  private createStaminaBar(x: number, y: number, current: number, max: number): void {
    const width = 200;
    const height = 15;
    
    // Background
    const bg = this.add.rectangle(x, y, width, height, 0x2a2a2a);
    bg.setStrokeStyle(2, 0x4a8bd9);
    bg.setName('playerStaminaPanel');
    
    // Fill
    const fillWidth = (current / max) * width;
    const fill = this.add.rectangle(
      x - width / 2 + fillWidth / 2,
      y,
      fillWidth,
      height - 4,
      0x4a8bd9
    );
    fill.setName('playerStaminaFill');
    
    // Text
    this.add.text(x, y, `STA: ${current}/${max}`, {
      fontSize: '12px',
      color: '#ffffff',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5).setName('playerStaminaText');
  }

  private createActionButtons(): void {
    // 10 px below the old row: at HEIGHT - 180 the button tops (y 520) cut
    // through the stamina bar (y 512..528). Found by the PS-LOOK 4/5 pairwise check.
    const buttonY = GAME_CONFIG.HEIGHT - 170;
    const buttonSpacing = 160;
    const startX = 200;

    // One set of handlers for both the mouse buttons and the hotkeys, so the
    // stamina guards and the turn lock cannot drift between the two.
    this.actionCallbacks = {
      attack: () => this.playerAttack(),
      defend: () => this.playerDefend(),
      ability: () => this.playerAbility(),
      flee: () => this.playerFlee()
    };

    // Attack button with stamina cost display (no emoji)
    this.createActionButton(startX, buttonY, 'ATTACK', '10 STA', 'attack', 0xd94a3d, this.actionCallbacks.attack);
    
    // Defend button with effect display (no emoji)
    this.createActionButton(startX + buttonSpacing, buttonY, 'DEFEND', '+15 STA', 'defend', 0x4a8bd9, this.actionCallbacks.defend);
    
    // Named species signature ability; shortLabel is <= 9 uppercase chars.
    this.createActionButton(startX + buttonSpacing * 2, buttonY, this.kit.ability.shortLabel, `${this.kit.ability.staminaCost} STA`, 'ability', 0xffd43b, this.actionCallbacks.ability);
    
    // Flee button (no emoji)
    this.createActionButton(startX + buttonSpacing * 3, buttonY, 'FLEE', '', 'flee', 0x888888, this.actionCallbacks.flee);
    
    // Add keyboard shortcut hints below buttons
    this.addKeyboardHints(startX, buttonY + 50, buttonSpacing);
    this.bindActionKeys();
  }

  private bindActionKeys(): void {
    const bindings: Array<[string, string]> = [
      ['keydown-ONE', 'attack'],
      ['keydown-TWO', 'defend'],
      ['keydown-THREE', 'ability'],
      ['keydown-FOUR', 'flee'],
      // TooltipHelper advertises these letters too; keep them truthful.
      ['keydown-A', 'attack'],
      ['keydown-D', 'defend'],
      ['keydown-S', 'ability'],
      ['keydown-F', 'flee']
    ];
    for (const [event, action] of bindings) {
      this.input.keyboard?.on(event, () => this.actionCallbacks[action]());
    }
    this.bindGamepadActions();
  }

  /**
   * Gamepad parity for the combat action row. D-pad left/right (or stick)
   * moves a highlight across ATTACK/DEFEND/ABILITY/FLEE and A presses the
   * highlighted action through the same `actionCallbacks` the keyboard and
   * pointer use. B stays unused so nothing collides with the shared menu
   * contract (which never runs in combat).
   *
   * The poll is installed once per scene instance; create() may rebuild the
   * action buttons (and therefore call bindActionKeys) again, so the update
   * listener is only attached the first time and removed on shutdown.
   */
  private bindGamepadActions(): void {
    if (this.gamepadPollInstalled) return;
    // Unit-test scene stubs model only `once`; treat a missing `on` as no
    // gamepad polling needed rather than throwing out of create().
    if (typeof this.events?.on !== 'function') return;
    this.gamepadPollInstalled = true;

    const actions = ['attack', 'defend', 'ability', 'flee'] as const;
    type ActionId = (typeof actions)[number];
    let index = 0;
    let previousA = false;
    let padPrimed = false;
    let armedAt = performance.now();
    let repeatAt = 0;
    const DEADZONE = 0.5;
    const REPEAT_MS = 260;
    const ARM_MS = 180;

    const findPad = (): Phaser.Input.Gamepad.Gamepad | undefined => {
      const pads = this.input.gamepad?.getAll?.() ?? [];
      return pads.find((candidate) => candidate && candidate.connected);
    };

    const highlight = (): void => {
      for (let i = 0; i < actions.length; i++) {
        const container = this.children.getByName(`btn_${actions[i]}`) as
          | (Phaser.GameObjects.Container & { scaleX?: number; scaleY?: number })
          | null;
        if (!container) continue;
        container.setScale?.(i === index ? 1.05 : 1);
      }
    };
    const resetHighlight = (): void => {
      for (const action of actions) {
        const container = this.children.getByName(`btn_${action}`) as
          | (Phaser.GameObjects.Container & { scaleX?: number; scaleY?: number })
          | null;
        container?.setScale?.(1);
      }
    };
    const move = (delta: number): void => {
      index = (index + delta + actions.length) % actions.length;
      highlight();
    };

    /**
     * Input belongs to an overlay (the first-run field guide launched from
     * the `?` button, or any modal scene on top, or this scene paused). Same
     * contract as `enableMenuNavigation`'s `blocked()` guard.
     */
    const blocked = (): boolean => {
      if (this.scene?.isActive?.() === false) return true;
      const manager = (this.scene as unknown as { manager?: Phaser.Scenes.SceneManager })?.manager;
      const active = manager?.getScenes(true) as unknown as Phaser.Scene[] | undefined;
      if (!active) return false;
      const at = active.indexOf(this as unknown as Phaser.Scene);
      return at >= 0 && active.slice(at + 1).some(
        (candidate) => (candidate as Phaser.Scene & { data?: Phaser.Data.DataManager })?.data?.get?.('modal') === true
      );
    };

    const onPadReset = (): void => {
      // An overlay pausing/resuming this scene must not let the same A press
      // that dismissed the overlay also fire an attack on resume.
      padPrimed = false;
      previousA = false;
      repeatAt = 0;
      armedAt = performance.now();
    };

    const onUpdate = (time: number): void => {
      if (blocked()) {
        padPrimed = false;
        previousA = false;
        repeatAt = 0;
        armedAt = performance.now();
        return;
      }
      const pad = findPad();
      if (!pad) {
        padPrimed = false;
        previousA = false;
        return;
      }
      if (time >= repeatAt) {
        const dpadLeft = (pad.leftStick?.x ?? 0) < -DEADZONE || pad.buttons[14]?.pressed === true;
        const dpadRight = (pad.leftStick?.x ?? 0) > DEADZONE || pad.buttons[15]?.pressed === true;
        if (dpadLeft || dpadRight) {
          move(dpadLeft ? -1 : 1);
          repeatAt = time + REPEAT_MS;
        }
      }
      const a = Boolean(pad.buttons[0]?.pressed || (pad.buttons[0]?.value ?? 0) > DEADZONE);
      // Ignore confirm for a short window after install or resume so the A
      // that started the fight / dismissed a tooltip cannot also attack.
      if (performance.now() - armedAt < ARM_MS) {
        previousA = a;
        return;
      }
      // A button already held when this scene appears must be released once.
      if (!padPrimed) {
        padPrimed = true;
        previousA = a;
        return;
      }
      if (a && !previousA) {
        const action: ActionId = actions[index];
        this.actionCallbacks[action]?.();
      }
      previousA = a;
    };

    this.events.on('update', onUpdate);
    this.events.on?.('pause', onPadReset);
    this.events.on?.('resume', onPadReset);
    this.events.once?.('shutdown', () => {
      this.events.off?.('update', onUpdate);
      this.events.off?.('pause', onPadReset);
      this.events.off?.('resume', onPadReset);
      this.gamepadPollInstalled = false;
      resetHighlight();
    });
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

    button.on('pointerover', () => button.setColor('#ffffff'));
    button.on('pointerout', () => button.setColor('#4a9d5f'));
    button.on('pointerdown', () => {
      this.scene.launch(SCENE_KEYS.HOWTO, { returnScene: SCENE_KEYS.COMBAT });
      this.scene.pause();
    });
  }

  private createActionButton(
    x: number, 
    y: number, 
    text: string, 
    costText: string,
    actionType: string,
    accentColor: number,
    callback: () => void
  ): void {
    const container = this.add.container(x, y);
    container.setName(`btn_${actionType}`);
    
    const buttonWidth = 130;
    const buttonHeight = 40;
    
    // Button background
    const shadow = this.add.rectangle(3, 3, buttonWidth, buttonHeight, 0x000000, 0.3);
    const bg = this.add.rectangle(0, 0, buttonWidth, buttonHeight, 0x1a1a1a, 1);
    bg.setStrokeStyle(2, accentColor);
    
    // Accent bar on top
    const accent = this.add.rectangle(0, -buttonHeight/2 + 2, buttonWidth - 4, 3, accentColor, 0.5);
    
    // Button text
    const button = this.add.text(0, 0, text, {
      fontSize: actionType === 'ability' && text.length > 10 ? '14px' : '16px',
      color: `#${accentColor.toString(16).padStart(6, '0')}`,
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
    
    container.add([shadow, bg, accent, button]);
    container.setSize(buttonWidth, buttonHeight);
    container.setData('bg', bg);
    container.setData('accent', accent);
    container.setData('label', button);
    container.setData('accentColor', accentColor);
    container.setData('baseLabel', text);
    container.setData('actionType', actionType);
    const costIndicator = costText
      ? this.add.text(0, buttonHeight/2 + 12, costText, {
          fontSize: '11px',
          color: hexToColorString(GAME_CONFIG.COLORS.TEXT_MUTED),
          fontFamily: 'Courier New, monospace'
        }).setOrigin(0.5)
      : undefined;
    if (costIndicator) {
      container.add(costIndicator);
      container.setData('costIndicator', costIndicator);
      container.setData('baseCostText', costText);
    }
    
    // Make interactive
    bg.setInteractive({ useHandCursor: true });
    
    bg.on('pointerover', () => {
      const disabled = container.getData('disabled') === true;
      bg.setFillStyle(disabled ? 0x000000 : accentColor, disabled ? 0.35 : 0.2);
      button.setColor(disabled ? '#777777' : '#ffffff');
      if (!disabled) this.tweens.add({
        targets: container,
        scaleX: 1.05,
        scaleY: 1.05,
        duration: 100
      });
      this.showActionTooltip(x, y - 80, actionType);
    });
    
    bg.on('pointerout', () => {
      this.updateActionButtons();
      this.tweens.add({
        targets: container,
        scaleX: 1,
        scaleY: 1,
        duration: 100
      });
      this.hideActionTooltip();
    });
    
    bg.on('pointerdown', () => {
      this.tweens.add({
        targets: container,
        scaleX: 0.95,
        scaleY: 0.95,
        duration: 50,
        yoyo: true,
        onComplete: callback
      });
    });
  }

  private addKeyboardHints(startX: number, y: number, spacing: number): void {
    const hints = ['[1]', '[2]', '[3]', '[4]'];
    hints.forEach((hint, index) => {
      this.add.text(startX + (spacing * index), y, hint, {
        fontSize: '12px',
        color: hexToColorString(GAME_CONFIG.COLORS.TEXT_DISABLED),
        fontFamily: 'Courier New, monospace'
      }).setOrigin(0, 0.5).setName('keyboardHint');
    });
  }

  private showActionTooltip(x: number, _y: number, actionType: string): void {
    // Remove existing tooltip
    this.hideActionTooltip();
    
    // Use centralized tooltip definitions from TooltipHelper
    const tooltipData = COMBAT_TOOLTIPS[actionType as keyof typeof COMBAT_TOOLTIPS];
    if (!tooltipData) return;
    
    const padding = 12;
    const innerWidth = 200;
    const tipWithOptional = actionType === 'ability'
      ? this.abilityTooltip() ?? (tooltipData as { warning?: string; cost?: string; title: string; description: string; shortcut: string })
      : tooltipData as {
          warning?: string;
          cost?: string;
          title: string;
          description: string;
          shortcut: string;
        };

    // Measure first, then size the background and dock the whole card in the
    // free band (log bottom y=224 .. nameplate top y=435). No fixed 80px box
    // and no hardcoded extraText offset: wrapped description and warning can
    // never collide.
    const tipTitle = tipWithOptional.title;
    const tipDescription = tipWithOptional.description;
    const title = this.add.text(0, 0, tipTitle, {
      fontSize: '16px',
      color: hexToColorString(GAME_CONFIG.COLORS.PRIMARY),
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    });
    const shortDesc = tipDescription.split('.')[0] + '.';
    const desc = this.add.text(0, 0, shortDesc, {
      fontSize: '12px',
      color: hexToColorString(GAME_CONFIG.COLORS.TEXT_SECONDARY),
      fontFamily: 'Courier New, monospace',
      wordWrap: { width: innerWidth }
    });
    const tipExtraLines: string[] = [];
    if (tipWithOptional.cost) tipExtraLines.push(`Cost: ${tipWithOptional.cost}`);
    if (tipWithOptional.warning) tipExtraLines.push(`⚠ ${tipWithOptional.warning}`);
    const extraInfo = tipExtraLines.join('\n');
    const extraText = extraInfo ? this.add.text(0, 0, extraInfo, {
      fontSize: '11px',
      color: tipWithOptional.warning
        ? hexToColorString(GAME_CONFIG.COLORS.WARNING)
        : hexToColorString(GAME_CONFIG.COLORS.INFO),
      fontFamily: 'Courier New, monospace',
      wordWrap: { width: innerWidth }
    }) : null;

    const measuredWidth = Math.max(title.width, desc.width, extraText?.width ?? 0);
    const width = Math.min(260, Math.max(innerWidth, measuredWidth + padding * 2));
    const textWidth = width - padding * 2;
    desc.setWordWrapWidth(textWidth);
    extraText?.setWordWrapWidth(textWidth);
    const height =
      padding + title.height + 6 + desc.height + (extraText ? 6 + extraText.height : 0) + padding;
    const geometry = layoutCombatTooltip(width, height, x);

    const container = this.add.container(geometry.x, geometry.y);
    container.setName('actionTooltip');
    container.setDepth(100);
    // Remember which card this is, so only the EXPOSED badge's own pointerout
    // or status expiry can dismiss it (never an action button's hover).
    container.setData('tooltipAction', actionType);

    // Opaque background: HUD text behind the card can never bleed through.
    const bg = this.add.rectangle(width / 2, height / 2, width, height, GAME_CONFIG.COLORS.BACKGROUND, 1);
    bg.setStrokeStyle(2, GAME_CONFIG.COLORS.PRIMARY);

    title.setPosition(padding, padding);
    desc.setPosition(padding, padding + title.height + 6);
    if (extraText) extraText.setPosition(padding, desc.y + desc.height + 6);
    container.add(extraText ? [bg, title, desc, extraText] : [bg, title, desc]);

    // Fade in
    container.setAlpha(0);
    this.tweens.add({
      targets: container,
      alpha: 1,
      duration: 100,
      ease: 'Power2'
    });
  }

  /**
   * Hover card for the species signature ability: the kit's own full name,
   * effect, stamina cost and cooldown (never the generic range).
   */
  private abilityTooltip(): { title: string; description: string; cost: string; warning?: string } {
    const ability = this.kit.ability;
    const parts = [ability.cardBlurb.replace(/\.$/, '')];
    const passive = this.kit.passive;
    if (passive) parts.push(`Passive — ${passive.name}: ${passive.cardBlurb.replace(/\.$/, '')}`);
    const cost = this.turn === 1 && (ability.staminaCost !== this.abilityCost())
      ? `0 Sta on turn 1 (normally ${ability.staminaCost})`
      : `${ability.staminaCost} Stamina`;
    const cooldown = `${ability.cooldown} turn cooldown`;
    return {
      title: ability.name,
      description: `${parts.join('. ')}.`,
      cost,
      warning: this.player.abilityCooldown > 0
        ? `${cooldown} — ready in ${this.player.abilityCooldown}`
        : cooldown
    };
  }

  /**
   * Reflect availability on the canvas buttons. A cooldown/low-stamina/boss
   * action must never look usable (bright gold ABILITY was the audit bug).
   */
  private updateActionButtons(): void {
    const states: Record<string, { enabled: boolean; label?: string; cost?: string }> = {
      attack: {
        enabled: this.player.stamina >= this.attackCost(),
        cost: this.player.stamina < this.attackCost() ? 'LOW STA' : `${this.attackCost()} STA`
      },
      defend: { enabled: true },
      ability: {
        enabled: this.player.abilityCooldown === 0 && this.player.stamina >= this.abilityCost(),
        label: this.player.abilityCooldown > 0
          ? `${this.kit.ability.shortLabel} (${this.player.abilityCooldown})`
          : undefined,
        cost: this.player.abilityCooldown > 0
          ? `CD: ${this.player.abilityCooldown}T`
          : this.player.stamina < this.abilityCost() ? 'LOW STA' : `${this.abilityCost()} STA`
      },
      flee: {
        enabled: this.nodeType !== NodeType.BOSS,
        label: this.nodeType === NodeType.BOSS ? 'NO FLEE' : undefined,
        cost: this.nodeType === NodeType.BOSS ? 'BLOCKED' : undefined
      }
    };

    for (const [action, state] of Object.entries(states)) {
      const button = this.children.getByName(`btn_${action}`) as Phaser.GameObjects.Container | undefined;
      if (!button || !button.getData) continue;
      const bg = button.getData('bg') as Phaser.GameObjects.Rectangle | undefined;
      const accent = button.getData('accent') as Phaser.GameObjects.Rectangle | undefined;
      const label = button.getData('label') as Phaser.GameObjects.Text | undefined;
      const costIndicator = button.getData('costIndicator') as Phaser.GameObjects.Text | undefined;
      const accentColor = button.getData('accentColor') as number;
      button.setData('disabled', !state.enabled);
      if (bg) bg.setFillStyle(0x1a1a1a, 1);
      if (accent) accent.setFillStyle(state.enabled ? accentColor : 0x555555, state.enabled ? 0.5 : 0.3);
      if (label) {
        const labelText = state.label ?? button.getData('baseLabel') ?? '';
        label.setText(labelText);
        if (action === 'ability' && typeof label.setFontSize === 'function') {
          label.setFontSize(labelText.length > 10 ? '14px' : '16px');
        }
        label.setColor(state.enabled ? `#${accentColor.toString(16).padStart(6, '0')}` : '#777777');
      }
      if (costIndicator) {
        costIndicator.setText(state.cost ?? button.getData('baseCostText') ?? '');
        costIndicator.setColor(state.enabled ? '#888888' : '#cc7755');
      }
    }
  }

  private hideActionTooltip(): void {
    const tooltip = this.children.getByName('actionTooltip');
    if (tooltip) {
      tooltip.destroy();
    }
  }

  /**
   * Dismiss the EXPOSED hover card only when that card is the one showing.
   * Action-button tooltips are owned by the button's own pointerout.
   */
  private hideExposedTooltip(): void {
    const tooltip = this.children.getByName('actionTooltip') as
      | (Phaser.GameObjects.GameObject & { getData?: (key: string) => unknown })
      | null;
    if (tooltip && tooltip.getData?.('tooltipAction') === 'exposed') {
      this.hideActionTooltip();
    }
  }

  private createCombatLog(): void {
    this.add.rectangle(LOG_PANEL.x, LOG_PANEL.y, LOG_PANEL.width, LOG_PANEL.height, 0x1f261f, 0.92)
      .setOrigin(0, 0)
      .setStrokeStyle(2, 0x4a9d5f)
      .setName('combatLogPanel');

    this.add.text(60, 102, 'COMBAT LOG:', {
      fontSize: '16px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0, 0).setName('combatLogHeader');

    this.add.text(LOG_TEXT_X, LOG_TEXT_Y, '', {
      fontSize: '13px',
      color: '#cccccc',
      fontFamily: 'Courier New, monospace',
      wordWrap: { width: 368 },
      lineSpacing: 3
    }).setOrigin(0, 0).setName('combatLogText');
  }

  private addLog(message: string): void {
    this.combatLog.push(`[T${this.turn}] ${message}`);
    if (this.combatLog.length > LOG_HISTORY_LIMIT) {
      this.combatLog.shift();
    }

    const logText = this.children.getByName('combatLogText') as Phaser.GameObjects.Text;
    if (!logText) return;
    logText.setText(this.combatLog.join('\n'));

    // Trim the OLDEST entries by measured height so wrapped lines never
    // leave the panel, however long the messages are.
    while (logText.height > LOG_MAX_TEXT_HEIGHT && this.combatLog.length > 1) {
      this.combatLog.shift();
      logText.setText(this.combatLog.join('\n'));
    }
    // A single entry taller than the panel is shortened with an ellipsis.
    if (logText.height > LOG_MAX_TEXT_HEIGHT) {
      let entry = this.combatLog[0] ?? '';
      while (logText.height > LOG_MAX_TEXT_HEIGHT && entry.length > 1) {
        entry = entry.slice(0, -2);
        logText.setText(`${entry.trimEnd()}…`);
      }
      this.combatLog[0] = logText.text;
    }
  }

  /**
   * Rejected actions share one cue and one deduplicated log line per turn, so
   * mashing a disabled control cannot hide real combat events.
   */
  private rejectAction(message: string): void {
    Sfx.getInstance().play('actionBlocked');
    this.combatLog = dedupeRejectionLog(this.combatLog, message, this.turn);
    const logText = this.children.getByName('combatLogText') as Phaser.GameObjects.Text;
    if (logText) logText.setText(this.combatLog.join('\n'));
  }

  private processStatusEffects(combatant: Combatant): void {
    const before = combatant.statusEffects;
    // One shared tick engine with the headless sim (CombatRules.tickStatuses).
    // Coastal Wetlands adds +1 to every bleeding tick for BOTH recipients (the
    // player's own ticks included). The boosted tick is derived from the
    // canonical base for every tick, so it never compounds across turns or
    // after the status is re-applied. Logged damage must match the HP removed.
    const ticked = normalizeStatusTicks(before, this.biome, STATUS_TICK_DAMAGE);
    const tick = tickStatuses(ticked, combatant.hp);

    for (const effect of ticked) {
      if (effect.type === StatusEffectType.BLEEDING || effect.type === StatusEffectType.POISONED) {
        const damage = effect.tickDamage ?? 0;
        this.addLog(`${combatant.name} takes ${damage} ${effect.name} damage!`);
        this.spawnDamageNumber(combatant === this.player ? 'player' : 'enemy', damage);
      } else if (effect.type === StatusEffectType.STUNNED) {
        this.addLog(`${combatant.name} is stunned!`);
      }
      if (effect.remainingDuration <= 1) {
        this.addLog(`${combatant.name}'s ${effect.name} wore off.`);
      }
    }

    combatant.hp = tick.hp;
    if (combatant === this.enemy) this.checkBossPhase2();
    // Never persist the boosted tick: the surviving status keeps the runtime's
    // canonical base so re-applying bleed (or the next biome-aware tick)
    // starts from 5 again instead of compounding.
    combatant.statusEffects = tick.statuses.map((status) => ({
      ...status,
      tickDamage: STATUS_TICK_DAMAGE[status.type as CombatStatusType] ?? status.tickDamage ?? 0
    }));
    this.updateCombatUI();
  }

  private applyStatusEffect(target: Combatant, type: StatusEffectType, duration: number): void {
    // Check if already has effect
    const existing = target.statusEffects.find(e => e.type === type);
    if (existing) {
      existing.remainingDuration = Math.max(existing.remainingDuration, duration);
      this.addLog(`${target.name}'s ${type} extended!`);
    } else {
      const effect: StatusEffect = {
        id: `${type}-${Date.now()}`,
        type: type,
        name: type.toUpperCase(),
        duration: duration,
        remainingDuration: duration,
        tickDamage: STATUS_TICK_DAMAGE[type as CombatStatusType] ?? 0
      };
      target.statusEffects.push(effect);
      this.addLog(`${target.name} is now ${type}!`);
    }
    this.updateCombatUI();
  }

  private applyPassiveTraits(combatant: Combatant, applyVitals = true): void {
    // Conditional passives (adrenaline, apex_predator) are resolved per attack.
    const bonus = passiveStatBonuses(combatant.traits);
    combatant.attack += bonus.attack;
    combatant.defense += bonus.defense;
    combatant.speed += bonus.speed;
    // getRunMaxStats already applied vital maxima to the current run.
    if (applyVitals) {
      combatant.maxHp += bonus.maxHp;
      combatant.hp += bonus.maxHp;
      combatant.maxStamina += bonus.maxStamina;
      combatant.stamina += bonus.maxStamina;
    }
  }

  /** Apply the pure ON_ATTACK result (lifesteal, status procs) after a player hit. */
  private applyOnAttackTraits(damageDealt: number): void {
    const result = resolveOnAttack(this.player.traits, damageDealt, this.rng);
    if (result.heal > 0) {
      const healed = Math.min(result.heal, this.player.maxHp - this.player.hp);
      this.player.hp += healed;
      if (healed > 0) this.addLog(`You heal ${healed} HP!`);
      this.spawnDamageNumber('player', healed, true);
    }
    for (const status of result.statuses) {
      this.addLog(`${status.trait} triggered!`);
      this.applyStatusEffect(this.enemy, status.type as StatusEffectType, status.duration);
    }
  }

  /** Effective ability cost (Pteranodon's Thermal Soaring makes turn 1 free). */
  private abilityCost(): number {
    return this.kit.passive?.effectiveStaminaCost?.(this.kit.ability.staminaCost, {
      turn: this.turn,
      action: 'ability',
    }) ?? this.kit.ability.staminaCost;
  }

  /** Effective basic-attack cost: Thermal Soaring also makes turn 1 ATTACK free. */
  private attackCost(): number {
    return this.kit.passive?.effectiveStaminaCost?.(ATTACK_STAMINA_COST, {
      turn: this.turn,
      action: 'attack',
    }) ?? ATTACK_STAMINA_COST;
  }

  /** Context shared by every passive resolver in this fight. */
  private passiveContext(action: 'attack' | 'ability' | 'defend', intent = this.intent) {
    return {
      turn: this.turn,
      action,
      enemyStatuses: this.enemy.statusEffects.map((effect) => ({ type: effect.type })),
      intent,
      biome: this.biome,
      counterReady: this.counterReady,
      apexIntimidateUsed: this.apexIntimidateUsed,
      playerDefense: this.player.defense,
    };
  }

  /** Log a passive proc in the combat log (deduplicated per turn). */
  private logPassive(name: string, detail: string): void {
    this.addLog(`${name}: ${detail}`);
  }

  /**
   * Apply the kit's attack-side passive (Feathered Agility, Thermal Soaring,
   * Pack Leader, ...) and narrate the proc so the log always explains a bonus.
   */
  private applyPassiveAttack(
    baseAttack: number,
    action: 'attack' | 'ability',
    contextIntent = this.intent
  ): number {
    const boosted = this.kit.passive?.resolveAttack?.(baseAttack, this.passiveContext(action, contextIntent));
    if (boosted !== undefined && boosted !== baseAttack) {
      this.logPassive(this.kit.passive!.name, `${action === 'ability' ? 'strike' : 'attack'} boosted to ${boosted}`);
      return boosted;
    }
    return baseAttack;
  }

  private playerAttack(): void {
    if (!this.playerCanAct) return;
    const staminaCost = this.attackCost();
    if (this.player.stamina < staminaCost) {
      this.rejectAction('Not enough stamina!');
      return;
    }
    this.playerCanAct = false;
    this.playerActionCount++;

    this.playAttackAnimation('player');
    
    // Calculate damage through the shared rules (no inline formula here).
    const enemyExposed = this.enemy.statusEffects.some((e) => e.type === StatusEffectType.EXPOSED);
    const defense = exposedDefense(
      this.enemyDefending ? defendedDefense(this.enemy.defense) : this.enemy.defense,
      enemyExposed
    );
    
    // Conditional attack traits (ambush, adrenaline, apex) via the pure resolver.
    const resolved = resolveAttackValue(this.player.traits, {
      baseAttack: this.player.attack,
      turn: this.turn,
      hp: this.player.hp,
      maxHp: this.player.maxHp,
      nodeType: this.nodeType
    });
    for (const name of resolved.active) this.addLog(`${name} active!`);

    const baseDamage = this.applyPassiveAttack(
      ecologyEffectiveAttack(resolved.attack, { biome: this.biome, turn: this.turn }),
      'attack'
    );
    const damage = rollDamage(this.rng, baseDamage, defense);
    
    this.enemy.hp = Math.max(0, this.enemy.hp - damage);
    this.checkBossPhase2();
    this.player.stamina -= staminaCost;
    if (this.counterReady) {
      this.counterReady = false;
      this.logPassive(this.kit.passive!.name, 'counter spent');
    }
    Sfx.getInstance().play('enemyHit');
    
    this.addLog(`You attack for ${damage} damage!`);
    this.playHitEffect('enemy');
    this.spawnDamageNumber('enemy', damage);
    
    // ON_ATTACK traits (lifesteal, bleed, stun) with the damage just dealt.
    this.applyOnAttackTraits(damage);
    
    this.updateCombatUI();
    
    if (this.enemy.hp <= 0) {
      this.victory();
    } else {
      this.enemyTurn();
    }
  }

  /**
   * Volcanic Highlands Sulfur Ash: at the end of every enemy turn that is a
   * multiple of four, while both combatants are alive, the player takes 0 when
   * braced, 2 with DEF >= 8, else 4. Environmental damage: no resolveOnHit
   * reflect, enemies are immune. Shared by the acted and stunned enemy turns.
   */
  private resolveSulfurAsh(): void {
    const ashContext = { biome: this.biome, turn: this.turn };
    if (!shouldStrikeSulfurAsh(ashContext) || this.player.hp <= 0 || this.enemy.hp <= 0) return;
    const ashDamage = sulfurAshDamage(this.playerDefending, this.player.defense);
    this.player.hp = Math.max(0, this.player.hp - ashDamage);
    this.addLog(ashDamage > 0
      ? SULFUR_ASH_HIT_LOG.replace('{damage}', String(ashDamage))
      : SULFUR_ASH_GUARD_LOG);
    if (ashDamage > 0) {
      this.spawnDamageNumber('player', ashDamage);
      Sfx.getInstance().play('playerHit');
    }
  }

  private playerDefend(): void {
    if (!this.playerCanAct) return;
    this.playerCanAct = false;
    this.playerActionCount++;
    this.playerDefending = true;
    Sfx.getInstance().play('block');
    this.addLog('You brace for impact! (Defense UP)');
    this.playDefendEffect('player');
    
    // Species passives that trigger when bracing.
    const passiveSta = this.kit.passive?.defendStaminaBonus ?? 0;
    const ecologySta = ecologyDefendStaminaBonus({
      biome: this.biome,
      turn: this.turn,
      speciesId: this.playerDinosaur,
      locomotion: dinosaursData.find((d) => d.id === this.playerDinosaur)?.locomotion,
    });
    const bonusSta = passiveSta + ecologySta;
    const heal = this.kit.passive?.defendHeal ?? 0;
    this.player.stamina = Math.min(
      this.player.maxStamina,
      this.player.stamina + DEFEND_STAMINA_RECOVERY + bonusSta
    );
    if (ecologySta > 0) this.addLog(`Tidal Footing: +${ecologySta} STA`);
    if (passiveSta > 0) this.logPassive(this.kit.passive!.name, `+${passiveSta} STA`);
    if (heal > 0) {
      const restored = Math.min(heal, this.player.maxHp - this.player.hp);
      this.player.hp += restored;
      if (restored > 0) {
        this.logPassive(this.kit.passive!.name, `+${restored} HP`);
        this.spawnDamageNumber('player', restored, true);
      }
    }
    if (this.kit.passive?.counterOnDefend) {
      this.counterReady = true;
      this.logPassive(this.kit.passive.name, 'next strike is charged');
    }
    this.updateCombatUI();
    this.enemyTurn();
  }

  private playerAbility(): void {
    if (!this.playerCanAct) return;
    if (this.player.abilityCooldown > 0) {
      this.rejectAction(`Ability on cooldown! (${this.player.abilityCooldown} turns)`);
      return;
    }
    const staminaCost = this.abilityCost();
    if (this.player.stamina < staminaCost) {
      this.rejectAction('Not enough stamina!');
      return;
    }
    this.playerCanAct = false;
    this.playerActionCount++;
    Sfx.getInstance().play('ability');

    const resolved = resolveAttackValue(this.player.traits, {
      baseAttack: this.player.attack,
      turn: this.turn,
      hp: this.player.hp,
      maxHp: this.player.maxHp,
      nodeType: this.nodeType
    });
    for (const name of resolved.active) this.addLog(`${name} active!`);

    const enemyExposed = this.enemy.statusEffects.some((e) => e.type === StatusEffectType.EXPOSED);
    const ability = resolveAbilityAttack(
      this.kit,
      resolved.attack,
      exposedDefense(this.enemy.defense, enemyExposed),
      this.enemyDefending,
      this.passiveContext('ability')
    );
    this.playAttackAnimation('player');

    let damage = 0;
    const passiveBoosted = this.applyPassiveAttack(
      ecologyEffectiveAttack(resolved.attack, { biome: this.biome, turn: this.turn }),
      'ability'
    );
    const conditional = (this.intent === 'defend' || this.intent === 'rest') &&
      this.kit.ability.conditionalMultiplier !== undefined;
    const strikeAttack = this.kit.ability.flatDefenseBonus !== undefined
      ? passiveBoosted * this.kit.ability.multiplier + Math.floor(this.player.defense * this.kit.ability.flatDefenseBonus)
      : passiveBoosted * (conditional ? this.kit.ability.conditionalMultiplier! : this.kit.ability.multiplier);
    const strikes = this.kit.ability.strikes ?? 1;
    if (strikes > 1) {
      // Compsognathus: 3 unrolled strikes, min 1 each, summed.
      for (let strike = 0; strike < strikes; strike++) {
        const part = Math.max(1, previewDamage(strikeAttack, ability.defense));
        damage += part;
        this.enemy.hp = Math.max(0, this.enemy.hp - part);
        this.checkBossPhase2();
      }
    } else {
      damage = rollDamage(this.rng, strikeAttack, ability.defense, false);
      this.enemy.hp = Math.max(0, this.enemy.hp - damage);
      this.checkBossPhase2();
    }

    this.player.stamina = Math.min(this.player.maxStamina, this.player.stamina - staminaCost + (this.kit.ability.staminaRefund ?? 0));
    this.player.abilityCooldown = this.kit.ability.cooldown;
    if (this.counterReady) {
      this.counterReady = false;
      this.logPassive(this.kit.passive!.name, 'counter spent');
    }

    this.addLog(`You use ${this.kit.ability.name} for ${damage} damage!`);
    this.playHitEffect('enemy');
    this.spawnDamageNumber('enemy', damage);

    // ON_ATTACK traits resolve once on the combined total.
    this.applyOnAttackTraits(damage);

    const healFraction = this.kit.ability.healFraction;
    if (healFraction && healFraction > 0 && damage > 0) {
      const healed = Math.min(this.player.maxHp - this.player.hp, Math.max(1, Math.floor(damage * healFraction)));
      this.player.hp += healed;
      if (healed > 0) {
        this.addLog(`You heal ${healed} HP!`);
        this.spawnDamageNumber('player', healed, true);
      }
    }
    const maxHeal = this.kit.ability.healMaxHpFraction;
    if (maxHeal) {
      const healed = Math.min(this.player.maxHp - this.player.hp, Math.max(1, Math.floor(this.player.maxHp * maxHeal)));
      this.player.hp += healed;
      if (healed > 0) {
        this.addLog(`${this.kit.ability.name} heals you for ${healed} HP!`);
        this.spawnDamageNumber('player', healed, true);
      }
    }

    if (this.kit.ability.bleedChance && this.rng.chance(this.kit.ability.bleedChance)) {
      this.applyStatusEffect(this.enemy, StatusEffectType.BLEEDING, STATUS_DURATION);
    }
    if (this.kit.ability.stunChance && this.rng.chance(this.kit.ability.stunChance)) {
      this.applyStatusEffect(this.enemy, StatusEffectType.STUNNED, STUN_DURATION);
    }
    if (this.kit.ability.weakenedChance && this.rng.chance(this.kit.ability.weakenedChance)) {
      this.applyStatusEffect(this.enemy, StatusEffectType.WEAKENED, 2);
    }
    if (this.kit.ability.poisonChance && this.enemy.hp > 0 && this.rng.chance(this.kit.ability.poisonChance)) {
      this.applyStatusEffect(this.enemy, StatusEffectType.POISONED, STATUS_DURATION);
    }

    this.updateCombatUI();
    if (this.enemy.hp <= 0) this.victory();
    else this.enemyTurn();
  }

  private playerFlee(): void {
    if (!this.playerCanAct) return;
    if (this.nodeType === NodeType.BOSS) {
      this.rejectAction('You cannot flee from the boss!');
      return;
    }
    this.playerCanAct = false;
    this.playerActionCount++;
    Sfx.getInstance().play('flee');

    // Chance based on speed difference
    const speedDiff = this.player.speed - this.enemy.speed;
    const baseChance = 0.5;
    const fleeChance = Phaser.Math.Clamp(baseChance + (speedDiff * 0.05), 0.1, 0.9);
    
    if (this.rng.chance(fleeChance)) {
      this.addLog('You successfully flee from combat!');
      GameStateManager.getInstance().updatePlayerStats(this.player.hp, this.player.stamina);
      this.time.delayedCall(1000, () => {
        fadeToScene(this, SCENE_KEYS.MAP, { dinosaur: this.playerDinosaur });
      });
    } else {
      this.addLog('Failed to flee!');
      this.enemyTurn();
    }
  }

  private startPlayerTurn(): void {
    // The lock stays on until this method confirms the player may act again.
    this.playerCanAct = false;
    this.processStatusEffects(this.player);
    if (shouldWarnSulfurAsh({ biome: this.biome, turn: this.turn })) {
      this.addLog(SULFUR_ASH_WARNING);
    }
    
    // Decrement cooldowns
    if (this.player.abilityCooldown > 0) {
      this.player.abilityCooldown--;
    }
    
    if (this.player.hp <= 0) {
      this.defeat();
      return;
    }

    // TURN_START traits (regeneration) only help a combatant who is still alive.
    const regen = resolveTurnStartHeal(this.player.traits, this.player.hp, this.player.maxHp);
    if (regen > 0) {
      this.player.hp += regen;
      this.addLog(`You regenerate ${regen} HP.`);
      this.spawnDamageNumber('player', regen, true);
      this.updateCombatUI();
    }
    
    const isStunned = this.player.statusEffects.some(e => e.type === StatusEffectType.STUNNED);
    if (isStunned) {
      this.addLog('You are stunned and cannot act!');
      this.time.delayedCall(1000, () => {
        this.enemyTurn();
      });
    } else {
      // Player can act
      this.playerCanAct = true;
      // The lock just released: refresh the canvas buttons (turn-scoped costs
      // and the freshly decremented cooldown) and the portrait panel so its
      // actions re-enable. Without this the touch panel would stay disabled.
      this.updateActionButtons();
      refreshPortraitBinding();
    }
  }

  private enemyTurn(): void {
    this.turn++;
    
    this.time.delayedCall(500, () => {
      // Process enemy status effects
      this.processStatusEffects(this.enemy);
      
      if (this.enemy.hp <= 0) {
        this.victory();
        return;
      }
      
      // Check for stun
      const isStunned = this.enemy.statusEffects.some(e => e.type === StatusEffectType.STUNNED);
      if (isStunned) {
        this.addLog(`${this.enemy.name} is stunned and cannot act!`);
        const stunned = resolveStunnedBossIntent(this.bossPhase, this.intent);
        if (stunned.intent !== this.intent || stunned.boss.pendingFirstApex !== this.bossPhase.pendingFirstApex) {
          this.intent = stunned.intent;
          this.bossPhase = stunned.boss;
        }
        // A skipped boss turn still consumes the player's brace: unlike a
        // real attack there is nothing to mitigate, and carrying the flag
        // would fake counterplay on the next executed apex. Sulfur Ash still
        // resolves while the brace is live (same ordering as an acted turn),
        // and the telegraph is redrawn after the brace is cleared so
        // `updateIntentText` shows the unbraced number and the fresh ash
        // warning instead of a stale one.
        this.resolveSulfurAsh();
        this.playerDefending = false;
        this.updateIntentText();
        this.startPlayerTurn();
        return;
      }

      // Execute exactly the move shown above the enemy. The E2E seam rewrites
      // the label when set, so `this.intent` is already 'attack' in that case.
      const executedIntent = this.intent;
      this._forceNextEnemyAttack = false;

      if (executedIntent === 'defend') {
        this.enemyDefending = true;
        this.addLog(`${this.enemy.name} braces for impact!`);
        this.playDefendEffect('enemy');
      } else {
        this.enemyDefending = false;
        if (executedIntent === 'rest') {
          const healed = restHeal(this.enemy.hp, this.enemy.maxHp) - this.enemy.hp;
          this.enemy.hp += healed;
          this.addLog(`${this.enemy.name} rests and recovers ${healed} HP!`);
          this.spawnDamageNumber('enemy', healed, true);
        } else {
          this.playAttackAnimation('enemy');

          const defense = this.player.defense;
          const apexProfile = executedIntent === 'apex' ? this.bossProfile() : undefined;
          let baseDamage = executedIntent === 'heavy'
            ? this.enemy.attack * HEAVY_MULTIPLIER
            : executedIntent === 'apex'
              ? this.enemy.attack * (apexProfile?.apexMultiplier ?? 2.2)
              : this.enemy.attack;
          const weakened = this.enemy.statusEffects.some((e) => e.type === StatusEffectType.WEAKENED);
          if (weakened) {
            baseDamage *= 0.7;
            this.logPassive('Weakened', `${this.enemy.name}'s strike is 30% weaker`);
          }
          const incoming = this.passiveContext('attack', executedIntent);
          const reduction = this.kit.passive?.incomingDamageMultiplier?.(incoming) ?? 1;
          if (reduction < 1) {
            baseDamage *= reduction;
            this.logPassive(this.kit.passive!.name, 'incoming strike reduced');
            if (this.playerDinosaur === DinosaurType.TYRANNOSAURUS) this.apexIntimidateUsed = true;
          }
          const roll = this.rng.nextFloat(DAMAGE_VARIANCE_MIN, DAMAGE_VARIANCE_MAX);
          let preMitigation = Math.max(1, Math.floor(baseDamage * (100 / (100 + defense)) * roll));
          const tiny = this.kit.passive?.incomingDamage?.(preMitigation, this.rng, executedIntent);
          if (tiny?.procced) {
            preMitigation = tiny.damage;
            this.logPassive(this.kit.passive!.name, 'damage halved');
          }
          const rolled = this.playerDefending ? defendedDamage(preMitigation) : preMitigation;

          // ON_HIT traits: damage reduction (iron scales) and reflect (thorned skin).
          const onHit = resolveOnHit(this.player.traits, rolled);
          let damage = onHit.damageTaken;
          const kitThorns = this.kit.passive?.thorns?.(
            baseDamage, defense, roll, this.playerDefending, executedIntent
          ) ?? 0;
          if (kitThorns > 0 && this.enemy.hp > 0) {
            this.enemy.hp = Math.max(0, this.enemy.hp - kitThorns);
            this.checkBossPhase2();
            this.logPassive(this.kit.passive!.name, `${kitThorns} reflected damage`);
            this.spawnDamageNumber('enemy', kitThorns);
          }

          this.player.hp = Math.max(0, this.player.hp - damage);
          Sfx.getInstance().play('playerHit');
          const verb = executedIntent === 'apex'
            ? `unleashes ${apexProfile?.apexName ?? 'an apex attack'}`
            : executedIntent === 'heavy'
              ? 'unleashes a heavy attack'
              : 'attacks';
          this.addLog(`${this.enemy.name} ${verb} for ${damage} damage!`);
          this.spawnDamageNumber('player', damage);
          if (onHit.reduced > 0) this.addLog(`Your armor absorbs ${onHit.reduced}!`);
          if (onHit.reflected > 0) {
            this.enemy.hp = Math.max(0, this.enemy.hp - onHit.reflected);
            this.checkBossPhase2();
            this.addLog(`${this.enemy.name} takes ${onHit.reflected} reflected damage!`);
            this.spawnDamageNumber('enemy', onHit.reflected);
          }
          this.playHitEffect('player');
        }
      }
      
      // Sulfur Ash resolves at the end of the enemy's turn, after its action
      // but BEFORE the player's brace flag is reset. Environmental damage is
      // not an enemy hit: no resolveOnHit reflect, enemies take none.
      this.resolveSulfurAsh();

      // Braced apex: the boss is braced/open for the player's entire next turn.
      if (executedIntent === 'apex') {
        if (this.playerDefending) {
          this.applyStatusEffect(this.enemy, StatusEffectType.EXPOSED, EXPOSED_DURATION);
          this.addLog(`${this.enemy.name} is EXPOSED! Its DEF drops 35% for your next strike.`);
        } else {
          const bonus = this.bossProfile()?.bonusStatus;
          if (bonus && this.player.hp > 0) {
            this.applyStatusEffect(this.player, StatusEffectType.BLEEDING, bonus.duration);
          }
        }
      }

      // Reset player defending status for next turn
      this.playerDefending = false;
      
      this.updateCombatUI();
      
      if (this.player.hp <= 0) {
        this.defeat();
      } else if (this.enemy.hp <= 0) {
        this.victory();
      } else {
        // Immediately telegraph the next move from the action just executed.
        // Apex cadence (and the pending first apex) outrank the low-HP turtle.
        const chosen = chooseIntent(
          { hp: this.enemy.hp, maxHp: this.enemy.maxHp, previousIntent: executedIntent },
          this.rng
        );
        const next = nextBossIntent(
          this.bossPhase,
          executedIntent,
          chosen,
          this.bossProfile() !== undefined
        );
        this.intent = next.intent;
        this.bossPhase = next.boss;
        this.updateIntentText();
        this.startPlayerTurn();
      }
      
      // Update turn counter
      const turnText = this.children.getByName('turnText') as Phaser.GameObjects.Text;
      if (turnText) {
        turnText.setText(`Turn ${this.turn}`);
      }
      // The turn just advanced: turn-scoped prices (Pteranodon's free turn 1),
      // cooldown labels and the portrait deck must all re-render together.
      this.updateActionButtons();
      refreshPortraitBinding();
    });
  }

  /** Status-effect badges for the HTML deck (canvas status text is hidden). */
  private static statusBadges(
    prefix: string,
    effects: StatusEffect[],
    tone: 'info' | 'warning'
  ): Array<{ text: string; tone: 'info' | 'warning' }> {
    return effects.map((effect) => ({
      text: `${prefix} ${effect.name.toUpperCase()} (${effect.remainingDuration})`,
      tone
    }));
  }

  /**
   * Portrait companion binding. The provider is re-read on every state change,
   * so intent, vitals, costs and enabled actions always mirror the same live
   * game state the canvas buttons use. Every action calls the same handler as
   * the desktop button/keyboard — no duplicate decision pipeline.
   */
  /**
   * Compact landscape canvas chrome the HTML deck replaces: the '?' field
   * guide pill is carried by the deck's guide action. Everything else the
   * deck does not carry stays visible (its text is only suppressed while the
   * deck is readable and owns the screen).
   */
  compactCanvasChrome(): Array<Phaser.GameObjects.GameObject | undefined> {
    return [
      (this.children.getByName(
        "howtoButton",
      ) as Phaser.GameObjects.GameObject | null) ?? undefined,
    ];
  }

  getPortraitBinding(): () => PortraitSceneBinding {
    return () => {
      const profile = this.bossProfile();
      const intent = formatIntentLabel(
        this.intent,
        this.enemy.attack,
        this.player.defense,
        this.playerDefending,
        profile ? { apexMultiplier: profile.apexMultiplier, apexTag: profile.apexTag } : undefined
      );
      const canAct = this.playerCanAct && this.player.hp > 0 && this.enemy.hp > 0;
      const intentTone =
        this.intent === 'heavy' || this.intent === 'apex' ? 'danger' :
        this.intent === 'attack' ? 'warning' :
        this.intent === 'defend' ? 'info' : 'neutral';
      // formatIntentLabel already carries the INTENT: prefix; never repeat it
      // inside the structured badge.
      const intentValue = intent.replace(/^INTENT:\s*/i, '');
      const cooldown = this.player.abilityCooldown;
      const isBoss = this.nodeType === NodeType.BOSS;
      const ashWarning = shouldWarnSulfurAsh({ biome: this.biome, turn: this.turn });
      // Volcanic battles always carry an ash badge so the hazard is explained
      // from turn 1; the warning turn switches it to the danger tone.
      const ashBadge = this.biome === BiomeType.VOLCANIC_HIGHLANDS
        ? [{ text: ashWarning ? SULFUR_ASH_HUD : SULFUR_ASH_BIOME_BADGE, tone: ashWarning ? 'danger' as const : 'info' as const }]
        : [];
      return {
        scene: SCENE_KEYS.COMBAT,
        // Compact landscape carries the full readout, status, ability note,
        // log, guide and sound toggle; the portrait deck keeps its original
        // action-only copy and must not suppress canvas text it omits.
        readable: isCompactLandscape(),
        title: 'COMBAT',
        // Compact text mirror: keeps turn/intent/vitals readable by assistive
        // tech and by the earlier e2e probes; the structured rows below carry
        // the visual hierarchy.
        decision:
          `T${this.turn} · ${intent} · ` +
          `You ${this.player.hp}/${this.player.maxHp} HP ${this.player.stamina}/${this.player.maxStamina} STA · ` +
          `Enemy ${this.enemy.hp}/${this.enemy.maxHp} HP · ${biomeName(this.biome)} (${biomeAccentColor(this.biome)})`,
        readout: {
          badges: [
            { text: `TURN ${this.turn}`, tone: 'neutral' },
            { text: `ENEMY INTENT: ${intentValue}`, tone: intentTone },
            ...(SHIPPED_BIOMES.includes(this.biome)
              ? [{ text: `BIOME: ${biomeShortLabel(this.biome).replace(' ↔', '')}`, tone: 'info' as const }]
              : []),
            ...ashBadge,
            // Canvas status text is suppressed in compact mode; carry the same
            // effects (and their remaining turns) as readable badges.
            ...CombatScene.statusBadges('YOU', this.player.statusEffects, 'info'),
            ...CombatScene.statusBadges('ENEMY', this.enemy.statusEffects, 'warning')
          ],
          vitals: [
            {
              label: 'YOU · HP',
              value: `${this.player.hp}/${this.player.maxHp}`,
              current: this.player.hp,
              max: this.player.maxHp,
              tone: 'hp'
            },
            {
              label: 'STA',
              value: `${this.player.stamina}/${this.player.maxStamina}`,
              current: this.player.stamina,
              max: this.player.maxStamina,
              tone: 'stamina'
            },
            {
              label: `ENEMY · ${this.enemy.name}`.toUpperCase(),
              value: `${this.enemy.hp}/${this.enemy.maxHp}`,
              current: this.enemy.hp,
              max: this.enemy.maxHp,
              tone: 'enemy'
            }
          ],
          log: this.combatLog.slice(-2)
        },
        actions: [
          {
            id: 'attack',
            label: 'ATTACK',
            subLabel: `${this.attackCost()} STA`,
            enabled: canAct && this.player.stamina >= this.attackCost(),
            activate: () => this.actionCallbacks.attack()
          },
          {
            id: 'defend',
            label: 'DEFEND',
            subLabel: `+${DEFEND_STAMINA_RECOVERY} STA`,
            enabled: canAct,
            activate: () => this.actionCallbacks.defend()
          },
          {
            id: 'ability',
            label: this.kit.ability.shortLabel,
            subLabel: cooldown > 0 ? `CD: ${cooldown}` : `${this.abilityCost()} STA`,
            enabled: canAct && cooldown === 0 && this.player.stamina >= this.abilityCost(),
            activate: () => this.actionCallbacks.ability()
          },
          {
            id: 'flee',
            label: isBoss ? 'NO FLEE' : 'FLEE',
            subLabel: isBoss ? 'BOSS' : 'SECONDARY',
            enabled: canAct && !isBoss,
            activate: () => this.actionCallbacks.flee()
          },
          // Compact landscape hides the canvas guide/sound controls; the
          // portrait deck keeps its four 2x2 actions on screen unscrolled.
          ...(isCompactLandscape()
            ? [portraitGuideAction(this, SCENE_KEYS.COMBAT), portraitSoundAction()]
            : [])
        ],
        // The canvas ability tooltip is suppressed in compact landscape; carry
        // its full effect/cost/cooldown in the deck's scrollable copy instead.
        // Portrait keeps the portrait deck's original height (four actions on
        // screen without scrolling) and still shows the canvas tooltip.
        content: isCompactLandscape()
          ? (() => {
              const tip = this.abilityTooltip();
              return [{
                heading: `${tip.title.toUpperCase()} — ABILITY`,
                text: `${tip.description} Cost: ${tip.cost}. ${tip.warning ?? ''}`.trim()
              }];
            })()
          : undefined
      };
    };
  }

  private updateCombatUI(): void {
    // Update health bars and text
    const playerHealthFill = this.children.getByName('playerHealthFill') as Phaser.GameObjects.Rectangle;
    const playerHealthText = this.children.getByName('playerHealthText') as Phaser.GameObjects.Text;
    const enemyHealthFill = this.children.getByName('enemyHealthFill') as Phaser.GameObjects.Rectangle;
    const enemyHealthText = this.children.getByName('enemyHealthText') as Phaser.GameObjects.Text;
    const staminaFill = this.children.getByName('playerStaminaFill') as Phaser.GameObjects.Rectangle;
    const staminaText = this.children.getByName('playerStaminaText') as Phaser.GameObjects.Text;
    
    if (playerHealthFill) {
      const width = (this.player.hp / this.player.maxHp) * 200;
      playerHealthFill.setSize(width, 16);
      playerHealthFill.x = 250 - 200 / 2 + width / 2;
    }
    if (playerHealthText) {
      playerHealthText.setText(`${this.player.hp}/${this.player.maxHp}`);
    }
    
    if (enemyHealthFill) {
      const width = (this.enemy.hp / this.enemy.maxHp) * 200;
      enemyHealthFill.setSize(width, 16);
      enemyHealthFill.x = (GAME_CONFIG.WIDTH - 250) - 200 / 2 + width / 2;
    }
    if (enemyHealthText) {
      enemyHealthText.setText(`${this.enemy.hp}/${this.enemy.maxHp}`);
    }
    
    if (staminaFill) {
      const width = (this.player.stamina / this.player.maxStamina) * 200;
      staminaFill.setSize(width, 11);
      staminaFill.x = 250 - 200 / 2 + width / 2;
    }
    if (staminaText) {
      staminaText.setText(`STA: ${this.player.stamina}/${this.player.maxStamina}`);
    }
    
    // Update status effects display
    const playerStatusText = this.children.getByName('playerStatusText') as Phaser.GameObjects.Text;
    const enemyStatusText = this.children.getByName('enemyStatusText') as Phaser.GameObjects.Text;
    
    if (playerStatusText) {
      const effects = this.player.statusEffects.map(e => `${e.name}(${e.remainingDuration})`).join(' ');
      playerStatusText.setText(effects);
    }
    
    if (enemyStatusText) {
      const effects = this.enemy.statusEffects.map(e => `${e.name}(${e.remainingDuration})`).join(' ');
      enemyStatusText.setText(effects);
      // EXPOSED ending closes its hover card too: a keyboard player must not
      // be left reading counterplay copy for a window that already shut.
      if (!this.enemy.statusEffects.some(e => e.type === StatusEffectType.EXPOSED)) {
        this.hideExposedTooltip();
      }
    }

    // Keep the saved run truthful after every combat action. A reload mid-fight
    // cannot resume the exact turn, but the map must not silently roll back the
    // HP/stamina the player actually spent getting here.
    GameStateManager.getInstance().updatePlayerStats(this.player.hp, this.player.stamina);
    this.updateActionButtons();
    refreshPortraitBinding();
  }

  private victory(): void {
    Sfx.getInstance().play('victory');
    this.addLog('Enemy defeated! VICTORY!');

    // ON_KILL traits (scavenger) heal before the vitals are saved.
    const killHeal = resolveOnKillHeal(this.player.traits, this.player.hp, this.player.maxHp);
    if (killHeal > 0) {
      this.player.hp += killHeal;
      this.addLog(`You feast and heal ${killHeal} HP!`);
      this.spawnDamageNumber('player', killHeal, true);
      this.updateCombatUI();
    }
    
    // Update GameStateManager with current health/stamina
    GameStateManager.getInstance().updatePlayerStats(this.player.hp, this.player.stamina);
    
    // Unlock Codex Entry
    if (this.enemy && this.enemy.id) {
      GameStateManager.getInstance().unlockCodexEntry(this.enemy.id);
    }

    // Count the win so the run summary is truthful.
    GameStateManager.getInstance().recordCombatWin();

    // Commit the node now that the fight is won: marks it visited, unlocks the
    // next column and saves once. Deferred from MapScene.selectNode so a reload
    // mid-fight replays the fight instead of skipping it.
    if (this.nodeId) {
      GameStateManager.getInstance().completeCombatNode(this.nodeId);
    }

    // Calculate rewards: deterministic payout from the chosen enemy's own data.
    const fossilsEarned = fossilPayout(this.biome, this.enemyFossilReward);
    const experienceGained = 10 + (this.nodeType === 'elite' ? 15 : 0) + (this.nodeType === 'boss' ? 30 : 0);
    
    // Add fossils to run
    GameStateManager.getInstance().updateResources(fossilsEarned);
    if (fossilsEarned > 0) Sfx.getInstance().play('fossilPickup');

    const isBossVictory = this.nodeType === NodeType.BOSS;
    const manager = GameStateManager.getInstance();
    const activeRun = manager.getCurrentRun();
    const victorySummary: VictorySummary = activeRun
      ? buildVictorySummary(activeRun)
      : {
          dinosaur: this.playerDinosaur,
          depth: this.nodeId ? depthFromNodeId(this.nodeId) : 1,
          combatsWon: 1,
          fossilsCollected: fossilsEarned,
          runDurationMs: 0,
        };
    
    this.time.delayedCall(1500, () => {
      if (isBossVictory) {
        // Win state: record a victory (not a death) and clear the current run.
        manager.endRun(true);
        fadeToScene(this, SCENE_KEYS.VICTORY, victorySummary);
        return;
      }

      fadeToScene(this, SCENE_KEYS.REWARDS, {
        dinosaur: this.playerDinosaur,
        nodeId: this.nodeId,
        enemyName: this.enemy.name,
        fossilsEarned: fossilsEarned,
        experienceGained: experienceGained,
        combatTurns: this.turn
      });
    });
  }

  private defeat(): void {
    Sfx.getInstance().play('defeat');
    this.addLog('You have been defeated...');
    
    // Get run stats before clearing
    const run = GameStateManager.getInstance().getCurrentRun();
    const depth = run?.depth || 0;
    const combatsWon = run?.combatsWon || 0;
    const fossilsCollected = run?.fossilsCollected || 0;
    const runDuration = run ? Date.now() - run.startTime : 0;
    
    // Clear current run
    GameStateManager.getInstance().clearCurrentRun();
    
    this.time.delayedCall(1500, () => {
      fadeToScene(this, SCENE_KEYS.GAME_OVER, {
        enemyName: this.enemy.name,
        depth: depth,
        combatsWon: combatsWon,
        fossilsCollected: fossilsCollected,
        turnsInCombat: this.turn,
        runDuration: runDuration
      });
    });
  }

  /** Fire-and-forget visuals: turn timing never waits on these tweens. */
  private playHitEffect(target: 'player' | 'enemy'): void {
    const sprite = this.spriteFor(target);
    if (!sprite) return;

    if (this.reducedMotion) {
      // No shake, particles or movement: a brief tint flash only.
      this.flashArt(sprite, 0xff4d4d);
      return;
    }

    this.cameras.main.shake(200, 0.01);

    // Brief flicker that always settles at full opacity.
    this.tweens.add({
      targets: sprite,
      alpha: 0.35,
      duration: 50,
      yoyo: true,
      repeat: 1,
      onComplete: () => sprite.setAlpha(1),
      onStop: () => sprite.setAlpha(1)
    });
    this.flashArt(sprite, 0xff4d4d);

    // Small recoil away from the attacker.
    this.nudgeArt(sprite, target === 'player' ? -10 : 10, 80);

    const particles = this.add.particles(sprite.x, sprite.y, 'pixel', {
      speed: { min: 50, max: 150 },
      angle: { min: 0, max: 360 },
      scale: { start: 1, end: 0 },
      lifespan: 500,
      quantity: 10,
      tint: 0xff0000
    });
    this.time.delayedCall(500, () => particles.destroy());
  }

  private playAttackAnimation(attacker: 'player' | 'enemy'): void {
    const sprite = this.spriteFor(attacker);
    if (!sprite) return;
    if (this.reducedMotion) {
      this.flashArt(sprite, 0xffffff);
      return;
    }
    this.nudgeArt(sprite, attacker === 'player' ? 50 : -50, 100);
  }
}