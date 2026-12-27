/**
 * Clean-room procedural backdrops for Primordial Swamp.
 *
 * Every layer is drawn from vector primitives through the caller's Phaser
 * Graphics objects. No image downloads, no AI assets, no global RNG: a given
 * seed always produces the same scene. Bright/detailed layers stay near the
 * edges; the central UI band is deliberately dark and low-contrast so menu
 * buttons, map nodes and combat HUD text remain readable.
 */
import Phaser from 'phaser';
import { BiomeType } from '../types/Encounter.types';

type Graphics = Phaser.GameObjects.Graphics;

export interface BackdropLayer {
  /** Draws into `g` (already positioned at the scene origin). */
  draw: (g: Graphics) => void;
  /** Optional scene update hook for subtle ambient motion. */
  update?: (time: number, delta: number) => void;
}

export interface Backdrop {
  layers: BackdropLayer[];
  destroy: () => void;
}

/** A tiny deterministic PRNG so art never depends on Phaser/Math.random state. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mix(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return Phaser.Display.Color.GetColor(
    Math.round(ar + (br - ar) * t),
    Math.round(ag + (bg - ag) * t),
    Math.round(ab + (bb - ab) * t)
  );
}

/** Vertical colour wash. Details are confined to the given alpha band. */
function sky(g: Graphics, w: number, h: number, top: number, bottom: number, bands = 24): void {
  for (let i = 0; i < bands; i++) {
    const t = i / (bands - 1);
    g.fillStyle(mix(top, bottom, t), 1);
    g.fillRect(0, (h * i) / bands, w, h / bands + 1);
  }
}

/** Soft haze strips, stronger toward the outer edges than the UI centre. */
function haze(g: Graphics, w: number, h: number, color: number, random: () => number): void {
  for (let i = 0; i < 14; i++) {
    const y = 150 + random() * 360;
    const x = random() * w;
    const width = 180 + random() * 420;
    const alpha = 0.015 + random() * 0.03;
    const edge = 0.45 + (Math.abs(x - w / 2) / (w / 2)) * 0.55;
    g.fillStyle(color, alpha * edge);
    g.fillEllipse(x, y, width, 12 + random() * 22);
  }
}

/** Layered horizon ridges: distant first, near last, centre kept low. */
function ridges(
  g: Graphics, w: number, h: number, baseY: number,
  colors: number[], random: () => number
): void {
  colors.forEach((color, index) => {
    const amplitude = 34 - index * 6;
    const y = baseY + index * 26;
    g.fillStyle(color, 0.9 - index * 0.06);
    g.beginPath();
    g.moveTo(0, h);
    g.lineTo(0, y);
    for (let x = 0; x <= w; x += 40) {
      const centreDamp = 0.35 + (Math.abs(x - w / 2) / (w / 2)) * 0.65;
      g.lineTo(x, y + (random() - 0.5) * amplitude * centreDamp);
    }
    g.lineTo(w, h);
    g.closePath();
    g.fillPath();
  });
}

