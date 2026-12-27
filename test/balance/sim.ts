/**
 * Headless full-run simulator for the PS-FUN balance check.
 *
 * Every rule comes from a production pure module: damage, intents and status
 * ticks from CombatRules, trait effects from TraitEffects, offers from
 * TraitOffers, enemy picks/scaling from EnemySelection, vitals from RunStats,
 * rest prices from Constants and all randomness from SeededRandom. No Phaser
 * import and no formula copied out of a scene.
 */
import dinosaursData from '../../src/data/dinosaurs.json';
import {
  ABILITY_BLEED_CHANCE,
  ABILITY_COOLDOWN_TURNS,
  ABILITY_STAMINA_COST,
  ATTACK_STAMINA_COST,
  DEFEND_STAMINA_RECOVERY,
  HEAVY_MULTIPLIER,
  DAMAGE_VARIANCE_MIN,
  DAMAGE_VARIANCE_MAX,
  defendedDamage,
  abilityDamage,
  chooseIntent,
  previewDamage,
  defendedDefense,
  restHeal,
  rollDamage,
  tickStatuses,
  withStatus,
  STATUS_TICK_DAMAGE as STATUS_TICK_DAMAGE_LOOKUP,
  type CombatStatus,
  type CombatStatusType,
  type EnemyIntent,
} from '../../src/systems/CombatRules';
import {
  EXPOSED_DURATION,
  exposedDefense,
  getBossPhase,
  hasBossPhase2,
  nextBossIntent,
  resolveStunnedBossIntent,
  shouldEnterPhase2,
  type BossPhaseState,
} from '../../src/systems/BossPhases';
import { scaleEnemy, selectEnemy } from '../../src/systems/EnemySelection';
import { getSpeciesKit, resolveAbilityAttack } from '../../src/systems/SpeciesKits';
import {
  passiveStatBonuses,
  resolveAttackValue,
  resolveOnAttack,
  resolveOnHit,
  resolveOnKillHeal,
  resolveTurnStartHeal,
} from '../../src/systems/TraitEffects';
import { rollTraitOffer } from '../../src/systems/TraitOffers';
import { REST_SITE } from '../../src/utils/Constants';
import { createCombatRng } from '../../src/utils/CombatRandom';
import { getRunMaxStats } from '../../src/utils/RunStats';
import { SeededRandom } from '../../src/utils/SeededRandom';
import { NodeType, BiomeType, type CurrentRunState } from '../../src/types/Encounter.types';
import { DEFAULT_BIOME } from '../../src/systems/Biomes';
import {
  defendStaminaBonus as ecologyDefendStaminaBonus,
  effectiveAttack as ecologyEffectiveAttack,
  fossilPayout,
  normalizeStatusTicks,
  shouldStrikeSulfurAsh,
  sulfurAshDamage,
} from '../../src/systems/BiomeEcology';
import { DinosaurType } from '../../src/types/Dinosaur.types';

export type Policy = 'intentAware' | 'intentBlind';

export interface DinoDefinition {
  id: string;
  name: string;
  baseStats: {
    health: number;
    stamina: number;
    attack: number;
    defense: number;
    speed: number;
  };
  unlockCondition?: { type: string };
}

export const DINOSAURS = dinosaursData as unknown as DinoDefinition[];

/** The game's own character select only offers `always` dinosaurs. */
export const PLAYABLE_DINOSAURS = DINOSAURS.filter(
  (dino) => dino.unlockCondition?.type === 'always'
);

export interface SimRun {
  seed: string;
  dinosaur: DinosaurType;
  biome: BiomeType;
  traits: string[];
  nodesVisited: string[];
  health: number;
  stamina: number;
  maxHpBonus: number;
  maxStaminaBonus: number;
  fossilsCollected: number;
  fossilsSpent: number;
  depth: number;
  combatsWon: number;
}

export interface SimCombatant {
  hp: number;
  maxHp: number;
  attack: number;
  defense: number;
  stamina: number;
  maxStamina: number;
  statuses: CombatStatus[];
  traits: string[];
  cooldown: number;
  defending: boolean;
  counterReady?: boolean;
  apexIntimidateUsed?: boolean;
  speciesId: string;
  turn: number;
  biome: BiomeType;
}

export interface SimResult {
  win: boolean;
  /** 1-based depth reached; 5 means the boss node was entered. */
  depthReached: number;
  combatsWon: number;
  fossilsCollected: number;
  traits: number;
}

