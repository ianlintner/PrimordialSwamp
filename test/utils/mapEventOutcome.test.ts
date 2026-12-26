import { describe, expect, it } from 'vitest';
import { medicinalPlantsOutcome, nestOutcome, stormOutcome } from '../../src/utils/mapEventOutcome';

describe('map event outcomes', () => {
  it('reports the HP a storm actually removed when damage is clamped', () => {
    expect(stormOutcome(20)).toEqual({ health: 15, text: 'A sudden storm! Lose 5 HP.' });
    const clamped = stormOutcome(3);
    expect(clamped).toEqual({ health: 1, text: 'A sudden storm! Lose 2 HP.' });
    expect(stormOutcome(1)).toEqual({ health: 1, text: 'A sudden storm! HP unchanged.' });
  });

  it('reports the HP plants actually restored when healing is clamped', () => {
    expect(medicinalPlantsOutcome(50, 85)).toEqual({
      health: 65,
      text: 'You discover medicinal plants. Heal 15 HP.'
    });
    const clamped = medicinalPlantsOutcome(85, 85);
    expect(clamped).toEqual({
      health: 85,
      text: 'You discover medicinal plants. HP unchanged.'
    });
    expect(medicinalPlantsOutcome(80, 85)).toEqual({
      health: 85,
      text: 'You discover medicinal plants. Heal 5 HP.'
    });
  });

  it('keeps the unclamped nest reward exact', () => {
    expect(nestOutcome(4)).toEqual({ fossils: 14, text: 'You find an ancient nest. Gain 10 fossils.' });
  });
});
