/**
 * Pure two-phase apex boss rules. No Phaser dependency: both CombatScene and
 * the headless balance simulator consume the same profiles, state transitions
 * and stun-survival logic.
 */
import { type EnemyIntent } from './CombatRules';

export type BossStatusType = 'bleeding';

export interface BossPhaseProfile {
  phase2Name: string;
  apexName: string;
  apexTag: string;
  apexMultiplier: number;
  bonusStatus: { type: BossStatusType; duration: number } | null;
}

/** The exact four shipped depth-5 boss Phase 2 profiles. */
export const BOSS_PHASES: Record<string, BossPhaseProfile> = {
  tyrannosaurus_boss: {
    phase2Name: "TYRANT'S FURY",
    apexName: 'BONE-CRUSHING ROAR',
    apexTag: 'CRUSH ROAR',
    apexMultiplier: 2.3,
    bonusStatus: null,
  },
  megalodon: {
    phase2Name: 'ABYSSAL FRENZY',
    apexName: 'ABYSSAL BREACH',
    apexTag: 'ABYSS BREACH',
    apexMultiplier: 2.2,
    bonusStatus: { type: 'bleeding', duration: 2 },
  },
  giganotosaurus: {
    phase2Name: 'APEX RAMPAGE',
    apexName: 'PACK-BREAKER FRENZY',
    apexTag: 'PACK FRENZY',
    apexMultiplier: 2.25,
    bonusStatus: null,
  },
  therizinosaurus_enemy: {
    phase2Name: 'SCYTHE STANCE',
    apexName: 'SCYTHE BARRAGE',
    apexTag: 'SCYTHE BARRAGE',
    apexMultiplier: 2.2,
    bonusStatus: { type: 'bleeding', duration: 2 },
  },
};

/** Braced apex foes take -35% defense for the player's next punish turn. */
export const EXPOSED_DURATION = 1;
export const EXPOSED_DEFENSE_MULTIPLIER = 0.65;
export const APEX_CADENCE = 3;

export interface BossPhaseState {
  bossPhase2: boolean;
  pendingFirstApex: boolean;
  turnsSinceApex: number;
}

export interface BossPhaseIdentity {
  id?: string;
  isBoss: boolean;
  hp: number;
  maxHp: number;
}

export function isBossId(id: string | undefined): boolean {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(BOSS_PHASES, id);
}

export function getBossPhase(id: string | undefined): BossPhaseProfile | undefined {
  return isBossId(id) ? BOSS_PHASES[id as string] : undefined;
}

export function hasBossPhase2(id: string | undefined): boolean {
  return getBossPhase(id) !== undefined;
}

/**
 * One-time transition at <= floor(50% max HP), from any damage source. Never
 * changes an active stun and never rewrites the currently telegraphed intent.
 */
export function shouldEnterPhase2(boss: BossPhaseIdentity, state: BossPhaseState): boolean {
  return (
    boss.isBoss &&
    isBossId(boss.id) &&
    boss.hp > 0 &&
    boss.maxHp > 0 &&
    boss.hp <= Math.floor(boss.maxHp * 0.5) &&
    !state.bossPhase2
  );
}

export interface NextBossIntentResult {
  intent: EnemyIntent;
  boss: BossPhaseState;
}

/**
 * Intent selection after an executed boss turn. Consumes a pending first apex
 * or queues one on cadence; both take precedence over the low-HP turtle rule.
 * `executedIntent` is the move the boss just carried out.
 */
export function nextBossIntent(
  state: BossPhaseState,
  executedIntent: EnemyIntent,
  chosenIntent: EnemyIntent,
  isBoss: boolean
): NextBossIntentResult {
  if (!isBoss || !state.bossPhase2) {
    return { intent: chosenIntent, boss: { ...state } };
  }
  if (state.pendingFirstApex) {
    // The announced apex is the cadence anchor: its upcoming execution resets
    // the count, so the carried value has no meaning and must not drift.
    return {
      intent: 'apex',
      boss: { ...state, pendingFirstApex: false, turnsSinceApex: 0 },
    };
  }
  const turns = executedIntent === 'apex' ? 0 : state.turnsSinceApex + 1;
  if (turns >= APEX_CADENCE) {
    return { intent: 'apex', boss: { ...state, turnsSinceApex: 0 } };
  }
  return { intent: chosenIntent, boss: { ...state, turnsSinceApex: turns } };
}

export interface StunnedBossIntentResult {
  intent: EnemyIntent;
  boss: BossPhaseState;
  appliedExposed: boolean;
  damageDealt: number;
}

/**
 * The stun early-return branch. The first apex announced on the stun turn is
 * never dropped, and an already-telegraphed apex stays queued for next turn.
 * No damage occurs and no counterplay window is opened here.
 */
export function resolveStunnedBossIntent(
  state: BossPhaseState,
  currentIntent: EnemyIntent
): StunnedBossIntentResult {
  if (state.pendingFirstApex) {
    return {
      intent: 'apex',
      boss: { ...state, pendingFirstApex: false, turnsSinceApex: 0 },
      appliedExposed: false,
      damageDealt: 0,
    };
  }
  if (currentIntent === 'apex') {
    return { intent: 'apex', boss: { ...state }, appliedExposed: false, damageDealt: 0 };
  }
  return { intent: currentIntent, boss: { ...state }, appliedExposed: false, damageDealt: 0 };
}

/** Enemy defense during the player's braced punish turn. */
export function exposedDefense(defense: number, exposed: boolean): number {
  return exposed ? Math.floor(defense * EXPOSED_DEFENSE_MULTIPLIER) : defense;
}
