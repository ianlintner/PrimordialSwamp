import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPECIES_KIT,
  SPECIES_KITS,
 effectiveDefense,
  getSpeciesKit,
  guardedEnemyDefense,
  resolveAbilityAttack,
} from '@/systems/SpeciesKits';
import { SUPPORTED_SPECIES } from '@/systems/Species';
import { DinosaurType } from '@/types/Dinosaur.types';
import { BiomeType } from '@/types/Encounter.types';

describe('SpeciesKits registry', () => {
  it('covers all 12 supported species with unique, short uppercase labels', () => {
    expect(SUPPORTED_SPECIES).toHaveLength(12);
    for (const id of SUPPORTED_SPECIES) {
      const kit = getSpeciesKit(id);
      expect(SPECIES_KITS[id], `kit for ${id}`).toBeTruthy();
      expect(kit.ability.name.length, `${id} ability name`).toBeGreaterThan(4);
      expect(kit.ability.shortLabel).toMatch(/^[A-Z0-9 ]{1,9}$/);
      expect(kit.passive.name.length).toBeGreaterThan(4);
      expect(kit.ability.cardBlurb.length).toBeGreaterThan(10);
      expect(kit.passive.cardBlurb.length).toBeGreaterThan(10);
    }
    expect(new Set(SUPPORTED_SPECIES.map((id) => getSpeciesKit(id).ability.shortLabel)).size).toBe(12);
  });

  it('falls back deterministically for unsupported enum keys and unknown strings', () => {
    for (const id of [
      DinosaurType.THERIZINOSAURUS,
      DinosaurType.DILOPHOSAURUS,
      DinosaurType.IGUANODON,
      DinosaurType.OVIRAPTOR,
      'not-a-dino',
    ]) {
      expect(getSpeciesKit(id)).toEqual(DEFAULT_SPECIES_KIT);
    }
    expect(DEFAULT_SPECIES_KIT.ability.name).toBe('ABILITY');
    expect(DEFAULT_SPECIES_KIT.ability.staminaCost).toBe(30);
    expect(DEFAULT_SPECIES_KIT.ability.cooldown).toBe(2);
    expect(DEFAULT_SPECIES_KIT.ability.multiplier).toBe(1.5);
    expect(DEFAULT_SPECIES_KIT.ability.ignoreRatio).toBe(0.5);
    expect(DEFAULT_SPECIES_KIT.ability.bleedChance).toBe(0.3);
    expect(DEFAULT_SPECIES_KIT.passive).toBeUndefined();
  });

  it('pins exact costs, cooldowns and formulas for all 12 kits', () => {
    const expected: Array<[DinosaurType, string, string, number, number, number, number]> = [
      [DinosaurType.DEINONYCHUS, 'Sickle Claw', 'SICKLE', 25, 2, 1.45, 0.5],
      [DinosaurType.ANKYLOSAURUS, 'Tail Club', 'TAIL CLUB', 25, 3, 1.25, 0.5],
      [DinosaurType.PTERANODON, 'Dive Attack', 'DIVE', 25, 2, 1.5, 0.6],
      [DinosaurType.TYRANNOSAURUS, 'Crushing Bite', 'CRUSH', 30, 3, 1.6, 0.75],
      [DinosaurType.SPINOSAURUS, 'Aquatic Ambush', 'AMBUSH', 25, 3, 1.45, 0.5],
      [DinosaurType.PACHYCEPHALOSAURUS, 'Skull Bash', 'HEADBUTT', 25, 3, 1.4, 0.5],
      [DinosaurType.UTAHRAPTOR, 'Giant Sickle Claw', 'REND CLAW', 30, 3, 1.6, 0.5],
      [DinosaurType.CARNOTAURUS, 'Bull Rush', 'BULL RUSH', 20, 2, 1.6, 0.5],
      [DinosaurType.PARASAUROLOPHUS, 'Resonating Call', 'RESONATE', 20, 3, 1.1, 0.5],
      [DinosaurType.TROODON, 'Precision Strike', 'PRECISION', 20, 2, 1.9, 0.5],
      [DinosaurType.BARYONYX, 'Heavy Claw Swipe', 'SWIPE', 25, 2, 1.45, 0.5],
      [DinosaurType.COMPSOGNATHUS, 'Swarm Attack', 'SWARM', 15, 2, 0.55, 0.5],
    ];
    for (const [id, name, shortLabel, sta, cd, mult, ignore] of expected) {
      const kit = getSpeciesKit(id);
      expect([kit.ability.name, kit.ability.shortLabel, kit.ability.staminaCost, kit.ability.cooldown, kit.ability.multiplier, kit.ability.ignoreRatio], id)
        .toEqual([name, shortLabel, sta, cd, mult, ignore]);
    }
    expect(getSpeciesKit(DinosaurType.CARNOTAURUS).ability.ignoreEnemyGuard).toBe(true);
    expect(getSpeciesKit(DinosaurType.TROODON).ability.conditionalMultiplier).toBe(2.5);
    expect(getSpeciesKit(DinosaurType.TROODON).ability.conditionalIgnoreRatio).toBe(0.75);
    expect(getSpeciesKit(DinosaurType.COMPSOGNATHUS).ability.strikes).toBe(3);
  });

  it('Precision Strike keeps a stronger baseline without flattening the passive-intent payoff', () => {
    // PS-IDENTITY §4: the boss's second phase used to leave Coastal Troodon
    // below 100 wins in 400 runs because its conditional payoff never fires
    // on an attacking boss. Its baseline strike is now strong enough to
    // finish phase 2, while the defensive-intent payoff still beats it.
    const kit = getSpeciesKit(DinosaurType.TROODON);
    expect(kit.ability.multiplier).toBe(1.9);
    expect(kit.ability.conditionalMultiplier).toBeGreaterThan(kit.ability.multiplier);
    expect(resolveAbilityAttack(kit, 20, 20, false, { intent: 'apex' }).baseAttack).toBeCloseTo(20 * 1.9);
    // Tactical Genius also fires on the defend intent: 20 * 1.2 * 2.5.
    expect(resolveAbilityAttack(kit, 20, 20, false, { intent: 'defend' }).baseAttack).toBe(60);
    expect(resolveAbilityAttack(kit, 20, 20, false, { intent: 'rest' }).multiplier).toBe(2.5);
  });
});

