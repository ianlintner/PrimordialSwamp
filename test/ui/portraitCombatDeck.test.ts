import { describe, expect, it, vi } from 'vitest';
import { PortraitPanel, type PortraitSceneBinding } from '../../src/ui/portraitPanel';

const combat: PortraitSceneBinding = {
  scene: 'CombatScene',
  title: 'COMBAT',
  decision: 'T1 · INTENT: ATTACK ~2 · You 145/145 HP 100/100 STA · Enemy 37/37 HP',
  readout: {
    badges: [
      { text: 'TURN 1' },
      { text: 'ENEMY INTENT: ATTACK ~2', tone: 'warning' }
    ],
    vitals: [
      { label: 'YOU · HP', value: '145/145', current: 145, max: 145, tone: 'hp' },
      { label: 'STA', value: '100/100', current: 100, max: 100, tone: 'stamina' },
      { label: 'ENEMY', value: '37/37', current: 37, max: 37, tone: 'enemy' }
    ],
    log: ['[T1] Combat begins!', '[T1] You attack for 7 damage!']
  },
  actions: [
    { id: 'attack', label: 'ATTACK', subLabel: '10 STA', enabled: true, activate: vi.fn() },
    { id: 'defend', label: 'DEFEND', subLabel: '+15 STA', enabled: true, activate: vi.fn() },
    { id: 'ability', label: 'ABILITY', subLabel: 'CD: 2', enabled: false, activate: vi.fn() },
    { id: 'flee', label: 'NO FLEE', subLabel: 'BOSS', enabled: false, activate: vi.fn() }
  ]
};

function mount(): { panel: PortraitPanel; host: HTMLDivElement } {
  document.body.innerHTML = '';
  const host = document.createElement('div');
  host.id = 'portrait-panel';
  document.body.appendChild(host);
  const panel = new PortraitPanel(host);
  panel.setPortrait(true);
  panel.bind(combat);
  return { panel, host };
}

describe('PS-AUDIT-5 portrait combat deck', () => {
  it('renders turn/intent badges, vital bars and the latest combat log lines', () => {
    const { host } = mount();
    const badges = host.querySelectorAll('.ps-portrait-badge');
    expect(Array.from(badges).map((el) => el.textContent)).toEqual([
      'TURN 1',
      'ENEMY INTENT: ATTACK ~2'
    ]);
    expect(badges[1].getAttribute('data-tone')).toBe('warning');

    const vitals = host.querySelectorAll('.ps-portrait-vital');
    expect(vitals).toHaveLength(3);
    expect(vitals[1].querySelector('.ps-portrait-vital-fill')?.getAttribute('style')).toContain('100%');
    expect(vitals[2].getAttribute('data-tone')).toBe('enemy');

    const log = host.querySelector('[data-role="combat-log"]');
    expect(log?.textContent).toContain('You attack for 7 damage!');
  });

  it('splits action copy into a main label and a semantic second line', () => {
    const { host } = mount();
    const attack = host.querySelector('[data-action="attack"]') as HTMLButtonElement;
    expect(attack.querySelector('.ps-action-label')?.textContent).toBe('ATTACK');
    expect(attack.querySelector('.ps-action-sub')?.textContent).toBe('10 STA');
    expect((host.querySelector('[data-action="ability"]') as HTMLButtonElement).disabled).toBe(true);
    expect(
      host.querySelector('[data-action="ability"] .ps-action-sub')?.textContent
    ).toBe('CD: 2');
  });

  it('keeps the read-only visibility hook in sync with binding and rotation', () => {
    const { panel, host } = mount();
    const changes = vi.fn();
    panel.visibilityChanged = changes;
    expect(panel.isVisible()).toBe(true);

    panel.clear();
    expect(panel.isVisible()).toBe(false);
    expect(changes).toHaveBeenCalled();

    panel.bind(combat);
    expect(panel.isVisible()).toBe(true);
    panel.setPortrait(false);
    expect(panel.isVisible()).toBe(false);
    expect(host.dataset.visible).toBe('false');
  });
});
