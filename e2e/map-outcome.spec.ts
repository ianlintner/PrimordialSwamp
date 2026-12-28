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
    // Time the message inside the page. On a slow machine the questions of
    // this test take so long that they would miss it.
    const seen = { label: '', size: 0, hp: 0, from: 0, readableMs: 0, gone: false };
    (window as any).__psMessage = seen;
    map.events.on('update', () => {
      const text = map.children.list.find((o: any) => typeof o.text === 'string' && o.text.includes('sudden storm'));
      if (!text) {
        seen.gone = seen.label !== '';
        return;
      }
      Object.assign(seen, { label: text.text, size: parseFloat(text.style.fontSize), hp: map.playerHealth });
      seen.from ||= performance.now();
      if (text.alpha === 1) seen.readableMs = performance.now() - seen.from;
    });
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
  const message = () =>
    page.evaluate(() => (window as any).__psMessage as
      { label: string; size: number; hp: number; readableMs: number; gone: boolean });
  await expect.poll(async () => (await message()).label, { message: 'the event result is announced' }).not.toBe('');
  await expect.poll(async () => (await message()).gone, { message: 'it clears by itself', timeout: 30_000 }).toBe(true);
  const shown = await message();
  expect(shown.label, 'the banner reports the HP actually lost').toContain('Lose 2 HP.');
  expect(shown.hp, 'the storm clamps at 1 HP').toBe(1);
  expect(shown.size).toBeGreaterThanOrEqual(26);
  expect(shown.readableMs, 'fully opaque for at least two seconds').toBeGreaterThanOrEqual(2000);
  expect((await gameSnapshot(page)).scenes).toContain('MapScene');
});
