import { describe, it, expect } from 'vitest';
import traitsData from '@/data/traits.json';
import { OFFERABLE_TRAIT_IDS, rollTraitOffer } from '@/systems/TraitOffers';

const run = (seed: string, traits: string[] = []) => ({ seed, traits });

describe('OFFERABLE_TRAIT_IDS', () => {
  it('only lists ids that exist in traits.json', () => {
    const known = new Set((traitsData as { id: string }[]).map((t) => t.id));
    for (const id of OFFERABLE_TRAIT_IDS) expect(known.has(id), id).toBe(true);
  });

  it('has no duplicates', () => {
    expect(new Set(OFFERABLE_TRAIT_IDS).size).toBe(OFFERABLE_TRAIT_IDS.length);
  });
});

describe('rollTraitOffer', () => {
  it('is deterministic per seed + node', () => {
    expect(rollTraitOffer(run('s1'), '0-1')).toEqual(rollTraitOffer(run('s1'), '0-1'));
  });

  it('varies across nodes and seeds', () => {
    const seen = new Set<string>();
    for (let col = 0; col < 8; col++) seen.add(rollTraitOffer(run('s1'), `${col}-0`).join());
    for (const seed of ['a', 'b', 'c', 'd']) seen.add(rollTraitOffer(run(seed), '0-0').join());
    expect(seen.size).toBeGreaterThan(3);
  });

  it('returns 3 distinct offerable ids by default', () => {
    const offer = rollTraitOffer(run('s2'), '1-0');
    expect(offer).toHaveLength(3);
    expect(new Set(offer).size).toBe(3);
    for (const id of offer) expect(OFFERABLE_TRAIT_IDS).toContain(id);
  });

  it('excludes owned traits', () => {
    const owned = OFFERABLE_TRAIT_IDS.slice(0, 10) as string[];
    for (let i = 0; i < 20; i++) {
      for (const id of rollTraitOffer(run(`seed-${i}`, owned), `${i}-0`)) {
        expect(owned).not.toContain(id);
      }
    }
  });

  it('returns fewer than 3 only when the pool is exhausted', () => {
    const all = [...OFFERABLE_TRAIT_IDS];
    expect(rollTraitOffer(run('x', all.slice(2)), '0-0')).toHaveLength(2);
    expect(rollTraitOffer(run('x', all), '0-0')).toEqual([]);
    expect(rollTraitOffer(run('x', all.slice(3)), '0-0')).toHaveLength(3);
  });

  it('honours a custom count', () => {
    expect(rollTraitOffer(run('x'), '0-0', 5)).toHaveLength(5);
  });

  it('weights common traits above legendary ones', () => {
    const rarity = new Map((traitsData as { id: string; rarity: string }[]).map((t) => [t.id, t.rarity]));
    const counts: Record<string, number> = { common: 0, rare: 0, legendary: 0 };
    for (let i = 0; i < 600; i++) {
      for (const id of rollTraitOffer(run(`w-${i}`), '0-0', 1)) counts[rarity.get(id)!]++;
    }
    const perTrait = (r: string) =>
      counts[r] / OFFERABLE_TRAIT_IDS.filter((id) => rarity.get(id) === r).length;
    expect(perTrait('common')).toBeGreaterThan(perTrait('rare'));
    expect(perTrait('rare')).toBeGreaterThan(perTrait('legendary'));
  });
});
