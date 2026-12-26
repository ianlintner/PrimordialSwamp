import { describe, expect, it, vi } from 'vitest';
import {
  PortraitPanel,
  type PortraitSceneBinding
} from '../../src/ui/portraitPanel';

function mount(): { panel: PortraitPanel; host: HTMLDivElement } {
  document.body.innerHTML = '';
  const host = document.createElement('div');
  host.id = 'portrait-panel';
  document.body.appendChild(host);
  return { panel: new PortraitPanel(host), host };
}

const baseBinding = (overrides: Partial<PortraitSceneBinding> = {}): PortraitSceneBinding => ({
  scene: 'HowToScene',
  title: 'HOW TO PLAY',
  decision: 'Read the field guide, then continue.',
  actions: [],
  ...overrides
});

describe('PortraitPanel rich reading content', () => {
  it('renders labeled guide sections with readable text and a scrollable body', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    panel.bind(baseBinding({
      content: [
        { heading: 'GOAL', text: 'Cross 5 depths and defeat the boss.' },
        { heading: 'MAP', text: 'Click a lit node to travel.' }
      ]
    }));

    const body = host.querySelector('[data-role="content"]') as HTMLElement;
    expect(body).toBeTruthy();
    expect(body.style.overflowY).toBe('auto');
    expect(body.style.fontSize).toBe('16px');
    expect(body.querySelectorAll('[data-role="content-section"]')).toHaveLength(2);
    expect(body.textContent).toContain('GOAL');
    expect(body.textContent).toContain('Cross 5 depths');
  });

  it('bounds the guide body so long copy is actually scrollable', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    panel.bind(baseBinding({
      content: [
        { heading: 'GOAL', text: 'Cross 5 depths and defeat the boss at depth 5.' },
        { heading: 'MAP', text: 'Click a lit node to travel. Claws = combat, bone = fossil, scroll = event, horned skull = elite, campfire = rest, crown = boss. Only lit nodes can be entered.' },
        { heading: 'COMBAT', text: 'ATTACK costs 10 stamina. DEFEND restores 15 stamina and raises defense 50% against the next hit. Your species ABILITY costs 15–30 stamina and has a 2–3 turn cooldown. FLEE is not allowed against a boss. HP 0 ends the run. Keys 1-4 (or A/D/S/F) do the same actions as the buttons. Watch the enemy\'s INTENT: DEFEND blocks HEAVY hits.' },
        { heading: 'LOSING', text: 'If your HP reaches 0, the expedition ends. Try a new run!' }
      ]
    }));
    const body = host.querySelector('[data-role="content"]') as HTMLElement;
    // jsdom does not do layout, but it does expose the authored display value.
    expect(body.style.display, 'guide copy must actually render, not just exist').toBe('block');
    expect(body.style.maxHeight, 'guide body capped to a scrollable area').toBe('32vh');
  });

  it('caps species copy so every action stays in the portrait viewport', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    panel.bind(baseBinding({
      scene: 'CharacterSelectScene',
      content: [{ heading: 'DEINONYCHUS', text: 'ROLE: HUNTER' }],
      actions: [{ id: 'start', label: 'START RUN', enabled: true, activate: () => {} }]
    }));
    const body = host.querySelector('[data-role="content"]') as HTMLElement;
    expect(body.style.maxHeight, 'species detail stays compact above the fixed action row').toBe('72px');
  });

  it('keeps actions outside the scroll body and never activates them from body touch gestures', () => {
    const { panel, host } = mount();
    const activate = vi.fn();
    panel.setPortrait(true);
    panel.bind(baseBinding({
      content: [{ heading: 'LOSING', text: 'If HP reaches 0, the run ends.' }],
      actions: [{ id: 'continue', label: 'CONTINUE', enabled: true, activate }]
    }));
    const body = host.querySelector('[data-role="content"]') as HTMLElement;
    const button = host.querySelector('[data-action="continue"]') as HTMLButtonElement;
    expect(body.contains(button)).toBe(false);
    body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(activate).not.toHaveBeenCalled();
    button.click();
    expect(activate).toHaveBeenCalledTimes(1);
  });

  it('reflects a real species tap after the shell refresh', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    let selected: string | null = null;
    panel.bind((): PortraitSceneBinding => ({
      scene: 'CharacterSelectScene',
      title: 'SELECT A SPECIES',
      decision: selected ? `${selected} selected` : 'Pick a species',
      selectedAction: selected ? `species_${selected}` : undefined,
      actions: [
        {
          id: 'species_deinonychus',
          label: 'DEINONYCHUS',
          enabled: true,
          activate: () => { selected = 'deinonychus'; }
        },
        { id: 'start', label: 'START RUN', enabled: Boolean(selected), activate: vi.fn() }
      ]
    }));

    const species = host.querySelector('[data-action="species_deinonychus"]') as HTMLButtonElement;
    expect((host.querySelector('[data-action="start"]') as HTMLButtonElement).disabled).toBe(true);
    species.click();
    // refreshPortraitBinding() in the shell calls panel.refresh() from the
    // same handler; exercise that exact operation without loading Phaser here.
    panel.refresh();
    const refreshedSpecies = host.querySelector('[data-action="species_deinonychus"]') as HTMLButtonElement;
    expect(refreshedSpecies.dataset.selected, 'selection marker follows the tap').toBe('true');
    expect(refreshedSpecies.textContent).toContain('✓');
    expect((host.querySelector('[data-action="start"]') as HTMLButtonElement).disabled, 'Start unlocks after the tap').toBe(false);
  });

  it('marks the selected action non-color-only and refreshes on provider changes', () => {
    const { panel, host } = mount();
    panel.setPortrait(true);
    let selected = 'alpha';
    panel.bind((): PortraitSceneBinding => ({
      scene: 'CharacterSelectScene',
      title: 'SELECT A SPECIES',
      decision: `Selected: ${selected}`,
      selectedAction: selected,
      actions: ['alpha', 'beta'].map((id) => ({
        id,
        label: id.toUpperCase(),
        enabled: true,
        activate: vi.fn()
      }))
    }));
    const alpha = host.querySelector('[data-action="alpha"]') as HTMLButtonElement;
    expect(alpha.dataset.selected).toBe('true');
    expect(alpha.textContent).toContain('✓');
    expect(alpha.getAttribute('aria-pressed')).toBe('true');
    selected = 'beta';
    panel.refresh();
    expect((host.querySelector('[data-action="alpha"]') as HTMLButtonElement).dataset.selected).toBe('false');
    const beta = host.querySelector('[data-action="beta"]') as HTMLButtonElement;
    expect(beta.dataset.selected).toBe('true');
    expect(beta.textContent).toContain('✓');
  });
});