/** Cypress / mangrove silhouettes: tapered trunks and layered canopies. */
function swampTrees(
  g: Graphics, w: number, h: number, groundY: number,
  trunk: number, canopy: number, random: () => number
): void {
  for (let i = 0; i < 13; i++) {
    const x = 20 + random() * (w - 40);
    const height = 110 + random() * 170;
    const width = 8 + random() * 14;
    const centreDamp = 0.55 + (Math.abs(x - w / 2) / (w / 2)) * 0.45;
    g.fillStyle(trunk, 0.75 * centreDamp);
    g.fillTriangle(x - width, groundY, x + width, groundY, x + (random() - 0.5) * 8, groundY - height);
    // Silhouette edge contrast: a dark ink edge and a sunlit rim on the
    // water-facing side of each trunk lift the canopy off the misty backdrop.
    g.lineStyle(1.8, 0x13251f, 0.7 * centreDamp);
    g.lineBetween(x - width, groundY, x, groundY - height);
    g.lineStyle(1.2, 0xbfe4cf, 0.55 * centreDamp);
    g.lineBetween(x + width * 0.7, groundY, x + 1, groundY - height);
    for (let layer = 0; layer < 3; layer++) {
      const cy = groundY - height + layer * (height * 0.16);
      const spread = width * (2.6 - layer * 0.45);
      g.fillStyle(canopy, (0.4 + layer * 0.12) * centreDamp);
      g.fillEllipse(x, cy, spread * 2, 20 + layer * 6);
      // Crisp canopy crown rim and dark underside edge.
      g.lineStyle(1.6, 0x13251f, 0.6 * centreDamp);
      g.lineBetween(x - spread, cy + 8, x + spread, cy + 8);
      g.lineStyle(1.3, 0xbfe4cf, (0.35 + layer * 0.11) * centreDamp);
      g.lineBetween(x - spread * 0.8, cy - 7, x + spread * 0.8, cy - 7);
    }
    // Knees / roots at the waterline.
    for (let k = -1; k <= 1; k++) {
      g.fillStyle(trunk, 0.5 * centreDamp);
      g.fillTriangle(x + k * width, groundY, x + k * width + 5, groundY, x + k * width + 2, groundY - 14 - random() * 12);
    }
  }
}

/** Layered Mesozoic foliage: fern fronds, cycad crowns and Araucaria tiers. */
function mesozoicFoliage(
  g: Graphics, w: number, groundY: number,
  trunk: number, canopy: number, light: number, random: () => number
): void {
  // Far canopy silhouettes: Araucaria trees with distinct tiered whorls.
  for (let i = 0; i < 7; i++) {
    const x = 30 + random() * (w - 60);
    const height = 130 + random() * 170;
    const depth = 0.3 + (1 - Math.abs(x - w / 2) / (w / 2)) * 0.14;
    g.fillStyle(trunk, depth * 0.8);
    g.fillTriangle(x - 5, groundY, x + 5, groundY, x, groundY - height);
    for (let tier = 0; tier < 5; tier++) {
      const cy = groundY - height + tier * (height * 0.17);
      const spread = 24 + tier * 15 + random() * 12;
      g.fillStyle(canopy, depth + tier * 0.03);
      g.fillTriangle(x, cy - 32, x - spread, cy + 12, x + spread, cy + 12);
      // Warm sunlit rim on the leading bough.
      g.lineStyle(1.4, light, (depth + 0.14) * 0.7);
      g.lineBetween(x - spread, cy + 12, x, cy - 32);
    }
  }
  // Mid-depth cycads: stout trunk with a radial crown of long fronds.
  for (let i = 0; i < 11; i++) {
    const x = 20 + random() * (w - 40);
    const size = 60 + random() * 90;
    const cy = groundY - size * 0.35;
    g.fillStyle(trunk, 0.45);
    g.fillTriangle(x - 7, groundY, x + 7, groundY, x + 2, cy);
    g.fillStyle(canopy, 0.5);
    g.fillEllipse(x, cy, 34, 22);
    for (let f = 0; f < 9; f++) {
      const angle = (f / 9) * Math.PI * 2;
      const fx = x + Math.cos(angle) * size * 0.62;
      const fy = cy + Math.sin(angle) * size * 0.24 - 8;
      g.fillStyle(canopy, 0.48);
      g.fillTriangle(x, cy - 2, fx, fy, x + Math.cos(angle) * size * 0.28, cy + 10);
      g.lineStyle(1.1, light, 0.38);
      g.lineBetween(x, cy - 2, fx, fy);
    }
  }
  // Foreground fern fans along the warm horizon line.
  for (let i = 0; i < 34; i++) {
    const x = random() * w;
    const size = 30 + random() * 80;
    const flip = random() > 0.5;
    g.fillStyle(canopy, 0.32);
    g.fillEllipse(x, groundY - size * 0.12, size * 1.1, size * 0.34);
    fern(g, x, groundY, size, light, flip);
    fern(g, x, groundY, size * 0.72, canopy, !flip);
  }
}

