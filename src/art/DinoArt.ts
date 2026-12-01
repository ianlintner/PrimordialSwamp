/**
 * Procedural species art shared by the Codex, character select and (later)
 * combat scenes. Zero image assets, zero network calls.
 *
 * The spec table is deliberately Phaser-free: `getSpeciesArtSpec` is a pure
 * lookup so it can be unit-tested without a game or canvas. Only `drawSpecies`
 * touches Phaser, and even there Phaser is a type-only import — the caller's
 * scene supplies the GameObject factories.
 */
import type Phaser from 'phaser';

export type SpeciesClade =
  | 'raptor'
  | 'giantTheropod'
  | 'spinosaurid'
  | 'ankylosaur'
  | 'stegosaur'
  | 'ceratopsian'
  | 'hadrosaur'
  | 'sauropod'
  | 'pterosaur'
  | 'crocodylomorph'
  | 'marineReptile'
  | 'shark'
  | 'synapsid'
  | 'arthropod'
  | 'turtle'
  | 'terrorBird'
  | 'therizinosaur'
  | 'pachycephalosaur';

export interface SpeciesPalette {
  body: number;
  belly: number;
  accent: number;
  marking: number;
}

export interface SpeciesArtSpec {
  clade: SpeciesClade;
  palette: SpeciesPalette;
  features: string[];
}

/** Clade-level silhouette vocabulary. Species add their own markings on top. */
export const CLADE_FEATURES: Record<SpeciesClade, readonly string[]> = {
  raptor: ['sickle-claw', 'long-tail', 'feather-tufts'],
  giantTheropod: ['massive-skull', 'tiny-arms', 'thick-tail'],
  spinosaurid: ['dorsal-sail', 'long-snout', 'spined-back'],
  ankylosaur: ['armor-plates', 'club-tail', 'low-slung'],
  stegosaur: ['back-plates', 'spiked-tail', 'small-head'],
  ceratopsian: ['frill', 'horns', 'beak'],
  hadrosaur: ['duck-bill', 'bipedal-hip', 'cranial-crest'],
  sauropod: ['long-neck', 'column-legs', 'whip-tail'],
  pterosaur: ['membrane-wings', 'head-crest', 'toothed-beak'],
  crocodylomorph: ['armor-scutes', 'long-snout', 'splayed-legs'],
  marineReptile: ['paddle-flippers', 'fin-tail', 'streamlined-body'],
  shark: ['dorsal-fin', 'gill-slits', 'crescent-tail'],
  synapsid: ['fur', 'pointed-snout', 'synapsid-skull'],
  arthropod: ['segmented-body', 'multiple-legs', 'antennae'],
  turtle: ['shell', 'shell-scutes', 'flippers'],
  terrorBird: ['flightless-wings', 'hooked-beak', 'running-legs'],
  therizinosaur: ['pot-belly', 'gigantic-claws', 'feather-coat'],
  pachycephalosaur: ['dome-skull', 'thick-tail', 'bipedal-hip']
};

type ColorKey = keyof SpeciesPalette;

interface SpeciesEntry {
  clade: SpeciesClade;
  palette: [number, number, number, number];
  extra?: string[];
}

