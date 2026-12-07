/**
 * End-screen button palette shared by GameOverScene and VictoryScene.
 *
 * The canvas buttons previously used #2a2a2a on a #1a1a1a/#1a2a1a screen,
 * a barely visible ~1.1:1 boundary. These colors are asserted in
 * `test/ui/endScreenColors.test.ts` against WCAG 3:1 (boundary) and 4.5:1
 * (label on fill) so the two scenes stay legible and matched.
 */
export const END_SCREEN_DEFEAT_BG = 0x1a1a1a;
export const END_SCREEN_VICTORY_BG = 0x1a2a1a;

export interface EndScreenButtonColors {
  /** Normal-state fill and label. */
  fill: number;
  label: number;
  /** Hover-state fill and label. */
  hoverFill: number;
  hoverLabel: number;
}

export const END_SCREEN_BUTTON_COLORS: Record<'retry' | 'menu', EndScreenButtonColors> = {
  retry: {
    fill: 0x51b567,
    label: 0x0d170f,
    hoverFill: 0x62c97a,
    hoverLabel: 0x0d170f
  },
  menu: {
    fill: 0x7f97bd,
    label: 0x0d170f,
    hoverFill: 0x9db4d8,
    hoverLabel: 0x0d170f
  }
};