/** Broad fern fronds: a rachis with paired tapering leaflets. */
function fern(g: Graphics, x: number, y: number, size: number, color: number, flip: boolean): void {
  const dir = flip ? -1 : 1;
  g.lineStyle(2, color, 0.75);
  g.lineBetween(x, y, x + dir * size * 0.9, y - size * 0.55);
  for (let i = 1; i <= 7; i++) {
    const t = i / 8;
    const px = x + dir * size * 0.9 * t;
    const py = y - size * 0.55 * t;
    const len = size * 0.34 * (1 - t * 0.6);
    g.lineStyle(1.5, color, 0.55);
    g.lineBetween(px, py, px + dir * len * 0.35, py - len);
    g.lineBetween(px, py, px - dir * len * 0.5, py - len * 0.72);
  }
}

function fernThicket(g: Graphics, w: number, h: number, groundY: number, color: number, random: () => number): void {
  for (let i = 0; i < 26; i++) {
    const x = random() * w;
    const size = 40 + random() * 90;
    const centreDamp = 0.5 + (Math.abs(x - w / 2) / (w / 2)) * 0.5;
    g.fillStyle(color, 0.22 * centreDamp);
    g.fillEllipse(x, groundY - size * 0.2, size * 1.2, size * 0.4);
    fern(g, x, groundY, size, color, random() > 0.5);
  }
}

/** Reflective water strips and short ripples, dark enough for HUD text. */
function water(
  g: Graphics, w: number, h: number, y: number,
  color: number, ripple: number, random: () => number
): void {
  g.fillStyle(color, 0.9);
  g.fillRect(0, y, w, h - y);
  for (let i = 0; i < 40; i++) {
    const ry = y + random() * (h - y);
    const x = random() * w;
    const length = 20 + random() * 130;
    g.lineStyle(1 + random(), ripple, 0.08 + random() * 0.16);
    g.lineBetween(x, ry, x + length, ry);
  }
}

/** Distant sauropod: body, column legs, arched neck and small head. */
function sauropod(g: Graphics, x: number, y: number, scale: number, color: number): void {
  g.fillStyle(color, 0.55);
  g.fillEllipse(x, y, 150 * scale, 62 * scale);
  for (let i = -2; i <= 2; i++) {
    g.fillRect(x + i * 26 * scale - 6 * scale, y, 12 * scale, 72 * scale);
  }
  g.lineStyle(20 * scale, color, 0.55);
  g.beginPath();
  g.moveTo(x + 55 * scale, y - 10 * scale);
  g.lineTo(x + 100 * scale, y - 90 * scale);
  g.lineTo(x + 135 * scale, y - 110 * scale);
  g.strokePath();
  g.fillStyle(color, 0.55);
  g.fillEllipse(x + 142 * scale, y - 112 * scale, 34 * scale, 18 * scale);
  g.lineStyle(14 * scale, color, 0.45);
  g.lineBetween(x - 70 * scale, y - 10 * scale, x - 130 * scale, y + 10 * scale);
}

/** Foreground theropod bust: head, jaw, neck and shoulder, as a silhouette. */
function theropodBust(g: Graphics, x: number, y: number, scale: number, color: number, flip: boolean): void {
  const d = flip ? -1 : 1;
  g.fillStyle(color, 0.85);
  g.fillEllipse(x, y + 62 * scale, 140 * scale, 155 * scale);
  g.beginPath();
  g.moveTo(x, y + 80 * scale);
  g.lineTo(x + d * 16 * scale, y - 40 * scale);
  g.lineTo(x + d * 46 * scale, y - 88 * scale);
  g.lineTo(x + d * 92 * scale, y - 95 * scale);
  g.lineTo(x + d * 120 * scale, y - 68 * scale);
  g.lineTo(x + d * 112 * scale, y - 42 * scale);
  g.lineTo(x + d * 60 * scale, y - 32 * scale);
  g.lineTo(x + d * 48 * scale, y + 70 * scale);
  g.closePath();
  g.fillPath();
  // Jaw line and a single amber eye, kept subtle.
  g.lineStyle(2 * scale, color, 1);
  g.lineBetween(x + d * 66 * scale, y - 30 * scale, x + d * 112 * scale, y - 38 * scale);
  g.fillStyle(0xe8a735, 0.6);
  g.fillCircle(x + d * 90 * scale, y - 78 * scale, 3 * scale);
}

