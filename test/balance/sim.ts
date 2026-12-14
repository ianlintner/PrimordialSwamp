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
  abilityDamage,
  chooseIntent,
  defendedDefense,
  restHeal,
  rollDamage,
  tickStatuses,
  withStatus,
  type CombatStatus,
  type CombatStatusType,
  type EnemyIntent,
} from '../../src/systems/CombatRules';
import { scaleEnemy, selectEnemy } from '../../src/systems/EnemySelection';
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

interface SimCombatant {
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

const STATUS_TYPES: readonly CombatStatusType[] = ['bleeding', 'poisoned', 'stunned'];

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

function chooseNode(options: NodeType[], run: SimRun): NodeType {
  const max = getRunMaxStats(run as unknown as CurrentRunState);
  if (options.includes(NodeType.REST) && run.health < max.maxHp * LOW_HP_FRACTION) {
    return NodeType.REST;
  }
  // A healthy dino takes the seeded first non-rest node; elites are not dodged.
  return options.find((option) => option !== NodeType.REST) ?? NodeType.COMBAT;
}

/** The two policies differ in exactly one decision: defending against `heavy`. */
function chooseAction(
  player: SimCombatant,
  intent: EnemyIntent,
  policy: Policy
): 'attack' | 'ability' | 'defend' {
  if (policy === 'intentAware' && intent === 'heavy') return 'defend';
  if (player.cooldown === 0 && player.stamina >= ABILITY_STAMINA_COST) return 'ability';
  if (player.stamina >= ATTACK_STAMINA_COST) return 'attack';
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
  };

  let turn = 1;
  let playerStunned = false;
  let intent: EnemyIntent = chooseIntent(
    { hp: foe.hp, maxHp: foe.maxHp, previousIntent: null },
    rng
  );
  let enemyDefending = false;

  while (player.hp > 0 && foe.hp > 0 && turn <= TURN_LIMIT) {
    if (playerStunned) {
      playerStunned = false;
    } else {
      const action = chooseAction(player, intent, policy);
      if (action === 'defend') {
        player.defending = true;
        player.stamina = Math.min(player.maxStamina, player.stamina + DEFEND_STAMINA_RECOVERY);
      } else {
        const defense = enemyDefending ? defendedDefense(foe.defense) : foe.defense;
        const resolved = resolveAttackValue(player.traits, {
          baseAttack: player.attack,
          turn,
          hp: player.hp,
          maxHp: player.maxHp,
          nodeType,
        });
        let damage: number;
        if (action === 'ability') {
          damage = abilityDamage(resolved.attack, defense);
          player.stamina -= ABILITY_STAMINA_COST;
          player.cooldown = ABILITY_COOLDOWN_TURNS;
          if (rng.chance(ABILITY_BLEED_CHANCE)) {
            foe.statuses = withStatus(foe.statuses, 'bleeding');
          }
        } else {
          damage = rollDamage(rng, resolved.attack, defense);
          player.stamina -= ATTACK_STAMINA_COST;
        }
        foe.hp = Math.max(0, foe.hp - damage);

        const onAttack = resolveOnAttack(player.traits, damage, rng);
        player.hp = Math.min(player.maxHp, player.hp + onAttack.heal);
        for (const proc of onAttack.statuses) {
          const type = asStatusType(proc.type);
          if (type) foe.statuses = withStatus(foe.statuses, type, proc.duration);
        }
      }
    }

    if (foe.hp <= 0) break;

    // Enemy turn (CombatScene.enemyTurn): advance the turn, tick statuses, act.
    turn++;
    const foeTick = tickStatuses(foe.statuses, foe.hp);
    foe.hp = foeTick.hp;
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
          const base = foe.attack * (intent === 'heavy' ? HEAVY_MULTIPLIER : 1);
          const raw = rollDamage(rng, base, defense, player.defending);
          const onHit = resolveOnHit(player.traits, raw);
          player.hp = Math.max(0, player.hp - onHit.damageTaken);
          if (onHit.reflected > 0) foe.hp = Math.max(0, foe.hp - onHit.reflected);
        }
      }
    }
    player.defending = false;
    if (player.hp <= 0 || foe.hp <= 0) break;

    intent = chooseIntent({ hp: foe.hp, maxHp: foe.maxHp, previousIntent: intent }, rng);

    // startPlayerTurn: player status tick, regeneration, cooldown.
    const playerTick = tickStatuses(player.statuses, player.hp);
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
  run.fossilsCollected += scaled.fossilReward;
  run.combatsWon++;

  // Trait pick after a win: policy takes the first seeded offered trait.
  const offer = rollTraitOffer(run, nodeId);
  if (offer.length > 0) run.traits.push(offer[0]);

  return foe.hp <= 0 && player.hp > 0;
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
    const nodeType = chooseNode(options, run);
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
  const header = '| Dinosaur | Runs | Aware win % | Blind win % | Δ (pp) | Mean depth |';
  const divider = '| --- | ---: | ---: | ---: | ---: | ---: |';
  const rows = results.map(
    (result) =>
      `| ${result.name} | ${result.runs} | ${(result.awareRate * 100).toFixed(1)} | ` +
      `${(result.blindRate * 100).toFixed(1)} | ${((result.awareRate - result.blindRate) * 100).toFixed(1)} | ` +
      `${result.meanDepth.toFixed(2)} |`
  );
  return [header, divider, ...rows].join('\n');
}
