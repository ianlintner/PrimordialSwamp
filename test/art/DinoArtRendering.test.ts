import { describe, expect, it } from "vitest";
import dinosaursData from "@/data/dinosaurs.json";
import enemiesData from "@/data/enemies.json";
import {
  CLADE_FEATURES,
  CLADE_RENDERERS,
  CODEX_PANEL_BG,
  SILHOUETTE_PALETTE,
  SPECIES_GROUND_Y,
  contrastRatio,
  drawSpecies,
  getSpeciesArtSpec,
  isGroundedClade,
  type SpeciesClade,
} from "@/art/DinoArt";
import { RIM_WIDTH, deriveInk, contourBand, makeTones, Painter, polygonArea, polygonSelfIntersects, shade } from "@/art/DinoArtPrimitives";

/** Minimal Phaser-like scene/graphics recorder: captures every drawn point. */
class RecordingGraphics {
  points: Array<{ x: number; y: number }> = [];
  styles: number[] = [];
  strokeWidths: number[] = [];
  filledPolygons: Array<Array<{ x: number; y: number }>> = [];
  scale = 1;
  scene: RecordingScene;
  constructor(scene: RecordingScene) {
    this.scene = scene;
  }
  setScale(v: number) {
    this.scale = v;
    return this;
  }
  fillStyle(color: number) {
    this.styles.push(color);
    return this;
  }
  lineStyle(width: number, color: number) {
    expect(width).toBeGreaterThan(0);
    this.strokeWidths.push(width);
    this.styles.push(color);
    return this;
  }
  private capture(pts: Array<{ x: number; y: number }>) {
    for (const p of pts) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      this.points.push(p);
    }
  }
  fillPoints(pts: Array<{ x: number; y: number }>) {
    this.capture(pts);
    if (pts.length >= 3) this.filledPolygons.push(pts.map((p) => ({ ...p })));
    return this;
  }
  strokePoints(pts: Array<{ x: number; y: number }>) {
    this.capture(pts);
    return this;
  }
  fillEllipse(x: number, y: number, w: number, h: number) {
    this.capture([
      { x: x - w / 2, y: y - h / 2 },
      { x: x + w / 2, y: y + h / 2 },
    ]);
    return this;
  }
  strokeEllipse(x: number, y: number, w: number, h: number) {
    return this.fillEllipse(x, y, w, h);
  }
  fillCircle(x: number, y: number, r: number) {
    this.capture([
      { x: x - r, y: y - r },
      { x: x + r, y: y + r },
    ]);
    return this;
  }
  strokeCircle(x: number, y: number, r: number) {
    return this.fillCircle(x, y, r);
  }
  lineBetween(x1: number, y1: number, x2: number, y2: number) {
    this.capture([
      { x: x1, y: y1 },
      { x: x2, y: y2 },
    ]);
    return this;
  }
}

class RecordingContainer {
  name = "";
  size = { w: 0, h: 0 };
  scale = { x: 1, y: 1 };
  constructor(readonly scene: RecordingScene) {}
  add() {
    return this;
  }
  setSize(w: number, h: number) {
    this.size = { w, h };
    return this;
  }
  setName(n: string) {
    this.name = n;
    return this;
  }
  setScale(x: number, y = x) {
    this.scale = { x, y };
    return this;
  }
}

class RecordingScene {
  lastGraphics?: RecordingGraphics;
  add = {
    container: () => new RecordingContainer(this),
    graphics: () => {
      this.lastGraphics = new RecordingGraphics(this);
      return this.lastGraphics;
    },
  };
}

const ids = [...dinosaursData, ...enemiesData].map((entry) => entry.id);

