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
 * Return a narrow band that hugs a contour polyline (the secondary
 * dorsal/belly contour shading beneath the rim light).
 *
 * The boundary order is preserved (never re-sorted): sorting scrambles the
 * winding and collapses the band to zero area. Every contour vertex is
 * translated straight DOWN by `thickness` and the shifted copy is appended
 * in reverse — a pure translation, so the band is the strip between the
 * polyline and its copy. Polygons whose copy would fold (a non-monotone
 * dog-leg chain) are rejected by `polygonSelfIntersects` before painting,
 * and `topChain` trims to the longest prefix that produces a simple band.
 */
export function contourBand(points: Point[], thickness = 2): Point[] {
  if (points.length < 2) return [];
  const shifted = points.map((p) => pt(p.x, p.y + thickness));
  return [...points, ...shifted.reverse()];
}

/** Do two segments properly cross? */
export function segmentsCross(
  a: Point, b: Point, c: Point, d: Point,
): boolean {
  const cross = (p: Point, q: Point, r: Point): number =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0))
    && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** True when any two non-adjacent edges of the closed polygon cross. */
export function polygonSelfIntersects(points: Point[]): boolean {
  const n = points.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(points[i], points[(i + 1) % n], points[j], points[(j + 1) % n])) {
        return true;
      }
    }
  }
  return false;
}

/**
 * The lit top edge of a polygon: ONE contiguous run of boundary vertices
 * around the polygon's highest point (most negative y = "up" in screen
 * space). The run extends from the top while each successive vertex stays
 * within ~a third of the polygon's vertical span below the top, so a tall
 * dome keeps a long lit ridge and a flat box keeps only its top edge — and
 * the belly/underside is never included. The run is trimmed to the longest
 * prefix whose contour band is a simple polygon. Returns an empty array
 * when no run has two distinct vertices.
 */
export function topChain(points: Point[]): Point[] {
  const n = points.length;
  if (n < 3) return [];
  const ys = points.map((p) => p.y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const span = maxY - minY;
  if (span <= 0) return [];
  // Allow the chain to reach one quarter of the way down the shape (with a
  // minimum of 1.5 design units so a flat-topped shape still gets a legible
  // lit edge, and an epsilon so exact ties at the top join the run).
  const limit = minY + Math.max(1.5, span * 0.35) + 1e-6;
  const lit = points.map((p) => p.y <= limit);
  let top = 0;
  for (let i = 1; i < n; i++) if (points[i].y < points[top].y) top = i;
  if (!lit[top]) return [];
  // Grow the lit run around `top` in both circular directions. The run spans
  // the forward stretch plus the backward stretch, sharing the apex vertex;
  // clamp to n - 1 so a fully-lit polygon never repeats its own first point.
  const stretch = (step: number): number => {
    let c = 0;
    let i = (top + step + n) % n;
    while (i !== top && lit[i] && c < n) {
      c++;
      i = (i + step + n) % n;
    }
    return c;
  };
  const forward = stretch(1);
  const backward = stretch(-1);
  const runLen = Math.min(n - 1, 1 + forward + backward);
  if (runLen >= 2) {
    // Start at the far end of the backward stretch, walk forward to the top,
    // then keep going through the forward stretch.
    const out: Point[] = [];
    for (let k = backward; k >= 0; k--) out.push(points[(top - k + n) % n]);
    for (let k = 1; k <= forward; k++) out.push(points[(top + k) % n]);
    const run = out.slice(0, runLen);
    // A chain whose band would fold over itself (a non-monotone dog-leg) is
    // trimmed to the longest prefix that still yields a simple band.
    for (let len = run.length; len >= 2; len--) {
      const candidate = run.slice(0, len);
      if (!polygonSelfIntersects(contourBand(candidate, 2.4))) return candidate;
    }
    return [];
  }
  // A pointed apex (single lit vertex): light the sharper of its two edges,
  // i.e. include the higher neighbour, so the rim spans one real edge.
  const prev = points[(top - 1 + n) % n];
  const next = points[(top + 1) % n];
  return prev.y <= next.y ? [prev, points[top]] : [points[top], next];
}

/** Signed polygon area (shoelace). Used by tests to prove bands are real. */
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
      // The lit top edge is ONE contiguous run of vertices: them exactly at
      // the polygon's top (most negative y, which is "up" in screen space).
      // Those are the dorsal pixels a top light touches. Vertices only
      // near the upper half of the bbox are excluded — on a six-point body
      // the old "at or above the midpoint" rule caught every vertex and lit
      // the belly too.
      const chain = topChain(points);
      if (chain.length >= 2) this.upperEdges.push(chain);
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
    const band = contourBand(points, 2.4);
    // A chain that doubles back on itself would stroke a folded band; drop
    // it rather than paint a self-intersecting polygon.
    if (band.length >= 3 && !polygonSelfIntersects(band)) {
      this.paintedContours.push(band);
      this.flat(band, color, alpha);
    }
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
  /** Every valid contour band actually painted by `contour()`. */
  readonly paintedContours: Point[][] = [];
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