/** Every id in dinosaurs.json and enemies.json is listed here explicitly. */
const SPECIES: Record<string, SpeciesEntry> = {
  // Playable dinosaurs
  deinonychus: { clade: 'raptor', palette: [0x6f9350, 0xc9d6a5, 0xd94a3d, 0x33452a] },
  ankylosaurus: { clade: 'ankylosaur', palette: [0x6b8e5a, 0xb9c49a, 0x8c6b3f, 0x39452c] },
  pteranodon: { clade: 'pterosaur', palette: [0x4a8bd9, 0xbcd4e8, 0xd9a441, 0x2b4a72] },
  tyrannosaurus: { clade: 'giantTheropod', palette: [0x8b5a3c, 0xc9a878, 0xd94a3d, 0x49311f] },
  spinosaurus: { clade: 'spinosaurid', palette: [0x557a6a, 0xb4c9a8, 0xe0a33c, 0x2f4a40] },
  pachycephalosaurus: { clade: 'pachycephalosaur', palette: [0x8a7d55, 0xd1c69c, 0xc95f4a, 0x4a422c] },
  utahraptor: { clade: 'raptor', palette: [0x8a7448, 0xd6c79c, 0xb85a3a, 0x453a26] },
  therizinosaurus: { clade: 'therizinosaur', palette: [0x7a6a92, 0xc7b9d6, 0xe2b84b, 0x403752] },
  carnotaurus: { clade: 'giantTheropod', palette: [0xa85a38, 0xd9b48a, 0x2f2f2f, 0x5c3220] },
  parasaurolophus: { clade: 'hadrosaur', palette: [0x5f9a86, 0xbcd9c4, 0xe07d4a, 0x345246] },
  troodon: { clade: 'raptor', palette: [0x6d82a8, 0xc2cde0, 0xf0c04a, 0x39435c] },
  baryonyx: { clade: 'spinosaurid', palette: [0x6d8e4a, 0xc4d4a0, 0x3f7fa8, 0x3c4f2a] },
  compsognathus: { clade: 'raptor', palette: [0x9a8a5c, 0xd8ceaa, 0xc8713f, 0x51472c] },

  // Enemies
  compsognathus_pack: { clade: 'raptor', palette: [0xa08a52, 0xd6c996, 0x8a4f35, 0x55462a] },
  velociraptor: { clade: 'raptor', palette: [0x557a52, 0xb6cca8, 0xd9773f, 0x2c4530] },
  oviraptor: { clade: 'raptor', palette: [0x9c6b8c, 0xd7b9cf, 0xe3ba4a, 0x543954], extra: ['crest'] },
  dilophosaurus: { clade: 'giantTheropod', palette: [0x6d7a9a, 0xbcc6db, 0xd94a3d, 0x374058], extra: ['dual-crest'] },
  stegosaurus: { clade: 'stegosaur', palette: [0x6a8a5c, 0xbccc9c, 0xc96a3c, 0x384a30] },
  coelophysis: { clade: 'raptor', palette: [0x8a7a5a, 0xd0c6a4, 0x9e4f3a, 0x4a402e] },
  iguanodon: { clade: 'hadrosaur', palette: [0x6f9a5c, 0xbdd6a4, 0x8f5a3a, 0x3a4e30], extra: ['thumb-spike'] },
  triceratops: { clade: 'ceratopsian', palette: [0x8d7a58, 0xd1c19e, 0xb8863c, 0x4a3c2a] },
  pachyrhinosaurus: { clade: 'ceratopsian', palette: [0x7a6d8a, 0xc3b6d0, 0xd8aa4a, 0x403852] },
  dimetrodon: { clade: 'synapsid', palette: [0x9a6e48, 0xd0ae86, 0xc94e3a, 0x503824], extra: ['sail'] },
  pteranodon_enemy: { clade: 'pterosaur', palette: [0x5a83b5, 0xc4d6e8, 0xd9a441, 0x304966] },
  quetzalcoatlus: { clade: 'pterosaur', palette: [0x8a6478, 0xd6bcc9, 0xe0b45a, 0x4a3542] },
  sarcosuchus: { clade: 'crocodylomorph', palette: [0x5d7a52, 0xb4c29a, 0x8d9c4a, 0x33442c] },
  deinosuchus: { clade: 'crocodylomorph', palette: [0x6a6b4e, 0xc0bf94, 0x9a7040, 0x3a3b2a] },
  mosasaurus: { clade: 'marineReptile', palette: [0x3f7f9a, 0x9dc9d6, 0xe0b45a, 0x274b5e] },
  kronosaurus: { clade: 'marineReptile', palette: [0x4d6a9a, 0xb1c2dc, 0xd98a4a, 0x2e405e] },
  allosaurus: { clade: 'giantTheropod', palette: [0x9a6a42, 0xd2b08a, 0xc74f38, 0x503722] },
  spinosaurus_enemy: { clade: 'spinosaurid', palette: [0x4f7162, 0xb0c4ac, 0xcf8a3c, 0x2b443a] },
  carnotaurus_enemy: { clade: 'giantTheropod', palette: [0xb06440, 0xdcb890, 0x2a2a2a, 0x623626] },
  acrocanthosaurus: { clade: 'giantTheropod', palette: [0x8a6248, 0xc9ae8c, 0xd98a3c, 0x4a3829] },
  giganotosaurus: { clade: 'giantTheropod', palette: [0x6f5a4a, 0xbda991, 0xd94a3d, 0x3d3229] },
  therizinosaurus_enemy: { clade: 'therizinosaur', palette: [0x846a94, 0xcbb8d2, 0xd9a441, 0x473a52] },
  tyrannosaurus_boss: { clade: 'giantTheropod', palette: [0x74402f, 0xb99470, 0xff6a3d, 0x3f241b] },
  megalodon: { clade: 'shark', palette: [0x527f9c, 0xc2d5dd, 0x3c5d73, 0x2d4b5e] },
  didelphodon: { clade: 'synapsid', palette: [0x8a7258, 0xcbb69c, 0xd9a95a, 0x4a3c2e] },
  repenomamus: { clade: 'synapsid', palette: [0x7a6f60, 0xc2b8a4, 0xb85a48, 0x403a32] },
  titanomyrma: { clade: 'arthropod', palette: [0x8a4a3a, 0xc99a76, 0xe0b45a, 0x4a2820] },
  meganeuropsis: { clade: 'arthropod', palette: [0x6a7a9a, 0xb9c6dc, 0xd9a441, 0x374258], extra: ['dragonfly-wings'] },
  arthropleura: { clade: 'arthropod', palette: [0x7a6a48, 0xc2b48c, 0x9a5a3a, 0x40372a] },
  archelon: { clade: 'turtle', palette: [0x4a8a7a, 0xb2d4c4, 0xd9a441, 0x2b5148] },
  liopleurodon: { clade: 'marineReptile', palette: [0x557a78, 0xb4ccc4, 0xd98a4a, 0x304a48] },
  terror_bird: { clade: 'terrorBird', palette: [0x8a6a52, 0xd0bda4, 0xd95a3a, 0x49382b] },
  kaprosuchus: { clade: 'crocodylomorph', palette: [0x7a7a4a, 0xc8c894, 0xa85a3a, 0x42422a] }
};

