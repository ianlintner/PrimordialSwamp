/**
 * Drawing primitives for the procedural species renderer.
 *
 * Every shape is painted in two passes: a slightly expanded dark ink pass
 * (the outline) followed by a fill pass. Highlights and shadows are derived
 * deterministically from the species palette, so no image assets, network
 * calls or generation models are involved.
 *
 * The coordinate space is 100x100 with the origin at the creature's centre;
 * terrestrial clades place their feet at y = +40.
 */
import type Phaser from "phaser";

export type Point = { x: number; y: number };
export const pt = (x: number, y: number): Point => ({ x, y });

/** Tones generated for each species render. */
export interface Tones {
  ink: number;
  shadow: number;
  body: number;
  belly: number;
  highlight: number;
  accent: number;
  accentShadow: number;
  marking: number;
}

const clampChannel = (value: number): number =>
  Math.max(0, Math.min(255, Math.round(value)));

/** Scale a colour's luminance by a factor while preserving its hue. */
export function shade(color: number, factor: number): number {
  const r = clampChannel(((color >> 16) & 0xff) * factor);
  const g = clampChannel(((color >> 8) & 0xff) * factor);
  const b = clampChannel((color & 0xff) * factor);
  return (r << 16) | (g << 8) | b;
}

/** Blend two 0xRRGGBB colours; t=0 is a, t=1 is b. */
export function mix(a: number, b: number, t: number): number {
  const channel = (shift: number): number =>
    clampChannel(((a >> shift) & 0xff) * (1 - t) + ((b >> shift) & 0xff) * t);
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/**
 * Dark ink derived from a species' marking tone. The silhouette branch is a
 * deliberate blend toward the silhouette body: a near-black #2d4534 ink only
 * measures 1.53:1 against CODEX_PANEL_BG (0x222222) and disappears, while the
 * blend stays clearly darker than the body yet clears the documented 3:1
 * contrast floor for every tone painted in locked mode.
 */
export function deriveInk(marking: number, silhouette: boolean): number {
  return silhouette
    ? mix(0x547760, 0x6f9379, 0.35)
    : mix(marking, 0x0e1610, 0.62);
}

/** Silhouette shadow fill: dark enough for depth, still >=3:1 on the panel. */
export function deriveSilhouetteShadow(): number {
  return mix(0x6f9379, 0x547760, 0.5);
}

/**
 * Build the three-tone palette: highlight (+25% luminance), midtone (body)
 * and shadow (-28% luminance). Accent and belly get their own shadow tone.
 */
export function makeTones(
  palette: { body: number; belly: number; accent: number; marking: number },
  silhouette: boolean,
): Tones {
  const body = silhouette ? 0x6f9379 : palette.body;
  const belly = silhouette ? 0x86a892 : palette.belly;
  const accent = silhouette ? 0xa8c4b1 : palette.accent;
  const marking = silhouette ? 0x547760 : palette.marking;
  return {
    ink: deriveInk(marking, silhouette),
    shadow: silhouette ? deriveSilhouetteShadow() : shade(body, 0.72),
    body,
    belly,
    highlight: shade(body, 1.25),
    accent,
    accentShadow: shade(accent, 0.72),
    marking,
  };
}

export type ToneName = keyof Tones;

/** Width of the bright top-edge rim stroke, in 100x100 design units. */
export const RIM_WIDTH = 2.1;
/** Articulation points used by limb segments across all clade renderers. */
export const JOINTS = ['hip', 'knee', 'ankle', 'shoulder', 'elbow', 'wrist'] as const;
export type JointName = (typeof JOINTS)[number];
/** Visual radius of the articulated joint disc, per segment scale. */
export function jointAt(name: JointName): number {
  switch (name) {
    case 'hip': return 3.2;
    case 'knee': return 2.4;
    case 'ankle': return 1.9;
    case 'shoulder': return 2.6;
    case 'elbow': return 2;
    case 'wrist': return 1.6;
  }
}

/**
 * Return a narrow, non-self-intersecting band that hugs the upper edge of a
 * contour polyline. The boundary order is preserved (never re-sorted): moving
 * points between edges reverses the winding and collapses the band to zero
 * area on two-vertex contours. Each vertex is inset along the average of its
 * adjacent edge normals, pointing toward the polygon's interior.
 * Used for secondary dorsal/belly contour shading without changing silhouette.
 */
export function contourBand(points: Point[], thickness = 2): Point[] {
  if (points.length < 2) return [];
  const cx = points.reduce((n, p) => n + p.x, 0) / points.length;
  const cy = points.reduce((n, p) => n + p.y, 0) / points.length;
  const inset = points.map((p, index) => {
    const prev = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 1)];
    // Perpendicular to the local edge, biased toward the centroid: keeps the
    // band on the inside even for near-horizontal or degenerate edges.
    const ex = next.x - prev.x;
    const ey = next.y - prev.y;
    const edge = Math.hypot(ex, ey) || 1;
    let nx = -ey / edge;
    let ny = ex / edge;
    if (nx * (cx - p.x) + ny * (cy - p.y) < 0) {
      nx = -nx;
      ny = -ny;
    }
    // Fall back to the centroid direction for collapsed (two-point) edges.
    const toCx = cx - p.x;
    const toCy = cy - p.y;
    const len = Math.hypot(toCx, toCy) || 1;
    if (Math.hypot(ex, ey) < 0.001) {
      nx = toCx / len;
      ny = toCy / len;
    }
    return pt(p.x + nx * thickness, p.y + ny * thickness);
  });
  return [...points, ...inset.reverse()];
}

