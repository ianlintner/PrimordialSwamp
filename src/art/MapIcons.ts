/**
 * Procedural map-node icons (epic PS-LOOK, ticket 2).
 *
 * One Graphics object per icon, drawn from vector primitives only: no image
 * assets, no emoji glyphs. The same drawing routine serves the node markers
 * and the map legend so the two can never drift apart.
 */
import Phaser from 'phaser';
import { NodeType } from '../types/Encounter.types';

type Point = { x: number; y: number };

const BONE = 0xf0e4c8;
const INK = 0x1a1a1a;
const EMBER = 0xffa53b;
const GOLD = 0xffd45a;

function polygon(graphics: Phaser.GameObjects.Graphics, color: number, points: Point[]): void {
  graphics.fillStyle(color, 1);
  graphics.fillPoints(points, true);
}

function combat(graphics: Phaser.GameObjects.Graphics, accent: number): void {
  // Two tapered claw slashes and a fang between them.
  polygon(graphics, accent, [
    { x: -11, y: -8 }, { x: -4, y: -11 }, { x: 4, y: 5 }, { x: 0, y: 9 }
  ]);
  polygon(graphics, accent, [
    { x: -3, y: -11 }, { x: 4, y: -8 }, { x: 11, y: 5 }, { x: 7, y: 9 }
  ]);
  polygon(graphics, BONE, [
    { x: -4, y: 6 }, { x: 4, y: 6 }, { x: 0, y: 12 }
  ]);
}

function resource(graphics: Phaser.GameObjects.Graphics, accent: number): void {
  // Fossil bone: round knuckles on a short shaft.
  graphics.fillStyle(BONE, 1);
  graphics.fillRoundedRect(-9, -3, 18, 6, 2);
  graphics.fillCircle(-9, -4, 4);
  graphics.fillCircle(-9, 4, 4);
  graphics.fillCircle(9, -4, 4);
  graphics.fillCircle(9, 4, 4);
  graphics.lineStyle(1.5, accent, 1);
  graphics.lineBetween(-5, -2, 5, -2);
}

function event(graphics: Phaser.GameObjects.Graphics, accent: number): void {
  // Rolled scroll with a small question-mark flourish.
  graphics.fillStyle(BONE, 1);
  graphics.fillRoundedRect(-8, -10, 16, 20, 2);
  graphics.fillStyle(accent, 1);
  graphics.fillRoundedRect(-10, -11, 5, 22, 2);
  graphics.fillRoundedRect(5, -11, 5, 22, 2);
  graphics.lineStyle(2, INK, 1);
  graphics.beginPath();
  graphics.moveTo(-3, -5);
  graphics.lineTo(-1, -8);
  graphics.lineTo(2, -6);
  graphics.lineTo(1, -2);
  graphics.lineTo(0, 0);
  graphics.strokePath();
  graphics.fillStyle(INK, 1);
  graphics.fillCircle(0, 4, 1.5);
}

function elite(graphics: Phaser.GameObjects.Graphics, accent: number): void {
  // Horned skull: horns, cranium, jaw and two dark sockets.
  polygon(graphics, accent, [
    { x: -4, y: -8 }, { x: -12, y: -13 }, { x: -9, y: -2 }
  ]);
  polygon(graphics, accent, [
    { x: 4, y: -8 }, { x: 12, y: -13 }, { x: 9, y: -2 }
  ]);
  graphics.fillStyle(BONE, 1);
  graphics.fillCircle(0, -2, 8);
  graphics.fillRect(-5, 2, 10, 6);
  graphics.fillStyle(INK, 1);
  graphics.fillCircle(-3, -3, 2.5);
  graphics.fillCircle(3, -3, 2.5);
  graphics.fillRect(-1, 2, 2, 5);
  graphics.lineStyle(1, INK, 1);
  graphics.lineBetween(-5, 8, 5, 8);
}

function rest(graphics: Phaser.GameObjects.Graphics, accent: number): void {
  // Campfire: crossed logs under a two-tone flame.
  polygon(graphics, accent, [
    { x: -12, y: 3 }, { x: 11, y: 8 }, { x: 12, y: 4 }, { x: -11, y: -1 }
  ]);
  polygon(graphics, 0x7a5a3a, [
    { x: 12, y: 3 }, { x: -11, y: 8 }, { x: -12, y: 4 }, { x: 11, y: -1 }
  ]);
  polygon(graphics, EMBER, [
    { x: -6, y: 5 }, { x: 6, y: 5 }, { x: 2, y: -5 }, { x: 0, y: -11 }, { x: -3, y: -4 }
  ]);
  polygon(graphics, GOLD, [
    { x: -3, y: 5 }, { x: 3, y: 5 }, { x: 0, y: -3 }
  ]);
}

function boss(graphics: Phaser.GameObjects.Graphics, accent: number): void {
  // Five-point crown on a band, with three gem highlights.
  polygon(graphics, accent, [
    { x: -12, y: 4 }, { x: -10, y: -9 }, { x: -4, y: -2 },
    { x: 0, y: -11 }, { x: 4, y: -2 }, { x: 10, y: -9 }, { x: 12, y: 4 }
  ]);
  graphics.fillStyle(accent, 1);
  graphics.fillRect(-12, 4, 24, 5);
  graphics.fillStyle(GOLD, 1);
  graphics.fillCircle(-7, 1, 2);
  graphics.fillCircle(0, 0, 2.5);
  graphics.fillCircle(7, 1, 2);
  graphics.lineStyle(1, INK, 1);
  graphics.strokeRect(-12, 4, 24, 5);
}

/** Redraw `graphics` as a crisp vector icon for `type`, centred on its origin. */
export function drawMapNodeIcon(
  graphics: Phaser.GameObjects.Graphics,
  type: NodeType,
  accent: number,
  scale = 1
): Phaser.GameObjects.Graphics {
  graphics.clear();
  graphics.setScale(scale);
  switch (type) {
    case NodeType.COMBAT:
      combat(graphics, accent);
      break;
    case NodeType.RESOURCE:
      resource(graphics, accent);
      break;
    case NodeType.EVENT:
      event(graphics, accent);
      break;
    case NodeType.ELITE:
      elite(graphics, accent);
      break;
    case NodeType.REST:
      rest(graphics, accent);
      break;
    case NodeType.BOSS:
      boss(graphics, accent);
      break;
    default:
      event(graphics, accent);
  }
  return graphics;
}