describe('enemy guard and defense ignore', () => {
  it('applies 1.5x enemy guard unless the ability ignores it', () => {
    expect(guardedEnemyDefense(10, false)).toBe(10);
    expect(guardedEnemyDefense(10, true)).toBe(15);
    expect(guardedEnemyDefense(10, true, true)).toBe(10);
    expect(effectiveDefense(10, false)).toBe(5);
    expect(effectiveDefense(10, true)).toBe(7);
    expect(effectiveDefense(10, true, 0.5, true)).toBe(5);
    expect(effectiveDefense(10, false, 0.75)).toBe(2);
    expect(effectiveDefense(1, false, 0.9)).toBe(0);
  });
});

describe('pure passive resolvers', () => {
  it('Feathered Agility boosts attack and ability only while the enemy bleeds', () => {
    const kit = getSpeciesKit(DinosaurType.DEINONYCHUS);
    expect(kit.passive!.resolveAttack(20, { enemyStatuses: [] })).toBe(20);
    expect(kit.passive!.resolveAttack(20, { enemyStatuses: [{ type: 'bleeding' }] })).toBe(24);
    expect(kit.passive!.resolveAttack(20, { enemyStatuses: [{ type: 'bleeding' }], action: 'defend' })).toBe(20);
  });

  it('Osteoderm Armor reflects 10% of the pre-brace hit, only while bracing', () => {
    const kit = getSpeciesKit(DinosaurType.ANKYLOSAURUS);
    expect(kit.ability.stunChance).toBe(0.5);
    expect(kit.passive!.thorns(40, 10, 1.0, true, 'attack')).toBe(3);
    expect(kit.passive!.thorns(40, 10, 1.0, true, 'heavy')).toBe(3);
    expect(kit.passive!.thorns(1, 10, 1.0, true, 'attack')).toBe(1);
    expect(kit.passive!.thorns(40, 10, 1.0, false, 'attack')).toBe(0);
  });

  it('Thermal Soaring makes turn-1 attack and ability free with +25% attack', () => {
    const kit = getSpeciesKit(DinosaurType.PTERANODON);
    expect(kit.passive!.resolveAttack(20, { turn: 1, action: 'attack' })).toBe(25);
    expect(kit.passive!.resolveAttack(20, { turn: 1, action: 'ability' })).toBe(25);
    expect(kit.passive!.resolveAttack(20, { turn: 2, action: 'attack' })).toBe(20);
    expect(kit.passive!.effectiveStaminaCost(25, { turn: 1, action: 'attack' })).toBe(0);
    expect(kit.passive!.effectiveStaminaCost(25, { turn: 1, action: 'ability' })).toBe(0);
    expect(kit.passive!.effectiveStaminaCost(25, { turn: 2, action: 'ability' })).toBe(25);
  });

  it('Apex Predator reduces only the first heavy/apex of a combat', () => {
    const kit = getSpeciesKit(DinosaurType.TYRANNOSAURUS);
    expect(kit.passive!.incomingDamageMultiplier({ intent: 'heavy', apexIntimidateUsed: false })).toBe(0.75);
    expect(kit.passive!.incomingDamageMultiplier({ intent: 'heavy', apexIntimidateUsed: true })).toBe(1);
    expect(kit.passive!.incomingDamageMultiplier({ intent: 'attack', apexIntimidateUsed: false })).toBe(1);
  });

  it('River Titan boosts Coastal attack only and heals 1 HP on defend', () => {
    const kit = getSpeciesKit(DinosaurType.SPINOSAURUS);
    expect(kit.passive!.resolveAttack(20, { biome: BiomeType.COASTAL_WETLANDS })).toBe(23);
    expect(kit.passive!.resolveAttack(20, { biome: BiomeType.FERN_PRAIRIES })).toBe(20);
    expect(kit.passive!.defendHeal).toBe(1);
    expect(kit.ability.healFraction).toBe(0.15);
  });

  it('Thick Skull reduces incoming heavy/apex by 20%', () => {
    const kit = getSpeciesKit(DinosaurType.PACHYCEPHALOSAURUS);
    expect(kit.passive!.incomingDamageMultiplier({ intent: 'heavy' })).toBe(0.8);
    expect(kit.passive!.incomingDamageMultiplier({ intent: 'apex' })).toBe(0.8);
    expect(kit.passive!.incomingDamageMultiplier({ intent: 'attack' })).toBe(1);
  });

  it('Pack Leader adds +3 attack per distinct enemy status', () => {
    const kit = getSpeciesKit(DinosaurType.UTAHRAPTOR);
    expect(kit.passive!.resolveAttack(20, { enemyStatuses: [] })).toBe(20);
    expect(kit.passive!.resolveAttack(20, { enemyStatuses: [{ type: 'bleeding' }, { type: 'stunned' }] })).toBe(26);
  });

  it('Speed Demon boosts turns 1 and 2 only', () => {
    const kit = getSpeciesKit(DinosaurType.CARNOTAURUS);
    expect(kit.passive!.resolveAttack(20, { turn: 1 })).toBe(25);
    expect(kit.passive!.resolveAttack(20, { turn: 2 })).toBe(25);
    expect(kit.passive!.resolveAttack(20, { turn: 3 })).toBe(20);
  });

  it.each([
    DinosaurType.PARASAUROLOPHUS,
    DinosaurType.PTERANODON,
    DinosaurType.PACHYCEPHALOSAURUS,
  ])('%s gains +5 defend stamina and says so on the card', (id) => {
    expect(getSpeciesKit(id).passive!.defendStaminaBonus).toBe(5);
    expect(getSpeciesKit(id).passive!.cardBlurb).toContain('+5');
  });

  it('Tactical Genius boosts on defensive intents or any enemy status', () => {
    const kit = getSpeciesKit(DinosaurType.TROODON);
    expect(kit.passive!.resolveAttack(20, { intent: 'defend' })).toBe(24);
    expect(kit.passive!.resolveAttack(20, { intent: 'rest' })).toBe(24);
    expect(kit.passive!.resolveAttack(20, { enemyStatuses: [{ type: 'bleeding' }] })).toBe(24);
    expect(kit.passive!.resolveAttack(20, { intent: 'attack', enemyStatuses: [] })).toBe(20);
  });

  it('Patience Predator consumes counterReady on the next attack or ability', () => {
    const kit = getSpeciesKit(DinosaurType.BARYONYX);
    expect(kit.passive!.resolveAttack(20, { counterReady: true, action: 'attack' })).toBe(26);
    expect(kit.passive!.resolveAttack(20, { counterReady: true, action: 'ability' })).toBe(26);
    expect(kit.passive!.resolveAttack(20, { counterReady: false, action: 'attack' })).toBe(20);
  });

  it('Tiny Target consumes exactly one 20% draw after a basic attack roll', () => {
    const kit = getSpeciesKit(DinosaurType.COMPSOGNATHUS);
    let draws = 0;
    const procRng = { chance: (p: number) => { draws++; return p === 0.20; } };
    const result = kit.passive!.incomingDamage(40, procRng, 'attack');
    expect(result.damage).toBe(20);
    expect(result.procced).toBe(true);
    expect(draws).toBe(1);
    expect(kit.passive!.incomingDamage(40, procRng, 'heavy').procced).toBe(false);
  });
});

