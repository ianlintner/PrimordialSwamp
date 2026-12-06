import { describe, expect, it } from 'vitest';
import uiSettings from '../../src/config/ui-settings.json';
import { damageNumberContent, showDamageNumbers } from '../../src/utils/damageNumbers';

describe('damage number gate', () => {
  it('uses the shipped gameplay.showDamageNumbers default', () => {
    expect(uiSettings.defaults.gameplay.showDamageNumbers).toBe(true);
    expect(showDamageNumbers()).toBe(true);
  });

  it('honours an explicit settings override in either direction', () => {
    expect(showDamageNumbers({ showDamageNumbers: false })).toBe(false);
    expect(showDamageNumbers({ showDamageNumbers: true })).toBe(true);
    expect(showDamageNumbers(null)).toBe(true);
  });

  it('formats damage in a warm colour and heals in green', () => {
    expect(damageNumberContent(13)).toEqual({ text: '-13', color: '#ffb453' });
    expect(damageNumberContent(7, true)).toEqual({ text: '+7', color: '#73d99a' });
  });

  it('never spawns text when the gate is off', () => {
    expect(damageNumberContent(10, false, { showDamageNumbers: false })).toBeNull();
    expect(damageNumberContent(10, true, { showDamageNumbers: false })).toBeNull();
  });

  it('suppresses zero, negative and non-finite amounts', () => {
    expect(damageNumberContent(0)).toBeNull();
    expect(damageNumberContent(-4)).toBeNull();
    expect(damageNumberContent(Number.NaN)).toBeNull();
    expect(damageNumberContent(Number.POSITIVE_INFINITY, true)).toBeNull();
  });

  it('rounds fractional heals/damage to whole displayed HP', () => {
    expect(damageNumberContent(3.6)?.text).toBe('-4');
    expect(damageNumberContent(2.4, true)?.text).toBe('+2');
  });
});
