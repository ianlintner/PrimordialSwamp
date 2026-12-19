import Phaser from 'phaser';
import {
  PortraitPanel,
  type PortraitBindingProvider,
  type PortraitSceneBinding
} from './portraitPanel';

interface BindingProvider {
  getPortraitBinding(): PortraitSceneBinding | PortraitBindingProvider;
}

function providesBinding(scene: Phaser.Scene): scene is Phaser.Scene & BindingProvider {
  return typeof (scene as Partial<BindingProvider>).getPortraitBinding === 'function';
}

export type { PortraitSceneBinding } from './portraitPanel';

/**
 * Re-read a live scene's binding after a game-state change. Scenes call this
 * from the same handler that already updates their display, so the portrait
 * panel never owns game state and there is only one action pipeline.
 */
let activePanel: PortraitPanel | null = null;
const portraitListeners = new Set<() => void>();

export function refreshPortraitBinding(): void {
  activePanel?.refresh();
}

/**
 * PS-AUDIT-5: read-only portrait-companion state hook. CombatScene uses it to
 * hide its tiny desktop HUD while the panel is the authoritative touch deck,
 * and restores the HUD immediately when the panel closes or rotation changes.
 * With a scene key, only that scene's own bound panel counts as active.
 */
export function isPortraitCompanionActive(sceneKey?: string): boolean {
  if (!activePanel?.isVisible()) return false;
  return sceneKey ? activePanel.boundScene === sceneKey : true;
}

/** Subscribe to portrait-panel visibility/rebind changes; returns unsubscribe. */
export function onPortraitCompanionChange(listener: () => void): () => void {
  portraitListeners.add(listener);
  return () => portraitListeners.delete(listener);
}

function notifyPortraitListeners(): void {
  for (const listener of portraitListeners) listener();
}

/**
 * Connect the active scene's commands to the portrait panel. Only scenes that
 * explicitly expose `getPortraitBinding()` participate; every other scene
 * simply leaves the panel unbound. Scene shutdown and orientation changes
 * clear the binding, so an old command can never outlive its scene.
 */
export function enablePortraitShell(game: Phaser.Game): PortraitPanel | null {
  const host = document.getElementById('portrait-panel');
  if (!host) return null;
  const panel = new PortraitPanel(host);
  activePanel = panel;
  panel.visibilityChanged = notifyPortraitListeners;

  const media = window.matchMedia('(orientation: portrait) and (max-width: 600px)');
  const syncOrientation = (): void => {
    panel.setPortrait(media.matches);
    panel.positionBelowCanvas(game.canvas);
  };

  const bindActive = (): void => {
    if (!media.matches) return;
    const active = game.scene.getScenes(true).find(providesBinding);
    if (active) panel.bind(active.getPortraitBinding());
    panel.positionBelowCanvas(game.canvas);
  };

  game.events.once(Phaser.Core.Events.READY, () => {
    for (const scene of game.scene.scenes) {
      scene.events.on(Phaser.Scenes.Events.CREATE, () => {
        if (!scene.scene.isActive()) return;
        if (providesBinding(scene)) panel.bind(scene.getPortraitBinding());
        syncOrientation();
      });
      // A paused scene resumes without another CREATE. Rebind the panel to the
      // scene that is actually active so a closed modal cannot leave stale
      // commands behind, and a reopened guide gets a fresh binding.
      scene.events.on(Phaser.Scenes.Events.RESUME, () => {
        if (!media.matches || !scene.scene.isActive()) return;
        if (providesBinding(scene)) panel.bind(scene.getPortraitBinding());
        syncOrientation();
      });
      scene.events.on(Phaser.Scenes.Events.SHUTDOWN, () => {
        if (panel.boundScene === scene.scene.key) {
          panel.clear();
          bindActive();
        }
      });
    }
    syncOrientation();
    bindActive();
  });

  game.scale.on(Phaser.Scale.Events.RESIZE, () => {
    syncOrientation();
    if (media.matches && !panel.boundScene) bindActive();
  });

  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', syncOrientation);
  } else {
    media.addListener(syncOrientation);
  }
  window.addEventListener('resize', syncOrientation);
  window.addEventListener('orientationchange', syncOrientation);

  // Read-only probe for regression tests: no game state is exposed, only the
  // scene key whose commands the panel currently holds, and whether a touch
  // that began on a disabled action is currently blocked until its click.
  const probe = {
    get boundScene(): string | null { return panel.boundScene; },
    get blockedActions(): string[] { return panel.blockedGestureActions(); },
    get blockedGestureHistory(): Array<{ seq: number; action: string }> {
      return panel.blockedGestureHistoryActions();
    }
  };
  (window as Window & { __psPortraitPanel?: typeof probe }).__psPortraitPanel = probe;

  return panel;
}
