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
import { enablePhoneTouchTargets } from './input/touchTargets';
import { enablePortraitShell } from './ui/portraitShell';
import { Sfx } from './audio/Sfx';
import { GameStateManager } from './managers/GameStateManager';

const PORTRAIT_DISMISS_KEY = 'ps-portrait-continue-dismissed';

declare global {
  interface Window {
    __psAudio?: ReturnType<Sfx['getProbe']>;
  }
}

/**
 * The rotate prompt is plain DOM so it stays crisp at phone DPR. Its choice is
 * session-scoped (not persisted to localStorage): a new browser session sees
 * the recommendation again, while reloads and scene changes respect it.
 */
function initPhoneShell(): void {
  const overlay = document.getElementById('rotate-overlay');
  if (!overlay) return;

  const readDismissed = (): boolean => {
    try {
      return sessionStorage.getItem(PORTRAIT_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  };

  const dismiss = (): void => {
    overlay.classList.add('dismissed');
    try {
      sessionStorage.setItem(PORTRAIT_DISMISS_KEY, '1');
    } catch {
      // Private browsing: the in-memory dismissal still works this session.
    }
  };

  document.getElementById('ps-continue-portrait')?.addEventListener('click', dismiss);

  const fullscreen = document.getElementById('ps-fullscreen-button') as HTMLButtonElement | null;
  if (fullscreen) {
    if (!document.fullscreenEnabled || !document.documentElement.requestFullscreen) {
      fullscreen.style.display = 'none';
    } else {
      fullscreen.addEventListener('click', () => {
        void document.documentElement.requestFullscreen().catch(() => undefined);
        dismiss();
      });
    }
  }

  if (readDismissed()) overlay.classList.add('dismissed');
}

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  width: 1280,
  height: 720,
  parent: 'game-container',
  backgroundColor: '#1a1a1a',
  scale: {
    mode: Phaser.Scale.FIT,
    // #game-container already centres the canvas with CSS flex so safe-area
    // insets and 100dvh are respected. CENTER_BOTH would add canvas margins on
    // top of that and shift it off-centre (double centring).
    autoCenter: Phaser.Scale.NO_CENTER
  },
  pixelArt: true,
  input: {
    // Menu scenes poll gamepad D-pad/A/B through the shared navigation helper.
    gamepad: true
  },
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
  initPhoneShell();
  const game = new Phaser.Game(config);
  (window as Window & { __psGame?: Phaser.Game }).__psGame = game;
  enablePortraitShell(game);
  window.__psAudio = Sfx.getInstance().getProbe();

  // Autoplay policy: create/resume the context only from a real gesture.
  // Keep listening until the context is actually running: the first gesture
  // may have happened while muted, which leaves the context suspended.
  const unlock = (): void => {
    Sfx.getInstance().unlock();
    if (window.__psAudio?.contextState === 'running' && !window.__psAudio.muted) {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    }
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);

  // One global mute shortcut, registered once for the whole game rather than
  // duplicated in each scene. Phaser scenes do not need to be active for it.
  window.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'm' || event.ctrlKey || event.metaKey || event.altKey) return;
    // Holding M fires repeated keydown events; only the first should toggle.
    if (event.repeat) return;
    const target = event.target as HTMLElement | null;
    // Don't steal M from a focused form field or editable element.
    if (
      target &&
      (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)
    ) {
      return;
    }
    Sfx.getInstance().setMuted(!GameStateManager.getInstance().isMuted());
    event.preventDefault();
  });

  enablePhoneTouchTargets(game);
});
