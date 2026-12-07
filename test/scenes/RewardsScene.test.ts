import { beforeEach, describe, expect, it, vi } from 'vitest';

// Focused regression for the reused-RewardsScene stale-offer nit. We exercise
// the private offer-creation step directly so the rest of Phaser's scene graph
// is irrelevant: only the run lookup and the shared offer UI matter.
const getCurrentRun = vi.fn();
const createTraitOfferUI = vi.fn();

vi.mock('../../src/managers/GameStateManager', () => ({
  GameStateManager: {
    getInstance: () => ({
      getCurrentRun,
      getSettings: () => ({ accessibility: { reducedMotion: true } })
    })
  }
}));

vi.mock('../../src/utils/TraitOfferUI', () => ({
  createTraitOfferUI: (...args: unknown[]) => createTraitOfferUI(...args)
}));

vi.mock('../../src/audio/Sfx', () => ({
  Sfx: { getInstance: () => ({ play: vi.fn() }) }
}));

// RewardsScene imports Phaser for its Scene base class. The real package has a
// broken optional WebGL dependency in this checkout; only the class surface
// used by the scene under test is needed.
vi.mock('phaser', () => ({
  default: {
    Scene: class {
      constructor(_config?: unknown) {}
    },
    Math: { RND: { pick: (items: unknown[]) => items[0] } }
  }
}));

import { RewardsScene } from '../../src/scenes/RewardsScene';

function stubGameObject(): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  const chain = () => obj;
  obj.setOrigin = chain;
  obj.setStrokeStyle = chain;
  obj.setInteractive = chain;
  obj.on = chain;
  obj.setColor = chain;
  obj.setBackgroundColor = chain;
  obj.setText = chain;
  return obj;
}

function makeScene(): RewardsScene {
  const scene = new RewardsScene();
  // init() only stores the data, so a reused scene can be re-initialised.
  scene.init({
    dinosaur: 'tyrannosaurus' as never,
    nodeId: 'node-1',
    enemyName: 'Raptor',
    fossilsEarned: 10,
    experienceGained: 5,
    combatTurns: 3
  });
  // Minimal Phaser surface used by create(): text/rectangle factories and a
  // tween no-op. The fade helper only needs cameras.main.fadeIn/once.
  const add = {
    rectangle: () => stubGameObject(),
    text: () => stubGameObject()
  };
  (scene as unknown as { add: unknown }).add = add;
  (scene as unknown as { tweens: unknown }).tweens = { add: vi.fn() };
  (scene as unknown as { children: unknown }).children = { list: [] };
  (scene as unknown as { cameras: unknown }).cameras = {
    main: { fadeIn: vi.fn(), fadeOut: vi.fn(), once: vi.fn() }
  };
  return scene;
}

function createOffers(scene: RewardsScene): void {
  // Exercise the real lifecycle entry point where traitOffer is reset.
  scene.create();
}

describe('RewardsScene reused instance trait offers', () => {
  beforeEach(() => {
    getCurrentRun.mockReset();
    createTraitOfferUI.mockReset();
    createTraitOfferUI.mockImplementation(() => ({
      ids: ['trait_a', 'trait_b', 'trait_c'],
      cards: [],
      chosenId: undefined,
      choose: vi.fn()
    }));
  });

  it('drops a previous offer when the scene is reused with no current run', () => {
    const scene = makeScene();
    getCurrentRun.mockReturnValue({ seed: 'seed-1', traits: [] });
    createOffers(scene);
    expect(createTraitOfferUI).toHaveBeenCalledTimes(1);

    // Same scene instance, now no run (save cleared / scene reused).
    getCurrentRun.mockReturnValue(null);
    createOffers(scene);
    expect(createTraitOfferUI, 'no new offer is rolled').toHaveBeenCalledTimes(1);

    const binding = scene.getPortraitBinding()();
    const traitActions = binding.actions.filter((a) => a.id.startsWith('trait_'));
    expect(traitActions, 'stale trait actions must not survive a no-run reuse').toEqual([]);
    expect(binding.actions.map((a) => a.id), 'normal offers still render').toContain('continue');
  });

  it('keeps the correct trait actions when reused with a valid run', () => {
    const scene = makeScene();
    getCurrentRun.mockReturnValue({ seed: 'seed-1', traits: [] });
    createOffers(scene);
    const first = scene.getPortraitBinding()();
    expect(first.actions.filter((a) => a.id.startsWith('trait_'))).toHaveLength(3);

    // A fresh valid run on the same instance must replace (not duplicate) the offer.
    createTraitOfferUI.mockImplementationOnce(() => ({
      ids: ['trait_x', 'trait_y', 'trait_z'],
      cards: [],
      choose: vi.fn()
    }));
    getCurrentRun.mockReturnValue({ seed: 'seed-2', traits: [] });
    createOffers(scene);
    const second = scene.getPortraitBinding()();
    const traitActions = second.actions.filter((a) => a.id.startsWith('trait_'));
    expect(traitActions, 'exactly one fresh set of trait actions').toHaveLength(3);
    expect(traitActions.map((a) => a.id)).toEqual(
      expect.arrayContaining([
        'trait_0_trait_x', 'trait_1_trait_y', 'trait_2_trait_z'
      ])
    );
  });
});
