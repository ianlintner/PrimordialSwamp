import Phaser from 'phaser';
import { GAME_CONFIG } from '../utils/Constants';
import { Sfx } from '../audio/Sfx';

/**
 * One place for the menu-style input contract shared by the title, codex,
 * settings, rest, rewards and game-over screens.
 *
 * Arrow keys / W,S move the focus, Enter / Space activates, Escape / B goes
 * back. Gamepad D-pad mirrors the arrows, A activates and B goes back. The
 * gamepad is polled in the scene's update step so a held direction repeats at
 * a sane rate; keyboard repeats are handled by Phaser's key events.
 *
 * Focus is visual as well as logical: the ring makes the keyboard/gamepad
 * cursor as legible as the highlighted pointer hover state.
 */
export interface MenuNavItem {
  /** Unique id, used only for debugging and tests. */
  id: string;
  /** Centre of the focus ring, in game coordinates. */
  x: number;
  y: number;
  width: number;
  height: number;
  enabled?: () => boolean;
  activate: () => void;
  /** Optional pointer-over/out hooks so focus and mouse state agree. */
  onFocus?: () => void;
  onBlur?: () => void;
}

export interface MenuNavOptions {
  items: MenuNavItem[];
  initialIndex?: number;
  /** Escape / B. When omitted, those inputs do nothing. */
  back?: () => void;
  /** Where to draw the shared key hint. Defaults to the bottom-right corner. */
  hint?: { x: number; y: number; originX?: number; originY?: number };
  /** Set false when the scene supplies its own comparable hint. */
  showHint?: boolean;
  /** Set false for overlay scenes that need input parity without chrome. */
  visual?: boolean;
}

export interface MenuNavigation {
  focusIndex: number;
  /** Id of the currently focused item; useful for tests and diagnostics. */
  readonly focusedId: string | undefined;
  focus(nextIndex: number): void;
  move(delta: number): void;
  activate(): void;
  setItems(items: MenuNavItem[]): void;
  destroy(): void;
  ring: Phaser.GameObjects.Graphics | undefined;
}

const HINT_TEXT = '↑↓/W S MOVE   ENTER/SPACE or A SELECT   ESC/B BACK';
const DEADZONE = 0.5;
const REPEAT_MS = 220;

/**
 * Install keyboard and gamepad navigation on a scene. Call from create() and
 * keep the returned handle if the scene rebuilds its controls (call destroy()
 * first, then install a fresh one with the new item list).
 */
