import { describe, expect, it } from 'vitest';
import { enableMenuNavigation, type MenuNavItem } from '@/input/menuNavigation';

/**
 * Minimal stand-in for a Phaser scene: enough of the event emitter, keyboard
 * and display list for `enableMenuNavigation` to install and for the tests to
 * drive `focus`/`move`/`activate`/`setItems` directly. The real Phaser module
 * drags in WebGL that jsdom cannot provide, so the helper is exercised
 * through this stub exactly like the scene-facing API.
 */
type Listener = (...args: unknown[]) => void;

class FakeEmitter {
  private handlers = new Map<string, Set<Listener>>();
  private onceHandlers = new Map<string, Set<Listener>>();

  on(event: string, fn: Listener): this {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(fn);
    return this;
  }
  once(event: string, fn: Listener): this {
    if (!this.onceHandlers.has(event)) this.onceHandlers.set(event, new Set());
    this.onceHandlers.get(event)!.add(fn);
    return this;
  }
  off(event: string, fn: Listener): this {
    this.handlers.get(event)?.delete(fn);
    return this;
  }
  emit(event: string, ...args: unknown[]): void {
    for (const fn of [...(this.handlers.get(event) ?? [])]) fn(...args);
    const once = this.onceHandlers.get(event);
    if (once) {
      this.onceHandlers.delete(event);
      for (const fn of once) fn(...args);
    }
  }
  listenerCount(event: string): number {
    return (this.handlers.get(event)?.size ?? 0) + (this.onceHandlers.get(event)?.size ?? 0);
  }
}

interface FakeScene {
  events: FakeEmitter;
  input: { keyboard: FakeEmitter; gamepad: { getAll?: () => unknown[] } };
  children: { list: unknown[]; getByName: (n: string) => unknown };
  scene: { isActive: () => boolean };
  add: {
    graphics: () => { setName: () => unknown; setDepth: () => unknown; clear: () => void; lineStyle: () => void; strokeRoundedRect: () => void; lineBetween: () => void; destroy: () => void };
    text: () => { setName: () => unknown; setOrigin: () => unknown; setDepth: () => unknown; destroy: () => void };
  };
}

function makeScene(): FakeScene {
  const make = (): {
    setName: () => unknown; setDepth: () => unknown; clear: () => void;
    lineStyle: () => void; strokeRoundedRect: () => void; lineBetween: () => void;
    setOrigin: () => unknown; destroy: () => void;
  } => ({
    setName: () => undefined,
    setDepth: () => undefined,
    clear: () => undefined,
    lineStyle: () => undefined,
    strokeRoundedRect: () => undefined,
    lineBetween: () => undefined,
    setOrigin: () => undefined,
    destroy: () => undefined
  });
  return {
    events: new FakeEmitter(),
    input: { keyboard: new FakeEmitter(), gamepad: { getAll: () => [] } },
    children: { list: [], getByName: () => null },
    scene: { isActive: () => true },
    add: { graphics: () => make(), text: () => make() }
  };
}

function install(items: MenuNavItem[], extra: Record<string, unknown> = {}): ReturnType<typeof enableMenuNavigation> {
  return enableMenuNavigation(makeScene() as never, { items, initialIndex: 0, ...extra });
}

