import type Phaser from 'phaser';
import { GameStateManager } from '../managers/GameStateManager';
import { Sfx } from '../audio/Sfx';

/**
 * Scene event names emitted by Phaser's Scene Systems. These are the exact
 * string values behind `Phaser.Scenes.Events.UPDATE` / `...SHUTDOWN` (see
 * phaser/src/scene/events/UPDATE_EVENT.js and SHUTDOWN_EVENT.js). We use the
 * literals instead of the enum so the module keeps no runtime `phaser` import:
 * that lets the caching logic be unit-tested without dragging in Phaser's
 * WebGL renderer (and its browser-only inspector shim) under jsdom.
 */
const SCENE_UPDATE = 'update';
const SCENE_SHUTDOWN = 'shutdown';

const COLOR_UNMUTED = '#4a9d5f';
const COLOR_MUTED = '#c98a8a';
const STROKE_UNMUTED = '#4a9d5f';
const STROKE_MUTED = '#8a4a4a';
const COLOR_HOVER = '#ffffff';
const BG_UNMUTED = '#14261f';
const BG_MUTED = '#2a1414';
const BG_HOVER = '#35574a';

/** Explicit, readable state text — no bare glyph-only affordance. */
const glyph = (muted: boolean): string =>
  muted ? '◀✕ SOUND: OFF (MUTED)' : '◀)) SOUND: ON';

/**
 * Shared HUD mute control for MenuScene and MapScene. The glyph is drawn with
 * plain text (no image assets and no emoji art): a speaker cone plus either
 * sound waves or a cross, followed by the word MUTE/UNMUTE. The interactive
 * object itself is named `muteButton` so e2e can press a real canvas
 * coordinate, and its hit area is deliberately larger than the glyph so the
 * phone touch-target policy has a solid base to expand from.
 */
export function createMuteButton(
  scene: Phaser.Scene,
  x: number,
  y: number
): Phaser.GameObjects.Text {
  const button = scene.add
    .text(x, y, glyph(GameStateManager.getInstance().isMuted()), {
      fontSize: '18px',
      color: COLOR_UNMUTED,
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
      backgroundColor: BG_UNMUTED,
      // A padded, high-contrast pill: the border is a 2px stroke applied below.
      padding: { x: 12, y: 10 }
    })
    .setOrigin(0.5)
    .setName('muteButton')
    .setInteractive({ useHandCursor: true });
  button.setStroke(COLOR_UNMUTED, 2);

  const ensureHitArea = (): void => {
    // Text.updateText() resets hitArea width/height to the rendered glyph box,
    // so the >=44 CSS px touch target must be re-applied after every repaint.
    const area = button.input?.hitArea as Phaser.Geom.Rectangle | undefined;
    if (!area || typeof area.setSize !== 'function') return;
    const half = 44;
    area.setSize(half * 2, half * 2);
    area.x = button.displayOriginX - half;
    area.y = button.displayOriginY - half;
  };
  ensureHitArea();

  // The effective rendered state: the mute value plus whether the pointer is
  // hovering. `refresh` only re-rasterizes the text when this changes, so the
  // per-frame UPDATE no longer redraws (and re-uploads) the canvas every frame
  // and no longer wipes the hover highlight.
  let rendered: 'unmuted' | 'muted' | 'unmuted-hover' | 'muted-hover' | undefined;
  let muted = GameStateManager.getInstance().isMuted();
  let hovered = false;

  const effectiveState = (): 'unmuted' | 'muted' | 'unmuted-hover' | 'muted-hover' =>
    hovered ? (muted ? 'muted-hover' : 'unmuted-hover') : muted ? 'muted' : 'unmuted';

  const apply = (state: 'unmuted' | 'muted' | 'unmuted-hover' | 'muted-hover'): void => {
    if (state === rendered) return;
    rendered = state;

    const isMuted = state === 'muted' || state === 'muted-hover';
    const isHover = state === 'unmuted-hover' || state === 'muted-hover';
    button.setText(glyph(isMuted));
    button.setColor(isHover ? COLOR_HOVER : isMuted ? COLOR_MUTED : COLOR_UNMUTED);
    button.setStroke(isMuted ? STROKE_MUTED : STROKE_UNMUTED, 2);
    const background = isHover ? BG_HOVER : isMuted ? BG_MUTED : BG_UNMUTED;
    // The unit harness stubs the text with only the style setters it needs.
    button.setBackgroundColor?.(background);
    ensureHitArea();
  };

  const refresh = (): void => {
    const nextMuted = GameStateManager.getInstance().isMuted();
    if (nextMuted !== muted) {
      // The M key / Settings toggle changed the persisted value behind us.
      muted = nextMuted;
      // Drop the cached render so the next apply() actually repaints. This
      // also forces a repaint on the next pointer interaction if one is in
      // flight, rather than silently leaving a stale colour.
      rendered = undefined;
    }
    apply(effectiveState());
  };
  apply(effectiveState());

  button.on('pointerover', () => {
    hovered = true;
    apply(effectiveState());
  });
  button.on('pointerout', () => {
    hovered = false;
    apply(effectiveState());
  });
  button.on('pointerdown', () => {
    Sfx.getInstance().setMuted(!GameStateManager.getInstance().isMuted());
    refresh();
    Sfx.getInstance().play('uiClick');
  });

  // The M key and Settings toggle can change mute while this scene is live,
  // so keep the glyph in sync without a second write path to the setting.
  scene.events.on(SCENE_UPDATE, refresh);
  scene.events.once(SCENE_SHUTDOWN, () => {
    scene.events.off(SCENE_UPDATE, refresh);
  });

  return button;
}
