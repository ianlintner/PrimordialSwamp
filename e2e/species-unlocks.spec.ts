import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { capture, clickWhere, gameSnapshot, waitForScene } from './helpers';
import { resolveArtifactDir } from './artifactDir';
import enemiesData from '../src/data/enemies.json';

/**
 * PS-CONTENT 6/6: desktop proof that a species is earned by real play, shown
 * once on the next selection entry, and immediately playable. Every input is
 * a real mouse click / key press. `window.__ps*` is used only as a read-only
 * probe to locate canvas controls; no HP, progress, RNG or scene transition
 * is modified. The seed is pinned in CI; development seed traces are in
 * ~/lab/artifacts/primordial-swamp/ps-content-6/EVIDENCE.md.
 */
const SEED = 'ps-content-000';
const DEPTHS = [0, 1, 2, 3, 4];
const GATED_UNION = [
  'deinonychus', 'ankylosaurus', 'pteranodon', 'tyrannosaurus', 'spinosaurus',
  'pachycephalosaurus', 'utahraptor', 'carnotaurus', 'parasaurolophus',
  'troodon', 'baryonyx', 'compsognathus'
];

function artifactDir(testInfo: TestInfo): string {
  return resolveArtifactDir(testInfo.outputDir);
}

async function saved(page: Page): Promise<any> {
  await expect.poll(async () => page.evaluate(() => {
    const raw = localStorage.getItem('primordial_swamp_save_v1');
    return Boolean(raw && JSON.parse(raw).metaProgress);
  })).toBe(true);
  return page.evaluate(() => JSON.parse(localStorage.getItem('primordial_swamp_save_v1') ?? '{}'));
}

async function activeScenes(page: Page): Promise<string[]> {
  return (await gameSnapshot(page)).scenes;
}

/** Read node type/availability from the live map (read-only probe). */
async function mapNodes(page: Page): Promise<Array<{ id: string; type: string; available: boolean; visited: boolean }>> {
  return page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('MapScene');
    return (scene?.nodes?.flat?.() ?? []).map((n: any) => ({
      id: n.id, type: n.type, available: n.available, visited: n.visited
    }));
  });
}

async function dismissHelp(page: Page): Promise<void> {
  const settled = () => page.evaluate(() => {
    const scenes = (window as any).__psGame.scene.getScenes(true).map((s: any) => s.scene.key);
    return scenes.includes('MapScene') || scenes.includes('HowToScene');
  });
  await expect.poll(settled).toBe(true);
  if (await page.evaluate(() => (window as any).__psGame.scene.getScenes(true).some((s: any) => s.scene.key === 'HowToScene'))) {
    await page.keyboard.press('Enter');
    await waitForScene(page, 'MapScene');
  }
}

async function resolveCombat(page: Page): Promise<void> {
  for (let turn = 0; turn < 80; turn++) {
    if (!(await activeScenes(page)).includes('CombatScene')) return;
    const state = await page.evaluate(() => {
      const scene = (window as any).__psGame.scene.getScene('CombatScene');
      return { stamina: scene.player?.stamina ?? 0, hp: scene.player?.hp ?? 0 };
    });
    const target = state.stamina >= 10 ? 'btn_attack' : 'btn_defend';
    try {
      await clickWhere(page, target, (c) => c.scene === 'CombatScene' && c.parentName === target);
    } catch {
      await page.waitForTimeout(250);
      continue;
    }
    await page.waitForTimeout(350);
    const scenes = await activeScenes(page);
    if (scenes.includes('RewardsScene')) {
      await clickWhere(page, 'CONTINUE EXPEDITION', (c) =>
        c.scene === 'RewardsScene' && /CONTINUE EXPEDITION/.test(c.label)
      );
      await page.waitForTimeout(450);
      return;
    }
    if (scenes.includes('VictoryScene') || scenes.includes('GameOverScene')) return;
  }
  throw new Error('combat exceeded 80 real turns');
}

