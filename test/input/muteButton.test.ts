import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GameStateManager } from '@/managers/GameStateManager';
import { createMuteButton } from '@/input/muteButton';

/**
 * A minimal stand-in for the Phaser objects `createMuteButton` touches. It
 * records every setText/setColor/setStroke call so the per-frame caching
 * behaviour can be asserted directly, without loading the real Phaser module
 * (which drags in WebGL and a browser-only inspector shim that jsdom cannot
 * provide). The event wiring uses a tiny emitter with the exact event names
 * Phaser's Scene emits (`update` / `shutdown`).
 */
interface FakeButton {
  setText: ReturnType<typeof vi.fn>;
  setColor: ReturnType<typeof vi.fn>;
  setStroke: ReturnType<typeof vi.fn>;
  setOrigin: ReturnType<typeof vi.fn>;
  setName: ReturnType<typeof vi.fn>;
  setInteractive: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  readonly text: string;
  readonly color: string;
  readonly strokeColor: string;
}

type Listener = (...args: unknown[]) => void;

class FakeEventEmitter {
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

interface MuteButtonHarness {
  button: FakeButton;
  events: FakeEventEmitter;
  pointerHandlers: Map<string, Listener>;
  scene: unknown;
}

function makeHarness(): MuteButtonHarness {
  const record = { text: '', color: '', strokeColor: '' };

  const button: FakeButton = {
    setText: vi.fn((t: string) => {
      record.text = t;
    }),
    setColor: vi.fn((c: string) => {
      record.color = c;
    }),
    setStroke: vi.fn((c: string) => {
      record.strokeColor = c;
    }),
    setOrigin: vi.fn(function (this: FakeButton) {
      return this;
    }),
    setName: vi.fn(function (this: FakeButton) {
      return this;
    }),
    setInteractive: vi.fn(function (this: FakeButton) {
      return this;
    }),
    on: vi.fn()
  };

  Object.defineProperty(button, 'text', { get: () => record.text });
  Object.defineProperty(button, 'color', { get: () => record.color });
  Object.defineProperty(button, 'strokeColor', { get: () => record.strokeColor });

  const events = new FakeEventEmitter();
  const pointerHandlers = new Map<string, Listener>();
  // Route button.on(event, fn) into pointerHandlers so tests can fire
  // pointerover/pointerout/pointerdown exactly as the input manager would.
  (button.on as ReturnType<typeof vi.fn>).mockImplementation((event: string, fn: Listener) => {
    pointerHandlers.set(event, fn);
  });

  const scene = {
    add: { text: vi.fn(() => button) },
    events
  };

  return { button, events, pointerHandlers, scene };
}

describe('createMuteButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const store = localStorage as unknown as {
      getItem: ReturnType<typeof vi.fn>;
      setItem: ReturnType<typeof vi.fn>;
    };
    store.getItem.mockReturnValue(null);
    store.setItem.mockImplementation(() => undefined);
    (GameStateManager as any).instance = undefined;
  });

  it('labels the explicit ON/OFF state and keeps a high-contrast pill', () => {
    const { button, events, scene } = makeHarness();
    createMuteButton(scene as never, 100, 40);
    expect(button.text).toContain('SOUND: ON');

    GameStateManager.getInstance().setMuted(true);
    events.emit('update', 0, 16);
    expect(button.text).toContain('SOUND: OFF');
    expect(button.text).toContain('MUTED');
  });

  it('does not redraw text or style when repeated UPDATE sees an unchanged mute value', () => {
    const { button, events, scene } = makeHarness();
    createMuteButton(scene as never, 100, 40);

    // Initial render happens on construction (createMuteButton calls refresh once).
    const setTextCount = (button.setText as ReturnType<typeof vi.fn>).mock.calls.length;
    const setColorCount = (button.setColor as ReturnType<typeof vi.fn>).mock.calls.length;
    const setStrokeCount = (button.setStroke as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(setTextCount).toBeGreaterThan(0);
    expect(setColorCount).toBeGreaterThan(0);

    // 10 identical UPDATE frames must not touch the canvas again.
    for (let i = 0; i < 10; i++) events.emit('update', 0, 16);

    expect((button.setText as ReturnType<typeof vi.fn>).mock.calls.length).toBe(setTextCount);
    expect((button.setColor as ReturnType<typeof vi.fn>).mock.calls.length).toBe(setColorCount);
    expect((button.setStroke as ReturnType<typeof vi.fn>).mock.calls.length).toBe(setStrokeCount);
  });

  it('redraws once when an external M key / Settings change flips mute', () => {
    const { button, events, scene } = makeHarness();
    createMuteButton(scene as never, 100, 40);

    // External actor (M key listener / Settings toggle) flips persisted mute.
    GameStateManager.getInstance().setMuted(true);
    events.emit('update', 0, 16);

    // A redraw happened after the flip, and the glyph now shows MUTED.
    expect(button.text).toContain('MUTED');
    const lastSetText = (button.setText as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0];
    expect(lastSetText).toContain('MUTED');

    // Next unchanged frames stay still.
    const setTextCount = (button.setText as ReturnType<typeof vi.fn>).mock.calls.length;
    events.emit('update', 0, 16);
    events.emit('update', 0, 16);
    expect((button.setText as ReturnType<typeof vi.fn>).mock.calls.length).toBe(setTextCount);
  });

  it('keeps the white hover colour across UPDATE frames until pointerout', () => {
    const { button, events, pointerHandlers, scene } = makeHarness();
    createMuteButton(scene as never, 100, 40);

    pointerHandlers.get('pointerover')!();
    expect(button.color).toBe('#ffffff');

    // UPDATE frames while hovered must not undo the white highlight.
    const colorCountAfterOver = (button.setColor as ReturnType<typeof vi.fn>).mock.calls.length;
    for (let i = 0; i < 5; i++) events.emit('update', 0, 16);
    expect(button.color).toBe('#ffffff');
    expect((button.setColor as ReturnType<typeof vi.fn>).mock.calls.length).toBe(colorCountAfterOver);
  });

  it('returns the correct current colour on pointerout, not a stale value', () => {
    const { button, events, pointerHandlers, scene } = makeHarness();
    createMuteButton(scene as never, 100, 40);

    // Mute externally (M key / Settings) and let the next UPDATE frame sync it.
    GameStateManager.getInstance().setMuted(true);
    events.emit('update', 0, 16);

    // Hover while muted, then leave: colour must reflect the muted state.
    pointerHandlers.get('pointerover')!();
    expect(button.color).toBe('#ffffff');
    pointerHandlers.get('pointerout')!();

    expect(button.text).toContain('MUTED');
    expect(button.color).toBe('#c98a8a');
    expect(button.strokeColor).toBe('#8a4a4a');
  });

  it('unregisters the UPDATE listener after shutdown', () => {
    const { button, events, scene } = makeHarness();
    createMuteButton(scene as never, 100, 40);
    expect(events.listenerCount('update')).toBe(1);

    events.emit('shutdown');
    expect(events.listenerCount('update')).toBe(0);

    // A later external mute change must not redraw through a removed listener.
    const setTextCount = (button.setText as ReturnType<typeof vi.fn>).mock.calls.length;
    GameStateManager.getInstance().setMuted(true);
    events.emit('update', 0, 16);
    expect((button.setText as ReturnType<typeof vi.fn>).mock.calls.length).toBe(setTextCount);
  });
});