/** Grounded contact shadows: stacked ellipses beneath a combatant's feet. */
export function drawContactShadow(
  g: Graphics, x: number, y: number, size: number, color: number
): void {
  g.fillStyle(0x000000, 0.38);
  g.fillEllipse(x, y, size, size * 0.22);
  g.fillStyle(0x000000, 0.24);
  g.fillEllipse(x, y - 2, size * 0.72, size * 0.15);
  g.lineStyle(2, color, 0.32);
  g.strokeEllipse(x, y, size * 0.9, size * 0.2);
}

export interface BackdropOptions {
  width: number;
  height: number;
  seed: string;
  reducedMotion?: boolean;
}

/**
 * Menu backdrop: misty Cretaceous swamp at dusk, asymmetric dinosaur framing.
 * `spore` Graphics objects are animated only when motion is allowed.
 */
export function createMenuBackdrop(
  scene: Phaser.Scene, options: BackdropOptions
): Backdrop {
  const { width: w, height: h } = options;
  const random = rng(hash(`menu:${options.seed}`));
  const layers: BackdropLayer[] = [];
  const graphics: Graphics[] = [];

  const make = (name: string): Graphics => {
    const g = scene.add.graphics().setName(name).setDepth(0);
    graphics.push(g);
    return g;
  };

  const far = make('menu:sky');
  sky(far, w, h, 0x101d1e, 0x2a4034);
  haze(far, w, h, 0x9ec4ad, random);

  const horizon = make('menu:horizon');
  ridges(horizon, w, h, 300, [0x244038, 0x1d332c, 0x172920], random);
  sauropod(horizon, w * 0.28, 300, 0.62, 0x14231f);

  const mid = make('menu:canopy');
  swampTrees(mid, w, h, 470, 0x15261f, 0x1c3328, random);

  const near = make('menu:water');
  water(near, w, h, 478, 0x12221f, 0x6e9f87, random);

  const frame = make('menu:foreground');
  fernThicket(frame, w, h, 540, 0x2b4b35, random);
  // Backlight halo lifts the silhouette off the canopy without flattening the
  // dusk mood: a narrow warm wash behind the animal, not a bright fill.
  frame.fillStyle(0x5b7d5c, 0.16);
  frame.fillEllipse(w - 130, 420, 300, 420);
  // Silhouette is a readable mid-tone, not near-black on dark canopy.
  theropodBust(frame, w - 86, 520, 1.05, 0x385c45, true);
  // Left framing is lower so the title block keeps its contrast.
  fern(frame, 24, 620, 150, 0x213b2b, false);

  layers.push({ draw: () => {} });

  // Spores: static specks when reduced motion; slow drifting otherwise.
  const spore = make('menu:spores');
  const counts = 26;
  const specs = Array.from({ length: counts }, () => ({
    x: random() * w, y: 120 + random() * 540,
    r: 1 + random() * 2, a: 0.15 + random() * 0.25
  }));
  const drawSpores = (offset: number): void => {
    spore.clear();
    for (const s of specs) {
      spore.fillStyle(0xcfe6c4, s.a);
      spore.fillCircle(s.x, ((s.y - offset) % 600 + 600) % 600 + 100, s.r);
    }
  };
  drawSpores(0);
  if (!options.reducedMotion) {
    layers.push({
      draw: () => {},
      update: (time: number) => drawSpores((time * 0.008) % 600)
    });
  }

  return {
    layers,
    destroy: () => {
      graphics.forEach((g) => g.destroy());
    }
  };
}

