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
import {
  previewDamage,
  previewIntentDamage,
  rollDamage,
  defendedDamage,
  withStatus,
  tickStatuses,
  formatIntentLabel,
} from '@/systems/CombatRules';

/** Deterministic 1.0 variance roll: no hidden randomness in these assertions. */
const flatRng = {
  next: () => 0.5,
  nextFloat: (_min: number, _max: number) => 1,
  weightedPick: <T>(items: T[]) => items[0],
};

/** Mirror the scene's apex execution with the real CombatRules formulas. */
function executeApex(
  attack: number,
  defense: number,
  defending: boolean,
  profile: NonNullable<ReturnType<typeof getBossPhase>>,
  playerHp: number,
  playerStatuses: ReturnType<typeof withStatus>
) {
  const preMitigation = rollDamage(flatRng, attack * profile.apexMultiplier, defense);
  const damageTaken = defending ? defendedDamage(preMitigation) : preMitigation;
  const hp = Math.max(0, playerHp - damageTaken);
  const statuses = defending
    ? playerStatuses
    : profile.bonusStatus
      ? withStatus(playerStatuses, profile.bonusStatus.type, profile.bonusStatus.duration)
      : playerStatuses;
  return { preMitigation, damageTaken, hp, statuses, exposed: defending };
}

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
    // The counter survives announcement and resets only when the apex lands.
    expect(announced.boss.turnsSinceApex).toBe(2);
  });

  it('queues apex after three executed non-apex turns despite low HP', () => {
    const one = nextBossIntent(state({ bossPhase2: true, turnsSinceApex: 2 }), 'attack', 'defend', true);
    expect(one.intent).toBe('apex');
    expect(one.boss.turnsSinceApex).toBe(3); // held until the apex executes
    const counted = nextBossIntent(state({ bossPhase2: true, turnsSinceApex: 1 }), 'attack', 'attack', true);
    expect(counted.intent).toBe('attack');
    expect(counted.boss.turnsSinceApex).toBe(2);
  });

  it('keeps a stunned queued apex at the cadence threshold until it executes', () => {
    const queued = state({ bossPhase2: true, turnsSinceApex: 3 });
    const deferred = resolveStunnedBossIntent(queued, 'apex');
    expect(deferred.intent).toBe('apex');
    expect(deferred.boss.turnsSinceApex).toBe(3);
    // A second stun cannot drop the anchor either.
    const twice = resolveStunnedBossIntent(deferred.boss, 'apex');
    expect(twice.boss.turnsSinceApex).toBe(3);
    // Executing it finally resets the counter.
    const executed = nextBossIntent(twice.boss, 'apex', 'attack', true);
    expect(executed.boss.turnsSinceApex).toBe(0);
    expect(executed.intent).not.toBe('apex');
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

  it('exposed is applied after the boss tick and ticks off on its next turn', () => {
    expect(EXPOSED_DURATION).toBe(1);
    const applied = withStatus([], 'exposed', EXPOSED_DURATION);
    expect(applied[0].remainingDuration).toBe(1);
    // The boss's own status tick happens before the braced apex applies
    // EXPOSED; the player's next turn ticks only the player's statuses, so the
    // window survives one full punish turn and then expires on the boss tick.
    const afterBossTick = tickStatuses(applied, 100);
    expect(afterBossTick.statuses).toHaveLength(0);
  });
});

