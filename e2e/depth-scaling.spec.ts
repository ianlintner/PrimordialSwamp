import { expect, test, type Page } from '@playwright/test';
import { capture, clickWhere, dismissHowTo, gameSnapshot, waitForScene } from './helpers';

const SEED = 'ps-fun-5-depth';

interface DepthState {
  active: boolean;
  depth: number;
  enemyId: string;
  enemyTier: string;
  enemyMaxHp: number;
  label: string;
  visible: boolean;
  fossilReward: number;
}

/** Read the live encounter selection and the Phaser Text named `difficultyText`. */
async function depthState(page: Page): Promise<DepthState> {
  return page.evaluate(() => {
    const game = (window as any).__psGame;
    const scene = game.scene.getScene('CombatScene');
    const text = (scene?.children?.list ?? []).find(
      (obj: any) => obj?.name === 'difficultyText'
    );
    return {
      active: !!scene?.scene?.isActive(),
      depth: scene?.depth ?? 0,
      enemyId: scene?.enemy?.id ?? '',
      enemyTier: scene?.enemy?.tier ?? '',
      enemyMaxHp: scene?.enemy?.maxHp ?? 0,
      label: typeof text?.text === 'string' ? text.text : '',
      visible: text?.visible === true,
      fossilReward: scene?.enemyFossilReward ?? 0
    };
  });
}

test('depth 1 combat uses a basic enemy and shows the difficulty label', async ({ page }) => {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await clickWhere(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN')
  );
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);
  await clickWhere(page, 'a dinosaur card', (c) =>
    c.scene === 'CharacterSelectScene' && !['BACK', 'START RUN'].includes(c.label)
  );
  await clickWhere(page, 'START RUN', (c) =>
    c.scene === 'CharacterSelectScene' && c.label === 'START RUN'
  );
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(700);
  await clickWhere(page, 'first available map node', (c) =>
    c.scene === 'MapScene' && /^0-/.test(c.parentName)
  );
  await waitForScene(page, 'CombatScene');
  await page.waitForTimeout(600);

  const state = await depthState(page);
  expect(state.active, 'CombatScene should be active').toBe(true);
  expect(state.depth, 'first column is depth 1').toBe(1);
  expect(state.enemyId, 'an enemy should be selected').not.toBe('');
  expect(state.enemyTier, 'depth 1 must only draw basic enemies').toBe('basic');
  expect(state.enemyMaxHp, 'scaled enemy should have hp').toBeGreaterThan(0);
  expect(state.fossilReward, 'enemy reward should be resolved on entry').toBeGreaterThan(0);
  expect(state.visible, 'difficultyText should be visible').toBe(true);
  expect(state.label, 'label should describe the depth').toMatch(
    /^Depth 1 · (Easy|Challenging|Hard|Brutal|Nightmare)$/
  );

  const capturePath = await capture(page, 'ps-fun-5-depth-1280.png');
  console.log(`capture=${capturePath}`);
  expect((await gameSnapshot(page)).scenes).toContain('CombatScene');
});
