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

/**
 * Optional scene hook: canvas objects whose action the HTML deck carries in
 * compact landscape (canvas pills, hit-areas). Returned names are hidden while
 * the deck replaces the scene and restored when it stops; their text is already
 * covered by the text suppression.
 */
interface CanvasChromeScene {
  compactCanvasChrome?(): Array<{ name?: string } | null | undefined>;
}

export type { PortraitSceneBinding } from './portraitPanel';

/**
 * Re-read a live scene's binding after a game-state change. Scenes call this
 * from the same handler that already updates their display, so the portrait
 * panel never owns game state and there is only one action pipeline.
 */
let activePanel: PortraitPanel | null = null;
const portraitListeners = new Set<() => void>();
/** Set by enablePortraitShell; lets a scene's refresh re-run suppression at once. */
let activeGame: Phaser.Game | null = null;

export function refreshPortraitBinding(): void {
  activePanel?.refresh();
  // A scene that just drew new copy (the Rest Site's STUDY FOSSILS offer is
  // the case that matters) calls this from the same handler. Suppression is
  // otherwise enforced on the next POST_STEP, which lets the new tiny text
  // paint for a frame or two before it is hidden. Re-run it now so the deck's
  // copy is the only thing that ever reaches the screen.
  if (activeGame && suppressCanvasText)
    enforceCanvasTextSuppression(activeGame);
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
 * A scene's text is suppressed only one at a time:
 *  - while the deck is bound to the scene and visible (the deck is the copy
 *    the player reads);
 *  - the single frame a bound scene hands right over to the scene it starts
 *    (scene.start, e.g. Map -> Combat), so the outgoing scene cannot flash a
 *    frame of tiny copy before its CREATE runs;
 *  - while a bound scene is paused under another active scene (the field
 *    guide opened from Map/Combat, which the guide draws through a
 *    translucent backdrop);
 * and ONLY when the frontmost scene's copy the player is looking at is
 * supplied by a readable (>= 12 CSS px) binding: every text the deck renders
 * is at least 12px. An unbound scene on top (Codex, Settings, the modal trait
 * offer on a Rest Site, a not-yet-bound Rest Site) keeps its canvas text:
 * hiding it would leave a blank, unplayable screen.
 *
 * Canvas chrome the deck replicates (sound pill, '?' guide button, hit-areas)
 * is hidden through the scene's optional `compactCanvasChrome()` hook, which
 * returns the objects to hide. Scenes whose binding does not replicate a
 * control simply do not return it.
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
 * Whether a deck binding carries every player-visible piece of a screen at
 * >= 12 CSS px. The deck sets `readable: false` when its copy falls back to
 * tiny canvas text (a non-compact binding rendered in the side deck).
 */
function deckIsReadable(scene: Phaser.Scene): boolean {
  if (!providesBinding(scene)) return false;
  try {
    const binding = scene.getPortraitBinding();
    const resolved = typeof binding === "function" ? binding() : binding;
    return resolved.readable !== false;
  } catch {
    return false;
  }
}

/**
 * Bound scenes that just ran scene.start and are handing over to the scene
 * they started. Cleared on the next game step, so the outgoing scene can
 * never stay suppressed while it no longer owns the screen.
 */
const handingOverScenes = new Set<Phaser.Scene>();

/** Scene-owned visibility for canvas chrome the deck replaces. */
interface ChromeGuard {
  original: (value: boolean) => unknown;
  owned: boolean;
}
const hiddenChrome = new WeakMap<object, ChromeGuard>();

interface ChromeObject {
  name?: string;
  visible?: boolean;
  setVisible?: (value: boolean) => unknown;
}

function hideChrome(scene: Phaser.Scene): void {
  const hook = scene as Phaser.Scene & CanvasChromeScene;
  const objects = hook.compactCanvasChrome?.() ?? [];
  for (const raw of objects) {
    const object = raw as ChromeObject | null | undefined;
    if (!object || typeof object.setVisible !== "function") continue;
    if (!hiddenChrome.has(object)) {
      const original = object.setVisible.bind(object);
      hiddenChrome.set(object, { original, owned: object.visible !== false });
      object.setVisible = (value: boolean) => {
        const guard = hiddenChrome.get(object);
        if (guard) guard.owned = value;
        return original(suppressCanvasText ? false : value);
      };
    }
    if (object.visible) hiddenChrome.get(object)!.original(false);
  }
}

function restoreChrome(scene: Phaser.Scene): void {
  const hook = scene as Phaser.Scene & CanvasChromeScene;
  const objects = hook.compactCanvasChrome?.() ?? [];
  for (const raw of objects) {
    const object = raw as ChromeObject | null | undefined;
    if (!object) continue;
    const guard = hiddenChrome.get(object);
    if (!guard) continue;
    object.setVisible = guard.original as ChromeObject["setVisible"];
    guard.original(guard.owned);
    hiddenChrome.delete(object);
  }
}

/**
 * The scene whose copy the player is looking at right now: the frontmost
 * visible scene (render order in Phaser is the scene list order), preferring
 * an active scene over a paused one drawn underneath it. Null before the
 * first scene has started.
 */
function frontScene(game: Phaser.Game): Phaser.Scene | null {
  const list = game.scene.scenes;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].scene.isActive() && list[i].scene.isVisible()) return list[i];
  }
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].scene.isVisible()) return list[i];
  }
  return null;
}

