/**
 * Procedural species art shared by the Codex, character select and combat
 * scenes. Zero image assets, zero network calls, zero generation models.
 *
 * The spec table is deliberately Phaser-free: `getSpeciesArtSpec` is a pure
 * lookup so it can be unit-tested without a game or canvas. Only `drawSpecies`
 * touches Phaser, and even there Phaser is a type-only import — the caller's
 * scene supplies the GameObject factories.
 *
 * All renderers work in a 100x100 coordinate space centred on the creature.
 * Terrestrial species stand on the ground baseline y = +40 so they sit on
 * combat ground shadows; airborne and aquatic species are centred.
 */
import type Phaser from "phaser";
import {
  Painter,
  eye,
  foot,
  jointAt,
  leg,
  makeTones,
  pt,
  scutes,
  type JointName,
  type Point,
  type ToneName,
} from "./DinoArtPrimitives";

export type SpeciesClade =
  | "raptor"
  | "giantTheropod"
  | "spinosaurid"
  | "ankylosaur"
  | "stegosaur"
  | "ceratopsian"
  | "hadrosaur"
  | "sauropod"
  | "pterosaur"
  | "crocodylomorph"
  | "marineReptile"
  | "shark"
  | "synapsid"
  | "arthropod"
  | "turtle"
  | "terrorBird"
  | "therizinosaur"
  | "pachycephalosaur";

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
  raptor: ["sickle-claw", "long-tail", "feather-tufts"],
  giantTheropod: ["massive-skull", "tiny-arms", "thick-tail"],
  spinosaurid: ["dorsal-sail", "long-snout", "spined-back"],
  ankylosaur: ["armor-plates", "club-tail", "low-slung"],
  stegosaur: ["back-plates", "spiked-tail", "small-head"],
  ceratopsian: ["frill", "horns", "beak"],
  hadrosaur: ["duck-bill", "bipedal-hip", "cranial-crest"],
  sauropod: ["long-neck", "column-legs", "whip-tail"],
  pterosaur: ["membrane-wings", "head-crest", "toothed-beak"],
  crocodylomorph: ["armor-scutes", "long-snout", "splayed-legs"],
  marineReptile: ["paddle-flippers", "fin-tail", "streamlined-body"],
  shark: ["dorsal-fin", "gill-slits", "crescent-tail"],
  synapsid: ["fur", "pointed-snout", "synapsid-skull"],
  arthropod: ["segmented-body", "multiple-legs", "antennae"],
  turtle: ["shell", "shell-scutes", "flippers"],
  terrorBird: ["flightless-wings", "hooked-beak", "running-legs"],
  therizinosaur: ["pot-belly", "gigantic-claws", "feather-coat"],
  pachycephalosaur: ["dome-skull", "thick-tail", "bipedal-hip"],
};

interface SpeciesEntry {
  clade: SpeciesClade;
  palette: [number, number, number, number];
  extra?: string[];
}

