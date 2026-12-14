import { describe, expect, it } from 'vitest';
import { SHIPPED_BIOMES } from '../../src/systems/Biomes';
import { SUPPORTED_SPECIES } from '../../src/systems/Species';
import { BiomeType } from '../../src/types/Encounter.types';
import {
  DINOSAURS,
  PLAYABLE_DINOSAURS,
  evaluateDinosaur,
  formatBalanceTable,
  type DinoBalance,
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
