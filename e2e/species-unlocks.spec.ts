import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { capture, clickWhere, waitForScene } from './helpers';
import { resolveArtifactDir } from './artifactDir';

/**
 * PS-CONTENT 6/6: desktop proof of the species-selection contract on a fresh
 * save and on earned fixtures. All navigation is real mouse input;
 * `window.__psGame` is used only as a read-only probe to locate canvas controls
 * and assert scene state. No HP, progress, RNG or scene transition is modified.
 *
 * The one-shot award queue is session-only (PR #57). It is handed to the scene
 * through a sessionStorage hand-off so a reload inside the four-second window
 * is deterministic. Development seed traces for the real-play route are in
 * ~/lab/artifacts/primordial-swamp/ps-content-6/SEED-TRACES.md.
 */
const SEED = 'ps-content-000';
const GATED_UNION = [
  'deinonychus', 'ankylosaurus', 'pteranodon', 'tyrannosaurus', 'spinosaurus',
  'pachycephalosaurus', 'utahraptor', 'carnotaurus', 'parasaurolophus',
  'troodon', 'baryonyx', 'compsognathus'
];
const BANNER_KEY = 'primordial_swamp_unlock_banner';
const ENEMY_IDS = ["compsognathus_pack", "velociraptor", "oviraptor", "dilophosaurus", "stegosaurus", "coelophysis", "iguanodon", "triceratops", "pachyrhinosaurus", "dimetrodon", "pteranodon_enemy", "quetzalcoatlus", "sarcosuchus", "deinosuchus", "mosasaurus", "kronosaurus", "allosaurus", "spinosaurus_enemy", "carnotaurus_enemy", "acrocanthosaurus", "giganotosaurus", "therizinosaurus_enemy", "tyrannosaurus_boss", "megalodon", "didelphodon", "repenomamus", "titanomyrma", "meganeuropsis", "arthropleura", "archelon", "liopleurodon", "terror_bird", "kaprosuchus"];

function artifactDir(testInfo: TestInfo): string {
  return resolveArtifactDir(testInfo.outputDir);
}

async function openSelection(page: Page): Promise<void> {
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(600);
  await clickWhere(page, 'START NEW RUN', (c) => c.scene === 'MenuScene' && /START NEW RUN/.test(c.label));
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);
}

async function pageTo(page: Page, target: number): Promise<void> {
  const current = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    return scene?.getActivePage?.() ?? 0;
  });
  for (let n = current; n < target; n++) {
    await clickWhere(page, 'NEXT', (c) =>
      c.scene === 'CharacterSelectScene' && c.parentName === 'pageNext' && /NEXT/.test(c.label)
    );
    await page.waitForTimeout(320);
  }
}

/** Read-only probe of the interactive species cards on the current page. */
async function selectableOnPage(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    const out: string[] = [];
    for (const child of scene.children.list as any[]) {
      if (!Array.isArray(child.list)) continue;
      const bg = child.list.find((c: any) => c.input?.enabled);
      const panel = child.list.find((c: any) => typeof c.name === 'string' && c.name.startsWith('panel:card-'));
      if (bg && panel) out.push(panel.name.replace('panel:card-', ''));
    }
    return out;
  });
}

async function selectableUnion(page: Page): Promise<string[]> {
  const ids: string[] = [];
  for (let p = 0; p < 5; p++) {
    ids.push(...await selectableOnPage(page));
    if (p < 4) await pageTo(page, p + 1);
  }
  return ids;
}

async function bannerObjects(page: Page): Promise<Array<{ text: string; fontSize: string; width: number }>> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    const seen = (scene?.children?.list ?? [])
      .filter((obj: any) => typeof obj.text === 'string' && /^Unlocked:/.test(obj.text))
      .map((obj: any) => ({
        text: obj.text,
        fontSize: String(obj.style?.fontSize ?? ''),
        width: obj.style?.wordWrapWidth ?? obj.style?.wordWrap?.width ?? 0
      }));
    // The title is drawn as a shadow plus a main text; both carry the copy.
    return seen.filter((entry: any, index: number) => seen.findIndex((s: any) => s.text === entry.text) === index);
  });
}

test('fresh save selects only the three starters and keeps the pager non-wrapping', async ({ page }, testInfo: TestInfo) => {
  const dir = artifactDir(testInfo);
  await page.goto(`/?seed=${SEED}`);
  await openSelection(page);
  expect(await selectableOnPage(page)).toEqual(['deinonychus', 'ankylosaurus', 'pteranodon']);
  expect(await bannerObjects(page)).toEqual([]);
  expect(await selectableUnion(page)).toEqual(['deinonychus', 'ankylosaurus', 'pteranodon']);
  const pager = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    return {
      next: scene.children.getByName('pageNext')?.getData('enabled'),
      label: scene.children.getByName('pageLabel')?.text
    };
  });
  expect(pager.label).toBe('Page 5/5');
  expect(pager.next).toBe(false);
  await capture(page, 'content-fresh-page5-1280x720.png', dir);
});