/** Every id in dinosaurs.json and enemies.json is listed here explicitly. */
const SPECIES: Record<string, SpeciesEntry> = {
  // Playable dinosaurs
  deinonychus: {
    clade: "raptor",
    palette: [0x6f9350, 0xc9d6a5, 0xd94a3d, 0x33452a],
  },
  ankylosaurus: {
    clade: "ankylosaur",
    palette: [0x6b8e5a, 0xb9c49a, 0x8c6b3f, 0x39452c],
  },
  pteranodon: {
    clade: "pterosaur",
    palette: [0x4a8bd9, 0xbcd4e8, 0xd9a441, 0x2b4a72],
  },
  tyrannosaurus: {
    clade: "giantTheropod",
    palette: [0x8b5a3c, 0xc9a878, 0xd94a3d, 0x49311f],
  },
  spinosaurus: {
    clade: "spinosaurid",
    palette: [0x557a6a, 0xb4c9a8, 0xe0a33c, 0x2f4a40],
  },
  pachycephalosaurus: {
    clade: "pachycephalosaur",
    palette: [0x8a7d55, 0xd1c69c, 0xc95f4a, 0x4a422c],
  },
  utahraptor: {
    clade: "raptor",
    palette: [0x8a7448, 0xd6c79c, 0xb85a3a, 0x453a26],
  },
  therizinosaurus: {
    clade: "therizinosaur",
    palette: [0x7a6a92, 0xc7b9d6, 0xe2b84b, 0x403752],
  },
  carnotaurus: {
    clade: "giantTheropod",
    palette: [0xa85a38, 0xd9b48a, 0x2f2f2f, 0x5c3220],
  },
  parasaurolophus: {
    clade: "hadrosaur",
    palette: [0x5f9a86, 0xbcd9c4, 0xe07d4a, 0x345246],
  },
  troodon: {
    clade: "raptor",
    palette: [0x6d82a8, 0xc2cde0, 0xf0c04a, 0x39435c],
  },
  baryonyx: {
    clade: "spinosaurid",
    palette: [0x6d8e4a, 0xc4d4a0, 0x3f7fa8, 0x3c4f2a],
  },
  compsognathus: {
    clade: "raptor",
    palette: [0x9a8a5c, 0xd8ceaa, 0xc8713f, 0x51472c],
  },

  // Enemies
  compsognathus_pack: {
    clade: "raptor",
    palette: [0xa08a52, 0xd6c996, 0x8a4f35, 0x55462a],
  },
  velociraptor: {
    clade: "raptor",
    palette: [0x557a52, 0xb6cca8, 0xd9773f, 0x2c4530],
  },
  oviraptor: {
    clade: "raptor",
    palette: [0x9c6b8c, 0xd7b9cf, 0xe3ba4a, 0x543954],
    extra: ["crest"],
  },
  dilophosaurus: {
    clade: "giantTheropod",
    palette: [0x6d7a9a, 0xbcc6db, 0xd94a3d, 0x374058],
    extra: ["dual-crest"],
  },
  stegosaurus: {
    clade: "stegosaur",
    palette: [0x6a8a5c, 0xbccc9c, 0xc96a3c, 0x384a30],
  },
  coelophysis: {
    clade: "raptor",
    palette: [0x8a7a5a, 0xd0c6a4, 0x9e4f3a, 0x4a402e],
  },
  iguanodon: {
    clade: "hadrosaur",
    palette: [0x6f9a5c, 0xbdd6a4, 0x8f5a3a, 0x3a4e30],
    extra: ["thumb-spike"],
  },
  triceratops: {
    clade: "ceratopsian",
    palette: [0x8d7a58, 0xd1c19e, 0xb8863c, 0x4a3c2a],
  },
  pachyrhinosaurus: {
    clade: "ceratopsian",
    palette: [0x7a6d8a, 0xc3b6d0, 0xd8aa4a, 0x403852],
  },
  dimetrodon: {
    clade: "synapsid",
    palette: [0x9a6e48, 0xd0ae86, 0xc94e3a, 0x503824],
    extra: ["sail"],
  },
  pteranodon_enemy: {
    clade: "pterosaur",
    palette: [0x5a83b5, 0xc4d6e8, 0xd9a441, 0x304966],
  },
  quetzalcoatlus: {
    clade: "pterosaur",
    palette: [0x8a6478, 0xd6bcc9, 0xe0b45a, 0x4a3542],
  },
  sarcosuchus: {
    clade: "crocodylomorph",
    palette: [0x5d7a52, 0xb4c29a, 0x8d9c4a, 0x33442c],
  },
  deinosuchus: {
    clade: "crocodylomorph",
    palette: [0x6a6b4e, 0xc0bf94, 0x9a7040, 0x3a3b2a],
  },
  mosasaurus: {
    clade: "marineReptile",
    palette: [0x3f7f9a, 0x9dc9d6, 0xe0b45a, 0x274b5e],
  },
  kronosaurus: {
    clade: "marineReptile",
    palette: [0x4d6a9a, 0xb1c2dc, 0xd98a4a, 0x2e405e],
  },
  allosaurus: {
    clade: "giantTheropod",
    palette: [0x9a6a42, 0xd2b08a, 0xc74f38, 0x503722],
  },
  spinosaurus_enemy: {
    clade: "spinosaurid",
    palette: [0x4f7162, 0xb0c4ac, 0xcf8a3c, 0x2b443a],
  },
  carnotaurus_enemy: {
    clade: "giantTheropod",
    palette: [0xb06440, 0xdcb890, 0x2a2a2a, 0x623626],
  },
  acrocanthosaurus: {
    clade: "giantTheropod",
    palette: [0x8a6248, 0xc9ae8c, 0xd98a3c, 0x4a3829],
  },
  giganotosaurus: {
    clade: "giantTheropod",
    palette: [0x6f5a4a, 0xbda991, 0xd94a3d, 0x3d3229],
  },
  therizinosaurus_enemy: {
    clade: "therizinosaur",
    palette: [0x846a94, 0xcbb8d2, 0xd9a441, 0x473a52],
  },
  tyrannosaurus_boss: {
    clade: "giantTheropod",
    palette: [0x74402f, 0xb99470, 0xff6a3d, 0x3f241b],
  },
  megalodon: {
    clade: "shark",
    palette: [0x527f9c, 0xc2d5dd, 0x3c5d73, 0x2d4b5e],
  },
  didelphodon: {
    clade: "synapsid",
    palette: [0x8a7258, 0xcbb69c, 0xd9a95a, 0x4a3c2e],
  },
  repenomamus: {
    clade: "synapsid",
    palette: [0x7a6f60, 0xc2b8a4, 0xb85a48, 0x403a32],
  },
  titanomyrma: {
    clade: "arthropod",
    palette: [0x8a4a3a, 0xc99a76, 0xe0b45a, 0x4a2820],
  },
  meganeuropsis: {
    clade: "arthropod",
    palette: [0x6a7a9a, 0xb9c6dc, 0xd9a441, 0x374258],
    extra: ["dragonfly-wings"],
  },
  arthropleura: {
    clade: "arthropod",
    palette: [0x7a6a48, 0xc2b48c, 0x9a5a3a, 0x40372a],
  },
  archelon: {
    clade: "turtle",
    palette: [0x4a8a7a, 0xb2d4c4, 0xd9a441, 0x2b5148],
  },
  liopleurodon: {
    clade: "marineReptile",
    palette: [0x557a78, 0xb4ccc4, 0xd98a4a, 0x304a48],
  },
  terror_bird: {
    clade: "terrorBird",
    palette: [0x8a6a52, 0xd0bda4, 0xd95a3a, 0x49382b],
  },
  kaprosuchus: {
    clade: "crocodylomorph",
    palette: [0x7a7a4a, 0xc8c894, 0xa85a3a, 0x42422a],
  },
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
      marking: entry.palette[3],
    },
    features: [...CLADE_FEATURES[entry.clade], ...(entry.extra ?? [])],
  };
}

// ---------------------------------------------------------------------------
// Locked-entry silhouette ink
// ---------------------------------------------------------------------------

/** Fill used by the Codex panels; the silhouette inks are tuned against it. */
export const CODEX_PANEL_BG = 0x222222;

/**
 * Muted monochrome ink for undisclosed species. The static channels clear 3:1
 * against CODEX_PANEL_BG (the body clears 4.5:1), and `makeTones` derives the
 * shadow/ink/accentShadow fills from them with the same floor — so every tone
 * that paints a locked silhouette is visible rather than a near-black patch on
 * dark grey. All channels are asserted in Vitest, including derived tones.
 */
export const SILHOUETTE_PALETTE: SpeciesPalette = {
  body: 0x6f9379,
  belly: 0x86a892,
  accent: 0xa8c4b1,
  marking: 0x547760,
};

