import { describe, expect, it, vi } from 'vitest';
import {
  PortraitPanel,
  type PortraitSceneBinding
} from '../../src/ui/portraitPanel';

function binding(overrides: Partial<PortraitSceneBinding> = {}): PortraitSceneBinding {
  return {
    scene: 'MenuScene',
    title: 'PRIMORDIAL SWAMP',
    decision: 'Begin a new expedition through the swamp.',
    actions: [
      {
        id: 'start',
        label: 'START NEW RUN',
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

describe('PortraitPanel', () => {
  it('renders upright, readable actions in portrait', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    panel.bind(binding());

    expect(host.dataset.visible).toBe('true');
    expect(host.querySelector('[data-action="start"]')?.textContent).toBe('START NEW RUN');
    const button = host.querySelector('[data-action="start"]') as HTMLButtonElement;
    expect(button).toBeTruthy();
    expect(getComputedStyle(button).minHeight).toBe('44px');
    expect(getComputedStyle(host.querySelector('[data-role="decision"]')!).fontSize).toBe('16px');
  });

  it('invokes the bound command exactly once per real click', () => {
    const { panel, host } = mount();
    const sceneBinding = binding();
    panel.setPortrait(true);
    panel.bind(sceneBinding);
    const button = host.querySelector('[data-action="start"]') as HTMLButtonElement;

    button.click();
    button.click();
    expect(sceneBinding.actions[0].activate).toHaveBeenCalledTimes(2);
  });

  it('clears stale callbacks on rebind and on scene exit', () => {
    const { panel, host } = mount();
    const first = binding();
    const second = binding({ scene: 'CharacterSelectScene', title: 'SELECT' });
    panel.setPortrait(true);
    panel.bind(first);
    const oldButton = host.querySelector('[data-action="start"]') as HTMLButtonElement;

    panel.bind(second);
    oldButton.click(); // detached old node must not call the stale callback
    expect(first.actions[0].activate).not.toHaveBeenCalled();

    panel.clear();
    expect(host.dataset.visible).toBe('false');
    expect(host.querySelectorAll('[data-action]')).toHaveLength(0);
  });

  it('drops the panel and its callbacks when the device leaves portrait', () => {
    const { panel, host } = mount();
    const sceneBinding = binding();
    panel.setPortrait(true);
    panel.bind(sceneBinding);

    panel.setPortrait(false);
    expect(host.dataset.visible).toBe('false');
    (host.querySelector('[data-action="start"]') as HTMLButtonElement | null)?.click();
    expect(sceneBinding.actions[0].activate).not.toHaveBeenCalled();
  });

  it('does not let a touch that began while disabled fire after a refresh re-enables the action', () => {
    const { panel, host } = mount();
    const onAttack = vi.fn();
    let enabled = false;
    const sceneBinding = binding({
      scene: 'CombatScene',
      actions: [{
        id: 'attack', label: 'ATTACK',
        get enabled() { return enabled; },
        activate: onAttack
      }] as PortraitSceneBinding['actions']
    });
    panel.setPortrait(true);
    panel.bind(() => sceneBinding);
    let button = host.querySelector('[data-action="attack"]') as HTMLButtonElement;

    // A finger goes down while the action is disabled. The live combat scene
    // refreshes the provider before the touch ends and re-enables the button.
    expect(button.disabled).toBe(true);
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(panel.blockedGestureActions(), 'gesture began in the locked phase').toContain('attack');
    enabled = true;
    panel.refresh();
    button = host.querySelector('[data-action="attack"]') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    button.click();

    expect(onAttack, 'a gesture begun in the locked phase cannot commit later').not.toHaveBeenCalled();
  });

  it('applies and clears the accent supplied by the scene binding on each render', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    panel.bind(binding({ scene: 'MapScene', title: 'EXPEDITION MAP', accent: '#59D9CA' }));
    const title = host.querySelector('[data-role="title"]') as HTMLElement;
    expect(title.style.color).toBe('rgb(89, 217, 202)');
    expect(title.textContent).toBe('EXPEDITION MAP');

    panel.bind(binding({ scene: 'MapScene', title: 'EXPEDITION MAP', accent: '#FFC15E' }));
    expect((host.querySelector('[data-role="title"]') as HTMLElement).style.color).toBe('rgb(255, 193, 94)');

    // A scene change with no accent clears the title color immediately.
    panel.bind(binding({ scene: 'MenuScene' }));
    expect((host.querySelector('[data-role="title"]') as HTMLElement).style.color).toBe('');
  });

  it('does not duplicate game state: it only renders what the active scene supplied', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    panel.bind(binding({ actions: [] }));
    expect(host.querySelectorAll('[data-action]')).toHaveLength(0);
    panel.bind(
      binding({
        actions: [
          { id: 'a', label: 'A', enabled: true, activate: vi.fn() },
          { id: 'b', label: 'B', enabled: false, activate: vi.fn() }
        ]
      })
    );
    const buttons = host.querySelectorAll('button[data-action]');
    expect(buttons).toHaveLength(2);
    expect((buttons[1] as HTMLButtonElement).disabled).toBe(true);
  });
});
