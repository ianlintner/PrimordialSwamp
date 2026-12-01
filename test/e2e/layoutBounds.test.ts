import { describe, expect, it } from 'vitest';
import {
  findBoundsOffenders,
  formatOffenders,
  type LayoutObject,
  type PanelMap
} from '../../e2e/layoutBounds';

const viewport = { width: 1280, height: 720 };
const panels: PanelMap = {
  card: { left: 100, top: 100, right: 400, bottom: 500 }
};

const obj = (over: Partial<LayoutObject>): LayoutObject => ({
  label: 'obj',
  left: 120,
  top: 120,
  right: 200,
  bottom: 140,
  ...over
});

describe('findBoundsOffenders', () => {
  it('accepts an object contained by the viewport and its panel', () => {
    expect(findBoundsOffenders([obj({ panel: 'card' })], panels, viewport)).toEqual([]);
  });

  it('reports an object that overflows its panel and names the edge', () => {
    const offenders = findBoundsOffenders(
      [obj({ label: 'Text "HP"', panel: 'card', right: 475 })],
      panels,
      viewport
    );
    expect(offenders).toHaveLength(1);
    expect(offenders[0].container).toBe('panel:card');
    expect(offenders[0].overflow.right).toBe(75);
    expect(formatOffenders(offenders)).toContain('right +75px');
  });

  it('reports an object that leaves the viewport', () => {
    const offenders = findBoundsOffenders(
      [obj({ label: 'banner', left: -30, bottom: 730 })],
      panels,
      viewport
    );
    expect(offenders).toHaveLength(1);
    expect(offenders[0].container).toBe('viewport');
    expect(offenders[0].overflow.left).toBe(30);
    expect(offenders[0].overflow.bottom).toBe(10);
  });

  it('ignores sub-pixel overshoot within tolerance', () => {
    expect(
      findBoundsOffenders([obj({ panel: 'card', right: 400.4 })], panels, viewport)
    ).toEqual([]);
  });

  it('does not panel-check objects with no panel, and honours skipPanel', () => {
    const wide = obj({ right: 900 });
    expect(findBoundsOffenders([wide], panels, viewport)).toEqual([]);
    expect(
      findBoundsOffenders([{ ...wide, panel: 'card', skipPanel: true }], panels, viewport)
    ).toEqual([]);
  });

  it('fails loudly on an unknown panel id', () => {
    const offenders = findBoundsOffenders([obj({ panel: 'nope' })], panels, viewport);
    expect(offenders).toHaveLength(1);
    expect(offenders[0].container).toContain('missing');
  });
});