describe('menuNavigation resolver', () => {
  it('moves focus to the nearest live sibling forward after activation disables the current item', () => {
    const disabled = new Set<string>();
    const items: MenuNavItem[] = [
      { id: 'card-0', x: 0, y: 0, width: 10, height: 10, enabled: () => !disabled.has('card-0'), activate: () => disabled.add('card-0') },
      { id: 'card-1', x: 0, y: 0, width: 10, height: 10, enabled: () => !disabled.has('card-1'), activate: () => disabled.add('card-1') },
      { id: 'card-2', x: 0, y: 0, width: 10, height: 10, enabled: () => !disabled.has('card-2'), activate: () => disabled.add('card-2') },
      { id: 'continue', x: 0, y: 0, width: 10, height: 10, enabled: () => disabled.size > 0, activate: () => undefined }
    ];
    const nav = install(items);
    // Focus card-1 and pick it: focus must land on card-2 (next live), not
    // jump backwards to card-0 or forward to continue.
    nav.focus(1);
    nav.activate();
    expect(nav.focusedId).toBe('card-2');
    // Picking the last card falls forward to continue.
    nav.activate();
    expect(nav.focusedId).toBe('continue');
  });

  it('accepts a resolver that receives the index focus is coming from', () => {
    const seen: Array<{ from: number; ids: string[] }> = [];
    const disabled = new Set<string>();
    const items: MenuNavItem[] = ['a', 'b', 'c'].map((id) => ({
      id, x: 0, y: 0, width: 10, height: 10,
      enabled: () => !disabled.has(id),
      activate: () => disabled.add(id)
    }));
    const nav = install(items, {
      resolveIndex: (list: MenuNavItem[], from: number) => {
        seen.push({ from, ids: list.map((l) => l.id) });
        // Return a different index so the helper actually calls focus().
        return from === 1 ? 2 : 0;
      }
    });
    // focus item 1 and disable it via activate; resolver receives `from = 1`.
    nav.focus(1);
    nav.activate();
    expect(seen[0]).toEqual({ from: 1, ids: ['a', 'b', 'c'] });
  });

  it('setItems keeps focus on a still-enabled item and moves only when it disappears', () => {
    const items: MenuNavItem[] = ['species-a', 'species-b', 'species-prev', 'species-next'].map((id) => ({
      id, x: 0, y: 0, width: 10, height: 10
    }));
    const nav = install(items);
    nav.focus(1);
    // Re-list with the same ids (species paging): focus stays on species-b.
    nav.setItems([...items]);
    expect(nav.focusedId).toBe('species-b');
    // Re-list without species-b: focus moves to the nearest live sibling.
    nav.setItems(items.filter((item) => item.id !== 'species-b'));
    expect(nav.focusedId).not.toBe('species-b');
  });

  it('setItems never leaves focus on a disabled item without a custom resolver', () => {
    let startLive = true;
    const items: MenuNavItem[] = ['card', 'species-start', 'species-next'].map((id) => ({
      id, x: 0, y: 0, width: 10, height: 10,
      enabled: () => (id === 'species-start' ? startLive : true)
    }));
    const nav = install(items);
    nav.focus(1);
    startLive = false;
    // A page change clears the selection: default resolution must move focus
    // off the now-disabled START, not leave Enter doing nothing.
    nav.setItems([...items]);
    expect(nav.focusedId, 'focus on a live item').not.toBe('species-start');
  });

  it('keeps directional key repeat but ignores repeated confirm/back keydowns', () => {
    const scene = makeScene();
    let activations = 0;
    let backs = 0;
    const items: MenuNavItem[] = ['a', 'b', 'c'].map((id) => ({
      id, x: 0, y: 0, width: 10, height: 10, activate: () => { activations++; }
    }));
    const nav = enableMenuNavigation(scene as never, {
      items, initialIndex: 0, back: () => { backs++; }
    });
    scene.input.keyboard.emit('keydown-RIGHT', { repeat: true });
    expect(nav.focusedId, 'held arrows still repeat').toBe('b');
    scene.input.keyboard.emit('keydown-ENTER', { repeat: false });
    expect(activations).toBe(1);
    scene.input.keyboard.emit('keydown-ENTER', { repeat: true });
    scene.input.keyboard.emit('keydown-SPACE', { repeat: true });
    expect(activations, 'held confirm must not activate twice').toBe(1);
    scene.input.keyboard.emit('keydown-ESC', { repeat: true });
    scene.input.keyboard.emit('keydown-BACKSPACE', { repeat: true });
    expect(backs, 'held back must not fire twice').toBe(0);
    // A fresh, non-repeated keydown still works on every confirm key.
    scene.input.keyboard.emit('keydown-SPACE', { repeat: false });
    expect(activations).toBe(2);
    scene.input.keyboard.emit('keydown-ESC', { repeat: false });
    expect(backs).toBe(1);
    nav.destroy();
  });
});

describe('menuNavigation keys', () => {
  it('moves with Left/Right as well as Up/Down, because cards sit side by side', () => {
    const scene = makeScene();
    const items: MenuNavItem[] = ['a', 'b', 'c'].map((id) => ({
      id, x: 0, y: 0, width: 10, height: 10, activate: () => undefined
    }));
    const nav = enableMenuNavigation(scene as never, { items, initialIndex: 0 });
    scene.input.keyboard.emit('keydown-RIGHT');
    expect(nav.focusedId).toBe('b');
    scene.input.keyboard.emit('keydown-DOWN');
    expect(nav.focusedId).toBe('c');
    scene.input.keyboard.emit('keydown-LEFT');
    expect(nav.focusedId).toBe('b');
    nav.destroy();
    expect(scene.input.keyboard.listenerCount('keydown-RIGHT')).toBe(0);
  });
});
