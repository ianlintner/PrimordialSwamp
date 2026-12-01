/**
 * Pure layout-bounds checks over plain rectangles. No Playwright or Phaser
 * imports, so Vitest can unit-test it (test/e2e/layoutBounds.test.ts) and
 * e2e/helpers.ts can reuse it for live scenes.
 */

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A visible display object, flattened to world-space bounds. */
export interface LayoutObject extends Box {
  /** Readable id: object name, falling back to type + text. */
  label: string;
  /** Id of the owning panel (without the `panel:` prefix), when declared. */
  panel?: string;
  /** Checked against the viewport only (e.g. a card drop shadow). */
  skipPanel?: boolean;
}

/** A panel's bounds, keyed by id (display object named `panel:<id>`). */
export type PanelMap = Record<string, Box>;

export interface Offender {
  label: string;
  /** `viewport` or `panel:<id>`. */
  container: string;
  bounds: Box;
  /** Pixels past each edge (0 = within). */
  overflow: Box;
}

export interface Viewport {
  width: number;
  height: number;
}

const round = (n: number): number => Math.round(n * 10) / 10;

function overflowOf(inner: Box, outer: Box, tolerance: number): Box | null {
  const overflow: Box = {
    left: Math.max(0, outer.left - inner.left),
    top: Math.max(0, outer.top - inner.top),
    right: Math.max(0, inner.right - outer.right),
    bottom: Math.max(0, inner.bottom - outer.bottom)
  };
  const over = Math.max(overflow.left, overflow.top, overflow.right, overflow.bottom);
  if (over <= tolerance) return null;
  return {
    left: round(overflow.left),
    top: round(overflow.top),
    right: round(overflow.right),
    bottom: round(overflow.bottom)
  };
}

/**
 * Return every object that leaves the viewport, or leaves its declared panel.
 * `tolerance` absorbs sub-pixel rounding (default 0.5 px).
 */
export function findBoundsOffenders(
  objects: LayoutObject[],
  panels: PanelMap,
  viewport: Viewport,
  tolerance = 0.5
): Offender[] {
  const offenders: Offender[] = [];
  const screen: Box = { left: 0, top: 0, right: viewport.width, bottom: viewport.height };

  for (const obj of objects) {
    const bounds: Box = { left: obj.left, top: obj.top, right: obj.right, bottom: obj.bottom };

    const outOfScreen = overflowOf(bounds, screen, tolerance);
    if (outOfScreen) {
      offenders.push({ label: obj.label, container: 'viewport', bounds, overflow: outOfScreen });
    }

    if (obj.panel && !obj.skipPanel) {
      const panel = panels[obj.panel];
      if (!panel) {
        // A typo'd panel id must fail loudly rather than silently skip the check.
        offenders.push({
          label: obj.label,
          container: `panel:${obj.panel} (missing)`,
          bounds,
          overflow: { left: 0, top: 0, right: 0, bottom: 0 }
        });
        continue;
      }
      const outOfPanel = overflowOf(bounds, panel, tolerance);
      if (outOfPanel) {
        offenders.push({
          label: obj.label,
          container: `panel:${obj.panel}`,
          bounds,
          overflow: outOfPanel
        });
      }
    }
  }
  return offenders;
}

/** One readable line per offender, for assertion messages. */
export function formatOffenders(offenders: Offender[]): string {
  return offenders
    .map((o) => {
      const b = o.bounds;
      const ov = o.overflow;
      const edges = (['left', 'top', 'right', 'bottom'] as const)
        .filter((edge) => ov[edge] > 0)
        .map((edge) => `${edge} +${ov[edge]}px`)
        .join(', ');
      return (
        `${o.label} leaves ${o.container}` +
        (edges ? ` (${edges})` : '') +
        ` bounds=[${round(b.left)},${round(b.top)} -> ${round(b.right)},${round(b.bottom)}]`
      );
    })
    .join('\n');
}