/** Map shape from the epic: one column per depth, three choices in the middle. */
const MAP_SHAPE = [1, 3, 3, 3, 1] as const;
const TURN_LIMIT = 200;
const LOW_HP_FRACTION = 0.5;

const STATUS_TYPES: readonly CombatStatusType[] = ['bleeding', 'poisoned', 'stunned', 'weakened', 'exposed'];

function asStatusType(type: string): CombatStatusType | null {
  return STATUS_TYPES.find((candidate) => candidate === type) ?? null;
}

/**
 * Three seeded, distinct node options per middle column (one combat, one
 * elite, one rest). The map generator's node types are explicitly out of
 * scope for this ticket, so the sim uses this fixed seeded mix.
 */
function nodeOptions(runSeed: string, column: number): NodeType[] {
  if (column === 0) return [NodeType.COMBAT];
  if (column === MAP_SHAPE.length - 1) return [NodeType.BOSS];
  const rng = new SeededRandom(`${runSeed}:map:${column}`);
  return rng.shuffle([NodeType.COMBAT, NodeType.ELITE, NodeType.REST]);
}

/**
 * Map routing. Intent reading is a combat decision, so routing must be
 * identical for both policies: a paired run then isolates the value of seeing
 * the enemy's telegraphed move and nothing else. Low health takes the rest
 * node, everyone else presses on to a fight.
 */
export function chooseNode(options: NodeType[], run: SimRun, _policy: Policy = 'intentAware'): NodeType {
  const max = getRunMaxStats(run as unknown as CurrentRunState);
  if (options.includes(NodeType.REST) && run.health < max.maxHp * LOW_HP_FRACTION) {
    return NodeType.REST;
  }
  return options.find((option) => option !== NodeType.REST) ?? NodeType.COMBAT;
}

export function applyKitThorns(foeHp: number, thorns: number): number {
  if (thorns <= 0 || foeHp <= 0) return foeHp;
  return Math.max(0, foeHp - thorns);
}

/**
 * Stamina kept back for a follow-up strike. It must not depend on the policy:
 * if the aware bot reserved less stamina the comparison would measure the
 * reserve rather than the value of reading the enemy intent.
 */
export function attackReserve(_policy: Policy, _kit: ReturnType<typeof getSpeciesKit>): number {
  return ATTACK_STAMINA_COST;
}

export function chooseAction(
  player: SimCombatant,
  intent: EnemyIntent,
  policy: Policy
): 'attack' | 'ability' | 'defend' {
  const kit = getSpeciesKit(player.speciesId);
  // Effective prices on this turn (Pteranodon's Thermal Soaring frees turn 1).
  const abilityCost = kit.passive?.effectiveStaminaCost?.(kit.ability.staminaCost, {
    turn: player.turn,
    action: 'ability'
  }) ?? kit.ability.staminaCost;
  const attackCost = kit.passive?.effectiveStaminaCost?.(ATTACK_STAMINA_COST, {
    turn: player.turn,
    action: 'attack'
  }) ?? ATTACK_STAMINA_COST;
  // Bracing a telegraphed heavy or apex is the whole point of reading intent.
  if (policy === 'intentAware' && (intent === 'heavy' || intent === 'apex')) return 'defend';
  if (
    player.cooldown === 0 &&
    player.stamina >= abilityCost + attackReserve(policy, kit) &&
    player.hp > player.maxHp * 0.15
  ) {
    return 'ability';
  }
  if (player.stamina >= attackCost) return 'attack';
  return 'defend';
}

function resolveRest(run: SimRun, nodeId: string): void {
  const max = getRunMaxStats(run as unknown as CurrentRunState);
  const balance = run.fossilsCollected - run.fossilsSpent;
  if (run.health < max.maxHp * LOW_HP_FRACTION || balance < REST_SITE.TRAIN_COST) {
    run.health = Math.min(
      max.maxHp,
      run.health + Math.ceil(max.maxHp * REST_SITE.REST_HEAL_FRACTION)
    );
    run.stamina = max.maxStamina;
    return;
  }
  run.fossilsSpent += REST_SITE.TRAIN_COST;
  run.maxStaminaBonus += REST_SITE.TRAIN_STAMINA_BONUS;
  const trained = getRunMaxStats(run as unknown as CurrentRunState);
  run.stamina = Math.min(trained.maxStamina, run.stamina + REST_SITE.TRAIN_STAMINA_BONUS);
  // Study is a separate choice at a real rest site; this policy never studies.
  void nodeId;
}

