/**
 * Portrait companion panel.
 *
 * The Phaser canvas keeps its 1280x720 design art and FIT scale mode. On a
 * portrait phone the canvas is only ~219 CSS px tall inside an ~844 px screen;
 * this module uses the unused space below it for upright HTML text and touch
 * controls. It never mirrors game state: the active scene supplies the title,
 * decision text and actions, and the panel only renders what it was given.
 *
 * A single `current` binding owns all callbacks. Rebinding, scene exit or an
 * orientation change clears that binding and detaches its DOM, so a stale
 * command can never fire after the scene that created it has gone away.
 */

export interface PortraitAction {
  id: string;
  label: string;
  /** Optional second line (cost/cooldown) shown under the main label. */
  subLabel?: string;
  enabled: boolean;
  activate: () => void;
}

/** A labeled, readable block of upright text used by the field guide. */
export interface PortraitContentSection {
  heading: string;
  text: string;
}

/** A combat vital shown as a labelled, bounded bar (never a wrapped string). */
export interface PortraitVital {
  label: string;
  value: string;
  current: number;
  max: number;
  tone?: 'hp' | 'stamina' | 'enemy';
}

/** PS-AUDIT-5: structured, scannable combat readout for the portrait deck. */
export interface PortraitReadout {
  badges: Array<{ text: string; tone?: 'danger' | 'warning' | 'info' | 'neutral' }>;
  vitals: PortraitVital[];
  log: string[];
}

export interface PortraitSceneBinding {
  scene: string;
  title: string;
  decision: string;
  actions: PortraitAction[];
  /** Optional long-form copy. Scrolls independently of the fixed actions. */
  content?: PortraitContentSection[];
  /** Structured combat readout, rendered above the actions when supplied. */
  readout?: PortraitReadout;
  /** Id of the action that is currently selected (non-color-only marker). */
  selectedAction?: string;
  /** Optional live foreground accent, applied to the map title on every render. */
  accent?: string;
  /**
   * False when this binding does not carry all of the screen's player-visible
   * copy at >= 12 CSS px (e.g. a binding built for the portrait deck while
   * the compact-landscape side deck is what is showing). The shell then keeps
   * the scene's canvas text visible instead of suppressing it behind a deck
   * that does not replace it. Defaults to true.
   */
  readable?: boolean;
}

/** A scene supplies a fresh binding whenever the panel asks for one. */
export type PortraitBindingProvider = () => PortraitSceneBinding;

export class PortraitPanel {
  private portrait = false;
  /** Compact phone landscape uses the same HTML deck docked beside the canvas. */
  private compactLandscape = false;
  private binding: PortraitSceneBinding | null = null;
  private provider: PortraitBindingProvider | null = null;
  private readonly card: HTMLDivElement;
  private readonly title: HTMLDivElement;
  private readonly decision: HTMLDivElement;
  private readonly content: HTMLDivElement;
  private readonly readout: HTMLDivElement;
  private readonly actions: HTMLDivElement;
  private readonly buttons: HTMLButtonElement[] = [];
  /**
   * A touch that begins while an action is disabled must stay inert even if a
   * live scene refreshes the binding and re-enables the button before the
   * browser dispatches the click. Disabled buttons do not emit pointerdown
   * themselves, so the host captures the gesture's start phase by action id.
   */
  private readonly blockedGestures = new Set<string>();
  /**
   * Monotonic record of gesture start phases. A CDP touchStart can take ~100ms
   * to round-trip under CI load, so the transient blocked set may already be
   * released by the unlock before E2E reads it. The history preserves the
   * source-observed phase of each gesture for stable lock assertions. Each
   * entry carries a monotonic sequence number so a test can assert a *fresh*
   * gesture (a strictly later sequence) rather than a stale prior observation.
   * Bounded to a small fixed cap: this is a diagnostic probe, not an audit log,
   * so an unbounded history would grow for the life of the panel.
   */
  private readonly blockedGestureHistory: Array<{ seq: number; action: string }> = [];
  private gestureSeq = 0;
  /** Bumped on every render so a queued click from a stale snapshot is ignored. */
  private bindingGeneration = 0;
  /** Notified whenever visibility/bound scene may have changed (PS-AUDIT-5). */
  visibilityChanged: (() => void) | null = null;
  /** Fixed cap for the gesture-phase diagnostic history (see field above). */
  private static readonly GESTURE_HISTORY_CAP = 8;

