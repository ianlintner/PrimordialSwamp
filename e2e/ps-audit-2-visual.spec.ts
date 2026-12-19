/**
 * PS-AUDIT-2 visual proof: real 1280x720 desktop captures of the polished
 * screens. `window.__psGame` is used only to reach the terminal VictoryScene
 * with the same summary the game supplies; all other navigation is real input.
 */
import { expect, test, type Page } from '@playwright/test';
import { capture, clickWhere, waitForScene } from './helpers';

const SEED = 'ps-audit-2-proof';

async function openMenu(page: Page): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(1200);
}

async function openCharacterSelect(page: Page): Promise<void> {
  await openMenu(page);
  await clickWhere(page, 'START NEW RUN', (c) =>
    c.scene === 'MenuScene' && c.label.includes('START NEW RUN')
  );
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(1200);
}

test('visual: menu mute button shows explicit ON state', async ({ page }) => {
  await openMenu(page);
  const button = (await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MenuScene');
    const object = scene?.children?.getByName?.('muteButton');
    return object ? { text: object.text, hit: object.input?.hitArea } : null;
  }));
  expect(button?.text).toContain('SOUND: ON');
  expect(button?.hit).toBeTruthy();
  await capture(page, 'ps-audit-2-menu-mute-1280x720.png');
});

test('visual: character select page 1 clears the header and shows readable cards', async ({ page }) => {
  await openCharacterSelect(page);
  await capture(page, 'ps-audit-2-character-select-p1-1280x720.png');
});

test('visual: character select page 4 shows human role badges and locked cards', async ({ page }) => {
  await openCharacterSelect(page);
  for (let i = 0; i < 3; i++) {
    await clickWhere(page, 'NEXT', (c) =>
      c.scene === 'CharacterSelectScene' && c.parentName === 'pageNext' && /NEXT/.test(c.label)
    );
    await page.waitForTimeout(400);
  }
  await capture(page, 'ps-audit-2-character-select-p4-1280x720.png');
});

test('visual: victory renders the actual Ankylosaurus sprite', async ({ page }) => {
  await openMenu(page);
  await page.evaluate(() => {
    (window as any).__psGame.scene.start('VictoryScene', {
      dinosaur: 'ankylosaurus',
      depth: 5,
      combatsWon: 7,
      fossilsCollected: 42,
      runDurationMs: 323000
    });
  });
  await waitForScene(page, 'VictoryScene');
  await page.waitForTimeout(1400);
  const art = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('VictoryScene');
    const found: string[] = [];
    const walk = (objects: any[]): void => {
      for (const object of objects ?? []) {
        if (typeof object?.name === 'string' && object.name.startsWith('speciesArt:')) found.push(object.name);
        if (Array.isArray(object?.list)) walk(object.list);
      }
    };
    walk(scene?.children?.list ?? []);
    return found;
  });
  expect(art, 'victory art uses the real species, not a T-Rex emoji').toContain('speciesArt:ankylosaurus');
  await capture(page, 'ps-audit-2-victory-ankylosaurus-1280x720.png');
});