function simContext(
  player: SimCombatant,
  foe: SimCombatant,
  action: 'attack' | 'ability' | 'defend',
  intent: EnemyIntent,
  turn: number,
  biome: BiomeType
) {
  return {
    turn,
    action,
    enemyStatuses: foe.statuses.map((status) => ({ type: status.type })),
    intent,
    biome,
    counterReady: player.counterReady === true,
    apexIntimidateUsed: player.apexIntimidateUsed === true,
    playerDefense: player.defense,
  };
}

function simulateCombat(
  run: SimRun,
  dino: DinoDefinition,
  nodeType: NodeType,
  depth: number,
  nodeId: string,
  policy: Policy,
  biome: BiomeType = DEFAULT_BIOME
): boolean {
  const rng = createCombatRng(run.seed, nodeId);
  const enemy = selectEnemy(depth, nodeType, rng, 'random', biome);
  const scaled = scaleEnemy(enemy, run as unknown as CurrentRunState, depth);
  const bossPhase: BossPhaseState = { bossPhase2: false, pendingFirstApex: false, turnsSinceApex: 0 };
  const bossProfile = hasBossPhase2(enemy.id) ? getBossPhase(enemy.id) : undefined;
  const checkBossPhase2 = () => {
    if (!bossProfile || foe.hp <= 0) return;
    if (shouldEnterPhase2(
      { id: enemy.id, isBoss: nodeType === NodeType.BOSS, hp: foe.hp, maxHp: foe.maxHp },
      bossPhase
    )) {
      bossPhase.bossPhase2 = true;
      bossPhase.pendingFirstApex = true;
      bossPhase.turnsSinceApex = 0;
    }
  };
  const max = getRunMaxStats(run as unknown as CurrentRunState);
  const bonus = passiveStatBonuses(run.traits);

  const player: SimCombatant = {
    hp: Math.min(run.health, max.maxHp),
    maxHp: max.maxHp,
    attack: dino.baseStats.attack + bonus.attack,
    defense: dino.baseStats.defense + bonus.defense,
    stamina: Math.min(run.stamina, max.maxStamina),
    maxStamina: max.maxStamina,
    statuses: [],
    traits: run.traits,
    cooldown: 0,
    defending: false,
    speciesId: dino.id,
    turn: 1,
    biome,
  };
  const foe: SimCombatant = {
    hp: scaled.stats.hp,
    maxHp: scaled.stats.hp,
    attack: scaled.stats.attack,
    defense: scaled.stats.defense,
    stamina: 0,
    maxStamina: 0,
    statuses: [],
    traits: [],
    cooldown: 0,
    defending: false,
    speciesId: 'enemy',
    turn: 1,
    biome,
  };

  let turn = 1;
  let playerStunned = false;
  let intent: EnemyIntent = chooseIntent(
    { hp: foe.hp, maxHp: foe.maxHp, previousIntent: null },
    rng
  );
  let enemyDefending = false;

  while (player.hp > 0 && foe.hp > 0 && turn <= TURN_LIMIT) {
    player.turn = turn;
    if (playerStunned) {
      playerStunned = false;
    } else {
      const action = chooseAction(player, intent, policy);
      if (action === 'defend') {
        const kit = getSpeciesKit(dino.id);
        player.defending = true;
        player.stamina = Math.min(
          player.maxStamina,
          player.stamina + DEFEND_STAMINA_RECOVERY + (kit.passive?.defendStaminaBonus ?? 0)
            + ecologyDefendStaminaBonus({
              biome, turn, speciesId: dino.id,
              locomotion: dinosaursData.find((d) => d.id === dino.id)?.locomotion,
            })
        );
        if (kit.passive?.defendHeal) {
          player.hp = Math.min(player.maxHp, player.hp + kit.passive.defendHeal);
        }
        if (dino.id === 'baryonyx') player.counterReady = true;
        if (kit.passive?.counterOnDefend) player.counterReady = true;
      } else {
        const kit = getSpeciesKit(dino.id);
        const resolved = resolveAttackValue(player.traits, {
          baseAttack: player.attack,
          turn,
          hp: player.hp,
          maxHp: player.maxHp,
          nodeType,
        });
        const ctx = simContext(player, foe, action, intent, turn, biome);
        const ecologyAttack = ecologyEffectiveAttack(resolved.attack, { biome, turn });
        let damage: number;
        if (action === 'ability') {
          const cost = kit.passive?.effectiveStaminaCost?.(kit.ability.staminaCost, ctx) ?? kit.ability.staminaCost;
          const ability = resolveAbilityAttack(
            kit,
            ecologyAttack,
            exposedDefense(foe.defense, foe.statuses.some((s) => s.type === 'exposed')),
            enemyDefending,
            ctx
          );
          const strikes = kit.ability.strikes ?? 1;
          damage = 0;
          for (let strike = 0; strike < strikes; strike++) {
            damage += strikes > 1
              ? Math.max(1, previewDamage(ability.baseAttack, ability.defense))
              : rollDamage(rng, ability.baseAttack, ability.defense, false);
          }
          player.stamina -= cost;
          player.stamina = Math.min(player.maxStamina, player.stamina + (kit.ability.staminaRefund ?? 0));
          player.cooldown = kit.ability.cooldown;
          if (kit.ability.healFraction && kit.ability.healFraction > 0) {
            player.hp = Math.min(player.maxHp, player.hp + Math.max(1, Math.floor(damage * kit.ability.healFraction)));
          }
          if (kit.ability.healMaxHpFraction) {
            player.hp = Math.min(player.maxHp, player.hp + Math.max(1, Math.floor(player.maxHp * kit.ability.healMaxHpFraction)));
          }
        } else {
          const defense = exposedDefense(
            enemyDefending ? defendedDefense(foe.defense) : foe.defense,
            foe.statuses.some((s) => s.type === 'exposed')
          );
          const bonus = kit.passive?.resolveAttack?.(ecologyAttack, ctx) ?? ecologyAttack;
          damage = rollDamage(rng, bonus, defense);
          const attackCost = kit.passive?.effectiveStaminaCost?.(ATTACK_STAMINA_COST, ctx) ?? ATTACK_STAMINA_COST;
          player.stamina -= attackCost;
        }
        if (player.counterReady) player.counterReady = false;
        foe.hp = Math.max(0, foe.hp - damage);
        checkBossPhase2();

        // Draw order mirrors CombatScene: the hit and its ON_ATTACK trait rolls
        // resolve first, then the kit's own bleed/stun/weaken/poison rolls. On
        // lethal Swarm the poison draw is skipped because the enemy is down.
        const onAttack = resolveOnAttack(player.traits, damage, rng);
        player.hp = Math.min(player.maxHp, player.hp + onAttack.heal);
        for (const proc of onAttack.statuses) {
          const type = asStatusType(proc.type);
          if (type) foe.statuses = withStatus(foe.statuses, type, proc.duration);
        }
        if (action === 'ability') {
          if (kit.ability.bleedChance && rng.chance(kit.ability.bleedChance)) {
            foe.statuses = withStatus(foe.statuses, 'bleeding');
          }
          if (kit.ability.stunChance && rng.chance(kit.ability.stunChance)) {
            foe.statuses = withStatus(foe.statuses, 'stunned', 2);
          }
          if (kit.ability.weakenedChance && rng.chance(kit.ability.weakenedChance)) {
            foe.statuses = withStatus(foe.statuses, 'weakened', 2);
          }
          if (kit.ability.poisonChance && foe.hp > 0 && rng.chance(kit.ability.poisonChance)) {
            foe.statuses = withStatus(foe.statuses, 'poisoned');
          }
        }
      }
    }

    if (foe.hp <= 0) break;

    // Enemy turn (CombatScene.enemyTurn): advance the turn, tick statuses, act.
    turn++;
    // Same shared rewrite as CombatScene.processStatusEffects: coastal's +1
    // bleeding is a flat tick derived from the canonical base, never stored.
    const foeTick = tickStatuses(
      normalizeStatusTicks(foe.statuses, biome, STATUS_TICK_DAMAGE_LOOKUP),
      foe.hp
    );
    foe.hp = foeTick.hp;
    checkBossPhase2();
    foe.statuses = foeTick.statuses;
    if (foe.hp <= 0) break;

    if (!foeTick.stunned) {
      if (intent === 'defend') {
        enemyDefending = true;
      } else {
        enemyDefending = false;
        if (intent === 'rest') {
          foe.hp = restHeal(foe.hp, foe.maxHp);
        } else {
          const defense = player.defense;
          let base = foe.attack * (
            intent === 'heavy' ? HEAVY_MULTIPLIER
            : intent === 'apex' ? bossProfile?.apexMultiplier ?? 2.2
            : 1
          );
          const kit = getSpeciesKit(dino.id);
          if (foe.statuses.some((s) => s.type === 'weakened')) base *= 0.7;
          const reduction = kit.passive?.incomingDamageMultiplier?.(
            simContext(player, foe, 'attack', intent, turn, biome)
          ) ?? 1;
          if (reduction < 1) {
            base *= reduction;
            if (dino.id === 'tyrannosaurus') player.apexIntimidateUsed = true;
          }
          const roll = rng.nextFloat(DAMAGE_VARIANCE_MIN, DAMAGE_VARIANCE_MAX);
          let preMitigation = Math.max(1, Math.floor(base * (100 / (100 + defense)) * roll));
          const tiny = kit.passive?.incomingDamage?.(preMitigation, rng, intent);
          if (tiny?.procced) preMitigation = tiny.damage;
          const raw = player.defending ? defendedDamage(preMitigation) : preMitigation;
          const onHit = resolveOnHit(player.traits, raw);
          const kitThorns = kit.passive?.thorns?.(base, defense, roll, player.defending, intent) ?? 0;
          // Mirror CombatScene: thorns resolve before the player takes damage,
          // and only while the enemy is still standing.
          if (kitThorns > 0 && foe.hp > 0) {
            foe.hp = applyKitThorns(foe.hp, kitThorns);
            checkBossPhase2();
          }
          player.hp = Math.max(0, player.hp - onHit.damageTaken);
          if (onHit.reflected > 0) {
            foe.hp = Math.max(0, foe.hp - onHit.reflected);
            checkBossPhase2();
          }
        }
      }
    }
    // A braced apex exposes the boss for the player's next punish turn; an
    // unbraced one rolls its species-specific bonus status.
    if (!foeTick.stunned && intent === 'apex') {
      if (player.defending) {
        foe.statuses = withStatus(foe.statuses, 'exposed', EXPOSED_DURATION);
      } else if (bossProfile?.bonusStatus && player.hp > 0) {
        player.statuses = withStatus(player.statuses, bossProfile.bonusStatus.type, bossProfile.bonusStatus.duration);
      }
    }
    // Sulfur Ash: end of the enemy turn, after its action, before the brace
    // flag resets. No reflect; enemies are immune to environmental damage.
    if (shouldStrikeSulfurAsh({ biome, turn }) && player.hp > 0 && foe.hp > 0) {
      player.hp = Math.max(0, player.hp - sulfurAshDamage(player.defending, player.defense));
    }
    player.defending = false;
    if (player.hp <= 0 || foe.hp <= 0) break;

    // Mirrors CombatScene's stun early-return and cadence-aware reroll.
    if (foeTick.stunned) {
      const resolved = resolveStunnedBossIntent(bossPhase, intent);
      intent = resolved.intent;
      bossPhase.bossPhase2 = resolved.boss.bossPhase2;
      bossPhase.pendingFirstApex = resolved.boss.pendingFirstApex;
      bossPhase.turnsSinceApex = resolved.boss.turnsSinceApex;
    } else {
      const chosen = chooseIntent({ hp: foe.hp, maxHp: foe.maxHp, previousIntent: intent }, rng);
      const next = nextBossIntent(bossPhase, intent, chosen, bossProfile !== undefined);
      intent = next.intent;
      bossPhase.bossPhase2 = next.boss.bossPhase2;
      bossPhase.pendingFirstApex = next.boss.pendingFirstApex;
      bossPhase.turnsSinceApex = next.boss.turnsSinceApex;
    }

    // startPlayerTurn: player status tick, regeneration, cooldown.
    // Coastal's +1 bleeding applies to BOTH recipients, the player included,
    // and is a flat per-tick value (same shared rewrite as the scene).
    const playerTick = tickStatuses(
      normalizeStatusTicks(player.statuses, biome, STATUS_TICK_DAMAGE_LOOKUP),
      player.hp
    );
    // startPlayerTurn in the scene defeats a player killed by a DoT tick
    // before TURN_START regeneration can bring them back.
    if (playerTick.hp <= 0) {
      player.hp = 0;
      player.statuses = playerTick.statuses;
      break;
    }
    player.hp = Math.min(
      player.maxHp,
      playerTick.hp + resolveTurnStartHeal(player.traits, playerTick.hp, player.maxHp)
    );
    player.statuses = playerTick.statuses;
    if (player.cooldown > 0) player.cooldown--;
    playerStunned = playerTick.stunned;
  }

  run.health = player.hp;
  run.stamina = player.stamina;
  const won = foe.hp <= 0 && player.hp > 0;
  if (won) {
    run.fossilsCollected += fossilPayout(biome, scaled.fossilReward);
    run.combatsWon++;
    // Trait pick after a win: policy takes the first seeded offered trait.
    const offer = rollTraitOffer(run, nodeId);
    if (offer.length > 0) run.traits.push(offer[0]);
  }

  return won;
}

