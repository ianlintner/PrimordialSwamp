/**
 * Text for an event node is derived from the HP the player actually gained or
 * lost, not from the event's nominal amounts: both the storm and medicinal
 * plants clamp at a run boundary, so a fixed "Lose 5 HP" / "Heal 15 HP" line
 * can contradict the HP shown next to it. Keeping the calculation here makes
 * the banner and the portrait panel share one source of truth.
 */
export interface EventHealthChange {
  /** HP after the clamp was applied. */
  health: number;
  /** Result text, including zero deltas. */
  text: string;
}

function healthDelta(before: number, after: number): string {
  const delta = after - before;
  if (delta === 0) return 'HP unchanged.';
  if (delta < 0) return `Lose ${-delta} HP.`;
  return `Heal ${delta} HP.`;
}

/** Storms cannot take the player below 1 HP. */
export function stormOutcome(health: number, damage = 5): EventHealthChange {
  const after = Math.max(1, health - damage);
  return { health: after, text: `A sudden storm! ${healthDelta(health, after)}` };
}

/** Medicinal plants cannot heal past the run's current maximum HP. */
export function medicinalPlantsOutcome(health: number, maxHealth: number, healing = 15): EventHealthChange {
  const after = Math.min(maxHealth, health + healing);
  return { health: after, text: `You discover medicinal plants. ${healthDelta(health, after)}` };
}

/** The nest reward is not clamped; its amount is exact. */
export function nestOutcome(fossils: number, reward = 10): { fossils: number; text: string } {
  return { fossils: fossils + reward, text: `You find an ancient nest. Gain ${reward} fossils.` };
}
