import { describe, expect, it } from 'vitest';
import {
  DINOSAURS,
  PLAYABLE_DINOSAURS,
  evaluateDinosaur,
  formatBalanceTable,
} from './sim';

const RUNS = 400;
const MIN_WIN_RATE = 0.25;
const MAX_WIN_RATE = 0.8;
const MIN_INTENT_ADVANTAGE = 0.1;

describe('headless full-run balance', () => {
  it(
    'keeps every playable dinosaur winnable but not trivial, and makes intent reading matter',
    () => {
      const playableIds = new Set(PLAYABLE_DINOSAURS.map((dino) => dino.id));
      // Table covers the whole roster; the bands apply to playable dinosaurs
      // (character select only offers unlockCondition.type === 'always').
      const results = DINOSAURS.map((dino) => evaluateDinosaur(dino, RUNS));
      console.log(formatBalanceTable(results));
      console.log(
        `Playable: ${PLAYABLE_DINOSAURS.map((dino) => dino.id).join(', ')} | ` +
          `band ${MIN_WIN_RATE * 100}-${MAX_WIN_RATE * 100}% | min advantage ${MIN_INTENT_ADVANTAGE * 100}pp`
      );

      for (const result of results.filter((row) => playableIds.has(row.id))) {
        expect(result.runs).toBe(RUNS);
        expect(result.awareRate, `${result.name} intent-aware win rate`).toBeGreaterThanOrEqual(
          MIN_WIN_RATE
        );
        expect(result.awareRate, `${result.name} intent-aware win rate`).toBeLessThanOrEqual(
          MAX_WIN_RATE
        );
        expect(
          result.awareRate - result.blindRate,
          `${result.name} intent-aware advantage`
        ).toBeGreaterThanOrEqual(MIN_INTENT_ADVANTAGE);
      }
    },
    30_000
  );
});
