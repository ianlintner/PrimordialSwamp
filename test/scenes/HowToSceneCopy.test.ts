import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import type { PortraitSceneBinding } from '../../src/ui/portraitPanel';

// HowToScene pulls Phaser in at module load; the real Phaser can't build in jsdom.
// The guide's copy only needs `this.add.text(...).setOrigin().setData()` to
// record what it draws, so the mock captures every `line(...)`/`section(...)`
// canvas text object exactly as the scene would create it.
vi.mock('phaser', () => {
  class Scene {
    constructor(_config?: unknown) {}
  }
  return { default: { Scene } };
});
vi.mock('../../src/audio/Sfx', () => ({
  Sfx: { getInstance: () => ({ play: vi.fn() }) }
}));
vi.mock('../../src/managers/GameStateManager', () => ({
  GameStateManager: { getInstance: () => ({ markHowToSeen: vi.fn() }) }
}));

import { HowToScene } from '../../src/scenes/HowToScene';
import { howToPortraitContent } from '../../src/utils/portraitContent';

interface DrawnText {
  text: string;
  x: number;
  y: number;
  style: Record<string, unknown>;
}

/** Collect the canvas text objects HowToScene.create() draws, in draw order. */
function drawnHowToCanvasTexts(): DrawnText[] {
  const drawn: DrawnText[] = [];
  const scene = new HowToScene();
  const make = (x: number, y: number, text: string, style: Record<string, unknown> = {}): any => {
    const obj = {
      x,
      y,
      text,
      style,
      setOrigin: () => obj,
      setName: () => obj,
      setData: () => obj
    };
    drawn.push({ text, x, y, style });
    return obj;
  };
  const add: any = {
    rectangle: (x: number, y: number, width: number, height: number) => {
      const obj: any = { x, y, width, height, setName: () => obj, setStrokeStyle: () => obj, setInteractive: () => obj };
      return obj;
    },
    text: make
  };
  const inputAny: any = { on: vi.fn() };
  Object.assign(scene as any, {
    time: { now: 1000 },
    add,
    data: { set: vi.fn() },
    input: inputAny,
    scene: { isActive: () => true, resume: vi.fn(), stop: vi.fn() }
  });
  (scene as any).create();
  return drawn;
}

const root = resolve(__dirname, '../..');
const howToSceneSource = readFileSync(resolve(root, 'src/scenes/HowToScene.ts'), 'utf8');

/** `line(y, '...')` and `section(y, '...')` canvas rows, in source order. */
function sourceCanvasRows(): { y: number; text: string }[] {
  const rows: { y: number; text: string }[] = [];
  const pattern = /\b(?:line|section)\((\d+),\s*(['"])((?:\\.|(?!\2).)*)\2\s*(?:,\s*'[^']*')?\)/g;
  for (const match of howToSceneSource.matchAll(pattern)) {
    const text = match[3].replace(/\\'/g, "'").replace(/\\n/g, '\n');
    rows.push({ y: Number(match[1]), text });
  }
  return rows;
}

describe('field guide canvas text (HowToScene)', () => {
  it('draws every canvas copy row as one intact Phaser text object', () => {
    const canvas = drawnHowToCanvasTexts();
    const rows = sourceCanvasRows();
    // The scene draws real text objects; the source scan must see the same rows.
    expect(canvas.length).toBeGreaterThanOrEqual(rows.length);
    expect(rows.length).toBeGreaterThan(10);
    // Every row emitted by line()/section() is the exact string drawn.
    const drawnTexts = canvas.map((d) => d.text);
    for (const row of rows) {
      expect(drawnTexts, `canvas row at y=${row.y} is drawn verbatim`).toContain(row.text);
    }
  });

  it('keeps the FLEE boss rule, the ability cost and the stat lines unwrapped', () => {
    const canvas = drawnHowToCanvasTexts();
    const texts = canvas.map((d) => d.text);
    // Any sentence split across two canvas rows (the pre-fix regression:
    // '… FLEE is not' / 'allowed against a boss. …') fails these.
    expect(texts.some((t) => t.includes('FLEE is not allowed against a boss'))).toBe(true);
    expect(texts.some((t) => t.includes('15–30 stamina and has a 2–3 turn cooldown'))).toBe(true);
    expect(texts.some((t) => t.includes('ATTACK costs 10 stamina'))).toBe(true);
    expect(texts.some((t) => t.includes('Cross 5 depths and defeat the boss at depth 5.'))).toBe(true);
    expect(texts.some((t) => t.includes("Watch the enemy's INTENT: DEFEND blocks HEAVY hits."))).toBe(true);
    // Nothing is dangling at a row boundary.
    for (const text of texts) {
      expect(text.trim(), `row "${text}" must not end mid-sentence`).not.toMatch(/FLEE is not$/);
      expect(text.trim(), `row "${text}" must not start mid-sentence`).not.toMatch(/^allowed against a boss/);
    }
    // Uniform 25px row rhythm inside the COMBAT block (370/395/420/445).
    const combatRows = canvas.filter((d) => d.y >= 370 && d.y <= 445);
    expect(combatRows.map((d) => d.y)).toEqual([370, 395, 420, 445]);
  });

  it('keeps the COMBAT copy on the canvas identical to the portrait field guide', () => {
    const portrait = howToPortraitContent();
    const sections = Object.fromEntries(portrait.map((s) => [s.heading, s.text]));
    const canvasTexts = drawnHowToCanvasTexts().map((d) => d.text);
    // GOAL, MAP, COMBAT and LOSING copy is one continuous string per section,
    // split across 1-4 canvas lines; the joined canvas must reproduce it.
    const joinedCanvas = canvasTexts
      .filter((t) => t.trim().length > 0)
      .join(' ');
    for (const heading of ['GOAL', 'MAP', 'COMBAT', 'LOSING']) {
      const sentence = sections[heading];
      // Sentence-level parity: each portrait sentence appears verbatim somewhere
      // in the joined canvas copy.
      for (const part of sentence.split(/(?<=[.!?])\s+/)) {
        expect(joinedCanvas, `${heading}: "${part}" present on canvas`).toContain(part.trim());
      }
    }
    // The portrait keeps the four section headings the canvas uses.
    expect(portrait.map((s) => s.heading)).toEqual(['GOAL', 'MAP', 'COMBAT', 'LOSING']);
  });

  it('still exposes the portrait binding for the guide', () => {
    const scene = new HowToScene();
    const binding: PortraitSceneBinding = (scene as any).getPortraitBinding();
    expect(binding.scene).toBe('HowToScene');
    expect(binding.title).toBe('HOW TO PLAY');
    expect(binding.content?.map((s) => s.heading)).toEqual(['GOAL', 'MAP', 'COMBAT', 'LOSING']);
  });
});
