import { describe, expect, it, vi } from 'vitest';
import {
  PortraitPanel,
  type PortraitSceneBinding
} from '../../src/ui/portraitPanel';

function binding(actions: PortraitSceneBinding['actions']): PortraitSceneBinding {
  return {
    scene: 'CombatScene',
    title: 'COMBAT',
    decision: 'Choose your next move.',
    actions
  };
}

function mount(): { panel: PortraitPanel; host: HTMLDivElement } {
  document.body.innerHTML = '';
  const host = document.createElement('div');
  host.id = 'portrait-panel';
  document.body.appendChild(host);
  return { panel: new PortraitPanel(host), host };
}

/** Small fixed cap documented in portraitPanel.ts; tests bind to that contract. */
const HISTORY_CAP = 8;

function disabledStart(host: HTMLElement, id: string): void {
  const button = host.querySelector(`[data-action="${id}"]`) as HTMLButtonElement;
  expect(button, `disabled ${id} exists`).toBeTruthy();
  expect(button.disabled, `${id} is disabled at touch start`).toBe(true);
  button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
}

describe('PortraitPanel gesture lifecycle', () => {
  it('bounds blocked-gesture history to the documented small cap', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    const onAttack = vi.fn();
    panel.bind(binding([
      { id: 'attack', label: 'ATTACK', enabled: false, activate: onAttack }
    ]));

    for (let i = 0; i < HISTORY_CAP + 6; i++) {
      disabledStart(host, 'attack');
    }
    const history = panel.blockedGestureHistoryActions();
    expect(history.length, 'history is bounded').toBeLessThanOrEqual(HISTORY_CAP);
    expect(history.length, 'history still records recent gestures').toBeGreaterThan(0);
  });

  it('clears blocked gesture latches and history on clear but keeps gestureSeq monotonic', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    const onAttack = vi.fn();
    panel.bind(binding([
      { id: 'attack', label: 'ATTACK', enabled: false, activate: onAttack }
    ]));

    disabledStart(host, 'attack');
    const beforeClear = panel.blockedGestureHistoryActions();
    expect(beforeClear.length).toBeGreaterThan(0);
    const maxSeqBeforeClear = beforeClear[beforeClear.length - 1].seq;
    expect(panel.blockedGestureActions()).toContain('attack');

    panel.clear();
    expect(panel.blockedGestureActions(), 'live latch cleared').toEqual([]);
    expect(panel.blockedGestureHistoryActions(), 'history cleared').toEqual([]);

    // Rebind with an enabled action: a fresh disabled gesture must take a seq
    // strictly larger than anything seen before clear (monotonic source id).
    panel.bind(binding([
      { id: 'attack', label: 'ATTACK', enabled: false, activate: vi.fn() }
    ]));
    disabledStart(host, 'attack');
    const fresh = panel.blockedGestureHistoryActions();
    expect(fresh.length).toBe(1);
    expect(fresh[0].seq, 'gestureSeq stayed monotonic across clear').toBeGreaterThan(maxSeqBeforeClear);
  });

  it('clears per-binding gesture state on rebind so the next scene starts fresh', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    panel.bind(binding([
      { id: 'attack', label: 'ATTACK', enabled: false, activate: vi.fn() }
    ]));
    disabledStart(host, 'attack');
    expect(panel.blockedGestureActions()).toContain('attack');

    // Rebinding to a different scene with a different action must not inherit
    // the old latch/history under the new binding's identity.
    const onContinue = vi.fn();
    panel.bind({
      scene: 'RewardsScene',
      title: 'VICTORY',
      decision: 'Continue?',
      actions: [{ id: 'continue', label: 'CONTINUE', enabled: true, activate: onContinue }]
    });
    expect(panel.blockedGestureActions(), 'old latch not inherited').toEqual([]);
    expect(panel.blockedGestureHistoryActions(), 'old history not inherited').toEqual([]);
  });

  it('keeps a disabled-start gesture inert after unlock and still lets a fresh enabled action fire', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    const onAttack = vi.fn();
    let enabled = false;
    const dynamicBinding = binding([
      {
        id: 'attack', label: 'ATTACK',
        get enabled() { return enabled; },
        activate: onAttack
      } as PortraitSceneBinding['actions'][number]
    ]);
    panel.bind(() => dynamicBinding);

    disabledStart(host, 'attack');
    const historyAfterStart = panel.blockedGestureHistoryActions();
    const seqAfterStart = historyAfterStart[historyAfterStart.length - 1].seq;

    // Ordinary production unlock via refresh must NOT clear the live latch.
    enabled = true;
    panel.refresh();
    expect(panel.blockedGestureActions(), 'latch survives refresh/unlock').toContain('attack');

    // The click following that gesture is consumed, not committed.
    const refreshedButton = host.querySelector('[data-action="attack"]') as HTMLButtonElement;
    expect(refreshedButton.disabled).toBe(false);
    refreshedButton.click();
    expect(onAttack, 'disabled-start gesture stayed inert').not.toHaveBeenCalled();

    // A genuinely fresh enabled gesture (no disabled latch) commits exactly
    // once with a strictly later history/seq identity.
    refreshedButton.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    refreshedButton.click();
    expect(onAttack, 'fresh enabled action fires').toHaveBeenCalledTimes(1);
    expect(panel.blockedGestureHistoryActions().some((e) => e.seq > seqAfterStart), 'fresh seq observed')
      .toBe(false); // enabled starts are not recorded as blocked history
  });
});
