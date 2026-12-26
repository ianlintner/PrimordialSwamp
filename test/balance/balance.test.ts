import { describe, expect, it } from 'vitest';
import { SHIPPED_BIOMES } from '../../src/systems/Biomes';
import { SUPPORTED_SPECIES } from '../../src/systems/Species';
import { getSpeciesKit } from '../../src/systems/SpeciesKits';
import { BiomeType, NodeType } from '../../src/types/Encounter.types';
import { DinosaurType } from '../../src/types/Dinosaur.types';
import { ATTACK_STAMINA_COST } from '../../src/systems/CombatRules';
import {
  DINOSAURS,
  PLAYABLE_DINOSAURS,
  attackReserve,
  applyKitThorns,
  chooseAction,
  chooseNode,
  evaluateDinosaur,
  formatBalanceTable,
  simulateRun,
  type DinoBalance,
  type SimCombatant,
  type SimRun,
} from './sim';

const RUNS = 400;
const MIN_AWARE_WINS = 100;
const MAX_AWARE_WINS = 320;
const MIN_INTENT_ADVANTAGE_WINS = 40;

function assertBands(result: DinoBalance, label: string): void {
  expect(result.runs, `${label}: paired runs`).toBe(RUNS);
  expect(result.awareWins, `${label}: aware wins`).toBeGreaterThanOrEqual(MIN_AWARE_WINS);
  expect(result.awareWins, `${label}: aware wins`).toBeLessThanOrEqual(MAX_AWARE_WINS);
  expect(
    result.awareWins - result.blindWins,
    `${label}: aware minus blind wins`
  ).toBeGreaterThanOrEqual(MIN_INTENT_ADVANTAGE_WINS);
}

function makeRun(health: number): SimRun {
  return {
    seed: 'ps-policy-probe',
    dinosaur: DinosaurType.DEINONYCHUS,
    biome: BiomeType.COASTAL_WETLANDS,
    traits: [],
    nodesVisited: [],
    health,
    stamina: 80,
    maxHpBonus: 0,
    maxStaminaBonus: 0,
    fossilsCollected: 0,
    fossilsSpent: 0,
    depth: 1,
    combatsWon: 0,
  };
}

function makePlayer(speciesId: string, hp: number, stamina: number): SimCombatant {
  return {
    hp,
    maxHp: 200,
    attack: 12,
    defense: 5,
    stamina,
    maxStamina: 100,
    statuses: [],
    traits: [],
    cooldown: 0,
    defending: false,
    speciesId,
    turn: 1,
    biome: BiomeType.COASTAL_WETLANDS,
  };
}

