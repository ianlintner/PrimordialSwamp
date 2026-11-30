import dinosaursData from '../data/dinosaurs.json';
import traitsData from '../data/traits.json';
import { CurrentRunState } from '../types/Encounter.types';
import { Trait, TraitType } from '../types/Trait.types';

export interface RunMaxStats {
  maxHp: number;
  maxStamina: number;
}

/**
 * Single source of truth for a run's maximum vitals.
 * Dino base stats + acquired passive-stat traits + permanent run bonuses.
 * Missing fields on older saves default to zero.
 */
export function getRunMaxStats(run: Pick<CurrentRunState, 'dinosaur' | 'traits' | 'maxHpBonus' | 'maxStaminaBonus'>): RunMaxStats {
  const dino = dinosaursData.find((d) => d.id === run.dinosaur);
  let maxHp = dino?.baseStats.health ?? 100;
  let maxStamina = dino?.baseStats.stamina ?? 100;

  for (const traitId of run.traits ?? []) {
    const trait = (traitsData as unknown as Trait[]).find((t) => t.id === traitId);
    if (!trait || trait.type !== TraitType.PASSIVE_STAT) continue;
    for (const effect of trait.effects) {
      if (effect.stat === 'maxHp' && typeof effect.value === 'number') maxHp += effect.value;
      if (effect.stat === 'maxStamina' && typeof effect.value === 'number') maxStamina += effect.value;
    }
  }

  return {
    maxHp: maxHp + (run.maxHpBonus ?? 0),
    maxStamina: maxStamina + (run.maxStaminaBonus ?? 0)
  };
}
