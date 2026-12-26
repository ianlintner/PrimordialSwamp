import { expect, test, type Page } from '@playwright/test';
import { dismissHowTo, gameSnapshot, waitForScene } from './helpers';

/**
 * A fossil or event node changes the run on the spot, so the map has to say
 * what happened for long enough to read. The first node is turned into an
 * event here and the roll is fixed; the visit itself is ordinary keyboard play,
 * including the Left/Right keys a player tries on side-by-side cards.
 */
async function focusedSpecies(page: Page): Promise<string | undefined> {
  return page.evaluate(
    () => (window as any).__psGame.scene.getScene('CharacterSelectScene').navigation?.focusedId
  );
}

test('Left/Right walk the species cards and an event says what it did', async ({ page }) => {
  await page.goto('/?seed=ps-map-outcome');
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(800);
  await page.keyboard.press('Enter');
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);

  const first = await focusedSpecies(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => focusedSpecies(page), { message: 'Right moves to the next card' }).not.toBe(first);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => focusedSpecies(page), { message: 'Left moves back' }).toBe(first);

  await page.keyboard.press('Enter');
  for (let i = 0; i < 12 && (await focusedSpecies(page)) !== 'species-start'; i++) {
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(150);
  }
  await page.keyboard.press('Enter');
  await dismissHowTo(page);
  await waitForScene(page, 'MapScene');
  await page.waitForTimeout(600);

  await page.evaluate(() => {
    const map = (window as any).__psGame.scene.getScene('MapScene');
    map.nodes[0][0].type = 'event';
    map.playerHealth = 3; // the storm's 5 damage is clamped at 1 HP
    // Keep the original on the page: Playwright cannot send a function back.
    (window as any).__psRealRandom = Math.random;
    Math.random = () => 0.5; // the storm
  });
  try {
    await page.keyboard.press('Enter');
  } finally {
    // Engine code outside this visit needs its normal RNG; a page-wide stub
    // left in place breaks Phaser text initialization in the next scene.
    await page.evaluate(() => { Math.random = (window as any).__psRealRandom; });
  }
  const banner = () =>
    page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('MapScene');
      const text = scene.children.list.find(
        (o: any) => typeof o.text === 'string' && o.text.includes('sudden storm')
      );
      return text
        ? { label: text.text as string, alpha: text.alpha as number, size: parseFloat(text.style.fontSize), hp: scene.playerHealth as number }
        : null;
    });
  await expect.poll(banner, { message: 'the event result is announced' }).not.toBeNull();
  const announced = await banner();
  expect(announced?.label, 'the banner reports the HP actually lost').toContain('Lose 2 HP.');
  expect(announced?.hp, 'the storm clamps at 1 HP').toBe(1);
  // Two seconds later it is still fully opaque, not mid-fade or gone.
  await page.waitForTimeout(2000);
  const held = await banner();
  expect(held?.alpha, 'result is still readable after two seconds').toBe(1);
  expect(held?.size).toBeGreaterThanOrEqual(26);
  // It clears by itself afterwards.
  await expect.poll(banner, { timeout: 10_000 }).toBeNull();
  expect((await gameSnapshot(page)).scenes).toContain('MapScene');
});
