import dinosaursData from '../data/dinosaurs.json';
import { DinosaurType } from '../types/Dinosaur.types';

/** Unlock kinds that have a real producer and may be fielded (#5 awards them). */
const SUPPORTED_UNLOCK_TYPES = new Set(['always', 'depth', 'wins', 'discoveries', 'fossil_count']);

/**
 * The twelve dinosaurs this program can support, in dinosaurs.json order.
 * Therizinosaurus is excluded: its `achievement` unlock value has no producer.
 */
export const SUPPORTED_SPECIES: readonly DinosaurType[] = (
  dinosaursData as unknown as { id: string; unlockCondition?: { type: string } }[]
)
  .filter((dino) => SUPPORTED_UNLOCK_TYPES.has(dino.unlockCondition?.type ?? ''))
  .map((dino) => dino.id as DinosaurType);