async function openSelection(page: Page): Promise<void> {
  await waitForScene(page, 'MenuScene');
  await page.waitForTimeout(600);
  await clickWhere(page, 'START NEW RUN', (c) => c.scene === 'MenuScene' && /START NEW RUN/.test(c.label));
  await waitForScene(page, 'CharacterSelectScene');
  await page.waitForTimeout(900);
}

/** Real canvas click on a species card by stable panel name. */
async function clickSpecies(page: Page, id: string): Promise<void> {
  await clickWhere(page, id, (c) =>
    c.scene === 'CharacterSelectScene' && c.name === `panel:card-${id}`
  );
}

async function pageTo(page: Page, target: number): Promise<void> {
  for (let n = 0; n < target; n++) {
    await clickWhere(page, 'NEXT', (c) =>
      c.scene === 'CharacterSelectScene' && c.parentName === 'pageNext' && /NEXT/.test(c.label)
    );
    await page.waitForTimeout(320);
  }
}

async function selectableUnion(page: Page): Promise<string[]> {
  const ids: string[] = [];
  for (let p = 0; p < 5; p++) {
    const pageIds = await page.evaluate(() => {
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
    ids.push(...pageIds);
    if (p < 4) await pageTo(page, p + 1);
  }
  return ids;
}

test('real play unlocks Spinosaurus, shows the one-shot banner and lets you play it', async ({ page }, testInfo: TestInfo) => {
  const dir = artifactDir(testInfo);
  await page.goto(`/?seed=${SEED}`);
  await openSelection(page);

  // Fresh save: only the three starters are selectable on page 1.
  expect(await selectableUnion(page)).toEqual(['deinonychus', 'ankylosaurus', 'pteranodon']);
  // selectableUnion ends on page 5; reload returns to page 1 without wrapping.
  await page.reload();
  await openSelection(page);
  await clickSpecies(page, 'ankylosaurus');
  await clickWhere(page, 'START RUN', (c) => c.scene === 'CharacterSelectScene' && c.label === 'START RUN');
  await dismissHelp(page);
  await waitForScene(page, 'MapScene');

  for (const depth of DEPTHS) {
    await waitForScene(page, 'MapScene');
    const options = (await mapNodes(page)).filter((n) => n.available && n.id.startsWith(`${depth}-`));
    const rank: Record<string, number> = { REST: 0, COMBAT: 1, ELITE: 2, BOSS: 3 };
    options.sort((a, b) => (rank[a.type] ?? 99) - (rank[b.type] ?? 99));
    const chosen = options.find((n) => n.type !== 'EVENT' && n.type !== 'RESOURCE');
    if (!chosen) throw new Error(`dead end at depth ${depth}: ${JSON.stringify(options)}`);
    await clickWhere(page, `node ${chosen.id}`, (c) => c.scene === 'MapScene' && c.parentName === chosen.id);
    await page.waitForTimeout(400);
    const scenes = await activeScenes(page);
    if (scenes.includes('RestScene')) {
      await clickWhere(page, 'REST', (c) => c.scene === 'RestScene' && c.name === 'rest_rest');
      await waitForScene(page, 'MapScene');
    } else if (scenes.includes('CombatScene')) {
      await resolveCombat(page);
    } else if (scenes.includes('VictoryScene')) {
      break;
    }
    if (chosen.type === 'COMBAT' || chosen.type === 'ELITE') {
      const saveAfter = await saved(page);
      if (depth === 2) {
        expect(saveAfter.metaProgress.unlockedDinosaurs, 'Spinosaurus earned at committed depth 3')
          .toContain('spinosaurus');
      }
    }
  }

  await waitForScene(page, 'VictoryScene', 30000);
  await page.waitForTimeout(1100);
  const final = await saved(page);
  const expected = `Unlocked: Spinosaurus, Tyrannosaurus Rex${final.metaProgress.fossilFragments >= 100 ? ', Utahraptor' : ''}`;
  await capture(page, 'content-victory-1280x720.png', dir);

  // NEW RUN without reload -> character select shows the exact one-shot banner.
  await clickWhere(page, 'NEW RUN', (c) => c.scene === 'VictoryScene' && /NEW RUN/.test(c.label));
  await waitForScene(page, 'CharacterSelectScene');
  const banner = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    const texts = (scene.children.list as any[])
      .filter((o: any) => typeof o.text === 'string' && /^Unlocked:/.test(o.text))
      .map((o: any) => ({ text: o.text, fontSize: o.style?.fontSize, x: o.x, y: o.y, width: o.style?.wordWrap?.width }));
    return texts;
  });
  expect(banner.length, 'one banner').toBe(1);
  expect(banner[0].text, 'exact banner text and grant order').toBe(expected);
  expect(banner[0].fontSize).toBe(22);
  expect(banner[0].width).toBe(1200);
  await capture(page, 'content-banner-1280x720.png', dir);

  // Back and re-enter: no repeat of the queue.
  await clickWhere(page, 'BACK', (c) => c.scene === 'CharacterSelectScene' && /BACK/.test(c.label));
  await waitForScene(page, 'MenuScene');
  await openSelection(page);
  const repeat = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CharacterSelectScene');
    return (scene.children.list as any[]).filter((o: any) => typeof o.text === 'string' && /^Unlocked:/.test(o.text)).length;
  });
  expect(repeat, 'no repeated banner').toBe(0);

  // Spinosaurus is now selectable on page 2; start in Fern and verify live play.
  await pageTo(page, 1);
  await clickSpecies(page, 'spinosaurus');
  await clickWhere(page, 'BIOME', (c) => c.scene === 'CharacterSelectScene' && c.name === 'biomeToggle');
  await clickWhere(page, 'START RUN', (c) => c.scene === 'CharacterSelectScene' && c.label === 'START RUN');
  await dismissHelp(page);
  await waitForScene(page, 'MapScene');
  const live = await saved(page);
  expect(live.currentRun.dinosaur).toBe('spinosaurus');
  expect(live.currentRun.biome).toBe('fern_prairies');
  await clickWhere(page, 'first map node', (c) => c.scene === 'MapScene' && /^\d-\d$/.test(c.parentName));
  await page.waitForTimeout(500);
  await capture(page, 'content-spinosaurus-live-1280x720.png', dir);
  const liveCombat = await page.evaluate(() => {
    const scene = (window as any).__psGame.scene.getScene('CombatScene');
    return scene?.scene?.isActive() ? { player: scene.player?.id ?? scene.player?.dinosaurId } : null;
  });
  expect(liveCombat, 'live combat with the earned species').toBeTruthy();
  expect(live.currentRun.dinosaur).toBe('spinosaurus');
  await page.reload();
  await waitForScene(page, 'MenuScene');
  await clickWhere(page, 'CONTINUE RUN', (c) => c.scene === 'MenuScene' && /CONTINUE RUN/.test(c.label));
  await waitForScene(page, 'MapScene');
  const reloaded = await saved(page);
  expect(reloaded.currentRun.dinosaur, 'species survives reload').toBe('spinosaurus');
  expect(reloaded.metaProgress.unlockedDinosaurs).toContain('spinosaurus');
});

test('fully earned fixture exposes the 12 selectable gated ids', async ({ page }) => {
  await page.goto(`/?seed=${SEED}`);
  await page.evaluate(() => {
    const key = 'primordial_swamp_save_v1';
    const save = JSON.parse(localStorage.getItem(key) ?? '{}');
    save.metaProgress = {
      ...(save.metaProgress ?? {}),
      victories: 10,
      fossilFragments: 100,
      statistics: { ...(save.metaProgress?.statistics ?? {}), deepestDepth: 5 },
      codexEntries: (enemiesData as Array<{ id: string }>).map((enemy) => enemy.id)
    };
    localStorage.setItem(key, JSON.stringify(save));
  });
  await page.reload();
  await openSelection(page);
  const union = await selectableUnion(page);
  expect(union.length, 'exact 12 gated ids').toBe(12);
  expect([...union].sort()).toEqual([...GATED_UNION].sort());
  expect(union.every((id) => GATED_UNION.includes(id))).toBe(true);
});
