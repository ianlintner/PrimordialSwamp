import { describe, expect, it } from 'vitest';
import { howToPortraitBinding } from '../../src/utils/portraitHowToBinding';

function makeScene(returnScene = 'MapScene') {
  const state = { dismissals: 0, active: true, returnScene };
  return {
    state,
    scene: {
      isActive: () => state.active,
      dismiss: () => { state.dismissals++; state.active = false; },
      returnScene: () => state.returnScene
    }
  };
}

describe('field guide portrait binding', () => {
  it('offers readable content and a large labeled continue action', () => {
    const { scene } = makeScene();
    const binding = howToPortraitBinding(scene as any);
    expect(binding.scene).toBe('HowToScene');
    expect(binding.content?.length).toBe(4);
    expect(binding.decision.length).toBeGreaterThan(10);
    expect(binding.actions).toHaveLength(1);
    expect(binding.actions[0].id).toBe('continue');
    expect(binding.actions[0].label).toBe('CONTINUE');
    expect(binding.actions[0].enabled).toBe(true);
  });

  it('dismisses exactly once even when tapped repeatedly', () => {
    const { scene, state } = makeScene('CombatScene');
    const binding = howToPortraitBinding(scene as any);
    binding.actions[0].activate();
    binding.actions[0].activate();
    expect(state.dismissals).toBe(1);
  });
});
