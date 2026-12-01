import Phaser from 'phaser';
import { SCENE_KEYS, GAME_CONFIG, hexToColorString } from '../utils/Constants';
import { DinosaurType } from '../types/Dinosaur.types';
import { NodeType } from '../types/Encounter.types';
import { StatusEffect, StatusEffectType } from '../types/Combat.types';
import dinosaursData from '../data/dinosaurs.json';
import { GameStateManager } from '../managers/GameStateManager';
import { COMBAT_TOOLTIPS } from '../utils/TooltipHelper';
import { buildVictorySummary, depthFromNodeId } from '../utils/RunCompletion';
import { VictorySummary } from '../types/Victory.types';
import { getRunMaxStats } from '../utils/RunStats';
import { SeededRandom } from '../utils/SeededRandom';
import { createCombatRng } from '../utils/CombatRandom';
import { scaleEnemy, selectEnemy } from '../systems/EnemySelection';
import {
  abilityDamage,
  chooseIntent,
  defendedDefense,
  formatIntentLabel,
  HEAVY_MULTIPLIER,
  restHeal,
  rollDamage,
  ABILITY_BLEED_CHANCE,
  ABILITY_COOLDOWN_TURNS,
  ABILITY_STAMINA_COST,
  ATTACK_STAMINA_COST,
  DEFEND_STAMINA_RECOVERY,
  STATUS_DURATION,
  STATUS_TICK_DAMAGE,
  tickStatuses,
  type CombatStatusType,
  type EnemyIntent,
} from '../systems/CombatRules';
import {
  passiveStatBonuses,
  resolveAttackValue,
  resolveOnAttack,
  resolveOnHit,
  resolveOnKillHeal,
  resolveTurnStartHeal,
} from '../systems/TraitEffects';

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
  private enemyId!: string;
  private nodeType!: NodeType;
  private nodeId?: string;
  /** One-based encounter depth from the node id, used for pools and scaling. */
  private depth: number = 1;
  /** Deterministic fossil payout from the selected enemy's rewards.fossils. */
  private enemyFossilReward: number = 0;
  private difficultyLabel: string = '';
  private difficultyColor: number = 0x4a9d5f;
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
  /** The action currently shown above the enemy, executed verbatim next turn. */
  private intent: EnemyIntent = 'attack';
  private enemyIntentText?: Phaser.GameObjects.Text;
  private actionCallbacks: Record<string, () => void> = {};

  constructor() {
    super({ key: SCENE_KEYS.COMBAT });
  }

  init(data: { dinosaur: DinosaurType; enemy: string; nodeType?: NodeType; nodeId?: string; traits?: string[] }): void {
    this.playerDinosaur = data.dinosaur;
    this.enemyId = data.enemy || 'allosaurus';
    this.nodeType = data.nodeType || NodeType.COMBAT;
    this.nodeId = data.nodeId;
    this.forceNextEnemyAttack = false;
    this.intent = 'attack';
    this.enemyIntentText = undefined;

    const run = GameStateManager.getInstance().getCurrentRun();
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
    const enemyData = selectEnemy(this.depth, this.nodeType, this.rng, this.enemyId);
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
    // Phaser reuses scene instances; never inherit a lock from a prior fight.
    this.playerCanAct = true;
    
    // Fade in
    this.cameras.main.fadeIn(300);
    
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

    // Combat log
    this.createCombatLog();
    
    // Turn indicator
    this.createTurnIndicator(WIDTH, HEIGHT);
    
    // Add initial log entry
    this.addLog(`Combat begins! ${this.player.name} vs ${this.enemy.name}`);
  }

  private createCombatBackground(width: number, height: number): void {
    const graphics = this.add.graphics();
    
    // Dark combat arena gradient
    for (let i = 0; i < 20; i++) {
      const t = i / 20;
      const r = Math.floor(26 + (10 * t));
      const g = Math.floor(36 + (6 * t));
      const b = Math.floor(26 + (10 * t));
      graphics.fillStyle(Phaser.Display.Color.GetColor(r, g, b), 1);
      graphics.fillRect(0, (height / 20) * i, width, height / 20 + 1);
    }
    
    // Arena floor line
    graphics.lineStyle(2, 0x3a4a3a, 0.5);
    graphics.lineBetween(100, height / 2 + 100, width - 100, height / 2 + 100);
    
    // Atmospheric dust particles
    this.add.particles(width / 2, height / 2, 'pixel', {
      x: { min: 0, max: width },
      y: { min: 0, max: height },
      speed: { min: 3, max: 10 },
      angle: { min: 0, max: 360 },
      scale: { start: 0.3, end: 0.1 },
      alpha: { start: 0.2, end: 0 },
      lifespan: 6000,
      frequency: 300,
      quantity: 1,
      tint: [0x4a9d5f, 0x3d7a4d]
    });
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
      height / 2 - 132,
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
    this.enemyIntentText.setText(
      formatIntentLabel(this.intent, this.enemy.attack, this.player.defense, this.playerDefending)
    );
    const threatColors: Record<EnemyIntent, string> = {
      attack: '#ffb453',
      heavy: '#ff4d4d',
      defend: '#5fa8ff',
      rest: '#73d99a'
    };
    this.enemyIntentText.setColor(threatColors[this.intent]);
  }

  private createVsSeparator(width: number, height: number): void {
    // VS circle background
    const vsBg = this.add.circle(width / 2, height / 2 - 40, 35, 0x1a1a1a, 1);
    vsBg.setStrokeStyle(3, 0x4a4a4a);
    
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
    
    // Combatant platform
    const platform = this.add.ellipse(x, y + 60, 140, 30, 0x2a2a2a, 0.5);
    platform.setStrokeStyle(2, color, 0.3);
    
    // Dinosaur silhouette graphic instead of emoji
    const dinoGraphic = this.createDinoSilhouette(x, y - 60, combatant.name.toLowerCase(), isPlayer ? 0x4a9d5f : 0xd94a3d);
    dinoGraphic.setName(isPlayer ? 'playerSprite' : 'enemySprite');
    
    // Name with background
    const nameBg = this.add.rectangle(x, y + 90, 180, 30, 0x1a1a1a, 0.8);
    nameBg.setStrokeStyle(1, color, 0.5);
    
    this.add.text(x, y + 90, combatant.name.toUpperCase(), {
      fontSize: '18px',
      color: isPlayer ? '#4a9d5f' : '#d94a3d',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
    
    // Status Effects Text
    this.add.text(x, y + 115, '', {
      fontSize: '12px',
      color: '#ffd43b',
      fontFamily: 'Courier New, monospace'
    }).setOrigin(0.5).setName(isPlayer ? 'playerStatusText' : 'enemyStatusText');
    
    // Health bar
    this.createHealthBar(x, y + 135, combatant.hp, combatant.maxHp, isPlayer);
    
    if (isPlayer) {
      // Stamina bar
      this.createStaminaBar(x, y + 160, combatant.stamina, combatant.maxStamina);
    }
  }

  private createDinoSilhouette(x: number, y: number, name: string, color: number): Phaser.GameObjects.Graphics {
    const graphics = this.add.graphics();
    graphics.setPosition(x, y);
    graphics.fillStyle(color, 1);
    
    // Draw dinosaur silhouette based on name (simple shapes)
    const scale = 1.5;
    
    if (name.includes('deinonychus') || name.includes('velociraptor')) {
      // Raptor shape
      graphics.beginPath();
      graphics.moveTo(-30 * scale, 20 * scale);
      graphics.lineTo(-20 * scale, -10 * scale);
      graphics.lineTo(0, -25 * scale);
      graphics.lineTo(20 * scale, -15 * scale);
      graphics.lineTo(30 * scale, 0);
      graphics.lineTo(40 * scale, 5 * scale);
      graphics.lineTo(30 * scale, 15 * scale);
      graphics.lineTo(10 * scale, 20 * scale);
      graphics.lineTo(-10 * scale, 25 * scale);
      graphics.closePath();
      graphics.fill();
    } else if (name.includes('ankylosaurus')) {
      // Armored tank shape
      graphics.fillEllipse(0, 0, 60 * scale, 35 * scale);
      graphics.fillCircle(-25 * scale, -5 * scale, 12 * scale);
      graphics.fillCircle(30 * scale, 5 * scale, 15 * scale);
    } else if (name.includes('pteranodon')) {
      // Flying shape
      graphics.beginPath();
      graphics.moveTo(-40 * scale, 0);
      graphics.lineTo(-20 * scale, -20 * scale);
      graphics.lineTo(0, -5 * scale);
      graphics.lineTo(20 * scale, -20 * scale);
      graphics.lineTo(40 * scale, 0);
      graphics.lineTo(20 * scale, 10 * scale);
      graphics.lineTo(-20 * scale, 10 * scale);
      graphics.closePath();
      graphics.fill();
    } else {
      // Generic dinosaur/theropod shape
      graphics.beginPath();
      graphics.moveTo(-25 * scale, 25 * scale);
      graphics.lineTo(-20 * scale, 0);
      graphics.lineTo(-10 * scale, -20 * scale);
      graphics.lineTo(10 * scale, -25 * scale);
      graphics.lineTo(25 * scale, -15 * scale);
      graphics.lineTo(30 * scale, 0);
      graphics.lineTo(25 * scale, 20 * scale);
      graphics.lineTo(0, 25 * scale);
      graphics.closePath();
      graphics.fill();
    }
    
    // Add eye
    graphics.fillStyle(0xffffff, 1);
    graphics.fillCircle(-5 * scale, -10 * scale, 4 * scale);
    graphics.fillStyle(0x000000, 1);
    graphics.fillCircle(-4 * scale, -10 * scale, 2 * scale);
    
    return graphics;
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
  }

  private createStaminaBar(x: number, y: number, current: number, max: number): void {
    const width = 200;
    const height = 15;
    
    // Background
    const bg = this.add.rectangle(x, y, width, height, 0x2a2a2a);
    bg.setStrokeStyle(2, 0x4a8bd9);
    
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
    const buttonY = GAME_CONFIG.HEIGHT - 180;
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
    
    // Ability button with stamina cost display (no emoji)
    this.createActionButton(startX + buttonSpacing * 2, buttonY, 'ABILITY', '30 STA', 'ability', 0xffd43b, this.actionCallbacks.ability);
    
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
      fontSize: '16px',
      color: `#${accentColor.toString(16).padStart(6, '0')}`,
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    }).setOrigin(0.5);
    
    container.add([shadow, bg, accent, button]);
    container.setSize(buttonWidth, buttonHeight);
    
    // Cost indicator below button
    if (costText) {
      const costIndicator = this.add.text(0, buttonHeight/2 + 12, costText, {
        fontSize: '11px',
        color: hexToColorString(GAME_CONFIG.COLORS.TEXT_MUTED),
        fontFamily: 'Courier New, monospace'
      }).setOrigin(0.5);
      container.add(costIndicator);
    }
    
    // Make interactive
    bg.setInteractive({ useHandCursor: true });
    
    bg.on('pointerover', () => {
      bg.setFillStyle(accentColor, 0.2);
      button.setColor('#ffffff');
      this.tweens.add({
        targets: container,
        scaleX: 1.05,
        scaleY: 1.05,
        duration: 100
      });
      this.showActionTooltip(x, y - 80, actionType);
    });
    
    bg.on('pointerout', () => {
      bg.setFillStyle(0x1a1a1a, 1);
      button.setColor(`#${accentColor.toString(16).padStart(6, '0')}`);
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
      }).setOrigin(0, 0.5);
    });
  }

  private showActionTooltip(x: number, y: number, actionType: string): void {
    // Remove existing tooltip
    this.hideActionTooltip();
    
    // Use centralized tooltip definitions from TooltipHelper
    const tooltipData = COMBAT_TOOLTIPS[actionType as keyof typeof COMBAT_TOOLTIPS];
    if (!tooltipData) return;
    
    const container = this.add.container(x, y);
    container.setName('actionTooltip');
    container.setDepth(100);
    
    // Background
    const bg = this.add.rectangle(0, 0, 220, 80, GAME_CONFIG.COLORS.BACKGROUND, 0.95);
    bg.setStrokeStyle(2, GAME_CONFIG.COLORS.PRIMARY);
    
    // Title
    const title = this.add.text(-100, -30, tooltipData.title, {
      fontSize: '16px',
      color: hexToColorString(GAME_CONFIG.COLORS.PRIMARY),
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    });
    
    // Description (shortened for in-game display)
    const shortDesc = tooltipData.description.split('.')[0] + '.';
    const desc = this.add.text(-100, -8, shortDesc, {
      fontSize: '12px',
      color: hexToColorString(GAME_CONFIG.COLORS.TEXT_SECONDARY),
      fontFamily: 'Courier New, monospace',
      wordWrap: { width: 200 }
    });
    
    // Extra info (cost/warning) - use type assertion to handle optional properties
    const tipWithOptional = tooltipData as { 
      warning?: string; 
      cost?: string; 
      title: string; 
      description: string; 
      shortcut: string; 
    };
    const extraInfo = tipWithOptional.warning 
      ? `⚠ ${tipWithOptional.warning}` 
      : (tipWithOptional.cost ? `Cost: ${tipWithOptional.cost}` : '');
    const extraText = extraInfo ? this.add.text(-100, 18, extraInfo, {
      fontSize: '11px',
      color: tipWithOptional.warning 
        ? hexToColorString(GAME_CONFIG.COLORS.WARNING) 
        : hexToColorString(GAME_CONFIG.COLORS.INFO),
      fontFamily: 'Courier New, monospace'
    }) : null;
    
    container.add([bg, title, desc]);
    if (extraText) container.add(extraText);
    
    // Fade in
    container.setAlpha(0);
    this.tweens.add({
      targets: container,
      alpha: 1,
      duration: 100,
      ease: 'Power2'
    });
  }

  private hideActionTooltip(): void {
    const tooltip = this.children.getByName('actionTooltip');
    if (tooltip) {
      tooltip.destroy();
    }
  }

  private createCombatLog(): void {
    const x = 50;
    const y = 120;
    
    this.add.text(x, y, 'COMBAT LOG:', {
      fontSize: '18px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold'
    });
    
    this.add.rectangle(x + 200, y + 100, 380, 180, 0x2a2a2a)
      .setStrokeStyle(2, 0x4a9d5f)
      .setOrigin(0.5);
    
    this.add.text(x + 10, y + 20, '', {
      fontSize: '14px',
      color: '#cccccc',
      fontFamily: 'Courier New, monospace',
      wordWrap: { width: 360 },
      lineSpacing: 5
    }).setName('combatLogText');
  }

  private addLog(message: string): void {
    this.combatLog.push(`[T${this.turn}] ${message}`);
    if (this.combatLog.length > 8) {
      this.combatLog.shift();
    }
    
    const logText = this.children.getByName('combatLogText') as Phaser.GameObjects.Text;
    if (logText) {
      logText.setText(this.combatLog.join('\n'));
    }
  }

  private processStatusEffects(combatant: Combatant): void {
    const before = combatant.statusEffects;
    // One shared tick engine with the headless sim (CombatRules.tickStatuses).
    const tick = tickStatuses(before, combatant.hp);

    for (const effect of before) {
      if (effect.type === StatusEffectType.BLEEDING || effect.type === StatusEffectType.POISONED) {
        const damage = effect.tickDamage || STATUS_TICK_DAMAGE[effect.type as CombatStatusType];
        this.addLog(`${combatant.name} takes ${damage} ${effect.name} damage!`);
      } else if (effect.type === StatusEffectType.STUNNED) {
        this.addLog(`${combatant.name} is stunned!`);
      }
      if (effect.remainingDuration <= 1) {
        this.addLog(`${combatant.name}'s ${effect.name} wore off.`);
      }
    }

    combatant.hp = tick.hp;
    combatant.statusEffects = tick.statuses;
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
    }
    for (const status of result.statuses) {
      this.addLog(`${status.trait} triggered!`);
      this.applyStatusEffect(this.enemy, status.type as StatusEffectType, status.duration);
    }
  }

  private playerAttack(): void {
    if (!this.playerCanAct) return;
    const staminaCost = ATTACK_STAMINA_COST;
    if (this.player.stamina < staminaCost) {
      this.addLog('Not enough stamina!');
      return;
    }
    this.playerCanAct = false;

    this.playAttackAnimation('player');
    
    // Calculate damage through the shared rules (no inline formula here).
    const defense = this.enemyDefending ? defendedDefense(this.enemy.defense) : this.enemy.defense;
    
    // Conditional attack traits (ambush, adrenaline, apex) via the pure resolver.
    const resolved = resolveAttackValue(this.player.traits, {
      baseAttack: this.player.attack,
      turn: this.turn,
      hp: this.player.hp,
      maxHp: this.player.maxHp,
      nodeType: this.nodeType
    });
    for (const name of resolved.active) this.addLog(`${name} active!`);

    const baseDamage = resolved.attack;
    const damage = rollDamage(this.rng, baseDamage, defense);
    
    this.enemy.hp = Math.max(0, this.enemy.hp - damage);
    this.player.stamina -= staminaCost;
    
    this.addLog(`You attack for ${damage} damage!`);
    this.playHitEffect('enemy');
    
    // ON_ATTACK traits (lifesteal, bleed, stun) with the damage just dealt.
    this.applyOnAttackTraits(damage);
    
    this.updateCombatUI();
    
    if (this.enemy.hp <= 0) {
      this.victory();
    } else {
      this.enemyTurn();
    }
  }

  private playerDefend(): void {
    if (!this.playerCanAct) return;
    this.playerCanAct = false;
    this.playerDefending = true;
    this.addLog('You brace for impact! (Defense UP)');
    
    // Recover some stamina
    this.player.stamina = Math.min(this.player.maxStamina, this.player.stamina + DEFEND_STAMINA_RECOVERY);
    this.updateCombatUI();
    this.enemyTurn();
  }

  private playerAbility(): void {
    if (!this.playerCanAct) return;
    if (this.player.abilityCooldown > 0) {
      this.addLog(`Ability on cooldown! (${this.player.abilityCooldown} turns)`);
      return;
    }

    const staminaCost = ABILITY_STAMINA_COST;
    if (this.player.stamina < staminaCost) {
      this.addLog('Not enough stamina!');
      return;
    }
    this.playerCanAct = false;

    // Ability: 1.5x attack through half defense, via the shared pure rules.
    const defense = this.enemyDefending ? defendedDefense(this.enemy.defense) : this.enemy.defense;
    const resolved = resolveAttackValue(this.player.traits, {
      baseAttack: this.player.attack,
      turn: this.turn,
      hp: this.player.hp,
      maxHp: this.player.maxHp,
      nodeType: this.nodeType
    });
    for (const name of resolved.active) this.addLog(`${name} active!`);
    const damage = abilityDamage(resolved.attack, defense);
    
    this.playAttackAnimation('player');
    
    this.enemy.hp = Math.max(0, this.enemy.hp - damage);
    this.player.stamina -= staminaCost;
    this.player.abilityCooldown = ABILITY_COOLDOWN_TURNS;
    
    this.addLog(`You use a special ability for ${damage} damage!`);
    this.playHitEffect('enemy');
    
    // Chance to apply Bleed
    if (this.rng.chance(ABILITY_BLEED_CHANCE)) {
      this.applyStatusEffect(this.enemy, StatusEffectType.BLEEDING, STATUS_DURATION);
    }
    this.applyOnAttackTraits(damage);
    
    this.updateCombatUI();
    
    if (this.enemy.hp <= 0) {
      this.victory();
    } else {
      this.enemyTurn();
    }
  }

  private playerFlee(): void {
    if (!this.playerCanAct) return;
    if (this.nodeType === NodeType.BOSS) {
      this.addLog('You cannot flee from the boss!');
      return;
    }
    this.playerCanAct = false;

    // Chance based on speed difference
    const speedDiff = this.player.speed - this.enemy.speed;
    const baseChance = 0.5;
    const fleeChance = Phaser.Math.Clamp(baseChance + (speedDiff * 0.05), 0.1, 0.9);
    
    if (this.rng.chance(fleeChance)) {
      this.addLog('You successfully flee from combat!');
      GameStateManager.getInstance().updatePlayerStats(this.player.hp, this.player.stamina);
      this.time.delayedCall(1000, () => {
        this.scene.start(SCENE_KEYS.MAP, { dinosaur: this.playerDinosaur });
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
      } else {
        this.enemyDefending = false;
        if (executedIntent === 'rest') {
          const healed = restHeal(this.enemy.hp, this.enemy.maxHp) - this.enemy.hp;
          this.enemy.hp += healed;
          this.addLog(`${this.enemy.name} rests and recovers ${healed} HP!`);
        } else {
          this.playAttackAnimation('enemy');

          const defense = this.player.defense;
          const baseDamage = executedIntent === 'heavy'
            ? this.enemy.attack * HEAVY_MULTIPLIER
            : this.enemy.attack;
          const rolled = rollDamage(this.rng, baseDamage, defense, this.playerDefending);

          // ON_HIT traits: damage reduction (iron scales) and reflect (thorned skin).
          const onHit = resolveOnHit(this.player.traits, rolled);
          const damage = onHit.damageTaken;

          this.player.hp = Math.max(0, this.player.hp - damage);
          const verb = executedIntent === 'heavy' ? 'unleashes a heavy attack' : 'attacks';
          this.addLog(`${this.enemy.name} ${verb} for ${damage} damage!`);
          if (onHit.reduced > 0) this.addLog(`Your armor absorbs ${onHit.reduced}!`);
          if (onHit.reflected > 0) {
            this.enemy.hp = Math.max(0, this.enemy.hp - onHit.reflected);
            this.addLog(`${this.enemy.name} takes ${onHit.reflected} reflected damage!`);
          }
          this.playHitEffect('player');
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
        this.intent = chooseIntent(
          { hp: this.enemy.hp, maxHp: this.enemy.maxHp, previousIntent: executedIntent },
          this.rng
        );
        this.updateIntentText();
        this.startPlayerTurn();
      }
      
      // Update turn counter
      const turnText = this.children.getByName('turnText') as Phaser.GameObjects.Text;
      if (turnText) {
        turnText.setText(`Turn ${this.turn}`);
      }
    });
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
    }

    // Keep the saved run truthful after every combat action. A reload mid-fight
    // cannot resume the exact turn, but the map must not silently roll back the
    // HP/stamina the player actually spent getting here.
    GameStateManager.getInstance().updatePlayerStats(this.player.hp, this.player.stamina);
  }

  private victory(): void {
    this.addLog('Enemy defeated! VICTORY!');

    // ON_KILL traits (scavenger) heal before the vitals are saved.
    const killHeal = resolveOnKillHeal(this.player.traits, this.player.hp, this.player.maxHp);
    if (killHeal > 0) {
      this.player.hp += killHeal;
      this.addLog(`You feast and heal ${killHeal} HP!`);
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
    const fossilsEarned = this.enemyFossilReward;
    const experienceGained = 10 + (this.nodeType === 'elite' ? 15 : 0) + (this.nodeType === 'boss' ? 30 : 0);
    
    // Add fossils to run
    GameStateManager.getInstance().updateResources(fossilsEarned);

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
        this.scene.start(SCENE_KEYS.VICTORY, victorySummary);
        return;
      }

      this.scene.start(SCENE_KEYS.REWARDS, {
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
      this.scene.start(SCENE_KEYS.GAME_OVER, {
        enemyName: this.enemy.name,
        depth: depth,
        combatsWon: combatsWon,
        fossilsCollected: fossilsCollected,
        turnsInCombat: this.turn,
        runDuration: runDuration
      });
    });
  }

  private playHitEffect(target: 'player' | 'enemy'): void {
    // Screen shake
    this.cameras.main.shake(200, 0.01);
    
    // Flash target
    const sprite = target === 'player' 
      ? this.children.getByName('playerSprite') as Phaser.GameObjects.Sprite
      : this.children.getByName('enemySprite') as Phaser.GameObjects.Sprite;
      
    if (sprite) {
      this.tweens.add({
        targets: sprite,
        alpha: 0,
        duration: 50,
        yoyo: true,
        repeat: 3
      });
      
      // Damage particles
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
  }

  private playAttackAnimation(attacker: 'player' | 'enemy'): void {
    const sprite = attacker === 'player'
      ? this.children.getByName('playerSprite') as Phaser.GameObjects.Sprite
      : this.children.getByName('enemySprite') as Phaser.GameObjects.Sprite;
      
    if (sprite) {
      const originalX = sprite.x;
      const forwardX = attacker === 'player' ? originalX + 50 : originalX - 50;
      
      this.tweens.add({
        targets: sprite,
        x: forwardX,
        duration: 100,
        yoyo: true,
        ease: 'Power1'
      });
    }
  }
}
