import Phaser from 'phaser';
import {
  enableMenuNavigation, type MenuNavItem, type MenuNavigation
} from '../input/menuNavigation';
import { SCENE_KEYS, GAME_CONFIG } from '../utils/Constants';
import { GameStateManager } from '../managers/GameStateManager';
import { CODEX_PANEL_BG, drawSpecies } from '../art/DinoArt';
import { getCodexPage } from '../utils/CodexPagination';
import enemiesData from '../data/enemies.json';
import { Sfx } from '../audio/Sfx';
import { formatFurtherReading, getCitationsForEnemy } from '../systems/Citations';

// The ticket reserves y = 130..630 for Codex panels; 500px height lands the
// bottom edge exactly on 630 while rows and controls stay well clear of it.
const LIST_PANEL = { x: 40, y: 130, width: 420, height: 500 };
const DETAILS_PANEL = { x: 480, y: 130, width: 760, height: 500 };
const PAGE_SIZE = 8;
const ROW_START_Y = 158;
const ROW_HEIGHT = 54;
const ROW_WIDTH = 380;
const MONO = 'Courier New, monospace';

interface CodexEntry {
  id: string;
  name: string;
  tier?: string;
  biome?: string;
  stats: { hp: number; attack: number; defense: number; speed: number };
  scientificInfo: {
    period: string;
    mya: number | string;
    size: string;
    weight: string;
    fact: string;
  };
}

interface RowView {
  id: string;
  bg: Phaser.GameObjects.Rectangle;
  text: Phaser.GameObjects.Text;
  unlocked: boolean;
}

/**
 * The Codex shows eight species per page inside fixed panels. Art is the same
 * procedural DinoArt used by character select; locked entries get a darkened
 * silhouette instead of an emoji.
 */
export class CodexScene extends Phaser.Scene {
  private entries: CodexEntry[] = enemiesData as unknown as CodexEntry[];
  private unlocked: string[] = [];
  private page = 0;
  private selectedIndex = 0;
  private rows: RowView[] = [];
  private detailObjects: Phaser.GameObjects.GameObject[] = [];
  private pageLabel?: Phaser.GameObjects.Text;

  private navigation?: MenuNavigation;

  constructor() {
    super({ key: SCENE_KEYS.CODEX });
  }

  create(): void {
    this.unlocked = GameStateManager.getInstance().getMetaProgress().codexEntries;
    this.page = 0;
    this.selectedIndex = 0;
    this.rows = [];
    this.detailObjects = [];

    this.createBackground();
    this.createHeader();
    this.createListPanel();
    this.createDetailsPanel();
    this.createBackButton();
    this.showPage(0);
    this.selectEntry(0);
    this.installNavigation();
  }

  private installNavigation(): void {
    const items: MenuNavItem[] = this.rows.map((row, i) => ({
      id: `codex-row-${i}`,
      x: LIST_PANEL.x + 20 + ROW_WIDTH / 2,
      y: ROW_START_Y + i * ROW_HEIGHT,
      width: ROW_WIDTH,
      height: 44,
      enabled: () => Boolean(row.id),
      onFocus: () => {
        if (row.id) {
          row.bg.setFillStyle(0x2f5f3c);
          row.text.setColor('#ffffff');
        }
      },
      onBlur: () => this.refreshRow(i),
      activate: () => this.selectEntry(i)
    }));
    items.push(
      {
        id: 'codex-prev',
        x: LIST_PANEL.x + 90,
        y: LIST_PANEL.y + LIST_PANEL.height - 32,
        width: 150,
        height: 36,
        enabled: () => this.page > 0,
        activate: () => this.showPage(this.page - 1)
      },
      {
        id: 'codex-next',
        x: LIST_PANEL.x + LIST_PANEL.width - 90,
        y: LIST_PANEL.y + LIST_PANEL.height - 32,
        width: 150,
        height: 36,
        enabled: () => this.page < Math.ceil(this.entries.length / PAGE_SIZE) - 1,
        activate: () => this.showPage(this.page + 1)
      },
      {
        id: 'codex-back',
        x: 120,
        y: GAME_CONFIG.HEIGHT - 42,
        width: 180,
        height: 44,
        activate: () => this.scene.start(SCENE_KEYS.MENU)
      }
    );
    this.navigation?.destroy();
    this.navigation = enableMenuNavigation(this, {
      items,
      initialIndex: 0,
      back: () => this.scene.start(SCENE_KEYS.MENU)
    });
  }

