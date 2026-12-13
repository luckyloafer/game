import Phaser from 'phaser';
import {
  defaultLookFor,
  PALETTE,
  PALETTE_GROUPS,
  TILE,
  TILESET,
  type PaletteEntry,
  type PaletteGroupId,
} from '@lifesim/shared';
import { AssetKeys, ITEM_FRAME, PropFrame } from '../config/assets';
import { SceneKeys } from '../config/constants';
import {
  BRUSH_SIZES,
  EDITOR_TOOLS,
  type EditorCommand,
  type EditorSession,
  type EditorToolId,
} from '../editor/EditorSession';
import { npcIdleFrame } from '../entities/characterAnimations';
import { ROAD_STYLE } from '../systems/RoadRenderer';
import { COLORS, headingStyle, labelStyle, UiKeys, uiTextStyle } from '../ui/theme';
import { Button, panel, RoundButton } from '../ui/widgets';

const MARGIN = 12;
const TOP_H = 60;
const TOOLBAR_W = 116;
const PALETTE_W = 304;
const STATUS_H = 36;
const SWATCH = 64;
const SWATCH_GAP = 6;
const TOAST_MS = 2200;

export interface EditorUISceneData {
  readonly session: EditorSession;
  readonly isDirty: () => boolean;
}

interface Swatch {
  readonly entry: PaletteEntry;
  readonly container: Phaser.GameObjects.Container;
  readonly bg: Phaser.GameObjects.NineSlice;
}

const tileFrame = (tile: number) => `editor-tile-${tile}`;

/** Screen-space UI of the map editor. Presentational: it renders session state and sends intents. */
export class EditorUIScene extends Phaser.Scene {
  private session!: EditorSession;
  private isDirty: () => boolean = () => false;
  private blockers: Phaser.GameObjects.NineSlice[] = [];

  // Top bar
  private topBg!: Phaser.GameObjects.NineSlice;
  private exitButton!: Button;
  private title!: Phaser.GameObjects.Text;
  private subtitle!: Phaser.GameObjects.Text;
  private renameButton!: Button;
  private actions: { button: Button; command: EditorCommand }[] = [];

  // Toolbar
  private toolbarBg!: Phaser.GameObjects.NineSlice;
  private toolbarHeadings: Phaser.GameObjects.Text[] = [];
  private toolButtons: { id: EditorToolId; button: Button; key: Phaser.GameObjects.Text }[] = [];
  private brushButtons: Button[] = [];
  private gridButton!: Button;
  private roofButton!: Button;
  private zoomOut!: RoundButton;
  private zoomIn!: RoundButton;
  private zoomLabel!: Phaser.GameObjects.Text;

  // Palette
  private paletteBg!: Phaser.GameObjects.NineSlice;
  private paletteHeader!: Phaser.GameObjects.NineSlice;
  private paletteTitle!: Phaser.GameObjects.Text;
  private groupButtons: { id: PaletteGroupId; button: Button }[] = [];
  private swatches: Swatch[] = [];
  private selectionOutline!: Phaser.GameObjects.Graphics;
  private infoName!: Phaser.GameObjects.Text;
  private infoHint!: Phaser.GameObjects.Text;
  private hovered: PaletteEntry | null = null;

  // Status + toast
  private statusBg!: Phaser.GameObjects.NineSlice;
  private statusText!: Phaser.GameObjects.Text;
  private hoverCell: { x: number; y: number } | null = null;
  private roadPoints = 0;
  private toastBg!: Phaser.GameObjects.NineSlice;
  private toastText!: Phaser.GameObjects.Text;
  private toastTimer: Phaser.Time.TimerEvent | undefined;

  constructor() {
    super({ key: SceneKeys.EDITOR_UI });
  }

  init(data: EditorUISceneData): void {
    this.session = data.session;
    this.isDirty = data.isDirty;
    this.blockers = [];
    this.actions = [];
    this.toolbarHeadings = [];
    this.toolButtons = [];
    this.brushButtons = [];
    this.groupButtons = [];
    this.swatches = [];
    this.hovered = null;
    this.hoverCell = null;
    this.roadPoints = 0;
    this.toastTimer = undefined;
  }

