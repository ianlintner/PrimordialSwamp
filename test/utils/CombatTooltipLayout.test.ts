import { describe, expect, it, vi } from 'vitest';
vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    Math: { Clamp: (v: number, min: number, max: number) => Math.min(max, Math.max(min, v)) }
  }
}));
import { layoutCombatTooltip, COMBAT_TOOLTIPS } from '../../src/utils/TooltipHelper';

const CANVAS = { width: 1280, height: 720 };

/** Rectangles for the player HUD strip from CombatScene.createCombatant(). */
const HUD = {
  log: { x: 48, y: 96, right: 440, bottom: 224 },
  nameplate: { y: 435, bottom: 465 },
  status: { y: 465, bottom: 490 },
  hpBar: { y: 495, bottom: 515 },
  staminaBar: { y: 520, bottom: 535 },
  actionRow: { y: 530, bottom: 570 },
  turnIndicator: { y: 662, bottom: 698 }
};

function overlaps(a: { x: number; y: number; width: number; height: number }, b: { y: number; bottom: number }): boolean {
  return a.y < b.bottom && a.y + a.height > b.y;
}

describe('layoutCombatTooltip', () => {
  it('never overlaps the log, HUD bars, action row or turn indicator for any action', () => {
    for (const action of Object.keys(COMBAT_TOOLTIPS)) {
      // Worst case: three wrapped description lines plus a wrapped warning.
      for (const height of [70, 96, 130, 160, 190]) {
        for (const anchorX of [110, 300, 550, 890, 1030, -50, 2000]) {
          const card = layoutCombatTooltip(260, height, anchorX, CANVAS);
          expect(card.x).toBeGreaterThanOrEqual(0);
          expect(card.x + card.width).toBeLessThanOrEqual(CANVAS.width);
          expect(card.y).toBeGreaterThanOrEqual(0);
          expect(card.y + card.height).toBeLessThanOrEqual(CANVAS.height);
          expect(overlaps(card, HUD.log)).toBe(false);
          expect(overlaps(card, HUD.nameplate)).toBe(false);
          expect(overlaps(card, HUD.status)).toBe(false);
          expect(overlaps(card, HUD.hpBar)).toBe(false);
          expect(overlaps(card, HUD.staminaBar)).toBe(false);
          expect(overlaps(card, HUD.actionRow)).toBe(false);
          expect(overlaps(card, HUD.turnIndicator)).toBe(false);
        }
      }
    }
  });

  it('follows the hovered action horizontally', () => {
    const left = layoutCombatTooltip(220, 100, 110, CANVAS);
    const right = layoutCombatTooltip(220, 100, 890, CANVAS);
    expect(right.x).toBeGreaterThan(left.x);
  });
});
