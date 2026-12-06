import Phaser from 'phaser';
import { GameStateManager } from '../managers/GameStateManager';
import { Sfx } from '../audio/Sfx';

/**
 * Shared HUD mute control for MenuScene and MapScene. The glyph is drawn with
 * plain text (no image assets and no emoji art): a speaker cone plus either
 * sound waves or a cross, followed by the word MUTE/UNMUTE. The interactive
 * object itself is named `muteButton` so e2e can press a real canvas
 * coordinate, and its hit area is deliberately larger than the glyph so the
 * phone touch-target policy has a solid base to expand from.
 */
export function createMuteButton(scene: Phaser.Scene, x: number, y: number): Phaser.GameObjects.Text {
  const glyph = (muted: boolean): string => (muted ? '◀✕  MUTED' : '◀))  SOUND');
  const button = scene.add
    .text(x, y, glyph(GameStateManager.getInstance().isMuted()), {
      fontSize: '18px',
      color: '#4a9d5f',
      fontFamily: 'Courier New, monospace',
      fontStyle: 'bold',
      backgroundColor: '#1a1a1a',
      padding: { x: 12, y: 10 }
    })
    .setOrigin(0.5)
    .setName('muteButton')
    .setInteractive({ useHandCursor: true });
  button.setStroke('#4a9d5f', 1);

  const refresh = (): void => {
    const muted = GameStateManager.getInstance().isMuted();
    button.setText(glyph(muted));
    button.setColor(muted ? '#c98a8a' : '#4a9d5f');
    button.setStroke(muted ? '#8a4a4a' : '#4a9d5f', 1);
  };
  refresh();

  button.on('pointerover', () => button.setColor('#ffffff'));
  button.on('pointerout', refresh);
  button.on('pointerdown', () => {
    Sfx.getInstance().setMuted(!GameStateManager.getInstance().isMuted());
    refresh();
    Sfx.getInstance().play('uiClick');
  });

  // The M key and Settings toggle can change mute while this scene is live,
  // so keep the glyph in sync without a second write path to the setting.
  scene.events.on(Phaser.Scenes.Events.UPDATE, refresh);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    scene.events.off(Phaser.Scenes.Events.UPDATE, refresh);
  });

  return button;
}