/**
 * True when this scene's canvas copy must yield to the deck: the deck owns
 * the scene; the scene is handing over to the scene it started this frame;
 * or the scene is bound and paused under an active scene (the field guide).
 * Only applies while a scene with readable deck copy is the frontmost scene.
 */
function deckReplacesScene(game: Phaser.Game, scene: Phaser.Scene): boolean {
  if (!providesBinding(scene) || !scene.scene.isVisible()) return false;
  // The deck is the readable copy only while it is the bound, visible deck.
  if (!activePanel?.isVisible()) return false;
  // The scene that handed over to a scene the deck now owns yields until that
  // scene's CREATE has run (scene.start + fade keeps the outgoing scene
  // active for a few frames).
  if (handingOverScenes.has(scene)) {
    if (
      game.scene.scenes.some(
        (other) =>
          other !== scene &&
          other.scene.isActive() &&
          other.scene.isVisible() &&
          deckOwnsScene(other),
      )
    ) {
      return true;
    }
  }
  const front = frontScene(game);
  // Before the first scene starts (or with every scene hidden) nothing is
  // on screen that the deck replaces.
  if (!front) return false;
  if (deckOwnsScene(scene)) return true;
  // A bound scene paused under a modal whose deck copy is readable (the field
  // guide, opened from Map/Combat) still paints through its backdrop; its
  // tiny canvas copy must not show there.
  if (front === scene || !front.scene.isActive() || !deckIsReadable(front))
    return false;
  const sys = (scene as Phaser.Scene & { sys?: { isPaused?: () => boolean } })
    .sys;
  return !!sys?.isPaused?.();
}

/** Optional scene hook, see `enablePortraitShell`. */
export interface CompactChromeScene extends Phaser.Scene {
  hideCanvasChrome?(): void;
}

/** Scenes whose chrome hook ran while replaced, so restore only touches them. */
const chromeHiddenScenes = new Set<Phaser.Scene>();

function enforceCanvasTextSuppression(game: Phaser.Game): void {
  if (!suppressCanvasText) return;
  // Handover lasts a single game step: the started scene's CREATE has run by
  // the time the next step fires.
  handingOverScenes.clear();
  for (const scene of game.scene.scenes) {
    if (!deckReplacesScene(game, scene)) continue;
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
    const chrome = scene as Phaser.Scene & CanvasChromeScene;
    if (chrome.compactCanvasChrome) {
      chromeHiddenScenes.add(scene);
      hideChrome(scene);
    }
  }
  // A scene that stopped being replaced (the game moved on) gets its own
  // chrome back at once; that target may be an unbound screen the player
  // now reads on the canvas.
  for (const scene of [...chromeHiddenScenes]) {
    if (scene.scene.isVisible() && deckReplacesScene(game, scene)) continue;
    restoreChromeScene(scene);
    chromeHiddenScenes.delete(scene);
  }
}

function restoreChromeScene(scene: Phaser.Scene): void {
  (scene as CompactChromeScene).hideCanvasChrome?.();
  restoreChrome(scene);
}

function restoreCanvasText(game: Phaser.Game): void {
  handingOverScenes.clear();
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
  for (const scene of chromeHiddenScenes) restoreChromeScene(scene);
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
  activeGame = game;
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
  game.events.on(Phaser.Core.Events.POST_STEP, () => {
    enforceCanvasTextSuppression(game);
    handingOverScenes.clear();
  });
  // POST_STEP runs before the frame is rendered, but a handler that draws new
  // text during that same step (the Rest Site's STUDY FOSSILS offer, the
  // navigation hint) would still be painted once. Suppress again right before
  // the renderer draws, so no unreadable canvas copy reaches the screen.
  game.events.on(Phaser.Core.Events.PRE_RENDER, () => {
    enforceCanvasTextSuppression(game);
  });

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
      // scene.start hands over to another scene without a visible gap: mark
      // the outgoing bound scene so its canvas copy stays suppressed until
      // the incoming scene's CREATE has run (never for a pause/launch, which
      // the paused-parent rule already covers, and never for a stop).
      const manager = scene.scene as Phaser.Scenes.ScenePlugin & {
        start?: (...args: unknown[]) => unknown;
      };
      const originalStart = manager.start;
      if (typeof originalStart === "function") {
        manager.start = ((key?: string, ...rest: unknown[]) => {
          if (
            suppressCanvasText &&
            providesBinding(scene) &&
            scene.scene.isActive() &&
            (typeof key !== "string" || key !== scene.scene.key) &&
            key !== undefined
          ) {
            handingOverScenes.add(scene);
          }
          return originalStart.call(manager, key, ...rest);
        }) as typeof manager.start;
      }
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