describe('full two-phase boss loop', () => {
  const profiles = [
    ['tyrannosaurus_boss', "TYRANT'S FURY", 'CRUSH ROAR', 2.3, null],
    ['megalodon', 'ABYSSAL FRENZY', 'ABYSS BREACH', 2.2, { type: 'bleeding', duration: 2 }],
    ['giganotosaurus', 'APEX RAMPAGE', 'PACK FRENZY', 2.25, null],
    ['therizinosaurus_enemy', 'SCYTHE STANCE', 'SCYTHE BARRAGE', 2.2, { type: 'bleeding', duration: 2 }],
  ] as const;

  for (const [id, phaseName, tag, multiplier, bonus] of profiles) {
    it(`${id}: live telegraph -> apex announcement -> executed apex -> one-turn punish`, () => {
      const boss = { id, isBoss: true, hp: 100, maxHp: 100 };
      let phase = state();
      let intent = 'heavy' as const;
      const profile = getBossPhase(id)!;
      expect(profile.phase2Name).toBe(phaseName);

      // A thorn tick (not a player attack) crosses the threshold.
      boss.hp = 49;
      expect(shouldEnterPhase2(boss, phase)).toBe(true);
      phase = { ...phase, bossPhase2: true, pendingFirstApex: true };
      expect(intent).toBe('heavy'); // no ambush: the telegraph stays live

      // The heavy executes with real rolled damage; only then is the apex
      // announced for the following player turn.
      const heavyDamage = rollDamage(flatRng, 12, 2);
      expect(heavyDamage).toBeGreaterThan(0);
      const announced = nextBossIntent(phase, intent, 'attack', true);
      intent = announced.intent;
      phase = announced.boss;
      expect(intent).toBe('apex');
      const apexOptions = { apexMultiplier: profile.apexMultiplier, apexTag: profile.apexTag };
      expect(previewIntentDamage(intent, 12, 2, false, apexOptions)).toBe(previewDamage(12 * multiplier, 2));
      const expected = `INTENT: APEX · ${tag} ~${previewDamage(12 * multiplier, 2)}`;
      const label = formatIntentLabel(intent, 12, 2, false, apexOptions);
      expect(label.replace('APEX·', 'APEX · ')).toBe(expected);
      expect(label.length).toBeLessThanOrEqual(32);

      // Braced execution: full rolled damage, halved, and EXPOSED opens.
      const braced = executeApex(12, 2, true, profile, 100, []);
      expect(braced.preMitigation).toBe(previewDamage(12 * multiplier, 2));
      expect(braced.damageTaken).toBe(defendedDamage(braced.preMitigation));
      expect(braced.hp).toBe(100 - braced.damageTaken);
      expect(braced.statuses.some((s) => s.type === 'bleeding')).toBe(false);
      const bossStatuses = braced.exposed
        ? withStatus([], 'exposed', EXPOSED_DURATION)
        : [];
      expect(bossStatuses.some((s) => s.type === 'exposed')).toBe(true);
      const punishDamage = rollDamage(
        flatRng,
        30,
        exposedDefense(20, bossStatuses.some((s) => s.type === 'exposed'))
      );
      expect(punishDamage).toBeGreaterThan(rollDamage(flatRng, 30, 20));
      // The boss's own next status tick is the only thing that removes it.
      expect(tickStatuses(bossStatuses, 49).statuses).toHaveLength(0);

      // Unbraced execution on the same profile: full damage + optional bleed,
      // never EXPOSED.
      const unbraced = executeApex(12, 2, false, profile, 100, []);
      expect(unbraced.damageTaken).toBe(unbraced.preMitigation);
      expect(unbraced.hp).toBe(100 - unbraced.preMitigation);
      expect(unbraced.statuses.some((s) => s.type === 'bleeding')).toBe(bonus !== null);
      if (bonus) {
        expect(unbraced.statuses[0].remainingDuration).toBe(bonus.duration);
        const afterBleed = tickStatuses(unbraced.statuses, unbraced.hp);
        expect(afterBleed.hp).toBeLessThan(unbraced.hp);
        expect(afterBleed.stunned).toBe(false);
      }

      // Only execution resets cadence; announcing does not.
      const afterApex = nextBossIntent(phase, 'apex', 'attack', true);
      expect(afterApex.boss.turnsSinceApex).toBe(0);
      expect(afterApex.intent).not.toBe('apex');
    });
  }

  it('stunned apex stays queued while a stunned fresh crossing still announces one', () => {
    const queued = resolveStunnedBossIntent(state({ bossPhase2: true }), 'apex');
    expect(queued.intent).toBe('apex');
    expect(queued.damageDealt).toBe(0);
    expect(queued.appliedExposed).toBe(false);
    const fresh = resolveStunnedBossIntent(
      state({ bossPhase2: true, pendingFirstApex: true, turnsSinceApex: 2 }),
      'heavy'
    );
    expect(fresh.intent).toBe('apex');
    expect(fresh.boss.pendingFirstApex).toBe(false);
    expect(fresh.boss.turnsSinceApex).toBe(2);
  });
});