  private createBackground(): void {
    this.add.rectangle(0, 0, GAME_CONFIG.WIDTH, GAME_CONFIG.HEIGHT, 0x1a1a1a).setOrigin(0);

    const graphics = this.add.graphics();
    graphics.lineStyle(1, 0x333333, 0.3);
    for (let x = 0; x < GAME_CONFIG.WIDTH; x += 40) {
      graphics.moveTo(x, 0);
      graphics.lineTo(x, GAME_CONFIG.HEIGHT);
    }
    for (let y = 0; y < GAME_CONFIG.HEIGHT; y += 40) {
      graphics.moveTo(0, y);
      graphics.lineTo(GAME_CONFIG.WIDTH, y);
    }
    graphics.strokePath();
  }

  private createHeader(): void {
    this.add.text(GAME_CONFIG.WIDTH / 2, 34, 'PALEONTOLOGICAL CODEX', {
      fontSize: '30px',
      color: '#6fd98a',
      fontFamily: MONO,
      fontStyle: 'bold'
    }).setOrigin(0.5);

    this.add.text(GAME_CONFIG.WIDTH / 2, 74, `Discovered: ${this.unlocked.length}/${this.entries.length}`, {
      fontSize: '18px',
      color: '#bcbcbc',
      fontFamily: MONO
    }).setOrigin(0.5);
  }

  private createListPanel(): void {
    const { x, y, width, height } = LIST_PANEL;
    this.add.rectangle(x, y, width, height, CODEX_PANEL_BG)
      .setOrigin(0)
      .setStrokeStyle(2, 0x4a9d5f)
      .setName('panel:codex-list')
      .setData('panel', 'codex-list');

    for (let index = 0; index < PAGE_SIZE; index++) {
      const rowY = ROW_START_Y + index * ROW_HEIGHT;
      const container = this.add.container(x + 20, rowY).setData('panel', 'codex-list');
      const bg = this.add.rectangle(0, 0, ROW_WIDTH, 44, 0x2a2a2a)
        .setOrigin(0, 0.5)
        .setInteractive({ useHandCursor: true })
        .setData('panel', 'codex-list');
      const text = this.add.text(16, 0, '', {
        fontSize: '18px',
        color: '#e8e8e8',
        fontFamily: MONO
      }).setOrigin(0, 0.5).setData('panel', 'codex-list');
      container.add([bg, text]);
      this.rows.push({ id: '', bg, text, unlocked: false });

      bg.on('pointerover', () => {
        if (!this.rows[index] || this.rows[index].id === '') return;
        const row = this.rows[index];
        if (row.id !== this.entries[this.selectedIndex]?.id) {
          bg.setFillStyle(0x3a3a3a);
          text.setColor('#ffffff');
        }
      });
      bg.on('pointerout', () => this.refreshRow(index));
      bg.on('pointerdown', () => {
        Sfx.getInstance().play('uiClick');
        this.selectEntry(index);
      });
    }

    const prev = this.add.text(x + 18, y + height - 32, '◀ PREV', {
      fontSize: '18px', color: '#9fe0b0', fontFamily: MONO
    }).setOrigin(0, 0.5).setName('codexPrev').setData('panel', 'codex-list')
      .setInteractive({ useHandCursor: true });
    prev.on('pointerdown', () => {
      Sfx.getInstance().play('uiClick');
      this.showPage(this.page - 1);
    });

    this.pageLabel = this.add.text(x + width / 2, y + height - 32, '', {
      fontSize: '18px', color: '#f0f0f0', fontFamily: MONO
    }).setOrigin(0.5).setName('codexPageLabel').setData('panel', 'codex-list');

    const next = this.add.text(x + width - 18, y + height - 32, 'NEXT ▶', {
      fontSize: '18px', color: '#9fe0b0', fontFamily: MONO
    }).setOrigin(1, 0.5).setName('codexNext').setData('panel', 'codex-list')
      .setInteractive({ useHandCursor: true });
    next.on('pointerdown', () => {
      Sfx.getInstance().play('uiClick');
      this.showPage(this.page + 1);
    });
  }

