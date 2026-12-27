import { describe, it, expect } from 'vitest';
import {
  BOSS_PHASES,
  EXPOSED_DURATION,
  getBossPhase,
  hasBossPhase2,
  isBossId,
  nextBossIntent,
  resolveStunnedBossIntent,
  shouldEnterPhase2,
  exposedDefense,
  type BossPhaseState,
} from '@/systems/BossPhases';
import { withStatus, tickStatuses } from '@/systems/CombatRules';

function state(overrides: Partial<BossPhaseState> = {}): BossPhaseState {
  return {
    bossPhase2: false,
    pendingFirstApex: false,
    turnsSinceApex: 0,
    ...overrides,
  };
}

describe('BossPhases profiles', () => {
  it('defines exactly the four shipped depth-5 boss profiles', () => {
    expect(Object.keys(BOSS_PHASES).sort()).toEqual([
      'giganotosaurus',
      'megalodon',
      'therizinosaurus_enemy',
      'tyrannosaurus_boss',
    ].sort());
    expect(BOSS_PHASES.tyrannosaurus_boss).toEqual({
      phase2Name: "TYRANT'S FURY",
      apexName: 'BONE-CRUSHING ROAR',
      apexTag: 'CRUSH ROAR',
      apexMultiplier: 2.3,
      bonusStatus: null,
    });
    expect(BOSS_PHASES.megalodon).toEqual({
      phase2Name: 'ABYSSAL FRENZY',
      apexName: 'ABYSSAL BREACH',
      apexTag: 'ABYSS BREACH',
      apexMultiplier: 2.2,
      bonusStatus: { type: 'bleeding', duration: 2 },
    });
    expect(BOSS_PHASES.giganotosaurus).toEqual({
      phase2Name: 'APEX RAMPAGE',
      apexName: 'PACK-BREAKER FRENZY',
      apexTag: 'PACK FRENZY',
      apexMultiplier: 2.25,
      bonusStatus: null,
    });
    expect(BOSS_PHASES.therizinosaurus_enemy).toEqual({
      phase2Name: 'SCYTHE STANCE',
      apexName: 'SCYTHE BARRAGE',
      apexTag: 'SCYTHE BARRAGE',
      apexMultiplier: 2.2,
      bonusStatus: { type: 'bleeding', duration: 2 },
    });
  });

  it('returns no profile for non-boss ids, and identifies boss ids', () => {
    expect(getBossPhase('velociraptor')).toBeUndefined();
    expect(getBossPhase('tyrannosaurus_boss')).toBe(BOSS_PHASES.tyrannosaurus_boss);
    expect(isBossId('megalodon')).toBe(true);
    expect(isBossId('allosaurus')).toBe(false);
  });
});

describe('BossPhases state machine', () => {
  it('triggers once at exactly 50% HP for bosses only and survives a stun', () => {
    expect(shouldEnterPhase2({ id: 'tyrannosaurus_boss', isBoss: true, hp: 60, maxHp: 100 }, state())).toBe(false);
    expect(shouldEnterPhase2({ id: 'tyrannosaurus_boss', isBoss: true, hp: 50, maxHp: 100 }, state())).toBe(true);
    expect(shouldEnterPhase2({ id: 'tyrannosaurus_boss', isBoss: true, hp: 49, maxHp: 101 }, state())).toBe(true);
    expect(shouldEnterPhase2({ id: 'tyrannosaurus_boss', isBoss: true, hp: 1, maxHp: 100 }, state({ bossPhase2: true }))).toBe(false);
    expect(shouldEnterPhase2({ id: 'allosaurus', isBoss: false, hp: 1, maxHp: 100 }, state())).toBe(false);
    expect(shouldEnterPhase2({ id: 'tyrannosaurus_boss', isBoss: true, hp: 0, maxHp: 100 }, state())).toBe(false);
  });

  it('does not overwrite an already telegraphed intent when crossing 50%', () => {
    // Crossing 50% does not itself call the intent-selection helper: the
    // already-telegraphed 'heavy' executes verbatim and pending stays armed.
    const crossing = state({ bossPhase2: true, pendingFirstApex: true, turnsSinceApex: 2 });
    expect(crossing.pendingFirstApex).toBe(true);
    const announced = nextBossIntent(crossing, 'heavy', 'attack', true);
    expect(announced.intent).toBe('apex'); // following telegraph, one turn of warning
    expect(announced.boss.pendingFirstApex).toBe(false);
    expect(announced.boss.turnsSinceApex).toBe(2);
  });

  it('queues apex after three executed non-apex turns despite low HP', () => {
    const one = nextBossIntent(state({ bossPhase2: true, turnsSinceApex: 2 }), 'attack', 'defend', true);
    expect(one.intent).toBe('apex');
    expect(one.boss.turnsSinceApex).toBe(0);
    const counted = nextBossIntent(state({ bossPhase2: true, turnsSinceApex: 1 }), 'attack', 'attack', true);
    expect(counted.intent).toBe('attack');
    expect(counted.boss.turnsSinceApex).toBe(2);
  });

  it('resets cadence after an apex executes', () => {
    const reset = nextBossIntent(state({ bossPhase2: true, turnsSinceApex: 5 }), 'apex', 'attack', true);
    expect(reset.boss.turnsSinceApex).toBe(0);
    expect(reset.intent).not.toBe('apex');
  });
});

describe('BossPhases stun survival', () => {
  it('consumes pendingFirstApex in the stun early-return and announces apex', () => {
    const current = state({ bossPhase2: true, pendingFirstApex: true, turnsSinceApex: 2 });
    const resolved = resolveStunnedBossIntent(current, 'heavy');
    expect(resolved.intent).toBe('apex');
    expect(resolved.boss.pendingFirstApex).toBe(false);
    expect(resolved.boss.turnsSinceApex).toBe(2);
  });

  it('keeps a stunned apex queued without damage, cadence reset or exposed', () => {
    const current = state({ bossPhase2: true, turnsSinceApex: 2 });
    const resolved = resolveStunnedBossIntent(current, 'apex');
    expect(resolved.intent).toBe('apex');
    expect(resolved.boss.turnsSinceApex).toBe(2);
    expect(resolved.appliedExposed).toBe(false);
    expect(resolved.damageDealt).toBe(0);
  });

  it('leaves other telegraphed intents alone when stunned', () => {
    const current = state({ bossPhase2: true, turnsSinceApex: 1 });
    const resolved = resolveStunnedBossIntent(current, 'heavy');
    expect(resolved.intent).toBe('heavy');
    expect(resolved.boss.turnsSinceApex).toBe(1);
  });
});

describe('BossPhases exposed counterplay', () => {
  it('lower enemy defense by 35% for the punish turn', () => {
    expect(exposedDefense(20, false)).toBe(20);
    expect(exposedDefense(20, true)).toBe(13);
    expect(exposedDefense(1, true)).toBe(0);
  });

  it('exposed applied at end of enemy turn lasts through the player turn only', () => {
    expect(EXPOSED_DURATION).toBe(1);
    const applied = withStatus([], 'exposed', EXPOSED_DURATION);
    expect(applied[0].remainingDuration).toBe(1);
    // startPlayerTurn ticks player statuses only, so a boss 'exposed' survives.
    const afterPlayerTurn = tickStatuses(applied, 100);
    expect(afterPlayerTurn.statuses).toHaveLength(0);
  });
});
