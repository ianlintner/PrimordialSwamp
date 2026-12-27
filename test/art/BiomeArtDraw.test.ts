import { describe, it, expect, vi } from 'vitest';
import { BiomeType } from '../../src/types/Encounter.types';

// combatPalette / drawing helpers are pure; stubbing Phaser keeps this DOM-free.
vi.mock('phaser', () => ({
  default: { Display: { Color: { GetColor: () => 0 } } }
}));

/**
 * BiomeArt draws exclusively through Phaser Graphics. A recording Graphics
 * stub lets these tests assert real draw calls, reducedMotion behaviour and
 * teardown without booting a browser.
 */
function makeGraphics(): any {
  const g: any = { name: '', depth: 0, destroyed: false, commandBuffer: [] as string[], calls: [] as any[] };
  g.setName = vi.fn((name: string) => { g.name = name; return g; });
  g.setDepth = vi.fn((depth: number) => { g.depth = depth; return g; });
  g.destroy = vi.fn(() => { g.destroyed = true; });
  g.clear = vi.fn(() => { g.commandBuffer.push('clear'); return g; });
  for (const method of [
    'fillStyle', 'fillRect', 'lineStyle', 'lineBetween', 'fillEllipse',
    'strokeEllipse', 'fillCircle', 'fillTriangle', 'beginPath', 'moveTo',
    'lineTo', 'closePath', 'fillPath', 'strokePath'
  ]) {
    g[method] = vi.fn((...args: any[]) => {
    g.commandBuffer.push(method);
    g.calls.push({ method, args });
    return g;
  });
  }
  return g;
}

function makeScene(): { scene: any; graphics: any[] } {
  const graphics: any[] = [];
  const scene: any = {
    add: {
      graphics: () => {
        const g = makeGraphics();
        graphics.push(g);
        return g;
      }
    }
  };
  return { scene, graphics };
}

const options = {
  width: 1280,
  height: 720,
  seed: 'unit-seed'
};