export interface CombatPalette {
  skyTop: number;
  skyBottom: number;
  ridge: number[];
  tree: number;
  canopy: number;
  ground: number;
  water: number;
  ripple: number;
  fern: number;
}

/** Deterministic palette selection — the live biome is the only input. */
export function combatPalette(biome: BiomeType): CombatPalette {
  if (biome === BiomeType.VOLCANIC_HIGHLANDS) {
    return {
      skyTop: 0x1a1014, skyBottom: 0x6d2418,
      ridge: [0x3d1c19, 0x2b1515, 0x1d1012],
      tree: 0x2c1a17, canopy: 0x4d5a2c,
      ground: 0x2a1a17, water: 0x3b1c17, ripple: 0xff7a45, fern: 0x5f7334
    };
  }
  return biome === BiomeType.FERN_PRAIRIES
    ? {
        skyTop: 0x4a2f1c, skyBottom: 0xb0703c,
        ridge: [0x5e4026, 0x4a3320, 0x352619],
        tree: 0x45301e, canopy: 0x6b4a28,
        ground: 0x3d2d1e, water: 0x4a3521, ripple: 0x9a7646, fern: 0x8a6a32
      }
    : {
        skyTop: 0x122527, skyBottom: 0x3c6a60,
        ridge: [0x2b514d, 0x21433c, 0x19352f],
        tree: 0x18352c, canopy: 0x275246,
        ground: 0x26352a, water: 0x1c3a34, ripple: 0x65b5a6, fern: 0x3c6b4d
      };
}