export function enableMenuNavigation(
  scene: Phaser.Scene,
  options: MenuNavOptions
): MenuNavigation {
  let items = options.items;
  let index = Math.max(0, options.initialIndex ?? 0);
  let previousPadButtons: boolean[] = [];
  let padPrimed = false;
  let armedAt = performance.now();
  let repeatAt = 0;
  let destroyed = false;

  // Test stubs in the unit suite provide only `add.text`/`add.rectangle`.
  // Gracefully skip the purely visual chrome when the graphics factory is
  // absent rather than breaking scene logic under those stubs.
  const addGraphics = options.visual === false ? undefined : (scene as unknown as { add?: { graphics?: () => Phaser.GameObjects.Graphics } }).add?.graphics;
  const ring: Phaser.GameObjects.Graphics | undefined = addGraphics
    ? (() => {
        const g = addGraphics.call((scene as unknown as { add: unknown }).add);
        g.setName?.('menuNavFocus');
        g.setDepth?.(100);
        return g;
      })()
    : undefined;
  const ringMethods = ring as unknown as Record<string, unknown> | undefined;
  const canDrawRing = Boolean(
    ringMethods && ['clear', 'lineStyle', 'strokeRoundedRect', 'lineBetween']
      .every((name) => typeof ringMethods[name] === 'function')
  );
  const hintY = options.hint?.y ?? GAME_CONFIG.HEIGHT - 20;
  const hintObject = options.showHint === false || options.visual === false
    ? undefined
    : scene.add.text(
        options.hint?.x ?? GAME_CONFIG.WIDTH - 20,
        hintY,
        HINT_TEXT,
        {
          fontFamily: 'Courier New, monospace',
          fontSize: '16px',
          color: '#e8f2ea',
          backgroundColor: '#14201a',
          padding: { x: 6, y: 3 }
        }
      );
  const hint = hintObject as (Phaser.GameObjects.Text & {
    setDepth?: (d: number) => Phaser.GameObjects.Text;
    setName?: (n: string) => Phaser.GameObjects.Text;
  }) | undefined;
  hint?.setOrigin?.(options.hint?.originX ?? 1, options.hint?.originY ?? 1);
  hint?.setName?.('menuNavHint');
  hint?.setDepth?.(100);

  const draw = (): void => {
    if (!canDrawRing || !ring) return;
    ring.clear();
    const item = items[index];
    if (!item || !enabled(item)) return;
    const w = item.width / 2 + 6;
    const h = item.height / 2 + 6;
    const x = item.x;
    const y = item.y;
    ring.lineStyle(3, 0xffd43b, 0.95);
    ring.strokeRoundedRect(x - w, y - h, w * 2, h * 2, 6);
    // Corner ticks keep the ring readable over both light and dark panels.
    ring.lineStyle(3, 0xffffff, 0.9);
    for (const [cx, cy, sx, sy] of [
      [x - w, y - h, 1, 1],
      [x + w, y - h, -1, 1],
      [x - w, y + h, 1, -1],
      [x + w, y + h, -1, -1]
    ]) {
      ring.lineBetween(cx, cy, cx + sx * 14, cy);
      ring.lineBetween(cx, cy, cx, cy + sy * 10);
    }
  };

  const enabled = (item: MenuNavItem): boolean => item.enabled?.() !== false;

  const api: MenuNavigation = {
    get focusIndex() {
      return index;
    },
    get focusedId() {
      return items[index]?.id;
    },
    set focusIndex(next: number) {
      index = next;
      draw();
    },
    focus(nextIndex: number): void {
      if (destroyed || nextIndex === index) return;
      items[index]?.onBlur?.();
      index = ((nextIndex % items.length) + items.length) % items.length;
      items[index]?.onFocus?.();
      draw();
    },
    move(delta: number): void {
      if (destroyed || !items.length) return;
      for (let step = 1; step <= items.length; step++) {
        const next = ((index + delta * step) % items.length + items.length) % items.length;
        if (enabled(items[next])) {
          api.focus(next);
          return;
        }
      }
    },
    activate(): void {
      if (destroyed) return;
      const item = items[index];
      if (!item || !enabled(item)) return;
      Sfx.getInstance().play('uiClick');
      item.activate();
    },
    setItems(nextItems: MenuNavItem[]): void {
      items = nextItems;
      index = Math.min(index, Math.max(0, items.length - 1));
      draw();
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      keyboard.forEach((handler, eventName) => {
        scene.input?.keyboard?.off?.(eventName, handler);
      });
      scene.events?.off?.('update', onUpdate);
      scene.events?.off?.('pause', onPadReset);
      scene.events?.off?.('resume', onPadReset);
      if (typeof ringMethods?.destroy === 'function') (ringMethods.destroy as () => void)();
      const hintRecord = hint as unknown as { destroy?: () => void } | undefined;
      if (typeof hintRecord?.destroy === 'function') hintRecord.destroy();
    },
    ring
  };

  // A paused overlay (e.g. the first-run guide) still receives global keyboard
  // events from Phaser. Guard every handler so the scene behind the overlay
  // cannot activate a focus item or navigate back while it is paused.
  const onKey = (event: string, fn: () => void): void => {
    const guarded = (): void => {
      if (blocked()) return;
      fn();
    };
    keyboard.set(event, guarded);
    scene.input?.keyboard?.on?.(event, guarded);
  };
  const keyboard = new Map<string, () => void>();
  onKey('keydown-UP', () => api.move(-1));
  onKey('keydown-W', () => api.move(-1));
  onKey('keydown-DOWN', () => api.move(1));
  // S is only a "down" key in menu contexts; combat keeps its own S=ability.
  onKey('keydown-S', () => api.move(1));
  onKey('keydown-ENTER', () => api.activate());
  onKey('keydown-SPACE', () => api.activate());
  onKey('keydown-ESC', () => options.back?.());
  onKey('keydown-BACKSPACE', () => options.back?.());

  const pressed = (pad: Phaser.Input.Gamepad.Gamepad, button: number): boolean =>
    Boolean(pad.buttons[button]?.pressed || pad.buttons[button]?.value > DEADZONE);

  /**
   * True when a modal scene sits above this one in the active stack, or this
   * scene is paused. Both mean input belongs to the overlay, not this menu.
   */
  const blocked = (): boolean => {
    if (scene.scene?.isActive?.() === false) return true;
    const manager = (scene.scene as unknown as { manager?: Phaser.Scenes.SceneManager })?.manager;
    const active = manager?.getScenes(true) as unknown as Phaser.Scene[] | undefined;
    if (!active) return false;
    const index = active.indexOf(scene as unknown as Phaser.Scene);
    return index >= 0 && active.slice(index + 1).some(
      (candidate) => (candidate as Phaser.Scene & { data?: Phaser.Data.DataManager })?.data?.get?.('modal') === true
    );
  };

  const onUpdate = (time: number): void => {
    if (destroyed) return;
    if (blocked()) {
      // Re-prime on resume: a button held while this scene was paused (e.g.
      // the A that dismissed the field guide) must not count as a new press.
      padPrimed = false;
      previousPadButtons = [];
      return;
    }
    const pads = scene.input.gamepad?.getAll() ?? [];
    const pad = pads.find((candidate) => candidate && candidate.connected);
    if (!pad) {
      previousPadButtons = [];
      padPrimed = false;
      return;
    }
    const dpadLeft = pad.leftStick.x < -DEADZONE || pad.buttons[14]?.pressed === true;
    const dpadRight = pad.leftStick.x > DEADZONE || pad.buttons[15]?.pressed === true;
    const dpadUp = pad.leftStick.y < -DEADZONE || pad.buttons[12]?.pressed === true;
    const dpadDown = pad.leftStick.y > DEADZONE || pad.buttons[13]?.pressed === true;
    if (dpadUp || dpadLeft) {
      if (time >= repeatAt) {
        api.move(-1);
        repeatAt = time + REPEAT_MS;
      }
    } else if (dpadDown || dpadRight) {
      if (time >= repeatAt) {
        api.move(1);
        repeatAt = time + REPEAT_MS;
      }
    } else if (!dpadUp && !dpadDown && !dpadLeft && !dpadRight) {
      repeatAt = 0;
    }

    // Standard mapping: 0 = A (confirm), 1 = B (back). Edge-triggered only.
    const a = pressed(pad, 0);
    const b = pressed(pad, 1);
    // Ignore confirm/back for a short window after install or resume. A scene
    // transition (including dismissing an overlay with A) otherwise lets one
    // physical press activate both the overlay and the scene underneath.
    if (performance.now() - armedAt < 180) {
      previousPadButtons = [a, b];
      return;
    }
    // A button already held when this scene appears (e.g. the A that started a
    // run and opened the field guide) must not activate the new scene until it
    // has been released once.
    if (!padPrimed) {
      padPrimed = true;
      previousPadButtons = [a, b];
      return;
    }
    if (a && !previousPadButtons[0]) api.activate();
    if (b && !previousPadButtons[1]) options.back?.();
    previousPadButtons = [a, b];
  };

  scene.events?.on?.('update', onUpdate);
  // An overlay pausing/resuming this scene changes which gamepad presses are
  // "new" here. Re-prime on both transitions so the same A that closed the
  // overlay cannot also activate a control in the scene underneath.
  const onPadReset = (): void => {
    padPrimed = false;
    previousPadButtons = [];
    repeatAt = 0;
    armedAt = performance.now();
  };
  scene.events?.on?.('pause', onPadReset);
  scene.events?.on?.('resume', onPadReset);
  scene.events?.once?.('shutdown', () => {
    api.destroy();
    scene.events?.off?.('pause', onPadReset);
    scene.events?.off?.('resume', onPadReset);
  });
  items[index]?.onFocus?.();
  draw();
  return api;
}