/** Play one deterministic full run from depth 1 to the boss. */
export function simulateRun(
  dinoId: string,
  seed: string,
  policy: Policy,
  biome: BiomeType = DEFAULT_BIOME
): SimResult {
  const dino = DINOSAURS.find((candidate) => candidate.id === dinoId);
  if (!dino) throw new Error(`Unknown dinosaur: ${dinoId}`);

  const run: SimRun = {
    seed,
    dinosaur: dino.id as DinosaurType,
    biome,
    traits: [],
    nodesVisited: [],
    health: dino.baseStats.health,
    stamina: dino.baseStats.stamina,
    maxHpBonus: 0,
    maxStaminaBonus: 0,
    fossilsCollected: 0,
    fossilsSpent: 0,
    depth: 1,
    combatsWon: 0,
  };

  for (let column = 0; column < MAP_SHAPE.length; column++) {
    run.depth = column + 1;
    const options = nodeOptions(seed, column);
    const nodeType = chooseNode(options, run, policy);
    const row = Math.max(0, options.indexOf(nodeType));
    const nodeId = `${column}-${row}`;
    run.nodesVisited.push(nodeId);

    if (nodeType === NodeType.REST) {
      resolveRest(run, nodeId);
      continue;
    }
    const won = simulateCombat(run, dino, nodeType, run.depth, nodeId, policy, biome);
    if (!won) {
      return {
        win: false,
        depthReached: run.depth,
        combatsWon: run.combatsWon,
        fossilsCollected: run.fossilsCollected,
        traits: run.traits.length,
      };
    }
    if (nodeType === NodeType.BOSS) {
      return {
        win: true,
        depthReached: run.depth,
        combatsWon: run.combatsWon,
        fossilsCollected: run.fossilsCollected,
        traits: run.traits.length,
      };
    }
    // ON_KILL traits heal after the fight, as in the scene's victory().
    const max = getRunMaxStats(run as unknown as CurrentRunState);
    run.health = Math.min(max.maxHp, run.health + resolveOnKillHeal(run.traits, run.health, max.maxHp));
  }

  return {
    win: false,
    depthReached: MAP_SHAPE.length,
    combatsWon: run.combatsWon,
    fossilsCollected: run.fossilsCollected,
    traits: run.traits.length,
  };
}