  private createDetailsPanel(): void {
    const { x, y, width, height } = DETAILS_PANEL;
    this.add.rectangle(x, y, width, height, CODEX_PANEL_BG)
      .setOrigin(0)
      .setStrokeStyle(2, 0x4a9d5f)
      .setName('panel:codex-details')
      .setData('panel', 'codex-details');
  }

  private createBackButton(): void {
    const button = this.add.text(40, GAME_CONFIG.HEIGHT - 42, '← BACK TO MENU', {
      fontSize: '20px',
      color: '#9fe0b0',
      fontFamily: MONO,
      backgroundColor: '#2a2a2a',
      padding: { x: 15, y: 8 }
    }).setOrigin(0, 0.5).setInteractive({ useHandCursor: true });

    button.on('pointerover', () => {
      button.setColor('#ffffff');
      button.setBackgroundColor('#4a9d5f');
    });
    button.on('pointerout', () => {
      button.setColor('#9fe0b0');
      button.setBackgroundColor('#2a2a2a');
    });
    button.on('pointerdown', () => {
      Sfx.getInstance().play('uiClick');
      this.scene.start(SCENE_KEYS.MENU);
    });
  }

  private showPage(page: number): void {
    const result = getCodexPage(this.entries.length, page, PAGE_SIZE);
    this.page = result.page;
    const visible = this.entries.slice(result.start, result.end);

    this.rows.forEach((row, index) => {
      const entry = visible[index];
      row.id = entry?.id ?? '';
      row.unlocked = entry ? this.unlocked.includes(entry.id) : false;
      // Locked rows must not reveal the species name the details panel hides.
      row.text.setText(entry ? (row.unlocked ? entry.name : '??? [LOCKED]') : '—');
      row.bg.input!.enabled = Boolean(entry);
      this.refreshRow(index);
    });

    this.pageLabel?.setText(`PAGE ${result.page + 1}/${result.pageCount}`);
    // Visual disabled state at the ends; clicks at the boundary are harmless
    // no-ops (showPage clamps), so controls stay clickable for e2e.
    const activeInk = '#9fe0b0';
    const dimInk = '#63806b';
    (this.children.getByName('codexPrev') as Phaser.GameObjects.Text | undefined)
      ?.setColor(result.page > 0 ? activeInk : dimInk);
    (this.children.getByName('codexNext') as Phaser.GameObjects.Text | undefined)
      ?.setColor(result.page < result.pageCount - 1 ? activeInk : dimInk);
    if (this.selectedIndex < result.start || this.selectedIndex >= result.end) {
      this.selectEntry(0);
    } else {
      this.renderDetails();
    }
  }

  private refreshRow(index: number): void {
    const row = this.rows[index];
    if (!row || !row.id) {
      row?.bg.setFillStyle(0x242424);
      row?.text.setColor('#9a9a9a').setAlpha(0.9);
      return;
    }
    const selected = this.entries[this.selectedIndex]?.id === row.id;
    const bgColor = selected ? 0x2f5f3c : row.unlocked ? 0x2a2a2a : 0x242424;
    const textColor = selected ? '#ffffff' : row.unlocked ? '#e8e8e8' : '#d0d0d0';
    row.bg.setFillStyle(bgColor);
    row.text.setColor(textColor).setAlpha(1);
  }

  private selectEntry(rowIndex: number): void {
    const result = getCodexPage(this.entries.length, this.page, PAGE_SIZE);
    const entry = this.entries[result.start + rowIndex];
    if (!entry) return;
    this.selectedIndex = result.start + rowIndex;
    this.rows.forEach((_, index) => this.refreshRow(index));
    this.renderDetails();
  }