  constructor(private readonly host: HTMLElement) {
    host.dataset.visible = 'false';
    host.setAttribute('role', 'region');
    host.setAttribute('aria-label', 'Portrait action panel');
    host.addEventListener('pointerdown', (event) => {
      const target = event.target as HTMLElement | null;
      const id = target?.closest<HTMLElement>('button[data-action]')?.dataset.action;
      if (!id) return;
      const button = target?.closest('button[data-action]') as HTMLButtonElement | null;
      if (button?.disabled) {
        this.blockedGestures.add(id);
        this.blockedGestureHistory.push({ seq: ++this.gestureSeq, action: id });
        if (this.blockedGestureHistory.length > PortraitPanel.GESTURE_HISTORY_CAP) {
          this.blockedGestureHistory.splice(0, this.blockedGestureHistory.length - PortraitPanel.GESTURE_HISTORY_CAP);
        }
      }
      else this.blockedGestures.delete(id);
    }, true);
    // An aborted touch never produces a click, so release its phase latch.
    // pointerup must NOT clear it: the browser dispatches click after pointerup.
    host.addEventListener('pointercancel', (event) => {
      const target = event.target as HTMLElement | null;
      const id = target?.closest<HTMLElement>('button[data-action]')?.dataset.action;
      if (id) this.blockedGestures.delete(id);
    }, true);
    // A block is consumed by the click that follows this gesture, or cleared
    // when a later gesture starts on an enabled button. Clearing on pointerup
    // would let the browser's click (which follows pointerup) through.

    this.card = document.createElement('div');
    this.card.className = 'ps-portrait-card';

    this.title = document.createElement('div');
    this.title.className = 'ps-portrait-title';
    this.title.dataset.role = 'title';

    this.decision = document.createElement('div');
    this.decision.className = 'ps-portrait-decision';
    this.decision.dataset.role = 'decision';
    // Guarantees the readable floor even if the stylesheet fails to load.
    this.decision.style.fontSize = '16px';

    this.content = document.createElement('div');
    this.content.className = 'ps-portrait-content';
    this.content.dataset.role = 'content';
    this.content.style.fontSize = '16px';
    this.content.style.lineHeight = '1.4';
    this.content.style.overflowY = 'auto';
    this.content.style.overscrollBehavior = 'contain';
    this.content.style.maxHeight = '32vh';
    this.content.style.touchAction = 'pan-y';

    this.actions = document.createElement('div');
    this.actions.className = 'ps-portrait-actions';

    this.readout = document.createElement('div');
    this.readout.className = 'ps-portrait-readout';
    this.readout.dataset.role = 'readout';

    this.card.append(this.title, this.decision, this.readout, this.content, this.actions);
    host.appendChild(this.card);
    this.clear();
  }

  /** Driven by CSS `(orientation: portrait) and (max-width: 600px)` and resize. */
  setPortrait(value: boolean): void {
    if (this.portrait === value) return;
    this.portrait = value;
    this.syncEnabled();
  }

  /** Driven by the compact-landscape media query (small phones held sideways). */
  setCompactLandscape(value: boolean): void {
    if (this.compactLandscape === value) return;
    this.compactLandscape = value;
    this.syncEnabled();
  }

  private get enabled(): boolean {
    return this.portrait || this.compactLandscape;
  }

  private syncEnabled(): void {
    if (!this.enabled) {
      this.clear();
      return;
    }
    if (this.provider) this.binding = this.provider();
    this.render();
  }

  /**
   * Bind the active scene's commands. A provider lets live scenes (combat and
   * rewards) refresh intent, vitals, costs and enabled state from game state
   * on every state change without installing a second DOM subsystem.
   * Caller must rebind on scene change.
   */
  bind(binding: PortraitSceneBinding | PortraitBindingProvider): void {
    // Detach every prior handler before installing the new set.
    this.clear();
    this.provider = typeof binding === 'function' ? binding : null;
    this.binding = typeof binding === 'function' ? binding() : binding;
    this.render();
  }

  /** Re-read a live scene's provider so the panel mirrors current state. */
  refresh(): void {
    if (!this.provider) return;
    this.binding = this.provider();
    this.render();
  }

