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

/** Common value of the orientation test: >0, <0 or 0 = collinear. */
function orient(p: Point, q: Point, r: Point): number {
  return (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
}

/** Is `r` inside the axis-aligned bounding box of segment pq (tolerance eps)? */
function within(p: Point, q: Point, r: Point, eps = 1e-9): boolean {
  return r.x >= Math.min(p.x, q.x) - eps && r.x <= Math.max(p.x, q.x) + eps
    && r.y >= Math.min(p.y, q.y) - eps && r.y <= Math.max(p.y, q.y) + eps;
}

/**
 * Do two segments intersect at all? This counts PROPER crossings, collinear
 * overlap (two segments lying on top of each other) and endpoint/touching
 * intersections — not just strict sign flips. The old strict `d1>0 && d2<0`
 * predicate returned false for a collinear overlap or a T-touch, which let
 * degenerate axis-aligned contour bands slip past the fold guard.
 */
export function segmentsCross(
  a: Point, b: Point, c: Point, d: Point,
): boolean {
  const d1 = orient(a, b, c);
  const d2 = orient(a, b, d);
  const d3 = orient(c, d, a);
  const d4 = orient(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0))
    && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  // Collinear / touching cases: an endpoint of one segment lies on the other.
  const eps = 1e-9;
  if (Math.abs(d1) <= eps && within(a, b, c)) return true;
  if (Math.abs(d2) <= eps && within(a, b, d)) return true;
  if (Math.abs(d3) <= eps && within(c, d, a)) return true;
  if (Math.abs(d4) <= eps && within(c, d, b)) return true;
  return false;
}

/**
 * True when the closed polygon is not simple: any two non-adjacent edges
 * touch, cross, or overlap collinearly.
 *
 * Adjacent edges legitimately share a vertex, so they are excluded; the
 * first and last edge are adjacent too. For a contour band, this catches a
 * folded band, a zero-width strip and a band whose reversed copy lies on
 * top of its own top edge (collinear overlap) — not just strict crossings.
 */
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
 * The lit top edge of a polygon: ONE contiguous boundary run that LEADS WITH
 * the polygon's highest point (most negative y = "up" in screen space).
 *
 * The first vertex is always the apex (the highest vertex). The run grows
 * from the apex along the boundary while vertices stay within ~a third of the
 * polygon's vertical span below it, so a tall dome keeps a long lit ridge, a
 * flat box lights only its top edge, and the belly/underside is never
 * included. If the apex's neighbours are both below that band (a pointed fin
 * or back ridge), the top edge is the apex plus its HIGHER neighbour. The
 * run is trimmed to the longest prefix whose contour band is a simple polygon
 * (no crossing, no collinear overlap). Returns an empty array when no band is
 * available.
 *
 * Idempotent: an apex-first chain whose vertices are all lit and whose band
 * is simple is returned unchanged, so `finishRim` may re-pass a chain through
 * `contour` without shrinking it.
 */
export function topChain(points: Point[]): Point[] {
  const n = points.length;
  if (n < 2) return [];
  if (n === 2) {
    // A single edge is a top chain iff it is the apex and its neighbour,
    // already ordered apex-first, and its band is simple.
    const apexIsFirst = points[0].y <= points[1].y;
    const ordered = apexIsFirst ? points : [points[1], points[0]];
    return polygonSelfIntersects(contourBand(ordered, 2.4)) ? [] : ordered;
  }
  const ys = points.map((p) => p.y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const span = maxY - minY;
  if (span <= 0) return [];
  // Allow the chain to reach one third of the way down the shape (with a
  // minimum of 1.5 design units so a flat-topped shape still gets a legible
  // lit edge, and an epsilon so exact ties at the top join the run).
  const limit = minY + Math.max(1.5, span * 0.35) + 1e-6;
  const lit = points.map((p) => p.y <= limit);
  // The apex is the lowest-index argmin of y (deterministic).
  let top = 0;
  for (let i = 1; i < n; i++) if (points[i].y < points[top].y) top = i;
  // Idempotence: a chain that ALREADY starts at the apex with every vertex
  // lit (e.g. the output of a previous topChain, as finishRim re-passes it
  // through contour) is returned unchanged when its band is simple.
  if (top === 0 && lit.every(Boolean)
    && !polygonSelfIntersects(contourBand(points, 2.4))) {
    return points.slice();
  }
  // Count the lit vertices reachable from the apex along the boundary in each
  // direction. The apex itself is always lit (y === minY <= limit), so no
  // separate dead guard is needed.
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
  // Candidate runs all LEAD WITH the apex: if both sides are lit we take the
  // longer of the two (a tie keeps the forward side, deterministic), never a
  // two-sided run whose first element would not be the apex.
  const build = (step: number, count: number): Point[] => {
    const out: Point[] = [points[top]];
    for (let k = 1; k <= count; k++) out.push(points[(top + k * step + n) % n]);
    return out;
  };
  const candidates: Point[][] = [];
  if (forward >= 1) candidates.push(build(1, forward));
  if (backward >= 1) candidates.push(build(-1, backward));
  if (candidates.length === 0) {
    // A pointed apex whose immediate neighbours are both below the lit band
    // (e.g. a triangular fin/back ridge): the top edge is the apex plus its
    // HIGHER neighbour. This is the shape's top surface, never the belly —
    // the neighbour is included only because it is the nearer of the two to
    // the apex, and the band must still be simple.
    const prev = points[(top - 1 + n) % n];
    const next = points[(top + 1) % n];
    candidates.push(prev.y <= next.y ? [points[top], prev] : [points[top], next]);
  }
  // Prefer the longer candidate, then the longest prefix whose band is simple.
  candidates.sort((a, b) => b.length - a.length);
  for (const candidate of candidates) {
    for (let len = candidate.length; len >= 2; len--) {
      const run = candidate.slice(0, len);
      if (!polygonSelfIntersects(contourBand(run, 2.4))) return run;
    }
  }
  return [];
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
      if (chain.length >= 2) {
        this.upperEdges.push(chain);
        this.upperSources.push(points.map((q) => ({ ...q })));
      }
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

  /**
   * Secondary contour shading band tucked under the lit upper edge.
   *
   * The points are reduced through `topChain` first, so BOTH collected upper
   * edges and direct call sites (marine reptile dorsal ridge, shark back,
   * terror-bird wing, arthropod segment shells) only ever paint the top run
   * starting at the polygon apex — never a diagonal or belly strip. Bands
   * that would cross, touch or overlap collinearly are dropped.
   */
  contour(points: Point[], color: ToneName = "shadow", alpha = 0.55): void {
    const chain = topChain(points);
    if (chain.length < 2) return;
    const band = contourBand(chain, 2.4);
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
  /** Source polygon per upper edge, so tests can compare against its apex. */
  readonly upperSources: Point[][] = [];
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
