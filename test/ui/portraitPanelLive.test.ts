import { describe, expect, it, vi } from 'vitest';
import {
  PortraitPanel,
  type PortraitBindingProvider,
  type PortraitSceneBinding
} from '../../src/ui/portraitPanel';

function binding(overrides: Partial<PortraitSceneBinding> = {}): PortraitSceneBinding {
  return {
    scene: 'CombatScene',
    title: 'COMBAT',
    decision: 'Choose your next move.',
    actions: [
      {
        id: 'attack',
        label: 'ATTACK (10 STA)',
        enabled: true,
        activate: vi.fn()
      }
    ],
    ...overrides
  };
}

function mount(): { panel: PortraitPanel; host: HTMLDivElement } {
  document.body.innerHTML = '';
  const host = document.createElement('div');
  host.id = 'portrait-panel';
  document.body.appendChild(host);
  return { panel: new PortraitPanel(host), host };
}

describe('PortraitPanel live binding', () => {
  it('re-reads the provider so live intent, vitals and enabled state stay current', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);

    let current = binding();
    const provider: PortraitBindingProvider = () => current;
    panel.bind(provider);

    expect(host.querySelector('[data-role="decision"]')?.textContent).toBe(
      'Choose your next move.'
    );
    expect((host.querySelector('[data-action="attack"]') as HTMLButtonElement).disabled).toBe(
      false
    );

    current = binding({
      decision: 'Enemy intends HEAVY. You 42/60 HP, 8/50 STA. Turn 3.',
      actions: [
        { id: 'attack', label: 'ATTACK (10 STA)', enabled: false, activate: vi.fn() },
        { id: 'defend', label: 'DEFEND (+15 STA)', enabled: true, activate: vi.fn() }
      ]
    });
    panel.refresh();

    expect(host.querySelector('[data-role="decision"]')?.textContent).toContain('HEAVY');
    const attack = host.querySelector('[data-action="attack"]') as HTMLButtonElement;
    const defend = host.querySelector('[data-action="defend"]') as HTMLButtonElement;
    expect(attack.disabled).toBe(true);
    expect(defend.disabled).toBe(false);
    expect(defend.textContent).toContain('DEFEND');
  });

  it('does not run a disabled action after a refresh', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    const oldActivate = vi.fn();
    let current = binding({
      actions: [{ id: 'attack', label: 'ATTACK', enabled: true, activate: oldActivate }]
    });
    const provider: PortraitBindingProvider = () => current;
    panel.bind(provider);

    current = binding({
      actions: [{ id: 'attack', label: 'ATTACK', enabled: false, activate: oldActivate }]
    });
    panel.refresh();

    (host.querySelector('[data-action="attack"]') as HTMLButtonElement).click();
    expect(oldActivate).not.toHaveBeenCalled();
  });

  it('keeps only the current provider command after a rebind', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    const first = vi.fn();
    const second = vi.fn();
    let current = binding({
      scene: 'CombatScene',
      actions: [{ id: 'attack', label: 'ATTACK', enabled: true, activate: first }]
    });
    const firstProvider: PortraitBindingProvider = () => current;
    panel.bind(firstProvider);

    current = binding({
      scene: 'RewardsScene',
      actions: [{ id: 'continue', label: 'CONTINUE', enabled: true, activate: second }]
    });
    const secondProvider: PortraitBindingProvider = () => current;
    panel.bind(secondProvider);

    (host.querySelector('[data-action="attack"]') as HTMLButtonElement | null)?.click();
    expect(first).not.toHaveBeenCalled();

    (host.querySelector('[data-action="continue"]') as HTMLButtonElement).click();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
