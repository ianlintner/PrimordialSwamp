/**
 * The exact string a Character Select card prints for a species kit. Pure so
 * the scene and the unit tests share one definition.
 */
export interface KitCardSource {
  ability: { name: string; staminaCost: number; cardBlurb: string };
  passive?: { name: string; cardBlurb: string } | null;
}

export function kitCardCopy(kit: KitCardSource): string {
  const passiveName = kit.passive?.name ?? 'None';
  const passiveBlurb = kit.passive?.cardBlurb ?? 'No passive.';
  return (
    `${kit.ability.name} (${kit.ability.staminaCost} STA): ${kit.ability.cardBlurb}\n` +
    `Passive — ${passiveName}: ${passiveBlurb}`
  );
}