/** Biome-aware, layered combat arena. The centre band stays dark. */
export function createCombatBackdrop(
  scene: Phaser.Scene, options: BackdropOptions & { biome: BiomeType }
): Backdrop {
  const { width: w, height: h } = options;
  const palette = combatPalette(options.biome);
  const random = rng(hash(`combat:${options.biome}:${options.seed}`));
  const graphics: Graphics[] = [];
  const layers: BackdropLayer[] = [];
  const make = (name: string): Graphics => {
    const g = scene.add.graphics().setName(name).setDepth(0);
    graphics.push(g);
    return g;
  };

  const skyG = make('arena:sky');
  sky(skyG, w, h, palette.skyTop, palette.skyBottom);
  haze(skyG, w, h,
    options.biome === BiomeType.FERN_PRAIRIES ? 0xe8bd7c
      : options.biome === BiomeType.VOLCANIC_HIGHLANDS ? 0xff7a45
      : 0x9fcdc0,
    random);
  if (options.biome === BiomeType.VOLCANIC_HIGHLANDS) {
    // Glowing caldera rim behind the basalt ridges, low alpha over the UI band.
    for (let i = 0; i < 7; i++) {
      const x = (i + 0.5) * (w / 7) + (random() - 0.5) * 60;
      const edge = 0.4 + (Math.abs(x - w / 2) / (w / 2)) * 0.6;
      skyG.fillStyle(0xff7a45, 0.12 * edge);
      skyG.fillEllipse(x, 250, 240 + random() * 120, 90 + random() * 40);
      skyG.lineStyle(3, 0xffb066, 0.22 * edge);
      skyG.lineBetween(x - 100, 270, x + 100, 270);
    }
  }

  const ridgeG = make('arena:ridges');
  ridges(ridgeG, w, h, 210, palette.ridge, random);

  const midG = make('arena:midground');
  if (options.biome === BiomeType.VOLCANIC_HIGHLANDS) {
    // Black basalt columns and glowing fissures; pioneer ferns and ginkgoes
    // at the edges only, so the centre HUD band stays low contrast.
    for (let i = 0; i < 15; i++) {
      const x = 10 + random() * (w - 20);
      const height = 90 + random() * 170;
      const width = 14 + random() * 22;
      const edge = 0.35 + (Math.abs(x - w / 2) / (w / 2)) * 0.65;
      midG.fillStyle(0x241716, 0.85 * edge);
      midG.fillRect(x - width / 2, 460 - height, width, height);
      midG.lineStyle(2, 0x4d3026, 0.4 * edge);
      midG.lineBetween(x - width / 2, 460 - height, x - width / 2, 460);
      midG.lineStyle(1.5, 0xff7a45, 0.28 * edge);
      midG.lineBetween(x + width / 2 - 2, 460 - height + 10, x + width / 2 - 2, 460);
    }
    for (let i = 0; i < 9; i++) {
      const x = i < 5 ? random() * 180 : w - random() * 180;
      const size = 50 + random() * 80;
      fern(midG, x, 470, size, 0x6f8a3c, random() > 0.5);
      midG.fillStyle(0x4d5a2c, 0.4);
      midG.fillEllipse(x + (random() - 0.5) * 30, 470 - size * 0.5, 26, 36);
    }
  } else if (options.biome === BiomeType.COASTAL_WETLANDS) {
    swampTrees(midG, w, h, 460, palette.tree, palette.canopy, random);
  } else {
    // Lush Mesozoic prairie: layered fern fronds, cycad crowns and Araucaria
    // canopy silhouettes against a warm sunlit horizon (no brown mesa blocks).
    // A warm halo behind the foliage makes the fronds read as backlit, not as
    // flat dark triangles on a brown sky.
    for (let i = 0; i < 9; i++) {
      const x = (i + 0.5) * (w / 9) + (random() - 0.5) * 90;
      midG.fillStyle(0xe8bd7c, 0.12);
      midG.fillEllipse(x, 420, 260, 180);
    }
    mesozoicFoliage(midG, w, 460, 0x35432a, 0x537a3c, 0xbfe08a, random);
  }

  const floorY = Math.round(h / 2) + 60;
  const floorG = make('arena:floor');
  if (options.biome === BiomeType.VOLCANIC_HIGHLANDS) {
    floorG.fillStyle(palette.ground, 1);
    floorG.fillRect(0, floorY, w, h - floorY);
    // Cooling lava seams across the ash plain, alpha-damped at the centre.
    for (let i = 0; i < 12; i++) {
      const x = random() * w;
      const y = floorY + random() * (h - floorY);
      const edge = 0.35 + (Math.abs(x - w / 2) / (w / 2)) * 0.65;
      floorG.lineStyle(2 + random() * 2, 0xff7a45, 0.18 * edge);
      floorG.lineBetween(x, y, x + 30 + random() * 90, y + (random() - 0.5) * 20);
    }
  } else if (options.biome === BiomeType.COASTAL_WETLANDS) {
    water(floorG, w, h, floorY, palette.ground, palette.ripple, random);
    // Shallow reflective pools on the muddy bank.
    for (let i = 0; i < 8; i++) {
      const x = random() * w;
      const y = floorY + 20 + random() * 140;
      const pW = 50 + random() * 120;
      const pH = 8 + random() * 14;
      floorG.fillStyle(palette.water, 0.55);
      floorG.fillEllipse(x, y, pW, pH);
      floorG.lineStyle(1, palette.ripple, 0.2);
      floorG.strokeEllipse(x, y, pW, pH);
      // Sunlit reflection: nested glints and horizontal ripple highlights.
      floorG.lineStyle(1.4, palette.ripple, 0.42);
      floorG.lineBetween(x - pW * 0.3, y - pH * 0.2, x + pW * 0.25, y - pH * 0.2);
      floorG.lineStyle(1, palette.ripple, 0.3);
      floorG.strokeEllipse(x + 6, y + 3, pW * 0.6, pH * 0.55);
    }
    // Long horizontal reflection streaks across the foreground water.
    for (let i = 0; i < 10; i++) {
      const x = random() * w;
      const y = floorY + 30 + random() * 150;
      floorG.lineStyle(1.2 + random(), palette.ripple, 0.16 + random() * 0.18);
      floorG.lineBetween(x, y, x + 40 + random() * 130, y);
    }
  } else {
    floorG.fillStyle(palette.ground, 1);
    floorG.fillRect(0, floorY, w, h - floorY);
    for (let i = 0; i < 70; i++) {
      const x = random() * w;
      const y = floorY + random() * (h - floorY);
      floorG.fillStyle(palette.ripple, 0.08 + random() * 0.12);
      floorG.fillEllipse(x, y, 4 + random() * 18, 2 + random() * 5);
    }
  }

  const detailG = make('arena:detail');
  const fernColor = options.biome === BiomeType.FERN_PRAIRIES ? 0x9ad46a
    : options.biome === BiomeType.VOLCANIC_HIGHLANDS ? 0x7c913f : palette.fern;
  fernThicket(detailG, w, h, floorY + 6, fernColor, random);
  if (options.biome === BiomeType.FERN_PRAIRIES) {
    // A few larger, backlit fern fans at the prairie edges make the layered
    // frond silhouette unmistakable without encroaching on the fighters.
    for (let i = 0; i < 16; i++) {
      const x = i < 8 ? 20 + random() * 190 : w - 20 - random() * 190;
      const size = 70 + random() * 90;
      detailG.fillStyle(0xe8bd7c, 0.1);
      detailG.fillEllipse(x, h - 30, size * 1.3, size * 0.4);
      fern(detailG, x, h - 28, size, 0x9ad46a, random() > 0.5);
      fern(detailG, x, h - 28, size * 0.78, 0x537a3c, random() > 0.5);
    }
  }
  if (options.biome === BiomeType.COASTAL_WETLANDS) {
    // Foreground reeds at the edges, clear of the centre combatants.
    for (let i = 0; i < 22; i++) {
      const x = i < 11 ? random() * 170 : w - random() * 170;
      const hgt = 30 + random() * 90;
      detailG.lineStyle(2, palette.fern, 0.5);
      detailG.lineBetween(x, h - 20, x + (random() - 0.5) * 18, h - 20 - hgt);
    }
  }

  if (!options.reducedMotion) {
    // Faint ambient motes, deliberately sparse.
    const motes = make('arena:motes');
    const specs = Array.from({ length: 18 }, () => ({
      x: random() * w, y: 100 + random() * 460, r: 1 + random(), a: 0.1 + random() * 0.16
    }));
    // Volcanic ember motes drift upward and glow amber rather than pale teal.
    const emberSpecs = options.biome === BiomeType.VOLCANIC_HIGHLANDS
      ? Array.from({ length: 26 }, () => ({
          x: random() * w, y: 100 + random() * 500, r: 1 + random() * 2,
          a: 0.12 + random() * 0.25
        }))
      : [];
    layers.push({
      draw: () => {},
      update: (time: number) => {
        motes.clear();
        for (const s of specs) {
          motes.fillStyle(palette.ripple, s.a);
          motes.fillCircle(s.x, ((s.y - time * 0.004) % 460 + 460) % 460 + 100, s.r);
        }
        for (const s of emberSpecs) {
          motes.fillStyle(0xff9448, s.a);
          motes.fillCircle(s.x, ((s.y - time * 0.012) % 500 + 500) % 500 + 100, s.r);
        }
      }
    });
  }

  return {
    layers,
    destroy: () => graphics.forEach((g) => g.destroy())
  };
}

