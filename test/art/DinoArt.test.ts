import { describe, expect, it } from 'vitest';
import dinosaursData from '@/data/dinosaurs.json';
import enemiesData from '@/data/enemies.json';
import { CLADE_FEATURES, CODEX_PANEL_BG, SILHOUETTE_PALETTE, contrastRatio, getSpeciesArtSpec } from '@/art/DinoArt';
import { JOINTS, RIM_WIDTH, contourBand, jointAt, polygonArea, polygonSelfIntersects, segmentsCross, topChain } from '@/art/DinoArtPrimitives';

describe('DinoArt species specs', () => {
  it('has an explicit spec for every playable dinosaur', () => {
    for (const dino of dinosaursData) {
      expect(() => getSpeciesArtSpec(dino.id), `missing art spec for ${dino.id}`).not.toThrow();
    }
  });

  it('has an explicit spec for every enemy', () => {
    for (const enemy of enemiesData) {
      expect(() => getSpeciesArtSpec(enemy.id), `missing art spec for ${enemy.id}`).not.toThrow();
    }
  });

  it('throws on an unknown id instead of silently defaulting', () => {
    expect(() => getSpeciesArtSpec('not-a-species')).toThrow(/not-a-species/);
  });

  it('assigns the expected clades to named species', () => {
    expect(getSpeciesArtSpec('ankylosaurus').clade).toBe('ankylosaur');
    expect(getSpeciesArtSpec('megalodon').clade).toBe('shark');
    expect(getSpeciesArtSpec('meganeuropsis').clade).toBe('arthropod');
    expect(getSpeciesArtSpec('spinosaurus').clade).toBe('spinosaurid');
    expect(getSpeciesArtSpec('tyrannosaurus_boss').clade).toBe('giantTheropod');
    expect(getSpeciesArtSpec('archelon').clade).toBe('turtle');
    expect(getSpeciesArtSpec('terror_bird').clade).toBe('terrorBird');
  });

  it('gives distinct clades distinct feature sets', () => {
    const sets = Object.values(CLADE_FEATURES).map((features) => [...features].sort().join('|'));
    expect(new Set(sets).size).toBe(sets.length);
  });

  it('gives every species a non-empty feature set with a palette', () => {
    for (const id of [...dinosaursData, ...enemiesData].map((entry) => entry.id)) {
      const spec = getSpeciesArtSpec(id);
      expect(spec.features.length, `${id} features`).toBeGreaterThan(0);
      expect(new Set(spec.features).size, `${id} unique features`).toBe(spec.features.length);
      for (const channel of Object.values(spec.palette)) {
        expect(channel, `${id} palette channel`).toBeGreaterThanOrEqual(0);
        expect(channel, `${id} palette channel`).toBeLessThanOrEqual(0xffffff);
      }
    }
  });

  it('varies palette within a clade so species are not identical', () => {
    const raptorIds = dinosaursData
      .concat(enemiesData)
      .filter((entry) => getSpeciesArtSpec(entry.id).clade === 'raptor')
      .map((entry) => entry.id);
    expect(raptorIds.length).toBeGreaterThan(2);
    const bodies = new Set(raptorIds.map((id) => getSpeciesArtSpec(id).palette.body));
    expect(bodies.size).toBeGreaterThan(1);
  });

  it('keeps locked silhouettes visible against the Codex panel', () => {
    for (const [channel, color] of Object.entries(SILHOUETTE_PALETTE)) {
      expect(contrastRatio(color, CODEX_PANEL_BG), `silhouette ${channel} vs panel`).toBeGreaterThanOrEqual(3);
    }
    // The body is the bulk of the shape, so hold it to text-level contrast.
    expect(contrastRatio(SILHOUETTE_PALETTE.body, CODEX_PANEL_BG)).toBeGreaterThanOrEqual(4.5);
  });

  it('defines rim, contour and articulated joint primitives usable by every clade', () => {
    // Top-edge rim strokes stay thin enough to read as light, not a new silhouette.
    expect(RIM_WIDTH).toBeGreaterThan(0.8);
    expect(RIM_WIDTH).toBeLessThan(2.5);
    // A contour band hugs the outline and returns a closed polygon of points.
    const band = contourBand([{ x: -10, y: 0 }, { x: 0, y: -6 }, { x: 10, y: 0 }], 2);
    expect(band.length).toBeGreaterThanOrEqual(3);
    for (const p of band) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    // Every limb segment has an explicit articulation point.
    for (const name of ['hip', 'knee', 'ankle', 'shoulder', 'elbow', 'wrist'] as const) {
      expect(JOINTS).toContain(name);
      expect(jointAt(name)).toBeGreaterThan(0);
    }
  });

  it('builds a top-only lit chain: belly and underside vertices are excluded', () => {
    const body = [
      { x: -20, y: -10 }, { x: 0, y: -20 }, { x: 20, y: -10 },
      { x: 20, y: 10 }, { x: 0, y: 25 }, { x: -20, y: 10 },
    ];
    const chain = topChain(body);
    expect(chain.length).toBeGreaterThanOrEqual(2);
    // The top apex is lit; the two belly/flank vertices (y=10) and the
    // underside (y=25) are not.
    expect(chain.some((q) => q.y === -20)).toBe(true);
    expect(chain.some((q) => q.y === 25)).toBe(false);
    expect(chain.every((q) => q.y < 0)).toBe(true);
    // A flat-topped box only lights its top edge, never its bottom.
    const box = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    const boxChain = topChain(box);
    expect(boxChain.every((q) => q.y === 0)).toBe(true);
    // The resulting band never folds over itself.
    expect(polygonSelfIntersects(contourBand(chain, 2.4))).toBe(false);
  });

  it('topChain always leads with the polygon apex and is idempotent', () => {
    // Every shape: chain[0] must be the apex (the highest vertex), and
    // re-running topChain must not shrink or reorder it (finishRim re-passes
    // collected chains through contour()).
    const shapes: Array<{ label: string; points: Array<{ x: number; y: number }> }> = [
      {
        label: 'dome',
        points: [
          { x: 0, y: -10 }, { x: 1, y: -20 }, { x: 2, y: -10 },
          { x: 3, y: 10 }, { x: 4, y: 25 }, { x: 5, y: 10 },
        ],
      },
      {
        label: 'flat box',
        points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
      },
      {
        label: 'pointed fin',
        points: [{ x: -12, y: 2 }, { x: 0, y: -12 }, { x: 12, y: 2 }],
      },
      {
        label: 'marine ridge',
        points: [{ x: -24, y: -4 }, { x: 20, y: -12 }, { x: 24, y: 8 }],
      },
      {
        label: 'six-point body',
        points: [
          { x: -20, y: -6 }, { x: -8, y: -14 }, { x: 10, y: -11 },
          { x: 18, y: -2 }, { x: 14, y: 12 }, { x: -6, y: 15 }, { x: -20, y: 8 },
        ],
      },
    ];
    for (const { label, points } of shapes) {
      const apexY = Math.min(...points.map((q) => q.y));
      const apex = points.find((q) => q.y === apexY)!;
      const chain = topChain(points);
      expect(chain.length, `${label} chain length`).toBeGreaterThanOrEqual(2);
      // element 0 is the apex itself (not a neighbour, not a later vertex)
      expect(chain[0], `${label} chain leads with the apex`).toEqual(apex);
      // and every element is a vertex of the source polygon
      for (const q of chain) {
        expect(points.some((s) => s.x === q.x && s.y === q.y), `${label} vertex from source`).toBe(true);
      }
      // idempotent: topChain(topChain(p)) === topChain(p)
      expect(topChain(chain), `${label} idempotent`).toEqual(chain);
      // And the band is simple and nonzero-area.
      const band = contourBand(chain, 2.4);
      expect(polygonArea(band), `${label} band area`).toBeGreaterThan(0);
      expect(polygonSelfIntersects(band), `${label} band simple`).toBe(false);
    }
  });

  it('a pointed apex whose neighbours are below the band still lights only its top edge', () => {
    // Apex at index 1 (y = -12); its neighbours are y=2 and y=2. The chain
    // must be the apex plus ONE neighbour (the higher one) — never the
    // whole polygon.
    const fin = [{ x: -12, y: 2 }, { x: 0, y: -12 }, { x: 12, y: 2 }];
    const chain = topChain(fin);
    expect(chain).toHaveLength(2);
    expect(chain[0]).toEqual({ x: 0, y: -12 });
    expect(chain[1].y).toBe(2);
    expect(polygonSelfIntersects(contourBand(chain, 2.4))).toBe(false);
  });

  it('the geometry guard treats collinear overlap and touching edges as intersecting', () => {
    // Collinear overlap (the reviewer's probe): the old strict sign test
    // returned false.
    expect(
      segmentsCross({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 0 }, { x: 15, y: 0 }),
      'collinear overlap crosses',
    ).toBe(true);
    // T-touch: an endpoint of one segment lies on the other.
    expect(
      segmentsCross({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 10 }),
      'T-touch crosses',
    ).toBe(true);
    // Proper crossing still detected.
    expect(
      segmentsCross({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 }),
      'X crossing',
    ).toBe(true);
    // Disjoint segments are not.
    expect(
      segmentsCross({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 }),
      'parallel disjoint',
    ).toBe(false);
    // A degenerate zero-width band (reversed copy on top of itself) is
    // rejected: polygonSelfIntersects sees the collinear overlap.
    const zeroWidth = contourBand([{ x: 0, y: 0 }, { x: 10, y: 0 }], 0);
    expect(polygonSelfIntersects(zeroWidth), 'zero-width band rejected').toBe(true);
    // And a normal 2-vertex band is accepted.
    expect(polygonSelfIntersects(contourBand([{ x: 0, y: 0 }, { x: 10, y: 0 }], 2.4))).toBe(false);
  });
});
