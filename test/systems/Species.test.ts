import { describe, expect, it } from 'vitest';
import dinosaursData from '../../src/data/dinosaurs.json';
import { SUPPORTED_SPECIES } from '../../src/systems/Species';

describe('supported species', () => {
  it('contains exactly the twelve awardable dinosaurs in data order', () => {
    const supported = new Set(['always', 'depth', 'wins', 'discoveries', 'fossil_count']);
    const expected = (dinosaursData as unknown as { id: string; unlockCondition?: { type: string } }[])
      .filter((dino) => supported.has(dino.unlockCondition?.type ?? ''))
      .map((dino) => dino.id);

    expect(SUPPORTED_SPECIES).toEqual(expected);
    expect(SUPPORTED_SPECIES).toHaveLength(12);
    expect(SUPPORTED_SPECIES).not.toContain('therizinosaurus');
    expect(new Set(SUPPORTED_SPECIES).size).toBe(12);
  });
});