describe('sim bot policy', () => {
  it('takes a low-health REST only when the bot can read intent', () => {
    const options = [NodeType.COMBAT, NodeType.ELITE, NodeType.REST];
    expect(chooseNode(options, makeRun(10), 'intentAware')).toBe(NodeType.REST);
    expect(chooseNode(options, makeRun(10), 'intentBlind')).toBe(NodeType.COMBAT);
    // A healthy aware bot also skips the rest node.
    expect(chooseNode(options, makeRun(200), 'intentAware')).toBe(NodeType.COMBAT);
  });

  it('conserves stamina when blind but commits a reliable stun immediately', () => {
    const deinonychus = getSpeciesKit(DinosaurType.DEINONYCHUS);
    const pachy = getSpeciesKit(DinosaurType.PACHYCEPHALOSAURUS);
    expect(attackReserve('intentAware', deinonychus)).toBe(ATTACK_STAMINA_COST);
    expect(attackReserve('intentBlind', deinonychus)).toBe(ATTACK_STAMINA_COST * 2);
    expect(attackReserve('intentAware', pachy)).toBe(0);
  });

  it('braces a telegraphed heavy except when a defensive passive already covers it', () => {
    const healthy = makePlayer('deinonychus', 200, 80);
    expect(chooseAction(healthy, 'heavy', 'intentAware')).toBe('defend');
    expect(chooseAction(healthy, 'heavy', 'intentBlind')).toBe('ability');

    const ankylosaurus = makePlayer('ankylosaurus', 200, 80);
    expect(chooseAction(ankylosaurus, 'heavy', 'intentAware')).toBe('ability');
    // At critical health even the passive kit takes the extra mitigation.
    expect(chooseAction(makePlayer('ankylosaurus', 10, 80), 'heavy', 'intentAware')).toBe('defend');

    const spinosaurus = makePlayer('spinosaurus', 200, 80);
    expect(chooseAction(spinosaurus, 'heavy', 'intentAware')).toBe('ability');
    expect(chooseAction(makePlayer('spinosaurus', 10, 80), 'heavy', 'intentAware')).toBe('defend');
  });

  it('falls back to attack then defend as stamina runs out', () => {
    const player = makePlayer('deinonychus', 200, ATTACK_STAMINA_COST);
    expect(chooseAction(player, 'attack', 'intentBlind')).toBe('attack');
    expect(chooseAction(makePlayer('deinonychus', 200, 0), 'attack', 'intentBlind')).toBe('defend');
  });

  it('prices Pteranodon turn-1 actions at zero stamina, like CombatScene', () => {
    // Thermal Soaring: turn 1 ATTACK and ABILITY are free. The bot must not
    // refuse an ability it can afford for free, and must not think a free
    // attack needs 10 stamina.
    const broke = makePlayer('pteranodon', 200, 0);
    broke.turn = 1;
    // A blind bot reserves stamina for a follow-up, so it settles on the free
    // ATTACK rather than the ability, and never falls through to DEFEND.
    expect(chooseAction(broke, 'attack', 'intentBlind')).toBe('attack');
    const later = makePlayer('pteranodon', 200, 0);
    later.turn = 2;
    expect(chooseAction(later, 'attack', 'intentBlind')).toBe('defend');
  });
});

describe('sim passive fidelity', () => {
  it('does not grant rewards or traits for a losing combat', () => {
    // Production only pays out fossils/traits after a victory. A loss at the
    // boss must not credit that node as a win or award an extra trait.
    for (const id of ['deinonychus', 'pteranodon', 'pachycephalosaurus']) {
      const lost = simulateRun(id, 'probe-0', 'intentBlind');
      expect(lost.win, `${id}: seeded run loses`).toBe(false);
      expect(lost.combatsWon, `${id}: losing node not counted`).toBe(lost.depthReached - 1);
      expect(lost.traits, `${id}: no trait from the losing node`).toBe(lost.combatsWon);
    }
  });

  it('never awards thorn kills to an enemy that was already down', () => {
    // CombatScene.ts:1523 gates reflected kit damage on `this.enemy.hp > 0`.
    expect(applyKitThorns(0, 25)).toBe(0);
    expect(applyKitThorns(10, 25)).toBe(0);
    expect(applyKitThorns(30, 25)).toBe(5);
    expect(applyKitThorns(30, 0)).toBe(30);
  });

  it('applies defensive passives in Fern Prairies instead of zeroing them', () => {
    const kit = getSpeciesKit(DinosaurType.ANKYLOSAURUS);
    expect(kit.passive?.defendStaminaBonus).toBe(5);
    // Osteoderm Armor returns thorns in either biome: the kit has no biome
    // switch, so the sim must not suppress it by biome either.
    for (const biome of SHIPPED_BIOMES) {
      expect(getSpeciesKit(DinosaurType.ANKYLOSAURUS).passive?.thorns?.(20, 5, 1, true, 'attack'),
        `ankylosaurus thorns in ${biome}`).toBeGreaterThan(0);
    }

    const coastal = evaluateDinosaur(
      DINOSAURS.find((dino) => dino.id === DinosaurType.ANKYLOSAURUS)!,
      RUNS,
      'ps-fun-balance',
      BiomeType.COASTAL_WETLANDS
    );
    const fern = evaluateDinosaur(
      DINOSAURS.find((dino) => dino.id === DinosaurType.ANKYLOSAURUS)!,
      RUNS,
      'ps-fun-balance',
      BiomeType.FERN_PRAIRIES
    );
    // With the old biome suppression Fern Prairies lost both thorns and the
    // defend stamina bonus and fell below Coastal. Keep the honest passives.
    expect(fern.awareWins).toBeGreaterThan(coastal.awareWins + 40);
  });

  it('labels each biome row distinctly in the balance table', () => {
    const row = (biome: BiomeType): DinoBalance => ({
      id: 'ankylosaurus',
      name: 'Ankylosaurus',
      biome,
      runs: 1,
      awareWins: 1,
      blindWins: 0,
      awareRate: 1,
      blindRate: 0,
      meanDepth: 5,
    });
    const table = formatBalanceTable([row(BiomeType.COASTAL_WETLANDS), row(BiomeType.FERN_PRAIRIES)]);
    expect(table).toContain(`| Ankylosaurus | ${BiomeType.COASTAL_WETLANDS} |`);
    expect(table).toContain(`| Ankylosaurus | ${BiomeType.FERN_PRAIRIES} |`);
  });
});

