import uiSettings from '../config/ui-settings.json';

export interface DamageNumberSettings {
  showDamageNumbers?: boolean;
}

export interface DamageNumberContent {
  text: string;
  color: string;
}

/**
 * Single gate for floating combat text. The source of truth is the shipped
 * `gameplay.showDamageNumbers` default; callers can pass a settings-like
 * object (e.g. a future persisted override) without changing this rule.
 */
export function showDamageNumbers(settings?: DamageNumberSettings | null): boolean {
  if (settings && typeof settings.showDamageNumbers === 'boolean') {
    return settings.showDamageNumbers;
  }
  return (uiSettings.defaults.gameplay as { showDamageNumbers?: boolean }).showDamageNumbers !== false;
}

/**
 * Decide what to draw for a hit or heal. Anything not strictly positive is
 * suppressed: a blocked hit shows no misleading "+0", and NaN never reaches
 * the display list.
 */
export function damageNumberContent(
  amount: number,
  heal = false,
  settings?: DamageNumberSettings | null
): DamageNumberContent | null {
  if (!showDamageNumbers(settings)) return null;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return {
    text: `${heal ? '+' : '-'}${Math.round(amount)}`,
    color: heal ? '#73d99a' : '#ffb453'
  };
}
