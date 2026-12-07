import { describe, expect, it } from 'vitest';
import {
  END_SCREEN_BUTTON_COLORS,
  END_SCREEN_DEFEAT_BG,
  END_SCREEN_VICTORY_BG
} from '@/utils/endScreenColors';
import { contrastRatio } from '@/art/DinoArt';

describe('end-screen button contrast', () => {
  for (const [screen, bg] of [
    ['defeat', END_SCREEN_DEFEAT_BG],
    ['victory', END_SCREEN_VICTORY_BG]
  ] as const) {
    for (const [name, colors] of Object.entries(END_SCREEN_BUTTON_COLORS)) {
      it(`${screen}/${name}: button fill separates from the screen background`, () => {
        expect(contrastRatio(colors.fill, bg), `${name} fill vs ${screen} background`).toBeGreaterThanOrEqual(3);
      });
      it(`${screen}/${name}: label clears text contrast against its fill`, () => {
        expect(contrastRatio(colors.label, colors.fill), `${name} label vs fill`).toBeGreaterThanOrEqual(4.5);
      });
      it(`${screen}/${name}: hover state keeps label legible`, () => {
        expect(contrastRatio(colors.hoverLabel, colors.hoverFill), `${name} hover label vs hover fill`).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