  /** Called on scene shutdown/exit, or when leaving portrait. */
  clear(): void {
    for (const button of this.buttons) button.remove();
    this.buttons.length = 0;
    this.binding = null;
    this.provider = null;
    // Per-binding gesture latches/history belong to the binding that created
    // them: a new scene must not inherit a stale disabled-start block. Keep
    // gestureSeq monotonic so a fresh gesture still has a strictly later seq.
    this.blockedGestures.clear();
    this.blockedGestureHistory.length = 0;
    this.host.dataset.visible = 'false';
    this.host.style.display = 'none';
    this.visibilityChanged?.();
  }

  /** Read-only gesture-phase probe for E2E lock assertions. */
  blockedGestureActions(): string[] {
    return [...this.blockedGestures];
  }

  /** Monotonic history of gestures that began while an action was disabled. */
  blockedGestureHistoryActions(): Array<{ seq: number; action: string }> {
    return [...this.blockedGestureHistory];
  }

  get boundScene(): string | null {
    return this.binding?.scene ?? null;
  }

  /** True while this panel is the visible, authoritative touch deck. */
  isVisible(): boolean {
    return this.enabled && this.binding !== null && this.host.dataset.visible === 'true';
  }

  /**
   * A button's labelled state can change under a live deck (the mute toggle,
   * a scene that updates state without calling refreshPortraitBinding). Every
   * deck button runs through here: the bound action runs, and if the click is
   * still live afterwards (the scene did not rebind or clear the panel) the
   * provider is re-read so the label reflects the new state immediately.
   */
  private runAction(action: PortraitAction): void {
    action.activate();
    if (this.binding === null) return; // the scene shut the panel down
    // Only a live provider needs a re-read: static bindings (menu, map, rest)
    // carry no state the click changed. Re-rendering a static binding would
    // detach the very button the player is tapping, so a second tap on the
    // same control (rapid taps, held thumb) would be dropped.
    if (!this.provider) return;
    this.binding = this.provider();
    this.render();
  }

  /** Position below the live canvas; never moves or resizes the canvas itself. */
  positionBelowCanvas(canvas: HTMLCanvasElement | null): void {
    if (!this.portrait || this.compactLandscape) return;
    const rect = canvas?.getBoundingClientRect();
    if (!rect || !rect.height) return;
    const panelTop = Math.ceil(rect.bottom + 8);
    this.host.style.top = `${panelTop}px`;
    // Reward choices can exceed the space below the canvas. Keep the panel
    // within the viewport and let it scroll so every 44px action stays tappable.
    const available = Math.max(0, window.innerHeight - panelTop - 8);
    this.host.style.maxHeight = `${available}px`;
    this.host.style.overflowY = 'auto';
    this.host.style.overscrollBehavior = 'contain';
  }

  /** Compact landscape: CSS docks the panel; clear portrait's inline geometry. */
  positionBesideCanvas(): void {
    if (!this.compactLandscape) return;
    this.host.style.top = '';
    this.host.style.maxHeight = '';
    this.host.style.overflowY = '';
    this.host.style.overscrollBehavior = '';
  }