describe('BiomeArt procedural backdrops', () => {
  it('creates menu layers with real draw calls and no animated layer under reducedMotion', async () => {
    const { createMenuBackdrop } = await import('../../src/art/BiomeArt');
    const { scene, graphics } = makeScene();
    const backdrop = createMenuBackdrop(scene, { ...options, reducedMotion: true });
    expect(graphics.map((g) => g.name)).toContain('menu:sky');
    expect(graphics.map((g) => g.name)).toContain('menu:horizon');
    expect(graphics.map((g) => g.name)).toContain('menu:water');
    expect(graphics.map((g) => g.name)).toContain('menu:foreground');
    for (const g of graphics) expect(g.commandBuffer.length).toBeGreaterThan(0);
    // Spores are drawn once statically; there is no update hook to animate them.
    expect(backdrop.layers.some((layer) => layer.update)).toBe(false);

    backdrop.destroy();
    for (const g of graphics) expect(g.destroy).toHaveBeenCalledTimes(1);
  });

  it('adds an update hook for menu spores only when motion is allowed', async () => {
    const { createMenuBackdrop, updateBackdrop } = await import('../../src/art/BiomeArt');
    const { scene, graphics } = makeScene();
    const backdrop = createMenuBackdrop(scene, { ...options, reducedMotion: false });
    const animated = backdrop.layers.filter((layer) => layer.update);
    expect(animated).toHaveLength(1);
    const spores = graphics.find((g) => g.name === 'menu:spores');
    const before = spores.commandBuffer.filter((c: string) => c === 'clear').length;
    updateBackdrop(backdrop, 1000, 16);
    expect(spores.commandBuffer.filter((c: string) => c === 'clear').length).toBe(before + 1);
    // Idempotent teardown: destroy() must not throw twice.
    backdrop.destroy();
    backdrop.destroy();
  });

  it('draws biome-distinct combat arenas, suppresses motes under reducedMotion and disposes', async () => {
    const { createCombatBackdrop, updateBackdrop } = await import('../../src/art/BiomeArt');
    const { scene, graphics } = makeScene();
    const backdrop = createCombatBackdrop(scene, {
      ...options, biome: BiomeType.FERN_PRAIRIES, reducedMotion: true
    });
    const names = graphics.map((g) => g.name);
    expect(names).toEqual(expect.arrayContaining([
      'arena:sky', 'arena:ridges', 'arena:midground', 'arena:floor', 'arena:detail'
    ]));
    expect(names).not.toContain('arena:motes');
    for (const g of graphics) expect(g.commandBuffer.length).toBeGreaterThan(0);
    expect(backdrop.layers.some((layer) => layer.update)).toBe(false);
    updateBackdrop(backdrop, 2000, 16);
    backdrop.destroy();
    expect(graphics.every((g) => g.destroyed)).toBe(true);
  });

  it('draws a low-contrast map backdrop for each biome and disposes it', async () => {
    const { createMapBackdrop } = await import('../../src/art/BiomeArt');
    for (const biome of [BiomeType.COASTAL_WETLANDS, BiomeType.FERN_PRAIRIES, BiomeType.VOLCANIC_HIGHLANDS]) {
      const { scene, graphics } = makeScene();
      const backdrop = createMapBackdrop(scene, { ...options, biome, reducedMotion: false });
      expect(graphics).toHaveLength(1);
      expect(graphics[0].name).toBe('map:biomeBackdrop');
      expect(graphics[0].commandBuffer).toContain('fillRect');
      expect(backdrop.layers).toHaveLength(0);
      backdrop.destroy();
      expect(graphics[0].destroy).toHaveBeenCalledTimes(1);
    }
  });

  it('draws multi-ring grounded contact shadows', async () => {
    const { drawContactShadow } = await import('../../src/art/BiomeArt');
    const g = makeGraphics();
    drawContactShadow(g, 250, 386, 152, 0x4a9d5f);
    // Two stacked fills plus a ring stroke: a grounded contact patch.
    expect(g.commandBuffer.filter((c: string) => c === 'fillEllipse').length).toBe(2);
    expect(g.commandBuffer).toContain('strokeEllipse');
  });

  it('replaces Fern Prairies mesa blocks with layered fronds, cycads and Araucaria', async () => {
    const { createCombatBackdrop } = await import('../../src/art/BiomeArt');
    const { scene, graphics } = makeScene();
    createCombatBackdrop(scene, { ...options, biome: BiomeType.FERN_PRAIRIES, reducedMotion: true });
    const mid = graphics.find((g) => g.name === 'arena:midground');
    expect(mid).toBeTruthy();
    // No blocky brown mesa faces: midground never paints rectangles.
    expect(mid.commandBuffer).not.toContain('fillRect');
    // Layered foliage: frond/crown polygons, canopy arcs and hatched trunks.
    expect(mid.commandBuffer.filter((c: string) => c === 'fillTriangle').length).toBeGreaterThan(20);
    expect(mid.commandBuffer.filter((c: string) => c === 'lineBetween').length).toBeGreaterThan(10);
    expect(mid.commandBuffer.filter((c: string) => c === 'fillEllipse').length).toBeGreaterThan(5);
  });

  it('boosts Coastal Wetlands water reflection with extra ripples and rim strokes', async () => {
    const { createCombatBackdrop } = await import('../../src/art/BiomeArt');
    const coastalScene = makeScene();
    createCombatBackdrop(coastalScene.scene, {
      ...options, biome: BiomeType.COASTAL_WETLANDS, reducedMotion: true
    });
    const floor = coastalScene.graphics.find((g) => g.name === 'arena:floor');
    const mid = coastalScene.graphics.find((g) => g.name === 'arena:midground');
    expect(floor.commandBuffer.filter((c: string) => c === 'strokeEllipse').length).toBeGreaterThanOrEqual(8);
    expect(floor.commandBuffer.filter((c: string) => c === 'lineBetween').length).toBeGreaterThan(5);
    // The coastal silhouettes gained ink edges and sunlit rims over the base
    // canopy fills: both hues must be stroked, with real alpha.
    const lineColors = mid.calls.filter((c: any) => c.method === 'lineStyle')
      .map((c: any) => ({ color: c.args[1], alpha: c.args[2] }));
    expect(lineColors.some((c: any) => c.color === 0x13251f && c.alpha > 0)).toBe(true);
    expect(lineColors.some((c: any) => c.color === 0xbfe4cf && c.alpha > 0)).toBe(true);
    expect(mid.commandBuffer.filter((c: string) => c === 'lineBetween').length).toBeGreaterThan(60);
  });
});