export function getSpeciesArtSpec(id: string): SpeciesArtSpec {
  const entry = SPECIES[id];
  if (!entry) throw new Error(`No DinoArt spec for species id "${id}"`);
  return {
    clade: entry.clade,
    palette: {
      body: entry.palette[0],
      belly: entry.palette[1],
      accent: entry.palette[2],
      marking: entry.palette[3]
    },
    features: [...CLADE_FEATURES[entry.clade], ...(entry.extra ?? [])]
  };
}

// ---------------------------------------------------------------------------
// Locked-entry silhouette ink
// ---------------------------------------------------------------------------

/** Fill used by the Codex panels; the silhouette inks are tuned against it. */
export const CODEX_PANEL_BG = 0x222222;

/**
 * Muted monochrome ink for undisclosed species. Every channel clears 3:1
 * against CODEX_PANEL_BG and the body clears 4.5:1 (asserted in Vitest), so a
 * locked silhouette is visible rather than a near-black patch on dark grey.
 */
export const SILHOUETTE_PALETTE: SpeciesPalette = {
  body: 0x6f9379,
  belly: 0x86a892,
  accent: 0xa8c4b1,
  marking: 0x547760
};

/** WCAG relative-luminance contrast ratio between two 0xRRGGBB colours. */
export function contrastRatio(a: number, b: number): number {
  const luminance = (color: number): number => {
    const channels = [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff];
    const linear = channels.map((channel) => {
      const value = channel / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

// ---------------------------------------------------------------------------
// Drawing (base coordinate space: 100 x 100, origin at the creature's centre)
// ---------------------------------------------------------------------------

interface Ink {
  g: Phaser.GameObjects.Graphics;
  palette: SpeciesPalette;
  silhouette: boolean;
  features: readonly string[];
}

type Point = { x: number; y: number };
const pt = (x: number, y: number): Point => ({ x, y });

function colorOf(i: Ink, kind: ColorKey): number {
  if (!i.silhouette) return i.palette[kind];
  return SILHOUETTE_PALETTE[kind];
}

function poly(i: Ink, points: Point[], kind: ColorKey, alpha = 1): void {
  i.g.fillStyle(colorOf(i, kind), alpha);
  i.g.fillPoints(points, true);
}

function ell(i: Ink, x: number, y: number, w: number, h: number, kind: ColorKey): void {
  i.g.fillStyle(colorOf(i, kind), 1);
  i.g.fillEllipse(x, y, w, h);
}

function circ(i: Ink, x: number, y: number, r: number, kind: ColorKey): void {
  i.g.fillStyle(colorOf(i, kind), 1);
  i.g.fillCircle(x, y, r);
}

function tri(i: Ink, a: Point, b: Point, c: Point, kind: ColorKey): void {
  poly(i, [a, b, c], kind);
}

function line(i: Ink, x1: number, y1: number, x2: number, y2: number, kind: ColorKey, width = 2): void {
  i.g.lineStyle(width, colorOf(i, kind), 1);
  i.g.lineBetween(x1, y1, x2, y2);
}

function eye(i: Ink, x: number, y: number): void {
  if (i.silhouette) return;
  circ(i, x, y, 2.4, 'belly');
  circ(i, x + 0.4, y, 1.2, 'marking');
}

function legs(i: Ink, pairs: Array<[number, number, number]>): void {
  for (const [hipX, footX, footY] of pairs) {
    line(i, hipX, 10, footX, footY, 'body', 4);
  }
}

const CLADE_RENDERERS: Record<SpeciesClade, (i: Ink) => void> = {
  raptor(i) {
    poly(i, [pt(-18, -2), pt(-44, -14), pt(-36, 0), pt(-46, 8), pt(-18, 8)], 'body');
    ell(i, -2, 2, 44, 22, 'body');
    ell(i, -2, 9, 32, 10, 'belly');
    poly(i, [pt(12, -4), pt(22, -20), pt(30, -18), pt(22, -2)], 'body');
    poly(i, [pt(24, -22), pt(40, -24), pt(46, -18), pt(38, -12), pt(25, -14)], 'body');
    tri(i, pt(38, -17), pt(46, -18), pt(43, -11), 'accent');
    const feet: Array<[number, number, number]> = [[-12, -16, 30], [2, 13, 30]];
    legs(i, feet);
    tri(i, pt(13, 27), pt(20, 23), pt(17, 33), 'accent');
    for (const x of [-18, -8, 2]) tri(i, pt(x, -8), pt(x + 5, -19), pt(x + 10, -7), 'marking');
    if (i.features.includes('crest')) tri(i, pt(28, -24), pt(30, -36), pt(37, -24), 'accent');
    eye(i, 35, -19);
  },

  giantTheropod(i) {
    poly(i, [pt(-22, 0), pt(-48, 10), pt(-40, 17), pt(-20, 14)], 'body');
    ell(i, -4, 4, 52, 32, 'body');
    ell(i, -2, 13, 40, 13, 'belly');
    poly(i, [pt(14, -4), pt(24, -20), pt(34, -18), pt(28, 0)], 'body');
    poly(i, [pt(27, -23), pt(42, -27), pt(48, -17), pt(44, -8), pt(29, -10)], 'body');
    line(i, 30, -9, 44, -8, 'marking', 2);
    for (const x of [-8, 4]) {
      poly(i, [pt(x - 5, 15), pt(x + 5, 15), pt(x + 3, 34), pt(x - 9, 34)], 'body');
    }
    line(i, 18, 4, 26, 10, 'accent', 3);
    line(i, 16, 8, 24, 14, 'accent', 2);
    if (i.features.includes('dual-crest')) {
      tri(i, pt(30, -24), pt(32, -38), pt(38, -24), 'accent');
      tri(i, pt(39, -26), pt(43, -37), pt(46, -22), 'accent');
    }
    eye(i, 39, -19);
  },

  spinosaurid(i) {
    poly(i, [pt(-24, 6), pt(-48, 14), pt(-38, 18), pt(-20, 16)], 'body');
    ell(i, -2, 8, 50, 26, 'body');
    ell(i, 0, 16, 38, 9, 'belly');
    poly(i, [pt(-24, -2), pt(-18, -36), pt(-10, -12), pt(0, -42), pt(10, -14), pt(20, -34), pt(26, -4)], 'accent');
    poly(i, [pt(18, 0), pt(30, -14), pt(37, -11), pt(27, 6)], 'body');
    poly(i, [pt(32, -14), pt(48, -11), pt(48, -5), pt(31, -6)], 'body');
    line(i, 34, -5, 47, -5, 'marking', 2);
    legs(i, [[-14, -18, 32], [8, 16, 32]]);
    eye(i, 37, -11);
  },

  ankylosaur(i) {
    poly(i, [pt(-26, 8), pt(-44, 8), pt(-48, 4), pt(-44, 1), pt(-26, 3)], 'body');
    circ(i, -46, 4, 8, 'accent');
    ell(i, 0, 7, 58, 28, 'body');
    ell(i, 2, 16, 44, 9, 'belly');
    for (const x of [-22, -12, -2, 8, 18]) tri(i, pt(x, -7), pt(x + 5, -17), pt(x + 10, -6), 'accent');
    for (const x of [-20, -6, 8]) tri(i, pt(x, 18), pt(x + 5, 27), pt(x + 10, 18), 'marking');
    ell(i, 34, 8, 18, 14, 'body');
    legs(i, [[-18, -22, 30], [10, 14, 30]]);
    eye(i, 38, 5);
  },

  stegosaur(i) {
    poly(i, [pt(-24, 7), pt(-46, 0), pt(-43, 8), pt(-24, 14)], 'body');
    for (const [x, h] of [[-20, 18], [-8, 26], [5, 28], [17, 20]] as Array<[number, number]>) {
      tri(i, pt(x - 8, 0), pt(x, -h), pt(x + 8, 0), 'accent');
    }
    ell(i, 0, 9, 52, 26, 'body');
    ell(i, 2, 17, 38, 8, 'belly');
    line(i, -40, 2, -48, -8, 'accent', 3);
    line(i, -38, 6, -48, 12, 'accent', 3);
    poly(i, [pt(22, 2), pt(38, 0), pt(42, 8), pt(24, 11)], 'body');
    legs(i, [[-14, -18, 32], [12, 17, 32]]);
    eye(i, 35, 3);
  },

  ceratopsian(i) {
    poly(i, [pt(-24, 6), pt(-46, 12), pt(-38, 16), pt(-22, 15)], 'body');
    ell(i, -2, 8, 50, 28, 'body');
    ell(i, 0, 17, 38, 9, 'belly');
    poly(i, [pt(16, -4), pt(22, -32), pt(38, -28), pt(40, 2), pt(28, 6)], 'accent');
    poly(i, [pt(26, -8), pt(42, -6), pt(45, 8), pt(27, 8)], 'body');
    tri(i, pt(30, -8), pt(28, -28), pt(36, -9), 'belly');
    tri(i, pt(42, 3), pt(48, 12), pt(38, 10), 'accent');
    legs(i, [[-14, -18, 32], [12, 17, 32]]);
    eye(i, 36, -2);
  },

  hadrosaur(i) {
    poly(i, [pt(-24, 7), pt(-46, 12), pt(-38, 17), pt(-20, 15)], 'body');
    ell(i, -2, 7, 50, 28, 'body');
    ell(i, 0, 16, 38, 9, 'belly');
    poly(i, [pt(14, -2), pt(22, -18), pt(31, -16), pt(24, 4)], 'body');
    poly(i, [pt(25, -19), pt(40, -17), pt(47, -9), pt(38, -4), pt(25, -7)], 'body');
    ell(i, 40, -9, 13, 6, 'accent');
    tri(i, pt(28, -18), pt(26, -36), pt(37, -18), 'accent');
    if (i.features.includes('thumb-spike')) tri(i, pt(14, 8), pt(24, 12), pt(16, 15), 'accent');
    legs(i, [[-12, -16, 32], [8, 16, 32]]);
    eye(i, 36, -14);
  },

  sauropod(i) {
    poly(i, [pt(-20, 8), pt(-48, 6), pt(-42, 13), pt(-18, 15)], 'body');
    ell(i, 0, 9, 44, 30, 'body');
    ell(i, 2, 19, 32, 8, 'belly');
    poly(i, [pt(12, 0), pt(22, -34), pt(32, -42), pt(37, -37), pt(27, -1)], 'body');
    ell(i, 35, -38, 13, 9, 'body');
    for (const x of [-16, -6, 6, 16]) poly(i, [pt(x - 4, 16), pt(x + 4, 16), pt(x + 3, 34), pt(x - 4, 34)], 'body');
    eye(i, 38, -40);
  },

  pterosaur(i) {
    poly(i, [pt(-4, -2), pt(-48, -30), pt(-34, 4), pt(-8, 6)], 'accent');
    poly(i, [pt(4, -2), pt(22, -34), pt(34, 2), pt(10, 6)], 'accent');
    ell(i, 0, 2, 18, 26, 'body');
    poly(i, [pt(4, -18), pt(20, -23), pt(31, -17), pt(14, -10)], 'body');
    tri(i, pt(8, -20), pt(2, -36), pt(19, -22), 'accent');
    line(i, 20, -16, 45, -13, 'belly', 2);
    line(i, -3, 14, -10, 28, 'body', 2);
    line(i, 4, 14, 12, 28, 'body', 2);
    eye(i, 18, -19);
  },

  crocodylomorph(i) {
    poly(i, [pt(-26, 9), pt(-48, 16), pt(-42, 6), pt(-24, 4)], 'body');
    ell(i, 0, 10, 58, 20, 'body');
    ell(i, 4, 17, 42, 7, 'belly');
    for (const x of [-22, -12, -2, 8, 18]) tri(i, pt(x, -1), pt(x + 5, -10), pt(x + 10, -1), 'accent');
    poly(i, [pt(24, 4), pt(48, 6), pt(48, 13), pt(24, 15)], 'body');
    line(i, 28, 12, 46, 12, 'marking', 2);
    for (const x of [-16, 2]) {
      line(i, x, 16, x - 10, 30, 'body', 4);
      line(i, x + 8, 16, x + 18, 30, 'body', 4);
    }
    eye(i, 31, 5);
  },

  marineReptile(i) {
    poly(i, [pt(-26, 0), pt(-48, -16), pt(-41, 0), pt(-48, 16)], 'accent');
    ell(i, 0, 0, 56, 24, 'body');
    ell(i, 2, 8, 40, 9, 'belly');
    poly(i, [pt(-6, 10), pt(-18, 28), pt(4, 18)], 'accent');
    poly(i, [pt(10, 10), pt(24, 26), pt(6, 18)], 'accent');
    poly(i, [pt(22, -8), pt(41, -9), pt(47, 0), pt(26, 7)], 'body');
    line(i, 34, 3, 45, 2, 'marking', 2);
    eye(i, 35, -5);
  },

  shark(i) {
    poly(i, [pt(-26, 0), pt(-48, -22), pt(-40, 0), pt(-48, 19)], 'accent');
    ell(i, 0, 0, 58, 24, 'body');
    ell(i, 4, 8, 40, 8, 'belly');
    tri(i, pt(-2, -9), pt(8, -34), pt(17, -9), 'accent');
    poly(i, [pt(4, 8), pt(-8, 26), pt(16, 12)], 'accent');
    poly(i, [pt(24, -7), pt(47, -3), pt(44, 6), pt(23, 8)], 'body');
    for (const x of [14, 20, 26]) line(i, x, -4, x - 2, 5, 'marking', 1.5);
    eye(i, 34, -4);
  },

  synapsid(i) {
    ell(i, 0, 11, 44, 22, 'body');
    ell(i, 3, 18, 32, 8, 'belly');
    if (i.features.includes('sail')) {
      poly(i, [pt(-16, 2), pt(-10, -34), pt(-1, -12), pt(8, -34), pt(15, 2)], 'accent');
    } else {
      for (const x of [-16, -8, 0, 8]) tri(i, pt(x, 0), pt(x + 4, -11), pt(x + 9, 0), 'accent');
    }
    poly(i, [pt(18, 4), pt(35, 0), pt(42, 7), pt(22, 13)], 'body');
    line(i, -20, 12, -42, 18, 'body', 4);
    legs(i, [[-10, -14, 30], [10, 16, 30]]);
    eye(i, 33, 4);
  },

  arthropod(i) {
    for (const x of [-30, -15, 0, 15]) ell(i, x, 5, 20, 17, x % 30 === 0 ? 'accent' : 'body');
    circ(i, 31, 2, 11, 'body');
    line(i, 36, -4, 48, -18, 'marking', 1.5);
    line(i, 38, -1, 49, -10, 'marking', 1.5);
    for (const x of [-26, -12, 2, 16]) {
      line(i, x, 12, x - 7, 29, 'body', 2);
      line(i, x + 3, 12, x + 10, 29, 'body', 2);
    }
    if (i.features.includes('dragonfly-wings')) {
      ell(i, -6, -12, 28, 11, 'accent');
      ell(i, 8, -14, 26, 10, 'accent');
    }
    eye(i, 36, 0);
  },

  turtle(i) {
    ell(i, -2, 2, 52, 38, 'body');
    ell(i, -2, 2, 42, 29, 'accent');
    line(i, -2, -12, -2, 16, 'marking', 2);
    line(i, -20, 2, 16, 2, 'marking', 2);
    poly(i, [pt(24, -6), pt(38, -9), pt(45, -2), pt(28, 4)], 'body');
    poly(i, [pt(-14, 14), pt(-28, 30), pt(-4, 21)], 'accent');
    poly(i, [pt(8, 14), pt(24, 29), pt(2, 21)], 'accent');
    eye(i, 35, -5);
  },

  terrorBird(i) {
    poly(i, [pt(-14, 0), pt(-40, 14), pt(-30, 2), pt(-42, -8)], 'body');
    ell(i, 0, 6, 34, 34, 'body');
    ell(i, 4, 16, 24, 14, 'belly');
    circ(i, 21, -18, 12, 'body');
    tri(i, pt(29, -21), pt(46, -15), pt(29, -9), 'accent');
    poly(i, [pt(-8, -4), pt(-24, 10), pt(-2, 10)], 'accent');
    line(i, -4, 20, 4, 34, 'body', 4);
    line(i, 9, 20, 17, 34, 'body', 4);
    line(i, 4, 34, 14, 34, 'body', 3);
    line(i, 17, 34, 27, 34, 'body', 3);
    eye(i, 24, -20);
  },

  therizinosaur(i) {
    poly(i, [pt(-24, 10), pt(-44, 18), pt(-36, 5), pt(-22, 4)], 'body');
    ell(i, -2, 7, 48, 36, 'body');
    ell(i, 2, 18, 36, 13, 'belly');
    poly(i, [pt(14, -6), pt(23, -30), pt(33, -32), pt(26, -3)], 'body');
    ell(i, 32, -32, 14, 10, 'body');
    for (const x of [-16, -6, 4, 14]) tri(i, pt(x, -14), pt(x + 5, -24), pt(x + 10, -13), 'accent');
    for (const off of [-8, 0, 8]) line(i, 16, 9 + off, 38, 24 + off, 'accent', 3);
    legs(i, [[-12, -16, 34], [10, 18, 34]]);
    eye(i, 36, -33);
  },

  pachycephalosaur(i) {
    poly(i, [pt(-22, 9), pt(-46, 18), pt(-38, 5), pt(-20, 4)], 'body');
    ell(i, -2, 9, 44, 26, 'body');
    ell(i, 0, 18, 32, 8, 'belly');
    circ(i, 27, -9, 16, 'accent');
    poly(i, [pt(22, 0), pt(38, -2), pt(40, 9), pt(24, 10)], 'body');
    legs(i, [[-10, -14, 32], [10, 16, 32]]);
    eye(i, 34, -5);
  }
};

export interface DrawSpeciesOptions {
  size: number;
  facing: 'left' | 'right';
  silhouette?: boolean;
}

/**
 * Draw a species into a fresh Container of Phaser Graphics. The caller owns
 * placement; the container's size is `opts.size` square and its contents are
 * centred on (0, 0).
 */
export function drawSpecies(
  target: Phaser.Scene | Phaser.GameObjects.Graphics,
  id: string,
  opts: DrawSpeciesOptions
): Phaser.GameObjects.Container {
  const spec = getSpeciesArtSpec(id);
  const scene: Phaser.Scene =
    'add' in target ? (target as Phaser.Scene) : (target as Phaser.GameObjects.Graphics).scene;
  const container = scene.add.container();
  const graphics = scene.add.graphics();
  graphics.setScale(opts.size / 100);
  container.add(graphics);
  container.setSize(opts.size, opts.size);
  container.setName(`speciesArt:${id}`);
  if (opts.facing === 'left') container.setScale(-1, 1);

  CLADE_RENDERERS[spec.clade]({
    g: graphics,
    palette: spec.palette,
    silhouette: opts.silhouette === true,
    features: spec.features
  });
  return container;
}