/** Low-contrast biome map backdrop: marsh channels or fern ridges/trails. */
export function createMapBackdrop(
  scene: Phaser.Scene, options: BackdropOptions & { biome: BiomeType }
): Backdrop {
  const { width: w, height: h } = options;
  const random = rng(hash(`map:${options.biome}:${options.seed}`));
  const graphics: Graphics[] = [];
  const g = scene.add.graphics().setName('map:biomeBackdrop').setDepth(0);
  graphics.push(g);

  // Base wash: barely lighter than the panel background.
  g.fillStyle(
    options.biome === BiomeType.FERN_PRAIRIES ? 0x241d17
      : options.biome === BiomeType.VOLCANIC_HIGHLANDS ? 0x1e1211
      : 0x16231f,
    1
  );
  g.fillRect(0, 0, w, h);

  if (options.biome === BiomeType.VOLCANIC_HIGHLANDS) {
    // Basalt ridges and a low, glowing caldera rim behind the node graph.
    for (let r = 0; r < 7; r++) {
      const y = 130 + r * 84 + (random() - 0.5) * 24;
      g.fillStyle(0x321c19, 0.35);
      g.beginPath();
      g.moveTo(0, y + 80);
      for (let x = 0; x <= 900; x += 60) {
        g.lineTo(x, y + (random() - 0.5) * 34);
      }
      g.lineTo(900, y + 80);
      g.closePath();
      g.fillPath();
      if (r < 3) {
        g.lineStyle(2, 0xff7a45, 0.14);
        g.lineBetween(0, y + 4, 900, y + 4 + (random() - 0.5) * 18);
      }
    }
    for (let i = 0; i < 28; i++) {
      const x = random() * 880;
      const y = 110 + random() * 540;
      const edge = 0.3 + (Math.abs(x - w / 2) / (w / 2)) * 0.7;
      g.fillStyle(0xff7a45, 0.1 * edge);
      g.fillCircle(x, y, 1 + random() * 2);
    }
    for (let i = 0; i < 16; i++) {
      fern(g, random() * 880, 120 + random() * 540, 16 + random() * 30, 0x647b38, random() > 0.5);
    }
  } else if (options.biome === BiomeType.COASTAL_WETLANDS) {
    // Meandering channels and scattered islets behind the node graph.
    for (let c = 0; c < 6; c++) {
      let x = -60 + random() * 200;
      const y0 = 120 + random() * 480;
      g.lineStyle(16 + random() * 22, 0x21453f, 0.3);
      g.beginPath();
      g.moveTo(x, y0);
      for (let step = 0; step < 7; step++) {
        x += 150 + random() * 90;
        g.lineTo(x, y0 + (random() - 0.5) * 130);
      }
      g.strokePath();
    }
    for (let i = 0; i < 34; i++) {
      const x = random() * 880;
      const y = 110 + random() * 520;
      g.fillStyle(0x2b4a38, 0.25);
      g.fillEllipse(x, y, 14 + random() * 46, 7 + random() * 18);
    }
  } else {
    // Low fern ridges joined by faint trails.
    for (let r = 0; r < 7; r++) {
      const y = 140 + r * 82 + (random() - 0.5) * 30;
      g.fillStyle(0x3d2e1d, 0.25);
      g.beginPath();
      g.moveTo(0, y + 80);
      for (let x = 0; x <= 900; x += 60) {
        g.lineTo(x, y + (random() - 0.5) * 30);
      }
      g.lineTo(900, y + 80);
      g.closePath();
      g.fillPath();
      g.lineStyle(2, 0x6b5330, 0.16);
      g.lineBetween(0, y + 30 + random() * 20, 900, y + 30 + random() * 20);
    }
    for (let i = 0; i < 40; i++) {
      fern(g, random() * 880, 120 + random() * 540, 18 + random() * 32, 0x6a542e, random() > 0.5);
    }
  }

  // Keep the far-right sidebar strip flat so its panels retain contrast.
  g.fillStyle(0x141814, 0.55);
  g.fillRect(w - 220, 0, 220, h);

  return { layers: [], destroy: () => graphics.forEach((gd) => gd.destroy()) };
}

/** Advance every animated layer. Safe to call from a scene `update` hook. */
export function updateBackdrop(backdrop: Backdrop, time: number, delta: number): void {
  for (const layer of backdrop.layers) layer.update?.(time, delta);
}
