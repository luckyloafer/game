import Phaser from 'phaser';
import {
  MapDocument,
  mapAssetPath,
  normalizeMapName,
  type AreaDefinition,
  type CustomMapMeta,
} from '@lifesim/shared';
import { AssetKeys, mapCacheKey } from '../config/assets';
import { SceneKeys } from '../config/constants';
import type { GameServices } from '../core/services';
import { EditorSession, type EditorMapInfo } from '../editor/EditorSession';
import { newMapForm } from '../editor/forms';
import { downloadJson, mapFileName, pickJsonFile } from '../storage/fileTransfer';
import { confirmDialog, isDialogOpen } from '../ui/dom/FormDialog';
import { COLORS, headingStyle, labelStyle, UiKeys, uiTextStyle } from '../ui/theme';
import { Button, panel } from '../ui/widgets';
import type { WorldSceneData } from './WorldScene';

const COLUMN_W = 760;
const PAD = 18;
const ROW_H = 58;
const TOAST_MS = 3200;

type Status =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'error'; readonly message: string };

/** Start page of the map editor: create, import, copy a built-in area, or manage saved maps. */
export class MapLibraryScene extends Phaser.Scene {
  private maps: CustomMapMeta[] = [];
  private status: Status = { kind: 'loading' };
  private page = 0;
  private busy = false;
  private backdrop!: Phaser.GameObjects.TileSprite;
  private shade!: Phaser.GameObjects.Rectangle;
  /** Everything below the backdrop; rebuilt on every render (the screen is small and static). */
  private content: Phaser.GameObjects.GameObject[] = [];
  private toast: Phaser.GameObjects.Text | undefined;
  private toastTimer: Phaser.Time.TimerEvent | undefined;

  constructor(private readonly services: GameServices) {
    super({ key: SceneKeys.MAP_LIBRARY });
  }

  init(): void {
    this.maps = [];
    this.status = { kind: 'loading' };
    this.page = 0;
    this.busy = false;
    this.content = [];
    this.toast = undefined;
    this.toastTimer = undefined;
  }