describe('card copy states the real numbers', () => {
  const blurb = (id: DinosaurType) => getSpeciesKit(id).passive!.cardBlurb;
  const boost = (id: DinosaurType, ctx: object) => `${getSpeciesKit(id).passive!.resolveAttack!(1000, ctx as never) / 10 - 100}%`;
  const cut = (id: DinosaurType) =>
    `${Math.round((1 - getSpeciesKit(id).passive!.incomingDamageMultiplier!({ intent: 'heavy', apexIntimidateUsed: false } as never)) * 100)}%`;

  it.each([
    [DinosaurType.DEINONYCHUS, { enemyStatuses: [{ type: 'bleeding' }], action: 'attack' }],
    [DinosaurType.PTERANODON, { turn: 1, action: 'attack' }],
    [DinosaurType.CARNOTAURUS, { turn: 2, action: 'attack' }],
    [DinosaurType.TROODON, { intent: 'rest', action: 'attack' }],
    [DinosaurType.BARYONYX, { counterReady: true, action: 'attack' }],
    [DinosaurType.SPINOSAURUS, { biome: BiomeType.COASTAL_WETLANDS }],
  ])('%s attack bonus', (id, ctx) => {
    expect(blurb(id)).toMatch(new RegExp(`(^|\\D)${boost(id, ctx)}`));
  });

  it.each([DinosaurType.TYRANNOSAURUS, DinosaurType.PACHYCEPHALOSAURUS])('%s damage cut', (id) => {
    expect(blurb(id)).toContain(cut(id));
  });

  it('does not resolve inherited object keys to a kit', () => {
    expect(getSpeciesKit('constructor')).toBe(DEFAULT_SPECIES_KIT);
    expect(getSpeciesKit('toString')).toBe(DEFAULT_SPECIES_KIT);
  });
});