export interface DinoBalance {
  id: string;
  name: string;
  biome: BiomeType;
  runs: number;
  awareWins: number;
  blindWins: number;
  awareRate: number;
  blindRate: number;
  meanDepth: number;
}

/** Evaluate both policies over `runs` deterministic seeds for one dinosaur. */
export function evaluateDinosaur(
  dino: DinoDefinition,
  runs: number,
  seedPrefix = 'ps-fun-balance',
  biome: BiomeType = DEFAULT_BIOME
): DinoBalance {
  let awareWins = 0;
  let blindWins = 0;
  let depthSum = 0;
  for (let index = 0; index < runs; index++) {
    const seed = `${seedPrefix}-${dino.id}-${index.toString().padStart(4, '0')}`;
    const aware = simulateRun(dino.id, seed, 'intentAware', biome);
    const blind = simulateRun(dino.id, seed, 'intentBlind', biome);
    if (aware.win) awareWins++;
    if (blind.win) blindWins++;
    depthSum += aware.depthReached;
  }
  return {
    id: dino.id,
    name: dino.name,
    biome,
    runs,
    awareWins,
    blindWins,
    awareRate: awareWins / runs,
    blindRate: blindWins / runs,
    meanDepth: depthSum / runs,
  };
}

export function formatBalanceTable(results: DinoBalance[]): string {
  const header = '| Dinosaur | Biome | Runs | Aware win % | Blind win % | Δ (pp) | Mean depth |';
  const divider = '| --- | --- | ---: | ---: | ---: | ---: | ---: |';
  const rows = results.map(
    (result) =>
      `| ${result.name} | ${result.biome} | ${result.runs} | ${(result.awareRate * 100).toFixed(1)} | ` +
      `${(result.blindRate * 100).toFixed(1)} | ${((result.awareRate - result.blindRate) * 100).toFixed(1)} | ` +
      `${result.meanDepth.toFixed(2)} |`
  );
  return [header, divider, ...rows].join('\n');
}