/** WCAG relative-luminance contrast ratio between two 0xRRGGBB colours. */
export function contrastRatio(a: number, b: number): number {
  const luminance = (color: number): number => {
    const channels = [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff];
    const linear = channels.map((channel) => {
      const value = channel / 255;
      return value <= 0.03928
        ? value / 12.92
        : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

interface Ink {
  p: Painter;
  features: readonly string[];
}
const has = (i: Ink, feature: string): boolean => i.features.includes(feature);
const GROUND = 40;

/** Dorsal sheen + ventral belly: the core 3-tone body treatment. */
function bodyShape(p: Painter, points: Point[], bellyPoints: Point[]): void {
  p.poly(points, "body", 1.8);
  if (bellyPoints.length) p.flat(bellyPoints, "belly", 0.95);
  p.highlight(
    points.slice(0, Math.max(2, Math.ceil(points.length / 2))),
    1.6,
    0.9,
  );
}

/** Teeth along a jaw line, painted in pale belly tone with ink rims. */
function teeth(
  p: Painter,
  from: Point,
  to: Point,
  count: number,
  down = true,
): void {
  if (p.silhouette) return;
  for (let n = 0; n < count; n++) {
    const t = (n + 0.5) / count;
    const x = from.x + (to.x - from.x) * t;
    const y = from.y + (to.y - from.y) * t;
    const h = 2 + (n % 2);
    p.tri(
      pt(x - 1.1, y),
      pt(x + 1.1, y),
      pt(x, y + (down ? h : -h)),
      "belly",
      0.4,
    );
  }
}

/** Translucent, veined wing membrane with a phalanx spar. */
function membrane(
  p: Painter,
  root: Point,
  tip: Point,
  trailing: Point,
  alpha = 0.82,
): void {
  p.poly([root, tip, trailing], "accent", 1.4, "ink");
  p.flat(
    [root, tip, pt((tip.x + trailing.x) / 2, (tip.y + trailing.y) / 2)],
    "accentShadow",
    alpha * 0.35,
  );
  // Iridescent sheen: alternating translucent lit bands across the membrane.
  for (const t of [0.22, 0.5, 0.78]) {
    const inner = pt(
      root.x + (tip.x - root.x) * t,
      root.y + (tip.y - root.y) * t,
    );
    const outer = pt(
      root.x + (trailing.x - root.x) * t * 0.85,
      root.y + (trailing.y - root.y) * t * 0.85,
    );
    p.flat([root, inner, outer], t === 0.5 ? "highlight" : "belly", alpha * 0.16);
  }
  p.line(root.x, root.y, tip.x, tip.y, "ink", 1.1, 0.7);
  p.highlight([root, tip], 1.3, 0.85);
  // Specular glint near the leading-edge spar.
  p.line(
    root.x + (tip.x - root.x) * 0.18,
    root.y + (tip.y - root.y) * 0.18,
    root.x + (tip.x - root.x) * 0.4,
    root.y + (tip.y - root.y) * 0.4,
    "highlight",
    0.9,
    0.9,
  );
  for (const t of [0.35, 0.65]) {
    p.line(
      root.x + (tip.x - root.x) * t,
      root.y + (tip.y - root.y) * t,
      root.x + (trailing.x - root.x) * t * 0.9,
      root.y + (trailing.y - root.y) * t * 0.9,
      "ink",
      0.8,
      0.5,
    );
  }
}

/** A cluster of feathers fading along a taper (tails, arm plumes). */
function plumes(
  p: Painter,
  xs: number[],
  ys: number[],
  color: ToneName = "accent",
): void {
  xs.forEach((x, n) => {
    p.tri(
      pt(x - 3, ys[n]),
      pt(x, ys[n] - 8 - (n % 3)),
      pt(x + 3, ys[n] + 2),
      color,
      0.7,
    );
  });
}

export const CLADE_RENDERERS: Record<SpeciesClade, (i: Ink) => void> = {
  raptor(i) {
    const p = i.p;
    // Tail with a fan of feathers, painted behind the body.
    p.poly(
      [pt(-18, -4), pt(-47, -18), pt(-37, -1), pt(-46, 6), pt(-16, 8)],
      "shadow",
      1.6,
    );
    plumes(p, [-42, -36, -30, -24], [-10, -6, -2, 0], "accent");
    // Back leg (darker depth cue).
    leg(p, pt(-10, 6), pt(-20, 22), pt(-16, GROUND), { back: true, width: 7 });
    // Torso: muscular haunch, narrow waist, 3-tone shading.
    bodyShape(
      p,
      [
        pt(-20, -6),
        pt(-8, -14),
        pt(10, -11),
        pt(18, -2),
        pt(14, 12),
        pt(-6, 15),
        pt(-20, 8),
      ],
      [pt(-12, 4), pt(10, 2), pt(14, 12), pt(-6, 14)],
    );
    p.flatEll(-8, 0, 16, 20, "highlight", 0.28);
    // Neck + alert head with a toothed muzzle.
    p.poly([pt(10, -8), pt(22, -24), pt(32, -21), pt(22, -2)], "body", 1.6);
    p.poly(
      [pt(26, -27), pt(42, -26), pt(48, -20), pt(43, -14), pt(28, -15)],
      "body",
      1.7,
    );
    p.flatEll(36, -18, 14, 5, "highlight", 0.5);
    teeth(p, pt(32, -15), pt(45, -15), 4);
    // Foreground leg with the signature raised sickle claw.
    leg(p, pt(4, 6), pt(14, 22), pt(10, GROUND), { width: 8 });
    p.poly([pt(13, 34), pt(21, 28), pt(24, 34), pt(17, 38)], "body", 1.2);
    p.poly([pt(20, 28), pt(28, 26), pt(26, 33), pt(22, 32)], "accent", 1.2);
    // Arm plumes and raised forelimb.
    p.line(14, -3, 24, 4, "body", 4);
    plumes(p, [12, 17, 22], [0, 2, 5]);
    // Dorsal feather tufts.
    scutes(p, [-12, -5, 2, 9], -9, 6, "marking", 3);
    if (has(i, "crest")) p.tri(pt(28, -26), pt(31, -38), pt(38, -25), "accent");
    eye(p, 38, -22, 2.4);
  },

  giantTheropod(i) {
    const p = i.p;
    // Heavy counterbalancing tail.
    p.poly([pt(-22, -2), pt(-48, 8), pt(-38, 18), pt(-18, 15)], "shadow", 1.8);
    p.highlight([pt(-22, -2), pt(-42, 5)], 1.6, 0.7);
    leg(p, pt(-10, 10), pt(-20, 26), pt(-15, GROUND), {
      back: true,
      width: 10,
    });
    // Barrel torso, ventral shading and dorsal sheen.
    bodyShape(
      p,
      [
        pt(-24, -8),
        pt(-6, -18),
        pt(14, -14),
        pt(24, -2),
        pt(20, 16),
        pt(-10, 20),
        pt(-24, 10),
      ],
      [pt(-14, 6), pt(14, 4), pt(18, 16), pt(-10, 18)],
    );
    p.flatEll(-2, -6, 34, 12, "highlight", 0.32);
    // Thick neck and imposing skull.
    p.poly([pt(12, -12), pt(28, -30), pt(40, -25), pt(26, -3)], "body", 1.8);
    p.poly(
      [
        pt(30, -31),
        pt(44, -34),
        pt(50, -26),
        pt(48, -15),
        pt(34, -13),
        pt(28, -20),
      ],
      "body",
      2,
    );
    p.flatEll(40, -23, 16, 8, "highlight", 0.55);
    // Jaw line, teeth and brow ridge.
    p.line(31, -15, 47, -15, "ink", 2);
    teeth(p, pt(33, -15), pt(47, -15), 5);
    p.line(35, -28, 47, -27, "marking", 2.2);
    // Tiny but muscular arms with hooked claws.
    p.line(18, 0, 28, 8, "body", 4.5);
    p.line(26, 8, 30, 4, "accent", 2.2);
    p.line(26, 8, 31, 11, "accent", 2);
    // Foreground thigh, shin, grounded foot.
    leg(p, pt(8, 10), pt(18, 27), pt(14, GROUND), { width: 11 });
    if (has(i, "dual-crest")) {
      p.poly([pt(31, -30), pt(33, -45), pt(40, -31)], "accent", 1.4);
      p.poly([pt(41, -31), pt(45, -44), pt(49, -27)], "accent", 1.4);
    }
    eye(p, 42, -25, 2.6);
  },

  spinosaurid(i) {
    const p = i.p;
    p.poly([pt(-24, 4), pt(-48, 14), pt(-38, 20), pt(-20, 17)], "shadow", 1.8);
    leg(p, pt(-12, 8), pt(-22, 26), pt(-18, GROUND), { back: true, width: 9 });
    bodyShape(
      p,
      [
        pt(-26, -4),
        pt(-8, -12),
        pt(14, -8),
        pt(24, 2),
        pt(20, 16),
        pt(-12, 19),
        pt(-26, 10),
      ],
      [pt(-14, 7), pt(14, 5), pt(18, 16), pt(-12, 17)],
    );
    // Ribbed dorsal sail: arcs of darker membrane between spines.
    const sail = [
      pt(-24, 0),
      pt(-20, -24),
      pt(-12, -38),
      pt(-3, -18),
      pt(6, -42),
      pt(15, -20),
      pt(24, -2),
    ];
    p.poly(sail, "accent", 1.8);
    for (let n = 0; n < sail.length - 1; n++) {
      p.line(
        sail[n].x,
        sail[n].y,
        sail[n + 1].x,
        sail[n + 1].y,
        "accentShadow",
        2.4,
        0.85,
      );
    }
    p.highlight(
      [pt(-20, -24), pt(-12, -38), pt(-3, -18), pt(6, -42)],
      1.5,
      0.8,
    );
    // Elongated crocodilian snout.
    p.poly([pt(16, -8), pt(30, -20), pt(39, -17), pt(29, 0)], "body", 1.7);
    p.poly([pt(32, -19), pt(49, -14), pt(49, -8), pt(33, -9)], "body", 1.7);
    p.flatEll(41, -13, 16, 4, "highlight", 0.5);
    p.line(34, -9, 48, -9, "ink", 1.6);
    teeth(p, pt(35, -9), pt(48, -9), 5);
    p.line(18, 0, 27, 7, "body", 5);
    p.line(27, 7, 32, 11, "accent", 2.2);
    leg(p, pt(6, 8), pt(18, 27), pt(14, GROUND), { width: 10 });
    eye(p, 37, -17, 2.3);
  },

  ankylosaur(i) {
    const p = i.p;
    // Low-slung torso with a layered carapace.
    leg(p, pt(-18, 16), pt(-24, 32), pt(-22, GROUND), {
      back: true,
      width: 10,
    });
    bodyShape(
      p,
      [
        pt(-28, -2),
        pt(-14, -12),
        pt(12, -12),
        pt(28, -2),
        pt(29, 18),
        pt(-26, 20),
      ],
      [pt(-18, 10), pt(20, 10), pt(22, 19), pt(-20, 19)],
    );
    // Overlapping osteoderm rows: shadow under, lit crown on top.
    for (const [y, size] of [
      [-6, 9],
      [2, 8],
      [10, 7],
    ] as Array<[number, number]>) {
      for (const x of [-18, -7, 4, 15]) {
        p.poly(
          [pt(x - 6, y + 3), pt(x, y - size), pt(x + 6, y + 3)],
          "accent",
          1.3,
        );
        p.highlight([pt(x, y - size), pt(x + 5, y + 2)], 1.1, 0.8);
      }
    }
    // Lateral spikes.
    for (const x of [-22, -10, 4, 18])
      p.tri(pt(x, 16), pt(x + 3, 27), pt(x + 7, 16), "marking", 1.1);
    // Tapering tail with a heavy sculpted club.
    p.poly([pt(-26, 4), pt(-38, 10), pt(-36, 16), pt(-24, 16)], "body", 1.8);
    p.circ(-39, 11, 8, "accent", 2);
    p.flatEll(-40, 8, 9, 5, "highlight", 0.45);
    p.circ(-42, 8, 2, "marking", 0);
    p.circ(-37, 14, 2, "marking", 0);
    // Broad armoured head.
    p.poly(
      [pt(24, -6), pt(36, -10), pt(45, -4), pt(44, 10), pt(26, 12)],
      "body",
      1.8,
    );
    p.flatEll(35, -4, 14, 6, "highlight", 0.5);
    scutes(p, [28, 35, 42], -8, 5, "accent", 3);
    leg(p, pt(12, 16), pt(16, 32), pt(18, GROUND), { width: 11 });
    eye(p, 39, 0, 2.2);
  },

  stegosaur(i) {
    const p = i.p;
    p.poly([pt(-24, 8), pt(-46, 2), pt(-43, 12), pt(-22, 17)], "shadow", 1.7);
    // Thagomizer: four tapered spikes.
    for (const [x, y, tx, ty] of [
      [-38, 3, -49, -9],
      [-35, 7, -50, 2],
      [-34, 11, -48, 15],
      [-31, 14, -44, 22],
    ]) {
      p.poly([pt(x, y - 2), pt(tx, ty), pt(x + 4, y + 3)], "accent", 1.3);
    }
    leg(p, pt(-14, 16), pt(-20, 32), pt(-19, GROUND), { back: true, width: 9 });
    bodyShape(
      p,
      [pt(-26, 0), pt(-8, -6), pt(16, -4), pt(26, 8), pt(22, 19), pt(-20, 19)],
      [pt(-12, 8), pt(20, 9), pt(20, 18), pt(-16, 18)],
    );
    // Alternating dorsal plates, each with a lighter leading edge.
    for (const [x, h] of [
      [-20, 17],
      [-11, 26],
      [0, 30],
      [11, 24],
      [21, 14],
    ] as Array<[number, number]>) {
      p.poly([pt(x - 8, -3), pt(x + 1, -h), pt(x + 8, -2)], "accent", 1.6);
      p.highlight([pt(x + 1, -h), pt(x + 7, -2)], 1.2, 0.8);
      p.line(x - 4, -3, x + 1, -h + 4, "accentShadow", 1.4, 0.7);
    }
    // Small low head.
    p.poly(
      [pt(22, 4), pt(36, 0), pt(42, 7), pt(38, 14), pt(24, 13)],
      "body",
      1.8,
    );
    p.flatEll(33, 4, 12, 5, "highlight", 0.45);
    leg(p, pt(10, 16), pt(15, 32), pt(17, GROUND), { width: 10 });
    eye(p, 36, 5, 2.1);
  },

  ceratopsian(i) {
    const p = i.p;
    p.poly([pt(-24, 8), pt(-46, 14), pt(-40, 20), pt(-22, 18)], "shadow", 1.7);
    leg(p, pt(-16, 16), pt(-22, 32), pt(-20, GROUND), {
      back: true,
      width: 10,
    });
    bodyShape(
      p,
      [
        pt(-26, -2),
        pt(-10, -13),
        pt(12, -11),
        pt(24, 0),
        pt(24, 18),
        pt(-22, 19),
      ],
      [pt(-14, 7), pt(20, 7), pt(21, 18), pt(-18, 18)],
    );
    // Broad frill with scalloped rim and horn studs.
    p.poly(
      [
        pt(14, -6),
        pt(18, -30),
        pt(26, -37),
        pt(36, -31),
        pt(41, -8),
        pt(27, 0),
      ],
      "accent",
      2,
    );
    p.flatEll(28, -19, 18, 19, "accentShadow", 0.35);
    for (const [x, y] of [
      [20, -30],
      [28, -35],
      [36, -28],
    ])
      p.circ(x, y, 2.4, "marking", 1);
    // Face, nose horn and two brow horns.
    p.poly(
      [pt(25, -8), pt(41, -10), pt(47, 0), pt(43, 12), pt(28, 12)],
      "body",
      1.8,
    );
    p.flatEll(37, -3, 14, 7, "highlight", 0.5);
    p.poly([pt(28, -12), pt(27, -26), pt(34, -12)], "belly", 1.3);
    p.poly([pt(39, -11), pt(42, -25), pt(45, -9)], "belly", 1.3);
    // Beak.
    p.poly([pt(43, 4), pt(49, 9), pt(42, 12)], "accent", 1.3);
    leg(p, pt(10, 16), pt(16, 32), pt(18, GROUND), { width: 11 });
    eye(p, 38, -3, 2.3);
  },

  hadrosaur(i) {
    const p = i.p;
    p.poly([pt(-24, 6), pt(-46, 12), pt(-38, 19), pt(-20, 17)], "shadow", 1.7);
    leg(p, pt(-12, 16), pt(-20, 32), pt(-18, GROUND), { back: true, width: 9 });
    bodyShape(
      p,
      [
        pt(-25, -4),
        pt(-8, -13),
        pt(12, -11),
        pt(20, 0),
        pt(18, 18),
        pt(-20, 19),
      ],
      [pt(-12, 6), pt(16, 5), pt(17, 17), pt(-16, 18)],
    );
    // Dorsal stripe pattern.
    for (const x of [-16, -7, 2, 11])
      p.line(x, -8, x + 3, 4, "marking", 1.8, 0.6);
    // Neck rising to the duck-billed head and a swept cranial crest.
    p.poly([pt(10, -9), pt(21, -25), pt(31, -22), pt(22, -2)], "body", 1.7);
    p.poly(
      [pt(25, -25), pt(41, -24), pt(48, -17), pt(42, -10), pt(27, -12)],
      "body",
      1.8,
    );
    p.flatEll(38, -18, 14, 6, "accent", 0.75);
    p.flatEll(44, -14, 10, 4, "belly", 0.9);
    p.poly([pt(28, -23), pt(24, -40), pt(37, -23)], "accent", 1.5);
    p.highlight([pt(24, -40), pt(33, -25)], 1.3, 0.8);
    if (has(i, "thumb-spike"))
      p.poly([pt(14, 6), pt(23, 13), pt(16, 16)], "accent", 1.2);
    leg(p, pt(6, 16), pt(14, 32), pt(16, GROUND), { width: 10 });
    eye(p, 39, -21, 2.4);
  },

  sauropod(i) {
    const p = i.p;
    p.poly([pt(-20, 8), pt(-48, 6), pt(-42, 14), pt(-18, 17)], "shadow", 1.8);
    // Columnar legs: four, back pair darker.
    for (const x of [-16, -4])
      leg(p, pt(x, 14), pt(x - 3, 30), pt(x - 4, GROUND), {
        back: true,
        width: 9,
      });
    bodyShape(
      p,
      [
        pt(-25, -2),
        pt(-8, -15),
        pt(12, -13),
        pt(23, 0),
        pt(20, 18),
        pt(-22, 19),
      ],
      [pt(-12, 7), pt(17, 7), pt(18, 18), pt(-18, 18)],
    );
    // Long neck built from tapering segments, with a dorsal highlight.
    p.poly(
      [pt(10, -10), pt(18, -35), pt(29, -47), pt(37, -43), pt(26, -6)],
      "body",
      1.9,
    );
    p.highlight([pt(15, -12), pt(22, -35), pt(31, -45)], 1.8, 0.85);
    p.poly(
      [pt(30, -48), pt(42, -50), pt(46, -44), pt(38, -38), pt(31, -40)],
      "body",
      1.8,
    );
    p.flatEll(38, -44, 12, 6, "highlight", 0.45);
    for (const x of [8, 14])
      leg(p, pt(x, 14), pt(x + 3, 30), pt(x + 5, GROUND), { width: 10 });
    // Scattered scale texture on the flank.
    for (const [x, y] of [
      [-16, -4],
      [-8, 2],
      [0, -6],
      [8, 3],
    ])
      p.circ(x, y, 1.5, "marking", 0);
    eye(p, 40, -46, 2.2);
  },

  pterosaur(i) {
    const p = i.p;
    // Two swept wing membranes with phalanx spar ribs.
    membrane(p, pt(-4, -6), pt(-49, -34), pt(-30, 10));
    membrane(p, pt(6, -6), pt(37, -36), pt(27, 12));
    p.stroke("ink", 2.4);
    p.g.strokePoints([pt(-4, -6), pt(-49, -34), pt(-30, 10)], true, true);
    p.stroke("ink", 2.4);
    p.g.strokePoints([pt(6, -6), pt(37, -36), pt(27, 12)], true, true);
    // Wing spar contrast: a crisp lit leading edge against the dark ink rim.
    p.highlight([pt(-4, -6), pt(-49, -34)], 1.5, 0.95);
    p.highlight([pt(6, -6), pt(37, -36)], 1.5, 0.95);
    p.line(-49, -34, -30, 10, "accentShadow", 1.3, 0.7);
    p.line(37, -36, 27, 12, "accentShadow", 1.3, 0.7);
    // Compact fuselage, pale chest.
    p.poly(
      [pt(-7, -8), pt(7, -9), pt(11, 12), pt(0, 20), pt(-9, 12)],
      "body",
      1.8,
    );
    p.flatEll(1, 5, 12, 17, "belly", 0.85);
    // Crest + long tapered beak.
    p.poly([pt(4, -13), pt(18, -24), pt(27, -18), pt(13, -7)], "body", 1.8);
    p.poly([pt(7, -21), pt(2, -38), pt(20, -23)], "accent", 1.6);
    p.highlight([pt(2, -38), pt(15, -23)], 1.3, 0.85);
    p.poly([pt(20, -23), pt(48, -18), pt(22, -12)], "belly", 1.7);
    p.line(24, -17, 46, -17, "ink", 1.3);
    // Articulated wing shoulder/elbow/wrist joints (all four clade renderers).
    for (const [jx, jy, name] of [
      [-4, -6, "shoulder"],      [-47, -34, "wrist"], [-30, 10, "elbow"],
      [6, -6, "shoulder"], [37, -36, "wrist"], [27, 12, "elbow"],
    ] as Array<[number, number, JointName]>) {
      p.articul(jx, jy, jointAt(name) * 0.8);
    }
    // Trailing legs and toes.
    p.line(-4, 17, -12, 30, "body", 3);
    p.line(4, 17, 12, 30, "body", 3);
    p.articul(-12, 30, jointAt('ankle'));
    p.articul(12, 30, jointAt('ankle'));
    foot(p, -12, 30, "body");
    foot(p, 12, 30, "body");
    eye(p, 17, -19, 2.3);
  },

  crocodylomorph(i) {
    const p = i.p;
    p.poly([pt(-26, 8), pt(-48, 16), pt(-40, 21), pt(-24, 18)], "shadow", 1.7);
    leg(p, pt(-18, 16), pt(-29, 30), pt(-30, GROUND), { back: true, width: 8 });
    // Long low torso with armoured scutes.
    bodyShape(
      p,
      [pt(-28, 2), pt(-10, -6), pt(14, -5), pt(27, 4), pt(25, 17), pt(-25, 19)],
      [pt(-16, 10), pt(20, 10), pt(22, 17), pt(-20, 17)],
    );
    scutes(p, [-22, -14, -6, 2, 10, 18], -4, 8, "accent", 5);
    for (const x of [-18, -6, 6, 16]) p.circ(x, 7, 1.6, "marking", 0);
    // Broad snout with interlocking teeth.
    p.poly([pt(23, -4), pt(47, 1), pt(49, 10), pt(25, 14)], "body", 1.9);
    p.flatEll(37, 4, 22, 5, "highlight", 0.45);
    p.line(26, 10, 47, 10, "ink", 1.8);
    teeth(p, pt(28, 10), pt(46, 10), 6);
    // Splayed forelegs.
    leg(p, pt(10, 14), pt(3, 30), pt(-2, GROUND), { width: 8 });
    eye(p, 31, 0, 2.4);
  },

  marineReptile(i) {
    const p = i.p;
    // Vertical fish-like tail fluke behind the streamlined body.
    p.poly([pt(-24, 2), pt(-49, -19), pt(-39, 2), pt(-49, 20)], "accent", 1.8);
    p.flatEll(0, -2, 50, 22, "body", 1);
    p.poly([pt(-24, -4), pt(20, -12), pt(24, 8), pt(-24, 10)], "body", 1.8);
    p.flatEll(2, 7, 40, 9, "belly", 0.95);
    p.highlight([pt(-20, -9), pt(0, -13), pt(19, -11)], 2, 0.85);
    // Paddle flippers with a shaded trailing edge.
    p.poly([pt(-8, 10), pt(-25, 30), pt(1, 19)], "accent", 1.6);
    p.poly([pt(8, 10), pt(28, 28), pt(2, 20)], "accentShadow", 1.6);
    p.highlight([pt(-8, 11), pt(-23, 28)], 1.3, 0.8);
    // Flipper pivot joints and a lit dorsal ridge/contour band.
    p.articul(-8, 10, jointAt('shoulder'));
    p.articul(8, 10, jointAt('shoulder'));
    p.rim([pt(-24, -4), pt(20, -12), pt(24, 8)], 0.9);
    p.contour([pt(-24, -4), pt(20, -12), pt(24, 8)], 'shadow', 0.35);
    // Long crocodilian jaws.
    p.poly([pt(21, -10), pt(43, -13), pt(49, -4), pt(23, 6)], "body", 1.8);
    p.flatEll(35, -8, 18, 5, "highlight", 0.5);
    p.line(25, 2, 47, -2, "ink", 1.8);
    teeth(p, pt(28, 1), pt(46, -2), 5);
    for (const [x, y] of [
      [-14, -7],
      [-4, -9],
      [6, -10],
    ])
      p.circ(x, y, 1.6, "marking", 0);
    eye(p, 36, -9, 2.4);
  },

  shark(i) {
    const p = i.p;
    // Crescent caudal fin.
    p.poly([pt(-24, 0), pt(-49, -22), pt(-39, 0), pt(-49, 20)], "accent", 1.8);
    p.poly([pt(-24, -2), pt(20, -12), pt(25, 6), pt(-24, 11)], "body", 1.9);
    p.flatEll(2, 7, 42, 9, "belly", 0.95);
    p.highlight([pt(-20, -8), pt(0, -13), pt(20, -11)], 2, 0.85);
    // Dorsal fin and pectoral fins.
    p.poly([pt(-4, -10), pt(6, -34), pt(17, -10)], "accent", 1.7);
    p.highlight([pt(6, -34), pt(14, -11)], 1.2, 0.8);
    p.poly([pt(2, 8), pt(-12, 26), pt(18, 13)], "accentShadow", 1.6);
    p.poly([pt(14, 3), pt(28, -13), pt(28, 7)], "accent", 1.5);
    // Pectoral articulation and dorsal contour shading.
    p.articul(2, 8, jointAt('shoulder'));
    p.articul(14, 3, jointAt('shoulder'));
    p.rim([pt(-24, -2), pt(20, -12), pt(25, 6)], 0.9);
    p.contour([pt(-24, -2), pt(20, -12), pt(25, 6)], 'shadow', 0.35);
    // Pointed snout and gill slits.
    p.poly([pt(23, -9), pt(48, -4), pt(45, 6), pt(24, 8)], "body", 1.8);
    p.flatEll(36, -3, 18, 5, "highlight", 0.5);
    p.line(27, 6, 45, 5, "ink", 1.7);
    teeth(p, pt(29, 5), pt(44, 5), 5);
    for (const x of [12, 18, 24]) p.line(x, -6, x - 2, 5, "marking", 1.6, 0.9);
    eye(p, 35, -5, 2.4);
  },

  synapsid(i) {
    const p = i.p;
    p.poly([pt(-22, 10), pt(-45, 18), pt(-40, 23), pt(-20, 20)], "shadow", 1.7);
    leg(p, pt(-12, 14), pt(-21, 31), pt(-20, GROUND), { back: true, width: 8 });
    // Fur-coated torso.
    bodyShape(
      p,
      [
        pt(-24, -2),
        pt(-8, -11),
        pt(12, -9),
        pt(22, 2),
        pt(20, 18),
        pt(-20, 19),
      ],
      [pt(-12, 7), pt(16, 7), pt(18, 18), pt(-16, 18)],
    );
    if (has(i, "sail")) {
      // Dimetrodon's tall ribbed sail.
      const sail = [
        pt(-18, 0),
        pt(-13, -28),
        pt(-4, -40),
        pt(6, -32),
        pt(14, -2),
      ];
      p.poly(sail, "accent", 1.9);
      for (let n = 1; n < sail.length - 1; n++) {
        p.line(
          sail[n].x,
          sail[n].y,
          sail[n].x + 2,
          -4,
          "accentShadow",
          2,
          0.85,
        );
      }
      p.highlight([pt(-13, -28), pt(-4, -40), pt(6, -32)], 1.4, 0.8);
    } else {
      plumes(p, [-16, -8, 0, 8, 15], [0, -2, -3, -2, 0], "accent");
    }
    // Pointed snout with visible canine.
    p.poly(
      [pt(18, -6), pt(34, -8), pt(44, 0), pt(40, 10), pt(22, 12)],
      "body",
      1.8,
    );
    p.flatEll(32, -1, 16, 6, "highlight", 0.45);
    p.line(23, 8, 41, 7, "ink", 1.5);
    p.tri(pt(36, 7), pt(38, 13), pt(40, 7), "belly", 0.5);
    leg(p, pt(6, 14), pt(14, 31), pt(16, GROUND), { width: 9 });
    eye(p, 35, -3, 2.3);
  },

  arthropod(i) {
    const p = i.p;
    const dragonfly = has(i, "dragonfly-wings");
    if (dragonfly) {
      // Four long translucent wings with dense cross-veining.
      for (const [rootY, tipX, tipY, trailX, trailY] of [
        [-8, -30, -36, -8, -14],
        [-5, 20, -36, 4, -14],
        [2, -28, -22, -4, -6],
        [4, 24, -24, 8, -4],
      ]) {
        membrane(p, pt(-2, rootY), pt(tipX, tipY), pt(trailX, trailY), 0.62);
      }
    }
    // Segmented abdomen, each segment shaded below and rimmed in ink.
    const segments = dragonfly
      ? [
          [-36, 2, 13, 10],
          [-24, 2, 14, 11],
          [-12, 2, 15, 12],
          [0, 2, 16, 13],
          [12, 2, 16, 13],
        ]
      : [
          [-32, 4, 20, 16],
          [-16, 4, 22, 18],
          [0, 4, 24, 19],
          [16, 4, 22, 17],
        ];
    segments.forEach(([x, y, w, h], n) => {
      p.ell(x, y, w, h, n % 2 ? "body" : "accent", 1.5);
      p.flatEll(x, y + h * 0.22, w * 0.7, h * 0.28, "shadow", 0.45);
      p.highlight(
        [pt(x - w * 0.3, y - h * 0.25), pt(x + w * 0.3, y - h * 0.3)],
        1.1,
        0.7,
      );
      // Segment shells have no poly() upper edge: register an explicit lit
      // rim plus a real (nonzero-area) contour band directly.
      const upper = [pt(x - w * 0.42, y - h * 0.18), pt(x, y - h * 0.46), pt(x + w * 0.42, y - h * 0.18)];
      p.rim(upper, 0.9);
      p.contour(upper, 'shadow', 0.4);
    });
    // Head with compound eye and antennae.
    p.circ(29, 0, 11, "body", 1.7);
    p.flatEll(32, -3, 10, 7, "highlight", 0.4);
    p.line(35, -5, 48, -18, "marking", 1.6);
    p.line(37, -2, 49, -10, "marking", 1.6);
    // Jointed legs under the thorax.
    for (const x of dragonfly ? [-20, -8, 4, 16] : [-26, -10, 6, 20]) {
      const count = dragonfly ? 3 : 2;
      for (let n = 0; n < count; n++) {
        const fx = x - 6 + n * 7;
        p.line(x, 11, fx, 22, "shadow", 2);
        p.line(fx, 22, fx + (n % 2 ? 5 : -5), GROUND, "body", 1.8);
        p.articul(fx, 22, jointAt('knee') * 0.75);
        p.articul(x, 11, jointAt('hip') * 0.7);
        foot(p, fx + (n % 2 ? 5 : -5), GROUND, "body");
      }
    }
    eye(p, 33, -2, 2.6);
  },

  turtle(i) {
    const p = i.p;
    // Flippers behind the shell.
    p.poly([pt(-12, 14), pt(-30, 32), pt(-4, 21)], "accentShadow", 1.7);
    p.poly([pt(10, 14), pt(28, 31), pt(2, 21)], "accent", 1.7);
    p.articul(-12, 14, jointAt('shoulder') * 0.9);
    p.articul(10, 14, jointAt('shoulder') * 0.9);
    // Carapace with scute pattern: dark rim, mid tone, lit plates.
    p.ell(-3, 1, 56, 40, "body", 2);
    p.ell(-3, 1, 44, 30, "accent", 1.6);
    p.line(-3, -14, -3, 16, "marking", 2);
    p.line(-23, 1, 16, 1, "marking", 2);
    for (const [x, y] of [
      [-16, -8],
      [-16, 9],
      [4, -8],
      [4, 9],
    ]) {
      p.poly(
        [pt(x - 6, y), pt(x, y - 6), pt(x + 6, y), pt(x, y + 6)],
        "body",
        1.1,
      );
      p.highlight([pt(x - 5, y - 1), pt(x, y - 5)], 1.1, 0.75);
    }
    // Tapered head and beak.
    p.poly(
      [pt(23, -6), pt(37, -10), pt(46, -3), pt(41, 7), pt(25, 6)],
      "body",
      1.8,
    );
    p.flatEll(35, -4, 14, 6, "highlight", 0.45);
    p.poly([pt(42, 1), pt(48, 4), pt(41, 7)], "accent", 1.2);
    p.poly([pt(-29, 4), pt(-45, -3), pt(-42, 12)], "accent", 1.6);
    eye(p, 37, -5, 2.3);
  },

  terrorBird(i) {
    const p = i.p;
    p.poly([pt(-14, 0), pt(-40, 14), pt(-28, 2), pt(-41, -8)], "shadow", 1.6);
    plumes(p, [-33, -27, -21], [4, 2, 0], "accent");
    // Powerful running legs behind an upright body.
    leg(p, pt(-5, 16), pt(-14, 31), pt(-13, GROUND), { back: true, width: 9 });
    p.ell(1, 4, 34, 38, "body", 2);
    p.flatEll(5, 14, 24, 17, "belly", 0.95);
    p.flatEll(-4, -4, 14, 20, "highlight", 0.3);
    // Reduced wings.
    p.poly([pt(-9, -6), pt(-26, 6), pt(-6, 11)], "accentShadow", 1.5);
    // Articulated wing shoulder and a lit chest contour band.
    p.articul(-9, -6, jointAt('shoulder') * 0.85);
    p.rim([pt(-14, -1), pt(-26, 6), pt(-6, 11)], 0.9);
    p.contour([pt(-14, -1), pt(-26, 6), pt(-6, 11)], 'shadow', 0.35);
    // Long neck and hooked beak.
    p.line(12, -10, 20, -27, "body", 9);
    p.circ(21, -27, 11, "body", 1.8);
    p.poly([pt(27, -30), pt(46, -23), pt(38, -14), pt(27, -17)], "accent", 1.7);
    p.poly([pt(42, -23), pt(46, -14), pt(38, -14)], "belly", 1.1);
    p.line(29, -18, 42, -16, "marking", 1.4);
    leg(p, pt(8, 16), pt(16, 31), pt(18, GROUND), { width: 10 });
    eye(p, 24, -29, 2.5);
  },

  therizinosaur(i) {
    const p = i.p;
    p.poly([pt(-24, 10), pt(-44, 18), pt(-36, 6), pt(-22, 5)], "shadow", 1.7);
    plumes(p, [-38, -31, -24], [8, 5, 3], "accent");
    leg(p, pt(-12, 18), pt(-21, 32), pt(-19, GROUND), {
      back: true,
      width: 10,
    });
    // Pot belly with a feather coat.
    p.ell(-2, 5, 48, 38, "body", 2);
    p.flatEll(1, 16, 36, 16, "belly", 0.95);
    p.flatEll(-6, -4, 20, 20, "highlight", 0.3);
    for (const x of [-18, -9, 0, 9, 18])
      p.tri(pt(x - 4, -12), pt(x, -22), pt(x + 4, -11), "accent", 0.9);
    // Slender neck and small head.
    p.poly([pt(12, -8), pt(24, -29), pt(34, -31), pt(24, -3)], "body", 1.7);
    p.poly([pt(28, -34), pt(42, -35), pt(46, -27), pt(34, -24)], "body", 1.8);
    p.flatEll(37, -30, 12, 5, "highlight", 0.5);
    p.poly([pt(42, -26), pt(47, -24), pt(42, -21)], "accent", 1.1);
    // Gigantic curved scythe claws on both arms.
    for (const [ox, oy, flip] of [
      [16, 6, 1],
      [8, 10, -1],
    ] as Array<[number, number, number]>) {
      p.line(ox, oy, ox + 16, oy + 12, flip > 0 ? "body" : "shadow", 4);
      p.articul(ox, oy, jointAt('shoulder') * 0.85);
      p.articul(ox + 16, oy + 12, jointAt('wrist') * 0.9);
      p.poly(
        [
          pt(ox + 15, oy + 9),
          pt(ox + 30, oy + 17),
          pt(ox + 33, oy + 26),
          pt(ox + 25, oy + 18),
        ],
        "accent",
        1.7,
      );
      p.highlight([pt(ox + 17, oy + 10), pt(ox + 31, oy + 19)], 1.3, 0.8);
    }
    leg(p, pt(8, 18), pt(17, 32), pt(19, GROUND), { width: 11 });
    eye(p, 38, -31, 2.2);
  },

  pachycephalosaur(i) {
    const p = i.p;
    p.poly([pt(-22, 9), pt(-46, 18), pt(-38, 6), pt(-20, 5)], "shadow", 1.7);
    leg(p, pt(-12, 16), pt(-20, 32), pt(-18, GROUND), { back: true, width: 9 });
    bodyShape(
      p,
      [
        pt(-25, -2),
        pt(-9, -14),
        pt(12, -12),
        pt(22, 0),
        pt(20, 18),
        pt(-21, 19),
      ],
      [pt(-12, 7), pt(17, 7), pt(19, 18), pt(-17, 18)],
    );
    // Thick layered dome skull: outer ink, mid dome, lit crown ridge.
    p.circ(27, -11, 17, "body", 2);
    p.flatEll(27, -16, 28, 17, "accent", 0.8);
    p.highlight([pt(18, -19), pt(25, -26), pt(34, -20)], 2, 0.9);
    for (const [x, y] of [
      [19, -7],
      [27, -4],
      [35, -7],
    ])
      p.circ(x, y, 1.8, "marking", 0.8);
    // Short muzzle with beaked tip.
    p.poly(
      [pt(24, -4), pt(39, -5), pt(43, 5), pt(38, 12), pt(26, 10)],
      "body",
      1.8,
    );
    p.flatEll(33, 0, 12, 6, "highlight", 0.45);
    p.poly([pt(40, 4), pt(46, 8), pt(39, 11)], "accent", 1.1);
    leg(p, pt(8, 16), pt(16, 32), pt(18, GROUND), { width: 10 });
    eye(p, 36, -4, 2.3);
  },
};

/** Terrestrial clades stand on the ground baseline; others are centred. */
const AIRBORNE_OR_AQUATIC: ReadonlySet<SpeciesClade> = new Set<SpeciesClade>([
  "pterosaur",
  "marineReptile",
  "shark",
  "turtle",
]);

export interface DrawSpeciesOptions {
  size: number;
  facing: "left" | "right";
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
  opts: DrawSpeciesOptions,
): Phaser.GameObjects.Container {
  const spec = getSpeciesArtSpec(id);
  const scene: Phaser.Scene =
    "add" in target
      ? (target as Phaser.Scene)
      : (target as Phaser.GameObjects.Graphics).scene;
  const container = scene.add.container();
  const graphics = scene.add.graphics();
  graphics.setScale(opts.size / 100);
  container.add(graphics);
  container.setSize(opts.size, opts.size);
  container.setName(`speciesArt:${id}`);
  if (opts.facing === "left") container.setScale(-1, 1);

  const painter = new Painter(
    graphics,
    makeTones(spec.palette, opts.silhouette === true),
    opts.silhouette === true,
  );
  CLADE_RENDERERS[spec.clade]({
    p: painter,
    features: spec.features,
  });
  painter.finishRim();
  return container;
}

/** Exposed for unit tests: clade baseline metadata used by the renderer. */
export function isGroundedClade(clade: SpeciesClade): boolean {
  return !AIRBORNE_OR_AQUATIC.has(clade);
}

/** Ground baseline constant shared with the unit tests. */
export const SPECIES_GROUND_Y = GROUND;
