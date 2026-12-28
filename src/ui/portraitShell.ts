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

/**
 * Compact landscape hides Phaser text objects: at 750x342 the 1280x720 stage
 * scales to ~0.475, so even a 24px title renders at 11px. The HTML deck is
 * the readable source of truth in this mode. Enforcement runs on every game
 * step so text created later (combat log, floating numbers) is covered too.
 *
 * Only a scene the deck actually replaces is suppressed: its deck binding is
 * the visible one, or it is a bound scene paused under a modal whose deck
 * binding the modal now owns (the field guide draws the paused map/combat
 * scene through a translucent backdrop). Scenes without a binding (Codex,
 * Settings, a Rest Scene before it binds) keep their canvas text: hiding it
 * would leave a blank, unplayable screen.
 *
 * A scene may replace more than text: canvas controls whose actions its
 * binding carries (the sound pill, the '?' field-guide button, hit-areas) are
 * hidden through the scene's optional `hideCanvasChrome()` hook, called every
 * frame while suppressed and once on restore. Scenes whose binding does not
 * replicate a control simply leave it visible.
 */
let suppressCanvasText = false;

/**
 * Scene-owned visibility, recorded by intercepting setVisible while compact.
 * The wrapper records the value the scene asked for, always forwards an
 * effective `false` while suppression is active, and is removed on restore.
 */
interface VisibilityGuard {
  original: Phaser.GameObjects.Text['setVisible'];
  owned: boolean;
}
const hiddenText = new WeakMap<Phaser.GameObjects.Text, VisibilityGuard>();

function guardText(text: Phaser.GameObjects.Text): void {
  if (hiddenText.has(text)) return;
  const original = text.setVisible.bind(text);
  const guard: VisibilityGuard = { original, owned: text.visible };
  hiddenText.set(text, guard);
  text.setVisible = ((value: boolean) => {
    guard.owned = value;
    return original(suppressCanvasText ? false : value);
  }) as Phaser.GameObjects.Text['setVisible'];
}

function unguardText(text: Phaser.GameObjects.Text): void {
  const guard = hiddenText.get(text);
  if (!guard) return;
  text.setVisible = guard.original;
  text.setVisible(guard.owned);
  hiddenText.delete(text);
}

/** True when the HTML deck owns this scene's readable copy right now. */
function deckOwnsScene(scene: Phaser.Scene): boolean {
  return (
    providesBinding(scene) &&
    !!activePanel?.isVisible() &&
    activePanel.boundScene === scene.scene.key
  );
}

/**
 * True when this scene's canvas copy must yield to the deck: the deck owns
 * the scene, or the scene is bound and paused under a modal whose deck
 * binding is owned by the modal (the field guide).
 */
function deckReplacesScene(scene: Phaser.Scene): boolean {
  if (!providesBinding(scene) || !scene.scene.isVisible()) return false;
  if (deckOwnsScene(scene)) return true;
  const sys = (scene as Phaser.Scene & { sys?: { isPaused?: () => boolean } }).sys;
  return !!sys?.isPaused?.() && !!activePanel?.boundScene;
}

/** Optional scene hook, see `enablePortraitShell`. */
export interface CompactChromeScene extends Phaser.Scene {
  hideCanvasChrome?(): void;
}

/** Scenes whose chrome hook ran while replaced, so restore only touches them. */
const chromeHiddenScenes = new Set<Phaser.Scene>();

function enforceCanvasTextSuppression(game: Phaser.Game): void {
  if (!suppressCanvasText) return;
  for (const scene of game.scene.scenes) {
    if (!deckReplacesScene(scene)) continue;
    const walk = (objects: Phaser.GameObjects.GameObject[]): void => {
      for (const object of objects) {
        if (object instanceof Phaser.GameObjects.Text) {
          guardText(object);
          const guard = hiddenText.get(object)!;
          // Use the captured original so suppression does not masquerade as a
          // scene-owned setVisible(false) and overwrite the restore state.
          if (object.visible) guard.original(false);
        }
        const children = (object as Phaser.GameObjects.Container).list;
        if (Array.isArray(children)) walk(children);
      }
    };
    walk(scene.children.list);
    if ((scene as CompactChromeScene).hideCanvasChrome) {
      chromeHiddenScenes.add(scene);
      (scene as CompactChromeScene).hideCanvasChrome!();
    }
  }
}

function restoreCanvasText(game: Phaser.Game): void {
  for (const scene of game.scene.scenes) {
    const walk = (objects: Phaser.GameObjects.GameObject[]): void => {
      for (const object of objects) {
        if (object instanceof Phaser.GameObjects.Text) {
          unguardText(object);
        }
        const children = (object as Phaser.GameObjects.Container).list;
        if (Array.isArray(children)) walk(children);
      }
    };
    walk(scene.children.list);
  }
  // The scene's own hideCanvasChrome sees isCompactLandscape() === false now.
  for (const scene of chromeHiddenScenes) {
    (scene as CompactChromeScene).hideCanvasChrome?.();
  }
  chromeHiddenScenes.clear();
}