  create(): void {
    this.ensureTileFrames();
    this.createTopBar();
    this.createToolbar();
    this.createPalette();
    this.createStatus();

    const { bus } = this.session;
    const offs = [
      bus.on('state-changed', () => {
        this.refresh();
      }),
      bus.on('doc-status', () => {
        this.refreshDocStatus();
      }),
      bus.on('hover', (cell) => {
        this.hoverCell = cell;
        this.refreshStatus();
      }),
      bus.on('road-progress', ({ points }) => {
        this.roadPoints = points;
        this.refreshStatus();
      }),
      bus.on('zoom-changed', ({ zoom }) => {
        this.zoomLabel.setText(`${Math.round(zoom * 100)}%`);
      }),
      bus.on('toast', ({ text, error }) => {
        this.showToast(text, error ?? false);
      }),
    ];
    this.session.isOverUi = (x, y) =>
      this.sys.isActive() && this.blockers.some((b) => b.visible && b.getBounds().contains(x, y));

    this.refresh();
    this.refreshDocStatus();
    this.zoomLabel.setText('100%');
    this.scale.on(Phaser.Scale.Events.RESIZE, this.layout);
    this.events.on(Phaser.Scenes.Events.WAKE, this.layout);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      for (const off of offs) off();
      this.scale.off(Phaser.Scale.Events.RESIZE, this.layout);
      this.events.off(Phaser.Scenes.Events.WAKE, this.layout);
      this.session.isOverUi = () => false;
    });
  }

  /** Named frames on the tileset texture so palette swatches can show single tiles. */
  private ensureTileFrames(): void {
    const texture = this.textures.get(AssetKeys.TILESET_WORLD);
    const size = TILESET.tileSize;
    for (let id = 0; id < TILESET.count; id++) {
      if (texture.has(tileFrame(id))) continue;
      const x = (id % TILESET.columns) * size;
      const y = Math.floor(id / TILESET.columns) * size;
      texture.add(tileFrame(id), 0, x, y, size, size);
    }
  }

  private blocker(key: string = UiKeys.PANEL_DEPTH): Phaser.GameObjects.NineSlice {
    // Interactive backgrounds stop clicks and wheel events from reaching the map underneath.
    const bg = panel(this, 0, 0, 100, 100, key).setInteractive();
    this.blockers.push(bg);
    return bg;
  }

  private command(name: EditorCommand): () => void {
    return () => {
      this.session.bus.emit('command', { name });
    };
  }

  // ------------------------------------------------------------------ build

  private createTopBar(): void {
    this.topBg = this.blocker();
    this.exitButton = new Button(this, {
      label: 'Back',
      variant: 'grey',
      height: 40,
      onClick: this.command('exit'),
    });
    this.title = this.add.text(0, 0, '', labelStyle({ fontSize: '18px' }));
    this.subtitle = this.add.text(0, 0, '', uiTextStyle({ fontSize: '12px', color: COLORS.muted }));
    this.renameButton = new Button(this, {
      label: 'Rename',
      variant: 'grey',
      height: 32,
      fontSize: 11,
      onClick: this.command('rename'),
    });
    const action = (label: string, command: EditorCommand, variant: 'grey' | 'green' | 'blue') => ({
      command,
      button: new Button(this, { label, variant, height: 40, onClick: this.command(command) }),
    });
    this.actions = [
      action('Undo', 'undo', 'grey'),
      action('Redo', 'redo', 'grey'),
      action('Download', 'export', 'grey'),
      action('Play', 'play', 'green'),
      action('Save', 'save', 'blue'),
    ];
  }

  private createToolbar(): void {
    this.toolbarBg = this.blocker();
    const heading = (text: string) => {
      const t = this.add.text(0, 0, text, headingStyle({ fontSize: '11px', color: COLORS.muted }));
      this.toolbarHeadings.push(t);
      return t;
    };
    heading('Tools');
    this.toolButtons = EDITOR_TOOLS.map((tool) => ({
      id: tool.id,
      button: new Button(this, {
        label: tool.label,
        variant: 'grey',
        width: TOOLBAR_W - 20,
        height: 36,
        fontSize: 13,
        onClick: () => {
          this.session.setTool(tool.id);
        },
      }),
      key: this.add
        .text(
          0,
          0,
          tool.key,
          uiTextStyle({ fontSize: '10px', color: COLORS.muted, fontStyle: 'bold' }),
        )
        .setOrigin(1, 0)
        .setDepth(3),
    }));
    heading('Brush');
    this.brushButtons = BRUSH_SIZES.map(
      (size) =>
        new Button(this, {
          label: String(size),
          variant: 'grey',
          width: 30,
          height: 32,
          fontSize: 13,
          bodyFont: true,
          onClick: () => {
            this.session.setBrushSize(size);
          },
        }),
    );
    heading('View');
    this.gridButton = new Button(this, {
      label: 'Grid',
      variant: 'grey',
      width: TOOLBAR_W - 20,
      height: 34,
      fontSize: 12,
      onClick: () => {
        this.session.toggleGrid();
      },
    });
    this.roofButton = new Button(this, {
      label: 'Roofs',
      variant: 'grey',
      width: TOOLBAR_W - 20,
      height: 34,
      fontSize: 12,
      onClick: () => {
        this.session.cycleRoofs();
      },
    });
    heading('Zoom');
    this.zoomOut = new RoundButton(this, '−', this.command('zoom-out'), { size: 30 });
    this.zoomIn = new RoundButton(this, '+', this.command('zoom-in'), { size: 30 });
    this.zoomLabel = this.add
      .text(0, 0, '100%', uiTextStyle({ fontSize: '12px', fontStyle: 'bold' }))
      .setOrigin(0.5, 0.5)
      .setInteractive({ useHandCursor: true })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, this.command('zoom-reset'));
  }

  private createPalette(): void {
    this.paletteBg = this.blocker();
    this.paletteHeader = panel(this, 0, 0, PALETTE_W, 36, UiKeys.HEADER_BLUE);
    this.paletteTitle = this.add
      .text(0, 0, 'Palette', headingStyle({ fontSize: '14px', color: COLORS.white }))
      .setOrigin(0, 0.5);
    this.groupButtons = PALETTE_GROUPS.map((group) => ({
      id: group.id,
      button: new Button(this, {
        label: group.label,
        variant: 'grey',
        width: Math.floor((PALETTE_W - 24 - 12) / 3),
        height: 30,
        fontSize: 11,
        onClick: () => {
          this.session.showGroup(group.id);
        },
      }),
    }));
    this.swatches = PALETTE.map((entry) => this.createSwatch(entry));
    this.selectionOutline = this.add.graphics().setDepth(5);
    this.infoName = this.add.text(0, 0, '', labelStyle({ fontSize: '16px' }));
    this.infoHint = this.add.text(
      0,
      0,
      '',
      uiTextStyle({ fontSize: '13px', color: COLORS.muted, lineSpacing: 2 }),
    );
  }

  private createSwatch(entry: PaletteEntry): Swatch {
    const bg = panel(this, 0, 0, SWATCH, SWATCH, UiKeys.PANEL)
      .setInteractive({ useHandCursor: true })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
        bg.setTint(0xeaf4ff);
        this.hovered = entry;
        this.refreshInfo();
      })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
        bg.clearTint();
        if (this.hovered === entry) this.hovered = null;
        this.refreshInfo();
      })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, () => {
        this.session.selectEntry(entry.id);
      });
    const container = this.add.container(0, 0, [bg, ...this.swatchContent(entry)]).setDepth(2);
    return { entry, container, bg };
  }

  /** Preview art for a palette entry, centred in a SWATCH x SWATCH box (integer scales only). */
  private swatchContent(entry: PaletteEntry): Phaser.GameObjects.GameObject[] {
    const c = SWATCH / 2;
    const single = (key: string, frame: string | number, scale = 1.5) =>
      this.add.image(c, c, key, frame).setScale(scale);
    const tool = entry.tool;
    switch (tool.kind) {
      case 'tile':
      case 'roof':
      case 'facade':
      case 'roof-prop':
        return entry.previewTile === null
          ? []
          : [single(AssetKeys.TILESET_WORLD, tileFrame(entry.previewTile))];
      case 'stamp': {
        const minDx = Math.min(...tool.parts.map((p) => p.dx));
        const minDy = Math.min(...tool.parts.map((p) => p.dy));
        const w = tool.width * TILESET.tileSize;
        const h = tool.height * TILESET.tileSize;
        const ox = c - w / 2;
        const oy = c - h / 2;
        const ordered = [...tool.parts].sort(
          (a, b) => (a.layer === 'above' ? 1 : 0) - (b.layer === 'above' ? 1 : 0),
        );
        return ordered.map((p) =>
          this.add
            .image(
              ox + (p.dx - minDx) * TILESET.tileSize,
              oy + (p.dy - minDy) * TILESET.tileSize,
              AssetKeys.TILESET_WORLD,
              tileFrame(p.tile),
            )
            .setOrigin(0, 0),
        );
      }
      case 'road': {
        const style = ROAD_STYLE[tool.surface];
        const width = Math.max(8, Math.min(30, Math.round(tool.widthPx * 0.27)));
        const band = width + Math.round((style.bandPx + style.edgePx) * 0.5) * 2;
        const g = this.add.graphics();
        g.fillStyle(0x7fb24a, 1).fillRect(6, 6, SWATCH - 12, SWATCH - 16);
        g.fillStyle(style.band, 1).fillRect(6, c - 5 - band / 2, SWATCH - 12, band);
        g.fillStyle(style.fill, 1).fillRect(6, c - 5 - width / 2, SWATCH - 12, width);
        if (tool.centerLine) {
          g.fillStyle(0xeeeeee, 1);
          for (let x = 10; x < SWATCH - 12; x += 12) g.fillRect(x, c - 6, 6, 2);
        }
        return [g];
      }
      case 'object':
        switch (tool.object) {
          case 'spawn':
            return [single(AssetKeys.PLAYER, 0, 1.5).setY(c - 2)];
          case 'door':
            return [single(AssetKeys.PROPS, PropFrame.DOOR_CLOSED)];
          case 'sign':
            return [single(AssetKeys.TILESET_WORLD, tileFrame(TILE.SIGN))];
          case 'item':
            return [single(AssetKeys.PROPS, ITEM_FRAME[tool.itemId ?? 'coin'])];
          case 'npc':
            return [
              single(
                AssetKeys.NPCS,
                npcIdleFrame(defaultLookFor(tool.role ?? 'resident'), 'down'),
                1.5,
              ).setY(c - 2),
            ];
        }
    }
  }

  private createStatus(): void {
    this.statusBg = this.blocker(UiKeys.PANEL);
    this.statusText = this.add.text(0, 0, '', uiTextStyle({ fontSize: '13px' })).setOrigin(0, 0.5);
    this.toastBg = panel(this, 0, 0, 100, 40, UiKeys.BUTTON_GREEN).setDepth(20).setVisible(false);
    this.toastText = this.add
      .text(0, 0, '', labelStyle({ fontSize: '14px', color: COLORS.white }))
      .setOrigin(0.5, 0.5)
      .setDepth(21)
      .setVisible(false);
  }

  // ------------------------------------------------------------------ state → view

  private refresh(): void {
    const s = this.session;
    for (const { id, button, key } of this.toolButtons) {
      button.setVariant(id === s.tool ? 'blue' : 'grey');
      key.setColor(id === s.tool ? '#d6ecff' : COLORS.muted);
    }
    BRUSH_SIZES.forEach((size, i) =>
      this.brushButtons[i]?.setVariant(size === s.brushSize ? 'blue' : 'grey'),
    );
    this.gridButton
      .setVariant(s.grid ? 'blue' : 'grey')
      .setLabel(s.grid ? 'Grid: on' : 'Grid: off');
    this.roofButton.setVariant(s.roofs === 'on' ? 'grey' : 'yellow').setLabel(`Roofs: ${s.roofs}`);
    for (const { id, button } of this.groupButtons)
      button.setVariant(id === s.group ? 'blue' : 'grey');
    for (const swatch of this.swatches) swatch.container.setVisible(swatch.entry.group === s.group);
    this.layout();
  }

  private refreshDocStatus(): void {
    const { doc, info } = this.session;
    const dirty = this.isDirty();
    this.title.setText(`${info.name}${dirty ? ' *' : ''}`);
    const parts = [`${doc.width} × ${doc.height} tiles`];
    if (info.basedOn) parts.push(`based on ${info.basedOn}`);
    parts.push(info.id ? (dirty ? 'unsaved changes' : 'saved') : 'not saved yet');
    this.subtitle.setText(parts.join('  ·  '));
    for (const { button, command } of this.actions) {
      if (command === 'undo') button.bg.setAlpha(doc.canUndo ? 1 : 0.5);
      if (command === 'redo') button.bg.setAlpha(doc.canRedo ? 1 : 0.5);
    }
    this.layout();
  }

  private refreshInfo(): void {
    const entry = this.hovered ?? this.session.entry;
    this.infoName.setText(entry.name);
    const layer =
      entry.tool.kind === 'tile'
        ? `Layer: ${entry.tool.layer}`
        : entry.tool.kind === 'stamp'
          ? `Size: ${entry.tool.width} × ${entry.tool.height} tiles`
          : '';
    this.infoHint.setText([entry.hint, layer].filter(Boolean).join('\n'));
  }

  private refreshStatus(): void {
    const s = this.session;
    const tool = EDITOR_TOOLS.find((t) => t.id === s.tool);
    let text: string;
    if (this.roadPoints > 0) {
      text = `Road: ${this.roadPoints} point${this.roadPoints === 1 ? '' : 's'}  ·  double-click, Enter or right-click to finish  ·  Backspace undoes a point  ·  Esc cancels`;
    } else {
      const where = this.hoverCell ? `x ${this.hoverCell.x}, y ${this.hoverCell.y}` : '';
      const what = s.tool === 'paint' ? `Paint: ${s.entry.name}` : (tool?.label ?? '');
      text = [where, what, tool?.help ?? '', 'Right-drag or WASD to pan · wheel to zoom']
        .filter(Boolean)
        .join('  ·  ');
    }
    this.statusText.setText(text);
    this.fitStatus();
  }

  private showToast(text: string, error: boolean): void {
    this.toastBg.setTexture(error ? UiKeys.BUTTON_YELLOW : UiKeys.BUTTON_GREEN).setVisible(true);
    this.toastText
      .setText(text)
      .setColor(error ? COLORS.ink : COLORS.white)
      .setVisible(true);
    this.layoutToast();
    this.toastTimer?.remove();
    this.toastTimer = this.time.delayedCall(TOAST_MS, () => {
      this.toastBg.setVisible(false);
      this.toastText.setVisible(false);
    });
  }

  // ------------------------------------------------------------------ layout

  private readonly layout = (): void => {
    const { width, height } = this.scale;

    // Top bar
    this.topBg.setPosition(MARGIN, MARGIN).setSize(width - MARGIN * 2, TOP_H);
    const midY = MARGIN + (TOP_H - 4) / 2;
    this.exitButton.setPosition(MARGIN + 10, midY - this.exitButton.height / 2 + 2);
    let x = width - MARGIN - 10;
    for (const { button } of [...this.actions].reverse()) {
      x -= button.width;
      button.setPosition(x, midY - button.height / 2 + 2);
      x -= 6;
    }
    const titleX = MARGIN + 10 + this.exitButton.width + 14;
    this.title.setPosition(titleX, MARGIN + 10);
    this.subtitle.setPosition(titleX, MARGIN + 34);
    const renameX = Math.min(
      titleX + Math.max(this.title.width, this.subtitle.width) + 12,
      x - this.renameButton.width - 8,
    );
    this.renameButton.setPosition(renameX, midY - this.renameButton.height / 2 + 2);
    this.renameButton.setVisible(renameX > titleX + 40);

    // Toolbar (left)
    const top = MARGIN + TOP_H + 8;
    const bottom = height - MARGIN;
    let y = top + 12;
    const tx = MARGIN + 10;
    const [toolsH, brushH, viewH, zoomH] = this.toolbarHeadings;
    toolsH?.setPosition(tx, y);
    y += 18;
    for (const { button, key } of this.toolButtons) {
      button.setPosition(tx, y);
      key.setPosition(tx + button.width - 7, y + 3);
      y += button.height + 4;
    }
    y += 8;
    brushH?.setPosition(tx, y);
    y += 18;
    this.brushButtons.forEach((b, i) => b.setPosition(tx + i * 33, y));
    y += 32 + 12;
    viewH?.setPosition(tx, y);
    y += 18;
    this.gridButton.setPosition(tx, y);
    y += this.gridButton.height + 4;
    this.roofButton.setPosition(tx, y);
    y += this.roofButton.height + 12;
    zoomH?.setPosition(tx, y);
    y += 18;
    this.zoomOut.setPosition(tx, y);
    this.zoomIn.setPosition(tx + TOOLBAR_W - 20 - this.zoomIn.size, y);
    this.zoomLabel.setPosition(tx + (TOOLBAR_W - 20) / 2, y + 14);
    y += 30 + 14;
    this.toolbarBg.setPosition(MARGIN, top).setSize(TOOLBAR_W, Math.min(y - top, bottom - top));

    // Palette (right)
    const px = width - MARGIN - PALETTE_W;
    this.paletteBg.setPosition(px, top).setSize(PALETTE_W, bottom - top);
    this.paletteHeader.setPosition(px, top).setSize(PALETTE_W, 36);
    this.paletteTitle.setPosition(px + 12, top + 17);
    let gy = top + 36 + 10;
    this.groupButtons.forEach(({ button }, i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      button.setPosition(px + 12 + col * (button.width + 6), gy + row * 34);
    });
    gy += Math.ceil(this.groupButtons.length / 3) * 34 + 8;
    const columns = Math.floor((PALETTE_W - 24 + SWATCH_GAP) / (SWATCH + SWATCH_GAP));
    const gridW = columns * (SWATCH + SWATCH_GAP) - SWATCH_GAP;
    const gx = px + Math.round((PALETTE_W - gridW) / 2);
    const visible = this.swatches.filter((s) => s.entry.group === this.session.group);
    this.selectionOutline.clear();
    visible.forEach((swatch, i) => {
      const sx = gx + (i % columns) * (SWATCH + SWATCH_GAP);
      const sy = gy + Math.floor(i / columns) * (SWATCH + SWATCH_GAP);
      swatch.container.setPosition(sx, sy);
      if (swatch.entry.id === this.session.entryId) {
        this.selectionOutline
          .lineStyle(3, 0x1c9fd7, 1)
          .strokeRoundedRect(sx - 3, sy - 3, SWATCH + 6, SWATCH + 6, 6);
      }
    });
    const rows = Math.ceil(visible.length / columns);
    const infoY = gy + rows * (SWATCH + SWATCH_GAP) + 8;
    this.infoName.setPosition(px + 14, infoY);
    this.infoHint.setPosition(px + 14, infoY + 24).setWordWrapWidth(PALETTE_W - 28, true);
    this.refreshInfo();

    // Status bar (bottom, between toolbar and palette)
    const sx0 = MARGIN + TOOLBAR_W + 8;
    const sx1 = px - 8;
    this.statusBg.setPosition(sx0, bottom - STATUS_H).setSize(Math.max(0, sx1 - sx0), STATUS_H);
    this.statusBg.setVisible(sx1 - sx0 > 160);
    this.statusText.setPosition(sx0 + 12, bottom - STATUS_H / 2).setVisible(this.statusBg.visible);
    this.refreshStatus();
    this.layoutToast();
  };

  /** Shortens the status line with an ellipsis so it never spills out of its bar. */
  private fitStatus(): void {
    const max = this.statusBg.width - 24;
    const full = this.statusText.text;
    let n = full.length;
    while (this.statusText.width > max && n > 8) {
      n -= 4;
      this.statusText.setText(`${full.slice(0, n).trimEnd()}…`);
    }
  }

  private layoutToast(): void {
    const w = this.toastText.width + 36;
    const x = Math.round((this.scale.width - w) / 2);
    const y = MARGIN + TOP_H + 14;
    this.toastBg.setPosition(x, y).setSize(w, 40);
    this.toastText.setPosition(Math.round(this.scale.width / 2), y + 18);
  }
}