/** Signed area of a polygon; used by tests to prove shading bands are real. */
export function polygonArea(points: Point[]): number {
  if (points.length < 3) return 0;
  let twice = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    twice += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twice) / 2;
}

/** Painter wraps a Phaser Graphics with palette-aware fill/ink primitives. */
export class Painter {
  constructor(
    readonly g: Phaser.GameObjects.Graphics,
    readonly tones: Tones,
    readonly silhouette: boolean,
  ) {}

  fill(color: ToneName, alpha = 1): this {
    this.g.fillStyle(this.tones[color], alpha);
    return this;
  }

  stroke(color: ToneName, width = 2, alpha = 1): this {
    this.g.lineStyle(width, this.tones[color], alpha);
    return this;
  }

  /** Polygon with a crisp dark outline. */
  poly(
    points: Point[],
    color: ToneName,
    outline = 1.6,
    outlineColor: ToneName = "ink",
  ): void {
    if (points.length >= 3 && (color === "body" || color === "accent" || color === "belly" || color === "shadow")) {
      // Walk the polygon boundary in order and collect the lit upper chain:
      // every vertex at or above the vertical midpoint, plus its neighbours.
      // Never sort — sorting scrambles winding and gives zero-area bands.
      const ys = points.map((p) => p.y);
      const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
      const upper: Point[] = [];
      for (let i = 0; i < points.length; i++) {
        const prev = points[(i - 1 + points.length) % points.length];
        const cur = points[i];
        const next = points[(i + 1) % points.length];
        if (cur.y <= midY || prev.y <= midY || next.y <= midY) {
          if (upper[upper.length - 1] !== cur) upper.push(cur);
        }
      }
      if (upper.length >= 2) this.upperEdges.push(upper);
    }
    if (outline > 0) {
      this.stroke(outlineColor, outline * 2);
      this.g.strokePoints(points, true, true);
    }
    this.fill(color);
    this.g.fillPoints(points, true);
  }

  /** Filled shape without an outline (used for interior detail). */
  flat(points: Point[], color: ToneName, alpha = 1): void {
    this.fill(color, alpha);
    this.g.fillPoints(points, true);
  }

  /** Ellipse with a crisp dark outline. */
  ell(
    x: number,
    y: number,
    w: number,
    h: number,
    color: ToneName,
    outline = 1.6,
  ): void {
    if (outline > 0) {
      this.stroke("ink", outline * 2);
      this.g.strokeEllipse(x, y, w, h);
    }
    this.fill(color);
    this.g.fillEllipse(x, y, w, h);
  }

  flatEll(
    x: number,
    y: number,
    w: number,
    h: number,
    color: ToneName,
    alpha = 1,
  ): void {
    this.fill(color, alpha);
    this.g.fillEllipse(x, y, w, h);
  }

  circ(x: number, y: number, r: number, color: ToneName, outline = 1.4): void {
    if (outline > 0) {
      this.stroke("ink", outline * 2);
      this.g.strokeCircle(x, y, r);
    }
    this.fill(color);
    this.g.fillCircle(x, y, r);
  }

  tri(a: Point, b: Point, c: Point, color: ToneName, outline = 1.3): void {
    this.poly([a, b, c], color, outline);
  }

  line(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: ToneName,
    width = 2,
    alpha = 1,
  ): void {
    this.stroke(color, width, alpha);
    this.g.lineBetween(x1, y1, x2, y2);
  }

  /** Thin bright rim along a polyline (dorsal highlights, membrane spars). */
  highlight(points: Point[], width = 1.6, alpha = 1): void {
    this.stroke("highlight", width, alpha);
    this.g.strokePoints(points, false, false);
  }

  /** Top-edge rim light: a narrow highlight stroke just inside a lit contour. */
  rim(points: Point[], alpha = 0.9): void {
    this.stroke("highlight", RIM_WIDTH, alpha);
    this.g.strokePoints(points, false, false);
  }