  private clearDetails(): void {
    for (const object of this.detailObjects) object.destroy();
    this.detailObjects = [];
  }

  private track<T extends Phaser.GameObjects.GameObject>(object: T, panel = 'codex-details'): T {
    object.setData('panel', panel);
    this.detailObjects.push(object);
    return object;
  }

  private renderDetails(): void {
    this.clearDetails();
    const entry = this.entries[this.selectedIndex];
    if (!entry) return;
    const unlocked = this.unlocked.includes(entry.id);
    const px = DETAILS_PANEL.x;
    const py = DETAILS_PANEL.y;

    const art = drawSpecies(this, entry.id, {
      size: 210,
      facing: 'right',
      silhouette: !unlocked
    });
    art.setPosition(px + 150, py + 175);
    this.track(art);

    this.track(this.add.text(px + 300, py + 34, unlocked ? entry.name.toUpperCase() : 'UNKNOWN SPECIES', {
      fontSize: '26px',
      color: unlocked ? '#6fd98a' : '#f0c674',
      fontFamily: MONO,
      fontStyle: 'bold'
    })).setName('codexNameText');

    if (!unlocked) {
      this.track(this.add.text(px + 300, py + 90, 'ENTRY LOCKED', {
        fontSize: '21px', color: '#ff9a8a', fontFamily: MONO
      })).setName('codexLockedText');
      this.track(this.add.text(px + 300, py + 126, 'Encounter this species in combat\nto decrypt its record.', {
        fontSize: '18px', color: '#e8e8e8', fontFamily: MONO, lineSpacing: 8
      })).setName('codexLockedHintText');
      this.track(this.add.text(px + 150, py + 355, '◀ ▶ browse species   ·   click a row to inspect', {
        fontSize: '16px', color: '#d0d0d0', fontFamily: MONO
      })).setName('codexHintText');
      return;
    }

    this.track(this.add.text(px + 300, py + 84, `${entry.tier ?? 'species'} · ${entry.biome ?? 'unknown habitat'}`, {
      fontSize: '17px', color: '#d8d8d8', fontFamily: MONO
    }));

    const stats = [
      `HP      ${entry.stats.hp}`,
      `ATTACK  ${entry.stats.attack}`,
      `DEFENSE ${entry.stats.defense}`,
      `SPEED   ${entry.stats.speed}`
    ];
    stats.forEach((line, index) => {
      this.track(this.add.text(px + 300, py + 126 + index * 28, line, {
        fontSize: '18px', color: '#e8e8e8', fontFamily: MONO
      })).setName(`codexStat${index}`);
    });

    this.track(this.add.text(px + 300, py + 264, 'PALEONTOLOGIST NOTES', {
      fontSize: '18px', color: '#6fd98a', fontFamily: MONO, fontStyle: 'bold'
    })).setName('codexNotesHeaderText');
    this.track(this.add.text(px + 300, py + 298, entry.scientificInfo.fact, {
      fontSize: '17px', color: '#e0e0e0', fontFamily: MONO,
      wordWrap: { width: 420 }, lineSpacing: 6
    })).setName('codexFactText');
    this.track(this.add.text(px + 44, py + 440,
      `${entry.scientificInfo.period} · ${entry.scientificInfo.mya} MYA · ${entry.scientificInfo.size} · ${entry.scientificInfo.weight}`, {
        fontSize: '16px', color: '#d0d0d0', fontFamily: MONO, wordWrap: { width: 660 }
      }));

    // Scientific reading sits below the era footer inside DETAILS_PANEL
    // (y = 602..620, panel bottom 630). These links document the inspiration,
    // not the game's balance numbers.
    this.track(this.add.text(px + 44, py + 472,
      formatFurtherReading(getCitationsForEnemy(entry.id)), {
        fontSize: '14px', color: '#9fe0b0', fontFamily: MONO
      })).setName('codexSourceText');
  }
}