test('one-shot unlock banner is exact, survives a reload and expires back to the title', async ({ page }, testInfo: TestInfo) => {
  const dir = artifactDir(testInfo);
  await page.goto(`/?seed=${SEED}`);
  // The queue is session-only; seed the composed message exactly as the scene
  // does when the manager hands it over on the reward entry.
  await page.evaluate(([key, message]) => sessionStorage.setItem(key, message),
    [BANNER_KEY, 'Unlocked: Spinosaurus, Tyrannosaurus Rex, Utahraptor']);
  await page.reload();
  await openSelection(page);
  let banners = await bannerObjects(page);
  expect(banners.length, 'one canvas banner').toBe(1);
  expect(banners[0].text).toBe('Unlocked: Spinosaurus, Tyrannosaurus Rex, Utahraptor');
  expect(parseInt(banners[0].fontSize, 10)).toBeLessThanOrEqual(22);
  expect(banners[0].width).toBe(1200);
  await capture(page, 'content-banner-1280x720.png', dir);

  // Reload inside the four-second window: still shown once, never duplicated.
  await page.reload();
  await openSelection(page);
  banners = await bannerObjects(page);
  expect(banners.length, 'exactly one banner after reload').toBe(1);
  expect(banners[0].text).toBe('Unlocked: Spinosaurus, Tyrannosaurus Rex, Utahraptor');

  // Let the real timer expire, then re-enter: no repeat and title restored.
  // It counts frame time, which falls behind the clock on a slow machine.
  await expect.poll(() => bannerObjects(page), { message: 'banner expired', timeout: 30_000 }).toEqual([]);
  const title = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    return (scene?.children?.list ?? [])
      .filter((obj: any) => typeof obj.text === 'string')
      .map((obj: any) => obj.text)
      .find((text: string) => /DINOSAUR/.test(text)) ?? '';
  });
  expect(title).toBe('SELECT YOUR DINOSAUR');
  await clickWhere(page, 'BACK', (c) => c.scene === 'CharacterSelectScene' && /BACK/.test(c.label));
  await waitForScene(page, 'MenuScene');
  await openSelection(page);
  expect(await bannerObjects(page), 'no repeat on re-entry').toEqual([]);
});

test('earned Spinosaurus starts a Fern run and survives a reload', async ({ page }, testInfo: TestInfo) => {
  const dir = artifactDir(testInfo);
  await page.goto(`/?seed=${SEED}`);
  await page.evaluate(() => {
    const key = 'primordial_swamp_save_v1';
    const save = JSON.parse(localStorage.getItem(key) ?? '{}');
    save.metaProgress = {
      ...(save.metaProgress ?? {}),
      unlockedDinosaurs: [...new Set([...(save.metaProgress?.unlockedDinosaurs ?? []), 'spinosaurus'])]
    };
    localStorage.setItem(key, JSON.stringify(save));
  });
  await page.reload();
  await openSelection(page);
  await pageTo(page, 1);
  expect(await selectableOnPage(page)).toContain('spinosaurus');
  await clickWhere(page, 'spinosaurus', (c) =>
    c.scene === 'CharacterSelectScene' && c.name === 'panel:card-spinosaurus'
  );
  await clickWhere(page, 'BIOME', (c) => c.scene === 'CharacterSelectScene' && c.name === 'biomeToggle');
  await clickWhere(page, 'START RUN', (c) => c.scene === 'CharacterSelectScene' && c.label === 'START RUN');
  await expect.poll(() => page.evaluate(() => {
    const scenes = (window as any).__psGame.scene.getScenes(true).map((s: any) => s.scene.key);
    return scenes.includes('MapScene') || scenes.includes('HowToScene');
  })).toBe(true);
  if (await page.evaluate(() => (window as any).__psGame.scene.getScenes(true).some((s: any) => s.scene.key === 'HowToScene'))) {
    await page.keyboard.press('Enter');
  }
  await waitForScene(page, 'MapScene');
  const save = await page.evaluate(() => JSON.parse(localStorage.getItem('primordial_swamp_save_v1') ?? '{}'));
  expect(save.currentRun.dinosaur).toBe('spinosaurus');
  expect(save.currentRun.biome).toBe('fern_prairies');
  await capture(page, 'content-spinosaurus-fern-1280x720.png', dir);
  await page.reload();
  await waitForScene(page, 'MenuScene');
  const reloaded = await page.evaluate(() => JSON.parse(localStorage.getItem('primordial_swamp_save_v1') ?? '{}'));
  expect(reloaded.currentRun.dinosaur, 'species survives reload').toBe('spinosaurus');
  expect(reloaded.metaProgress.unlockedDinosaurs).toContain('spinosaurus');
});

test('fully earned fixture exposes the 12 selectable gated ids', async ({ page }) => {
  await page.goto(`/?seed=${SEED}`);
  await page.evaluate((ids) => {
    const key = 'primordial_swamp_save_v1';
    const save = JSON.parse(localStorage.getItem(key) ?? '{}');
    save.metaProgress = {
      ...(save.metaProgress ?? {}),
      victories: 10,
      fossilFragments: 100,
      statistics: { ...(save.metaProgress?.statistics ?? {}), deepestDepth: 5 },
      codexEntries: ids
    };
    localStorage.setItem(key, JSON.stringify(save));
  }, ENEMY_IDS);
  await page.reload();
  await openSelection(page);
  const union = await selectableUnion(page);
  expect(union.length, 'exact 12 gated ids').toBe(12);
  expect([...union].sort()).toEqual([...GATED_UNION].sort());
});