/**
 * True while compact landscape suppresses canvas copy in favour of the deck.
 * Non-text canvas helpers (the shared sound pill) can consult it directly,
 * e.g. to skip interactive hit-areas while their label is hidden.
 */
export function isCompactLandscape(): boolean {
  return suppressCanvasText;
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
  panel.visibilityChanged = () => {
    document.body.dataset.psCompactDeck = panel.isVisible() && isCompact() ? 'true' : 'false';
    notifyPortraitListeners();
  };

  const media = window.matchMedia('(orientation: portrait) and (max-width: 600px)');
  // Small phones held sideways: the 1280x720 canvas scales to ~0.4, making
  // every Phaser text object unreadable. The same HTML deck is docked beside
  // the canvas and canvas text is suppressed while this mode is active.
  const compactMedia = window.matchMedia(
    '(orientation: landscape) and (max-width: 800px) and (max-height: 360px)'
  );
  /**
   * The side deck needs room to render 16px copy and 44px actions. Below this
   * width the canvas would shrink to a few pixels (e.g. 320x300 -> 20x11), so
   * compact mode is disabled and the original full-stage layout is kept.
   */
  const MIN_COMPACT_CANVAS_WIDTH = 360;
  /**
   * Layout viewport in CSS px. `window.innerWidth` can be the visual-viewport
   * width on mobile, which shrinks while a soft keyboard or URL bar is shown
   * and could flip the mode on and off mid-scene. Use the document element's
   * width instead, which is what the CSS `100vw` calc resolves against.
   */
  const viewportWidth = (): number =>
    document.documentElement?.clientWidth || window.innerWidth;
  const isCompact = (): boolean =>
    compactMedia.matches &&
    !media.matches &&
    viewportWidth() - 300 >= MIN_COMPACT_CANVAS_WIDTH;
  const syncCanvasTextSuppression = (): void => {
    const next = isCompact();
    if (next === suppressCanvasText) return;
    suppressCanvasText = next;
    if (!next) restoreCanvasText(game);
    else enforceCanvasTextSuppression(game);
  };
  game.events.on(Phaser.Core.Events.POST_STEP, () => enforceCanvasTextSuppression(game));

  const syncOrientation = (): void => {
    panel.setPortrait(media.matches);
    panel.setCompactLandscape(isCompact());
    panel.positionBelowCanvas(game.canvas);
    panel.positionBesideCanvas();
    document.body.dataset.psCompactLandscape = isCompact() ? 'true' : 'false';
    document.body.dataset.psCompactDeck = panel.isVisible() && isCompact() ? 'true' : 'false';
    syncCanvasTextSuppression();
  };

  const bindActive = (): void => {
    if (!media.matches && !isCompact()) return;
    const active = game.scene.getScenes(true).find(providesBinding);
    if (active) panel.bind(active.getPortraitBinding());
    panel.positionBelowCanvas(game.canvas);
    panel.positionBesideCanvas();
  };

  game.events.once(Phaser.Core.Events.READY, () => {
    for (const scene of game.scene.scenes) {
      scene.events.on(Phaser.Scenes.Events.CREATE, () => {
        if (!scene.scene.isActive()) return;
        if (providesBinding(scene)) {
          panel.bind(scene.getPortraitBinding());
        } else if (media.matches || isCompact()) {
          // Scenes without a binding (Codex, Settings, Rest) keep their canvas
          // text; never leave a stale deck showing another scene's commands.
          panel.clear();
        }
        syncOrientation();
        // CREATE fires after the scene built its text objects; suppress them
        // now so they never paint at unreadable sizes on the first frame.
        enforceCanvasTextSuppression(game);
      });
      // A paused scene resumes without another CREATE. Rebind the panel to the
      // scene that is actually active so a closed modal cannot leave stale
      // commands behind, and a reopened guide gets a fresh binding.
      scene.events.on(Phaser.Scenes.Events.RESUME, () => {
        if ((!media.matches && !isCompact()) || !scene.scene.isActive()) return;
        if (providesBinding(scene)) panel.bind(scene.getPortraitBinding());
        syncOrientation();
        enforceCanvasTextSuppression(game);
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
    if ((media.matches || isCompact()) && !panel.boundScene) bindActive();
  });

  const onModeChange = (): void => {
    syncOrientation();
    bindActive();
  };
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', onModeChange);
    compactMedia.addEventListener('change', onModeChange);
  } else {
    media.addListener(onModeChange);
    compactMedia.addListener(onModeChange);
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