  create(): void {
    this.cameras.main.setBackgroundColor('#1b1d23');
    this.backdrop = this.add
      .tileSprite(0, 0, this.scale.width, this.scale.height, AssetKeys.BACKDROP)
      .setOrigin(0, 0);
    this.shade = this.add.rectangle(0, 0, 1, 1, 0x101218, 0.6).setOrigin(0, 0);

    const keyboard = this.input.keyboard;
    const onEsc = () => {
      if (!isDialogOpen() && !this.busy) this.scene.start(SceneKeys.AREA_SELECT);
    };
    keyboard?.on('keydown-ESC', onEsc);
    this.scale.on(Phaser.Scale.Events.RESIZE, this.render);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      keyboard?.off('keydown-ESC', onEsc);
      this.scale.off(Phaser.Scale.Events.RESIZE, this.render);
    });

    this.render();
    void this.reload();
  }

  override update(_time: number, delta: number): void {
    this.backdrop.tilePositionX += delta * 0.01;
    this.backdrop.tilePositionY += delta * 0.006;
  }

  private async reload(): Promise<void> {
    try {
      this.maps = await this.services.library.list();
      this.status = { kind: 'ready' };
    } catch (error: unknown) {
      console.error('Could not list saved maps', error);
      this.status = {
        kind: 'error',
        message: error instanceof Error ? error.message : 'Saved maps are unavailable.',
      };
    }
    if (this.sys.isActive()) this.render();
  }

  // ------------------------------------------------------------------ actions

  /** Runs an action with the screen locked, reporting failures as a message. */
  private async run(label: string, action: () => Promise<void>): Promise<void> {
    if (this.busy || isDialogOpen()) return;
    this.busy = true;
    try {
      await action();
    } catch (error: unknown) {
      console.error(`${label} failed`, error);
      this.showToast(
        `${label} failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    } finally {
      this.busy = false;
    }
  }

  private openEditor(doc: MapDocument, info: EditorMapInfo): void {
    this.scene.start(SceneKeys.EDITOR, { session: new EditorSession(doc, info) });
  }

  private newMap(): Promise<void> {
    return this.run('Creating the map', async () => {
      const spec = await newMapForm(this.game);
      if (!spec) return;
      const doc = MapDocument.create(spec.width, spec.height, spec.groundTile);
      this.openEditor(doc, { id: null, name: spec.name, basedOn: null, createdAt: null });
    });
  }

  private importFile(): Promise<void> {
    return this.run('Import', async () => {
      const file = await pickJsonFile();
      if (!file) return;
      // Untrusted input: fully validated by the same parsers the game uses.
      const doc = MapDocument.fromTiled(file.json);
      const named = doc.property('name');
      const fallback = file.name.replace(/\.(json|tmj)$/i, '');
      const name = normalizeMapName(typeof named === 'string' ? named : fallback);
      this.openEditor(doc, { id: null, name, basedOn: null, createdAt: null });
    });
  }

  private copyArea(area: AreaDefinition): Promise<void> {
    return this.run(`Opening ${area.name}`, async () => {
      this.showToast(`Opening ${area.name}…`);
      const doc = MapDocument.fromTiled(await this.loadAreaMap(area));
      this.openEditor(doc, {
        id: null,
        name: normalizeMapName(`${area.name} (copy)`),
        basedOn: area.name,
        createdAt: null,
      });
    });
  }

  private edit(meta: CustomMapMeta): Promise<void> {
    return this.run('Opening the map', async () => {
      const stored = await this.services.library.load(meta.id);
      const doc = MapDocument.fromTiled(stored.map);
      this.openEditor(doc, {
        id: stored.meta.id,
        name: stored.meta.name,
        basedOn: stored.meta.basedOn,
        createdAt: stored.meta.createdAt,
      });
    });
  }

  private play(meta: CustomMapMeta): Promise<void> {
    return this.run('Opening the map', async () => {
      const stored = await this.services.library.load(meta.id);
      // Storage is untrusted: load through the editor's strict checks (game tileset, every layer)
      // and play the re-serialised result, exactly as the editor would save it.
      const doc = MapDocument.fromTiled(stored.map);
      const data: WorldSceneData = {
        custom: {
          name: stored.meta.name,
          attribution: stored.meta.attribution,
          json: doc.toTiled(),
          returnTo: 'library',
        },
      };
      this.scene.start(SceneKeys.WORLD, data);
    });
  }

  private exportMap(meta: CustomMapMeta): Promise<void> {
    return this.run('Export', async () => {
      const stored = await this.services.library.load(meta.id);
      downloadJson(mapFileName(stored.meta.name), stored.map);
      this.showToast('Map file downloaded');
    });
  }

  private remove(meta: CustomMapMeta): Promise<void> {
    return this.run('Delete', async () => {
      const ok = await confirmDialog(
        this.game,
        'Delete map?',
        `"${meta.name}" will be removed from this browser. This can't be undone.`,
        'Delete',
      );
      if (!ok) return;
      await this.services.library.remove(meta.id);
      this.showToast('Map deleted');
      await this.reload();
    });
  }

  /** The built-in map of an area (from the loader cache, or downloaded now). */
  private loadAreaMap(area: AreaDefinition): Promise<unknown> {
    const key = mapCacheKey(area.id);
    const cached = (): unknown => {
      const entry: unknown = this.cache.tilemap.get(key);
      return typeof entry === 'object' && entry !== null && 'data' in entry
        ? entry.data
        : undefined;
    };
    if (this.cache.tilemap.exists(key)) return Promise.resolve(cached());
    return new Promise((resolve, reject) => {
      this.load.tilemapTiledJSON(key, mapAssetPath(area.id));
      this.load.once(Phaser.Loader.Events.COMPLETE, () => {
        if (this.cache.tilemap.exists(key)) resolve(cached());
        else reject(new Error(`could not download ${area.name}`));
      });
      this.load.start();
    });
  }

  // ------------------------------------------------------------------ view

  private readonly render = (): void => {
    for (const obj of this.content) obj.destroy();
    this.content = [];
    const { width, height } = this.scale;
    this.backdrop.setSize(width, height);
    this.shade.setSize(width, height);

    const add = <T extends Phaser.GameObjects.GameObject>(obj: T): T => {
      this.content.push(obj);
      return obj;
    };
    const button = (
      label: string,
      variant: 'blue' | 'grey' | 'green' | 'yellow',
      onClick: () => void,
      opts: { height?: number; fontSize?: number } = {},
    ) => {
      const b = new Button(this, {
        label,
        variant,
        onClick,
        height: opts.height ?? 40,
        fontSize: opts.fontSize ?? 14,
      });
      add(b.bg);
      add(b.label);
      return b;
    };

    const colW = Math.min(COLUMN_W, width - 32);
    const x0 = Math.round((width - colW) / 2);
    let y = 24;

    const title = add(
      this.add
        .text(
          width / 2,
          y,
          'Map Editor',
          headingStyle({
            fontSize: '38px',
            color: COLORS.white,
            stroke: '#1b1d26',
            strokeThickness: 8,
          }),
        )
        .setOrigin(0.5, 0),
    );
    y += title.height + 2;
    const subtitle = add(
      this.add
        .text(
          width / 2,
          y,
          'Design your own maps with every tile, building, road and object — saved in this browser',
          uiTextStyle({ fontSize: '14px', color: '#e6edf5', align: 'center' }),
        )
        .setOrigin(0.5, 0)
        .setWordWrapWidth(colW, true),
    );
    y += subtitle.height + 16;

    // Card 1: create
    const createTop = y;
    const createBg = add(panel(this, x0, y, colW, 100, UiKeys.PANEL_DEPTH));
    y += PAD;
    add(this.add.text(x0 + PAD, y, 'Start a new map', headingStyle({ fontSize: '18px' })));
    y += 30;
    const newButton = button('New map', 'green', () => void this.newMap());
    newButton.setPosition(x0 + PAD, y);
    const importButton = button('Import file', 'grey', () => void this.importFile());
    importButton.setPosition(x0 + PAD + newButton.width + 8, y);
    y += 40 + 14;
    add(
      this.add.text(
        x0 + PAD,
        y,
        'Or start from a copy of a built-in area:',
        uiTextStyle({ fontSize: '14px', color: COLORS.muted }),
      ),
    );
    y += 24;
    let bx = x0 + PAD;
    for (const area of this.services.areas.list()) {
      const b = button(area.name, 'blue', () => void this.copyArea(area), {
        height: 36,
        fontSize: 12,
      });
      if (bx + b.width > x0 + colW - PAD && bx > x0 + PAD) {
        bx = x0 + PAD;
        y += 42;
      }
      b.setPosition(bx, y);
      bx += b.width + 8;
    }
    y += 36 + PAD;
    createBg.setSize(colW, y - createTop);
    y += 14;

    // Card 2: my maps
    const listTop = y;
    const footerH = 64;
    const listBg = add(panel(this, x0, y, colW, 100, UiKeys.PANEL_DEPTH));
    y += PAD;
    const count = this.status.kind === 'ready' ? ` (${this.maps.length})` : '';
    add(this.add.text(x0 + PAD, y, `My maps${count}`, headingStyle({ fontSize: '18px' })));
    y += 32;

    const available = height - footerH - y - PAD - 40;
    const perPage = Math.max(1, Math.floor(available / ROW_H));
    const pages = Math.max(1, Math.ceil(this.maps.length / perPage));
    this.page = Math.min(this.page, pages - 1);

    const message = (text: string, color: string = COLORS.muted) => {
      add(
        this.add
          .text(x0 + PAD, y, text, uiTextStyle({ fontSize: '14px', color }))
          .setWordWrapWidth(colW - PAD * 2, true),
      );
      y += 30;
    };
    if (this.status.kind === 'loading') message('Loading your maps…');
    else if (this.status.kind === 'error') message(this.status.message, '#c0392b');
    else if (this.maps.length === 0)
      message('No saved maps yet. Create one above — it will appear here when you save it.');
    else {
      const visible = this.maps.slice(this.page * perPage, (this.page + 1) * perPage);
      visible.forEach((meta, i) => {
        if (i > 0)
          add(this.add.rectangle(x0 + PAD, y - 6, colW - PAD * 2, 1, 0xd5d9e2).setOrigin(0, 0));
        this.renderRow(meta, x0, y, colW, button, add);
        y += ROW_H;
      });
      if (pages > 1) {
        const prev = button(
          'Prev',
          'grey',
          () => {
            this.page = Math.max(0, this.page - 1);
            this.render();
          },
          { height: 32, fontSize: 11 },
        );
        const label = add(
          this.add
            .text(
              0,
              0,
              `Page ${this.page + 1} of ${pages}`,
              uiTextStyle({ fontSize: '13px', color: COLORS.muted }),
            )
            .setOrigin(0.5, 0.5),
        );
        const next = button(
          'Next',
          'grey',
          () => {
            this.page = Math.min(pages - 1, this.page + 1);
            this.render();
          },
          { height: 32, fontSize: 11 },
        );
        prev.setPosition(x0 + PAD, y);
        next.setPosition(x0 + colW - PAD - next.width, y);
        label.setPosition(x0 + colW / 2, y + 14);
        y += 40;
      }
    }
    y += PAD - 6;
    listBg.setSize(colW, Math.max(80, y - listTop));

    const back = button('Back', 'grey', () => {
      if (!this.busy) this.scene.start(SceneKeys.AREA_SELECT);
    });
    back.setPosition(x0, Math.min(height - 56, Math.max(y + 14, listTop + 80 + 14)));
    add(
      this.add
        .text(
          x0 + back.width + 12,
          back.bg.y + 20,
          'Esc to go back  ·  Maps stay in this browser — use Download to keep a copy',
          uiTextStyle({ fontSize: '12px', color: '#c9d1dc' }),
        )
        .setOrigin(0, 0.5),
    );
    if (this.toast) this.children.bringToTop(this.toast);
  };

  private renderRow(
    meta: CustomMapMeta,
    x0: number,
    y: number,
    colW: number,
    button: (
      label: string,
      variant: 'blue' | 'grey' | 'green' | 'yellow',
      onClick: () => void,
      opts?: { height?: number; fontSize?: number },
    ) => Button,
    add: <T extends Phaser.GameObjects.GameObject>(obj: T) => T,
  ): void {
    const small = { height: 34, fontSize: 11 };
    const actions = [
      button('Edit', 'blue', () => void this.edit(meta), small),
      button('Play', 'green', () => void this.play(meta), small),
      button('Download', 'grey', () => void this.exportMap(meta), small),
      button('Delete', 'yellow', () => void this.remove(meta), small),
    ];
    let bx = x0 + colW - PAD;
    for (const b of [...actions].reverse()) {
      bx -= b.width;
      b.setPosition(bx, y + 4);
      bx -= 6;
    }
    const textW = bx - (x0 + PAD) - 8;
    const name = add(this.add.text(x0 + PAD, y, meta.name, labelStyle({ fontSize: '16px' })));
    while (name.width > textW && name.text.length > 4) name.setText(`${name.text.slice(0, -2)}…`);
    const edited = new Date(meta.updatedAt).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    const details = [
      `${meta.widthTiles} × ${meta.heightTiles} tiles`,
      meta.basedOn ? `from ${meta.basedOn}` : null,
      `edited ${edited}`,
    ]
      .filter(Boolean)
      .join('  ·  ');
    const info = add(
      this.add.text(
        x0 + PAD,
        y + 22,
        details,
        uiTextStyle({ fontSize: '12px', color: COLORS.muted }),
      ),
    );
    while (info.width > textW && info.text.length > 4) info.setText(`${info.text.slice(0, -2)}…`);
  }

  private showToast(text: string): void {
    this.toast?.destroy();
    this.toastTimer?.remove();
    const { width, height } = this.scale;
    this.toast = this.add
      .text(
        width / 2,
        height - 24,
        text,
        uiTextStyle({
          fontSize: '14px',
          color: COLORS.white,
          backgroundColor: '#1b1d26e6',
          padding: { x: 12, y: 6 },
        }),
      )
      .setOrigin(0.5, 1)
      .setDepth(10);
    this.toastTimer = this.time.delayedCall(TOAST_MS, () => {
      this.toast?.destroy();
      this.toast = undefined;
    });
  }
}