  private render(): void {
    this.bindingGeneration++;
    const binding = this.binding;
    if (!this.enabled || !binding) {
      this.host.dataset.visible = 'false';
      this.host.style.display = 'none';
      this.visibilityChanged?.();
      return;
    }

    this.title.textContent = binding.title;
    // Apply on every render; a scene change with no accent clears the color.
    this.title.style.color = binding.accent ?? '';
    this.decision.textContent = binding.decision;
    this.actions.replaceChildren();
    this.content.replaceChildren();
    this.readout.replaceChildren();

    if (binding.readout) {
      const { badges, vitals, log } = binding.readout;
      if (badges.length) {
        const row = document.createElement('div');
        row.className = 'ps-portrait-readout-row';
        for (const badge of badges) {
          const el = document.createElement('span');
          el.className = 'ps-portrait-badge';
          el.dataset.tone = badge.tone ?? 'neutral';
          el.textContent = badge.text;
          row.appendChild(el);
        }
        this.readout.appendChild(row);
      }
      if (vitals.length) {
        const row = document.createElement('div');
        row.className = 'ps-portrait-readout-row';
        for (const vital of vitals) {
          const block = document.createElement('div');
          block.className = 'ps-portrait-vital';
          block.dataset.tone = vital.tone ?? 'hp';
          const label = document.createElement('div');
          label.className = 'ps-portrait-vital-label';
          const name = document.createElement('span');
          name.textContent = vital.label;
          const value = document.createElement('span');
          value.textContent = vital.value;
          label.append(name, value);
          const track = document.createElement('div');
          track.className = 'ps-portrait-vital-track';
          const fill = document.createElement('div');
          fill.className = 'ps-portrait-vital-fill';
          const ratio = vital.max > 0 ? Math.max(0, Math.min(1, vital.current / vital.max)) : 0;
          fill.style.width = `${Math.round(ratio * 100)}%`;
          track.appendChild(fill);
          block.append(label, track);
          row.appendChild(block);
        }
        this.readout.appendChild(row);
      }
      if (log.length) {
        const lines = document.createElement('div');
        lines.className = 'ps-portrait-log';
        lines.dataset.role = 'combat-log';
        lines.textContent = log.join('\n');
        this.readout.appendChild(lines);
      }
    }
    this.readout.style.display = binding.readout ? 'block' : 'none';

    for (const section of binding.content ?? []) {
      const block = document.createElement('section');
      block.dataset.role = 'content-section';
      const heading = document.createElement('div');
      heading.className = 'ps-portrait-content-heading';
      heading.textContent = section.heading;
      const text = document.createElement('div');
      text.className = 'ps-portrait-content-text';
      text.textContent = section.text;
      block.append(heading, text);
      this.content.appendChild(block);
    }
    this.content.style.display = binding.content?.length ? 'block' : 'none';

    const generation = this.bindingGeneration;
    for (const action of binding.actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.action = action.id;
      button.dataset.testid = `ps-portrait-action-${action.id}`;
      const selected = binding.selectedAction === action.id;
      if (selected) {
        button.dataset.selected = 'true';
        button.setAttribute('aria-pressed', 'true');
      } else {
        button.dataset.selected = 'false';
        button.setAttribute('aria-pressed', 'false');
      }
      const text = document.createElement('span');
      text.className = 'ps-action-label';
      text.textContent = `${selected ? '✓ ' : ''}${action.label}`;
      button.appendChild(text);
      if (action.subLabel) {
        const sub = document.createElement('span');
        sub.className = 'ps-action-sub';
        sub.textContent = action.subLabel;
        button.appendChild(sub);
      }
      button.disabled = !action.enabled;
      button.style.minHeight = '44px';
      button.style.minWidth = '44px';
      button.style.fontSize = '17px';
      button.addEventListener('pointerdown', () => {
        // Native real clicks also carry pointerdown; a synthetic DOM click does
        // not, so normal programmatic clicks keep working. Start-phase blocks
        // set on the host take precedence.
        if (this.blockedGestures.has(action.id)) return;
        if (!button.disabled) this.blockedGestures.delete(action.id);
      });
      button.addEventListener('click', () => {
        // Only the currently bound scene's command may run, and the gesture
        // that produced this click must not have begun while disabled. The
        // generation guard rejects clicks queued from an older render (e.g.
        // across a scene restart under the same key) while still allowing a
        // live refresh to install a fresh button with the new generation.
        if (this.bindingGeneration !== generation) return;
        if (this.binding !== binding || !action.enabled) return;
        if (this.blockedGestures.has(action.id)) {
          this.blockedGestures.delete(action.id);
          return;
        }
        // Single action path: re-reads the bound provider right after
        // activate() so a label that changed (the sound toggle) is repainted
        // immediately, on every deck button.
        this.runAction(action);
      });
      this.buttons.push(button);
      this.actions.appendChild(button);
    }

    // The species panel keeps a fixed 44px action row inside a 296px host, so
    // its detail copy scrolls in a small readable window instead of pushing
    // Start/Back off the bottom of the screen. The guide keeps the full 32vh.
    this.content.style.maxHeight = binding.scene === 'CharacterSelectScene' ? '72px' : '32vh';

    this.host.dataset.visible = 'true';
    this.host.dataset.boundScene = binding.scene;
    this.host.dataset.readable = binding.readable === false ? 'false' : 'true';
    this.host.style.display = '';
    this.visibilityChanged?.();
  }
}