describe('headless full-run balance', () => {
  it(
    'gates every supported species in both biomes and keeps the legacy starter gate',
    () => {
      const cells = SUPPORTED_SPECIES.flatMap((id) =>
        SHIPPED_BIOMES.map((biome) => ({ id, biome }))
      );
      expect(SUPPORTED_SPECIES).toHaveLength(12);
      expect(SHIPPED_BIOMES).toEqual([
        BiomeType.COASTAL_WETLANDS,
        BiomeType.FERN_PRAIRIES,
      ]);
      expect(cells).toHaveLength(24);
      expect(new Set(cells.map((cell) => `${cell.id}:${cell.biome}`)).size).toBe(24);
      for (const id of SUPPORTED_SPECIES) {
        expect(DINOSAURS.some((dino) => dino.id === id), `missing dinosaur ${id}`).toBe(true);
        expect(cells.filter((cell) => cell.id === id)).toHaveLength(2);
      }
      for (const biome of SHIPPED_BIOMES) {
        expect(cells.filter((cell) => cell.biome === biome)).toHaveLength(12);
      }

      const rows: DinoBalance[] = [];
      for (const cell of cells) {
        const dino = DINOSAURS.find((candidate) => candidate.id === cell.id)!;
        const result = evaluateDinosaur(dino, RUNS, 'ps-fun-balance', cell.biome);
        rows.push(result);
        console.log(
          `${cell.biome} ${cell.id}: aware=${result.awareWins} blind=${result.blindWins} ` +
            `delta=${result.awareWins - result.blindWins}`
        );
      }
      console.log(formatBalanceTable(rows));

      // Slice 3 controls: an omitted biome in the simulator must produce the
      // exact same 400-run row as an explicit Coastal Wetlands argument.
      const legacy = PLAYABLE_DINOSAURS.map((dino) => {
        const explicit = evaluateDinosaur(
          dino,
          RUNS,
          'ps-fun-balance',
          BiomeType.COASTAL_WETLANDS
        );
        const omitted = evaluateDinosaur(dino, RUNS);
        expect(
          [omitted.awareWins, omitted.blindWins, omitted.meanDepth],
          `${dino.id}: omitted biome equals explicit Coastal`
        ).toEqual([explicit.awareWins, explicit.blindWins, explicit.meanDepth]);
        return explicit;
      });
      console.log(formatBalanceTable(legacy));

      for (const cell of cells) {
        const result = rows.find((row) => row.id === cell.id && row.biome === cell.biome)!;
        assertBands(result, `${cell.biome}/${cell.id}`);
      }
      for (const result of legacy) assertBands(result, `legacy/${result.id}`);
    },
    30_000
  );
});
