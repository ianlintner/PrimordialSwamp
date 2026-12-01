import Phaser from 'phaser';
import { BootScene } from './scenes/BootScene';
import { MenuScene } from './scenes/MenuScene';
import { CharacterSelectScene } from './scenes/CharacterSelectScene';
import { MapScene } from './scenes/MapScene';
import { CombatScene } from './scenes/CombatScene';
import { CodexScene } from './scenes/CodexScene';
import { RewardsScene } from './scenes/RewardsScene';
import { GameOverScene } from './scenes/GameOverScene';
import { VictoryScene } from './scenes/VictoryScene';
import { SettingsScene } from './scenes/SettingsScene';
import { HowToScene } from './scenes/HowToScene';
import { RestScene } from './scenes/RestScene';

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  width: 1280,
  height: 720,
  parent: 'game-container',
  backgroundColor: '#1a1a1a',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH
  },
  pixelArt: true,
  physics: {
    default: 'arcade',
    arcade: {
      gravity: { x: 0, y: 0 },
      debug: false
    }
  },
  scene: [
    BootScene,
    MenuScene,
    CharacterSelectScene,
    MapScene,
    CombatScene,
    CodexScene,
    RewardsScene,
    GameOverScene,
    VictoryScene,
    SettingsScene,
    HowToScene,
    RestScene
  ]
};

window.addEventListener('load', () => {
  const game = new Phaser.Game(config);
  (window as Window & { __psGame?: Phaser.Game }).__psGame = game;
});