  /** Secondary contour shading band tucked under the lit upper edge. */
  contour(points: Point[], color: ToneName = "shadow", alpha = 0.55): void {
    if (points.length >= 2 && !this.upperEdges.includes(points)) this.upperEdges.push(points);
    const band = contourBand(points, 2.4);
    if (band.length >= 3) this.flat(band, color, alpha);
  }

  /** Small articulated disc at a limb pivot, half shadow / half lit. */
  articul(x: number, y: number, radius: number): void {
    this.jointCount++;
    this.flatEll(x, y + radius * 0.28, radius * 2, radius * 1.5, "shadow", 0.7);
    this.circ(x, y, radius, "body", 0.9);
    this.flatEll(x - radius * 0.2, y - radius * 0.35, radius, radius * 0.7, "highlight", 0.85);
  }

  /** Collected upper contours, used for the final rim-light pass. */
  readonly upperEdges: Point[][] = [];
  /** Number of articulated pivot discs painted by this renderer. */
  jointCount = 0;

  /**
   * Final pass: lay a thin bright rim on each upper contour and a soft
   * secondary shadow band just beneath it. Deterministic — derived solely
   * from geometry already drawn by the clade renderer.
   */
  finishRim(): void {
    for (const edge of this.upperEdges.slice(0, 14)) {
      if (edge.length < 2) continue;
      this.rim(edge, 0.92);
      this.contour(edge, "shadow", 0.3);
    }
  }
}

/** Eye with dark socket, pale sclera, iris and a specular glint. */
export function eye(p: Painter, x: number, y: number, r = 2.6): void {
  if (p.silhouette) return;
  p.circ(x, y, r + 0.8, "ink", 0);
  p.circ(x, y, r, "belly", 0);
  p.circ(x + 0.3, y, r * 0.55, "marking", 0);
  p.circ(x + 0.8, y - 0.8, r * 0.22, "highlight", 0);
}

/** Row of triangular scutes / osteoderms / feathers along a path. */
export function scutes(
  p: Painter,
  xs: number[],
  baseY: number,
  height: number,
  color: ToneName,
  width = 5,
): void {
  for (const x of xs) {
    p.tri(
      pt(x - width, baseY),
      pt(x, baseY - height),
      pt(x + width, baseY),
      color,
    );
  }
}

/** A tapered limb segment: shaded cylinder with an ink rim. */
export function limb(
  p: Painter,
  from: Point,
  to: Point,
  width: number,
  color: ToneName = "body",
): void {
  p.stroke("ink", width + 2.4);
  p.g.lineBetween(from.x, from.y, to.x, to.y);
  p.stroke(color, width);
  p.g.lineBetween(from.x, from.y, to.x, to.y);
  // Highlight along the upper/leading edge.
  p.stroke("highlight", Math.max(1, width * 0.22), 0.75);
  p.g.lineBetween(from.x - width * 0.22, from.y, to.x - width * 0.22, to.y);
  // A crisp rim line along the lit edge keeps limbs legible at arena scale.
  p.rim([pt(from.x - width * 0.32, from.y - 0.6), pt(to.x - width * 0.32, to.y - 0.6)], 0.8);
}

/**
 * Three-toed foot planted at the ground baseline.
 */
export function foot(
  p: Painter,
  x: number,
  y: number,
  color: ToneName = "body",
): void {
  p.line(x - 4.5, y, x + 5.5, y, color, 2.6);
  for (const dx of [-4, 0, 4])
    p.line(x + dx, y, x + dx + 1.5, y + 2, color, 1.6);
}

/**
 * A two-segment leg with haunch, shin and a grounded foot. `back` legs are
 * painted darker and slightly smaller to convey depth.
 */
export function leg(
  p: Painter,
  hip: Point,
  knee: Point,
  ankle: Point,
  opts: { back?: boolean; width?: number; claw?: boolean } = {},
): void {
  const w = opts.width ?? 7;
  const main: ToneName = opts.back ? "shadow" : "body";
  p.ell(hip.x, hip.y, w * 1.7, w * 1.9, main, 1.3);
  limb(p, hip, knee, w, main);
  p.articul(knee.x, knee.y, jointAt("knee") * (opts.back ? 0.8 : 1));
  limb(p, knee, ankle, w * 0.62, main);
  p.articul(ankle.x, ankle.y, jointAt("ankle") * (opts.back ? 0.8 : 1));
  if (!opts.back)
    p.highlight([
      pt(hip.x - w * 0.25, hip.y - w * 0.2),
      pt(knee.x - w * 0.2, knee.y),
    ]);
  foot(p, ankle.x, ankle.y, main);
  if (opts.claw)
    p.tri(
      pt(ankle.x + 3, ankle.y - 1),
      pt(ankle.x + 9, ankle.y + 1),
      pt(ankle.x + 3, ankle.y + 3),
      "accent",
    );
}