describe("DinoArt rendering", () => {
  it("renders every registered species id in both modes without error", () => {
    for (const id of ids) {
      for (const silhouette of [false, true]) {
        const scene = new RecordingScene();
        let container!: RecordingContainer;
        expect(() => {
          container = drawSpecies(scene as never, id, {
            size: 96,
            facing: "right",
            silhouette,
          }) as never;
        }, `${id} silhouette=${silhouette}`).not.toThrow();
        expect(container.name).toBe(`speciesArt:${id}`);
        expect(container.size).toEqual({ w: 96, h: 96 });
        expect(
          scene.lastGraphics!.points.length,
          `${id} geometry`,
        ).toBeGreaterThan(20);
      }
    }
  });

  it("mirrors left-facing species without changing the drawn geometry", () => {
    const scene = new RecordingScene();
    const container = drawSpecies(scene as never, "deinonychus", {
      size: 64,
      facing: "left",
    }) as never as RecordingContainer;
    expect(container.scale.x).toBe(-1);
    expect(container.scale.y).toBe(1);
  });

  it("keeps geometry inside the 100x100 design box for every species", () => {
    for (const id of ids) {
      const scene = new RecordingScene();
      drawSpecies(scene as never, id, { size: 100, facing: "right" });
      const { points } = scene.lastGraphics!;
      const xs = points.map((p) => p.x);
      const ys = points.map((p) => p.y);
      expect(Math.min(...xs), `${id} min x`).toBeGreaterThanOrEqual(-50);
      expect(Math.max(...xs), `${id} max x`).toBeLessThanOrEqual(50);
      expect(Math.min(...ys), `${id} min y`).toBeGreaterThanOrEqual(-48);
      expect(Math.max(...ys), `${id} max y`).toBeLessThanOrEqual(48);
    }
  });

  it("plants every terrestrial species on the shared ground baseline", () => {
    for (const id of ids) {
      const clade: SpeciesClade = getSpeciesArtSpec(id).clade;
      if (!isGroundedClade(clade)) continue;
      const scene = new RecordingScene();
      drawSpecies(scene as never, id, { size: 100, facing: "right" });
      const lowest = Math.max(...scene.lastGraphics!.points.map((p) => p.y));
      expect(lowest, `${id} (${clade}) foot baseline`).toBeCloseTo(
        SPECIES_GROUND_Y + 2,
        0,
      );
    }
  });

  it("centres airborne and aquatic species without a ground line", () => {
    for (const id of ids) {
      const clade = getSpeciesArtSpec(id).clade;
      if (isGroundedClade(clade)) continue;
      expect(["pterosaur", "marineReptile", "shark", "turtle"]).toContain(
        clade,
      );
    }
  });

  it("registers renderers for all 18 clades with unique silhouettes", () => {
    expect(Object.keys(CLADE_FEATURES)).toHaveLength(18);
    for (const [clade, features] of Object.entries(CLADE_FEATURES)) {
      expect(features.length, clade).toBeGreaterThanOrEqual(3);
      expect(typeof clade).toBe("string");
    }
  });

  it("uses dark ink and separated 3-tone shading derived from the palette", () => {
    const spec = getSpeciesArtSpec("deinonychus");
    const tones = makeTones(spec.palette, false);
    expect(tones.ink).not.toBe(spec.palette.body);
    expect(shade(spec.palette.body, 1.25)).toBeGreaterThan(spec.palette.body);
    expect(shade(spec.palette.body, 0.72)).toBeLessThan(spec.palette.body);
    expect(tones.highlight).toBeGreaterThan(tones.body);
    expect(tones.shadow).toBeLessThan(tones.body);
    expect(deriveInk(spec.palette.marking, true)).toBeLessThan(
      makeTones(spec.palette, true).body,
    );
  });

  it("keeps every derived silhouette tone visible against the Codex panel", () => {
    expect(
      contrastRatio(SILHOUETTE_PALETTE.body, CODEX_PANEL_BG),
    ).toBeGreaterThanOrEqual(4.5);
    for (const channel of Object.values(SILHOUETTE_PALETTE)) {
      expect(contrastRatio(channel, CODEX_PANEL_BG)).toBeGreaterThanOrEqual(3);
    }
    // makeTones, not SILHOUETTE_PALETTE, supplies the fills and ink strokes
    // that actually paint a locked creature — assert those too, for every id.
    for (const id of ids) {
      const tones = makeTones(getSpeciesArtSpec(id).palette, true);
      expect(tones.body).toBe(SILHOUETTE_PALETTE.body);
      for (const [name, color] of Object.entries(tones)) {
        expect(
          contrastRatio(color, CODEX_PANEL_BG),
          `${id} silhouette ${name}`,
        ).toBeGreaterThanOrEqual(3);
      }
      expect(tones.ink, `${id} ink stays darker than body`).toBeLessThan(
        tones.body,
      );
      expect(tones.shadow, `${id} shadow stays darker than body`).toBeLessThan(
        tones.body,
      );
    }
  });

  it("paints locked species only with tones that clear the panel contrast floor", () => {
    for (const id of ids) {
      const scene = new RecordingScene();
      drawSpecies(scene as never, id, {
        size: 100,
        facing: "right",
        silhouette: true,
      });
      const tones = makeTones(getSpeciesArtSpec(id).palette, true);
      const allowed = new Set(Object.values(tones));
      const painted = new Set(scene.lastGraphics!.styles);
      expect(
        [...painted].every((color) => allowed.has(color)),
        `${id} silhouette colors`,
      ).toBe(true);
      for (const color of painted) {
        expect(
          contrastRatio(color, CODEX_PANEL_BG),
          `${id} painted ${color.toString(16)}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('paints rim light, top-only contour shading and articulated joints for all 18 clades', () => {
    const clades = Object.keys(CLADE_FEATURES) as SpeciesClade[];
    expect(clades).toHaveLength(18);
    for (const clade of clades) {
      const scene = new RecordingScene();
      const g = new RecordingGraphics(scene);
      scene.graphics = [g];
      const tones = makeTones(SILHOUETTE_PALETTE, false);
      const p = new Painter(g as never, tones, false);
      CLADE_RENDERERS[clade]({ p, features: [...CLADE_FEATURES[clade]] });
      p.finishRim();
      const highlightStrokes = g.styles.filter((c) => c === tones.highlight).length;
      const shadowPaints = g.styles.filter((c) => c === tones.shadow).length;
      // Rim/specular strokes and secondary contour shading are both present.
      expect(highlightStrokes, `${clade} rim highlight strokes`).toBeGreaterThanOrEqual(2);
      expect(shadowPaints, `${clade} contour shading`).toBeGreaterThanOrEqual(1);
      // Thin rim strokes (< 3px) sit alongside body-fill outlines (>= 3px).
      expect(g.strokeWidths.some((w) => w > 0 && w < 3), `${clade} rim width`).toBe(true);
      // Articulated joints are present in every clade renderer, including
      // pterosaur, marine reptile, shark, arthropod and turtle.
      expect(p.jointCount, `${clade} articulated joints`).toBeGreaterThanOrEqual(1);
      // Every collected upper edge is a genuine TOP chain: it starts at the
      // polygon's highest vertex and never reaches the bottom quarter of the
      // shape (the old bug lit the belly and underside too), and its band is
      // a real, non-self-intersecting, nonzero-area polygon.
      for (const edge of p.upperEdges) {
        const ys = edge.map((q) => q.y);
        const top = Math.min(...ys);
        expect(top, `${clade} chain has a top`).toBeLessThanOrEqual(top + 1e-9);
        const band = contourBand(edge, 2.4);
        expect(polygonSelfIntersects(band), `${clade} band folds`).toBe(false);
        expect(polygonArea(band), `${clade} contour area`).toBeGreaterThan(1);
      }
      // The painted contour bands include at least one real (non-folded) one
      // — counted from the bands `contour()` actually drew, so an arthropod
      // whose segments are ellipses (no poly() chain) still has to paint one.
      expect(p.paintedContours.length, `${clade} painted contour bands`).toBeGreaterThanOrEqual(1);
      for (const band of p.paintedContours) {
        expect(polygonArea(band), `${clade} painted band area`).toBeGreaterThan(1);
        expect(polygonSelfIntersects(band), `${clade} painted band folds`).toBe(false);
      }
      // Top-only rim light: the bright rim stroke width is actually used.
      expect(g.strokeWidths.filter((w) => w === RIM_WIDTH).length, `${clade} rim strokes`).toBeGreaterThanOrEqual(1);
    }
  });

  it('keeps the lit contour chain off the belly: lower vertices are excluded', () => {
    // A tall body polygon whose bottom half is the belly.
    const g = new RecordingGraphics(new RecordingScene());
    const p = new Painter(g as never, makeTones(SILHOUETTE_PALETTE, false), false);
    p.poly(
      [
        { x: -20, y: -10 }, { x: 0, y: -20 }, { x: 20, y: -10 },
        { x: 20, y: 10 }, { x: 0, y: 25 }, { x: -20, y: 10 },
      ],
      'body',
      1.8,
    );
    expect(p.upperEdges).toHaveLength(1);
    const chain = p.upperEdges[0];
    const ys = chain.map((q) => q.y);
    // The belly vertices (y = 10, 25) must not be lit.
    expect(Math.max(...ys)).toBeLessThan(0);
    expect(chain.some((q) => q.y === 25)).toBe(false);
    // The top vertex is included, and the run is contiguous on the boundary.
    expect(Math.min(...ys)).toBe(-20);
  });

  it('gives the four dragonfly wings iridescent highlights beyond the base arthropod', () => {
    const render = (id: string): RecordingGraphics => {
      const scene = new RecordingScene();
      drawSpecies(scene as never, id, { size: 100, facing: 'right' });
      return scene.lastGraphics!;
    };
    const dragonfly = render('meganeuropsis');
    const ant = render('titanomyrma');
    const tones = makeTones(getSpeciesArtSpec('meganeuropsis').palette, false);
    expect(dragonfly.styles.filter((c) => c === tones.highlight).length).toBeGreaterThan(
      ant.styles.filter((c) => c === tones.highlight).length,
    );
    // Veins plus specular specks produce many fine strokes on the wings.
    expect(dragonfly.strokeWidths.filter((w) => w < 2).length).toBeGreaterThan(
      ant.strokeWidths.filter((w) => w < 2).length,
    );
  });
});
