import { describe, expect, it, vi } from 'vitest';
import { portraitEndBinding, type EndBindingOutcome } from '../../src/utils/portraitEndBinding';

function outcome(overrides: Partial<EndBindingOutcome> = {}): EndBindingOutcome {
  return {
    outcome: 'defeat',
    detail: 'Defeated by Velociraptor',
    depth: 3,
    combatsWon: 2,
    fossils: 14,
    duration: '3:24',
    sceneActive: true,
    ...overrides
  };
}

describe('portraitEndBinding', () => {
  it('shows the exact expedition summary for defeat at the readable floor', () => {
    const binding = portraitEndBinding('defeat', () => outcome(), vi.fn(), vi.fn());
    const current = binding();
    expect(current.scene).toBe('GameOverScene');
    expect(current.decision).toMatch(/expedition failed/i);
    expect(current.decision).toMatch(/defeated by velociraptor/i);
    expect(current.decision).toMatch(/Depth 3\/5/);
    expect(current.decision).toMatch(/2 combats won/i);
    expect(current.decision).toMatch(/14 fossils/i);
    expect(current.decision).toMatch(/3:24/);
    expect(current.actions.map((action) => action.id)).toEqual(['try_again', 'menu']);
  });

  it('shows the victory summary with species and the NEW RUN action', () => {
    const binding = portraitEndBinding('victory', () => outcome({
      outcome: 'victory',
      detail: 'Species: Deinonychus',
      depth: 5
    }), vi.fn(), vi.fn());
    const current = binding();
    expect(current.scene).toBe('VictoryScene');
    expect(current.decision).toMatch(/expedition complete/i);
    expect(current.decision).toMatch(/Deinonychus/);
    expect(current.decision).toMatch(/Depth 5\/5/);
    expect(current.actions.map((action) => action.id)).toEqual(['new_run', 'menu']);
  });

  it('routes each action to its exact scene handler and refuses them after exit', () => {
    let transitions = 0;
    let active = true;
    const guardedRetry = vi.fn(() => { if (active && transitions === 0) transitions++; });
    const guardedMenu = vi.fn();
    const binding = portraitEndBinding('defeat', () => outcome({ sceneActive: active }), guardedRetry, guardedMenu);
    const current = binding();
    current.actions[0].activate();
    current.actions[0].activate();
    current.actions[1].activate();
    expect(guardedRetry).toHaveBeenCalledTimes(2);
    expect(transitions).toBe(1);
    expect(guardedMenu).toHaveBeenCalledTimes(1);
    active = false;
    const stale = binding();
    expect(stale.actions.every((action) => !action.enabled)).toBe(true);
    stale.actions[0].activate();
    stale.actions[1].activate();
    expect(guardedRetry).toHaveBeenCalledTimes(2);
    expect(guardedMenu).toHaveBeenCalledTimes(1);
  });
});
