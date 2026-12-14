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
  enabled: boolean;
  activate: () => void;
}

/** A labeled, readable block of upright text used by the field guide. */
export interface PortraitContentSection {
  heading: string;
  text: string;
}

export interface PortraitSceneBinding {
  scene: string;
  title: string;
  decision: string;
  actions: PortraitAction[];
  /** Optional long-form copy. Scrolls independently of the fixed actions. */
  content?: PortraitContentSection[];
  /** Id of the action that is currently selected (non-color-only marker). */
  selectedAction?: string;
  /** Optional live foreground accent, applied to the map title on every render. */
  accent?: string;
}

/** A scene supplies a fresh binding whenever the panel asks for one. */
export type PortraitBindingProvider = () => PortraitSceneBinding;

export class PortraitPanel {
  private portrait = false;
  private binding: PortraitSceneBinding | null = null;
  private provider: PortraitBindingProvider | null = null;
  private readonly card: HTMLDivElement;
  private readonly title: HTMLDivElement;
  private readonly decision: HTMLDivElement;
  private readonly content: HTMLDivElement;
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

    this.card.append(this.title, this.decision, this.content, this.actions);
    host.appendChild(this.card);
    this.clear();
  }

  /** Driven by CSS `(orientation: portrait) and (max-width: 600px)` and resize. */
  setPortrait(value: boolean): void {
    if (this.portrait === value) return;
    this.portrait = value;
    if (!value) {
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

  /** Position below the live canvas; never moves or resizes the canvas itself. */
  positionBelowCanvas(canvas: HTMLCanvasElement | null): void {
    if (!this.portrait) return;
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

  private render(): void {
    const binding = this.binding;
    if (!this.portrait || !binding) {
      this.host.dataset.visible = 'false';
      this.host.style.display = 'none';
      return;
    }

    this.title.textContent = binding.title;
    // Apply on every render; a scene change with no accent clears the color.
    this.title.style.color = binding.accent ?? '';
    this.decision.textContent = binding.decision;
    this.actions.replaceChildren();
    this.content.replaceChildren();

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

    for (const action of binding.actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.action = action.id;
      button.dataset.testid = `ps-portrait-action-${action.id}`;
      button.textContent = action.label;
      const selected = binding.selectedAction === action.id;
      if (selected) {
        button.dataset.selected = 'true';
        button.setAttribute('aria-pressed', 'true');
        button.textContent = `✓ ${action.label}`;
      } else {
        button.dataset.selected = 'false';
        button.setAttribute('aria-pressed', 'false');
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
        // that produced this click must not have begun while disabled. After a
        // rebind or clear this button is detached and `binding` no longer exists.
        if (this.binding !== binding || !action.enabled) return;
        if (this.blockedGestures.has(action.id)) {
          this.blockedGestures.delete(action.id);
          return;
        }
        action.activate();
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
    this.host.style.display = '';
  }
}
