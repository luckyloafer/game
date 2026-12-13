import Phaser from 'phaser';
import {
  defaultItemQuantity,
  defaultLookFor,
  EDITOR_LIMITS,
  EDIT_LAYERS,
  lineCells,
  normalizeMapName,
  NPC_LIMITS,
  npcName,
  npcRole,
  paletteEntryForTile,
  prop,
  squareCells,
  TILE_SIZE,
  TILESET,
  type EditLayer,
  type MapObject,
  type PaletteTool,
  type TileCell,
  type Vec2,
} from '@lifesim/shared';
import {
  AssetKeys,
  CHARACTER,
  ICON_SIZE,
  iconFrame,
  ITEM_FRAME,
  PropFrame,
} from '../config/assets';
import { Depth, entityDepth, SceneKeys } from '../config/constants';
import type { GameServices } from '../core/services';
import {
  doorForm,
  itemForm,
  npcForm,
  renameForm,
  roadForm,
  signForm,
  unsavedChangesForm,
} from '../editor/forms';
import { BRUSH_SIZES, type EditorCommand, type EditorSession } from '../editor/EditorSession';
import { npcIdleFrame } from '../entities/characterAnimations';
import { newMapId } from '../storage/MapLibrary';
import { downloadJson, mapFileName } from '../storage/fileTransfer';
import { drawRoads } from '../systems/RoadRenderer';
import { isDialogOpen } from '../ui/dom/FormDialog';
import type { WorldSceneData } from './WorldScene';

/** Deterministic 0..1 value for a cell (used to pick a default name). */
const cellNoise01 = (x: number, y: number): number => {
  const h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  return ((Math.imul(h ^ (h >>> 13), 1274126177) >>> 0) % 10007) / 10007;
};

const T = TILE_SIZE;
const ZOOMS = [0.125, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4] as const;
const DEFAULT_ZOOM_INDEX = 4;
/** Grid lines are hidden below this zoom (they would turn into a grey wash). */
const GRID_MIN_ZOOM = 0.5;
/** Keyboard panning speed in screen px per second. */
const PAN_SPEED = 900;
/** Road points snap to half tiles (hold Shift for free placement). */
const ROAD_SNAP = T / 2;
const DOUBLE_CLICK_MS = 350;
const MAP_CACHE_KEY = 'editor-map';
const OVERLAY_DEPTH = Depth.LABELS + 50;

const LAYER_DEPTH: Readonly<Record<EditLayer, number>> = {
  ground: Depth.GROUND,
  decor: Depth.DECOR,
  roofs: Depth.ROOFS,
  above: Depth.ABOVE,
};

const ROOF_ALPHA = { on: 1, faded: 0.3, off: 0 } as const;

export interface EditorSceneData {
  readonly session: EditorSession;
}

type Drag =
  | { readonly kind: 'paint' | 'erase'; last: TileCell }
  | { readonly kind: 'rect'; readonly start: TileCell; end: TileCell }
  | {
      readonly kind: 'move';
      readonly target: number | 'spawn';
      readonly from: TileCell;
      to: TileCell;
    }
  | {
      readonly kind: 'pan';
      readonly startX: number;
      readonly startY: number;
      readonly scrollX: number;
      readonly scrollY: number;
      readonly rightClick: boolean;
      moved: boolean;
    };

type Selection =
  | { readonly kind: 'object'; readonly index: number }
  | { readonly kind: 'road'; readonly index: number };

const sameCell = (a: TileCell, b: TileCell) => a.x === b.x && a.y === b.y;

/** The map editor's world view: renders the document and turns pointer/keyboard input into edits. */
export class EditorScene extends Phaser.Scene {
  private session!: EditorSession;
  private readonly tileLayers = new Map<EditLayer, Phaser.Tilemaps.TilemapLayer>();
  private roadGraphics: Phaser.GameObjects.Graphics | undefined;
  private objectViews: Phaser.GameObjects.GameObject[] = [];
  private gridGraphics!: Phaser.GameObjects.Graphics;
  private overlay!: Phaser.GameObjects.Graphics;
  private zoomIndex = DEFAULT_ZOOM_INDEX;
  private drag: Drag | null = null;
  private roadPoints: Vec2[] = [];
  private lastClick = { time: -Infinity, x: 0, y: 0 };
  private hover: TileCell | null = null;
  private selection: Selection | null = null;
  private gridKey = '';
  private busy = false;
  private nameDirty = false;
  private panKeys: Phaser.Input.Keyboard.Key[][] = [];
  private spaceKey: Phaser.Input.Keyboard.Key | undefined;

  constructor(private readonly services: GameServices) {
    super({ key: SceneKeys.EDITOR });
  }

  init(data: EditorSceneData): void {
    this.session = data.session;
    this.zoomIndex = DEFAULT_ZOOM_INDEX;
    this.drag = null;
    this.roadPoints = [];
    this.hover = null;
    this.selection = null;
    this.gridKey = '';
    this.busy = false;
    this.nameDirty = false;
    this.tileLayers.clear();
    this.objectViews = [];
    this.roadGraphics = undefined;
  }

  create(): void {
    const { doc } = this.session;
    this.cameras.main.setBackgroundColor('#15171c');
    this.buildTilemap();
    this.redrawRoads();
    this.rebuildObjects();
    this.gridGraphics = this.add.graphics().setDepth(OVERLAY_DEPTH - 1);
    this.overlay = this.add.graphics().setDepth(OVERLAY_DEPTH);

    const camera = this.cameras.main;
    camera.setRoundPixels(true);
    camera.centerOn((doc.spawn.x + 0.5) * T, (doc.spawn.y + 0.5) * T);
    this.applyZoom(DEFAULT_ZOOM_INDEX);
    this.applyViewOptions();

    this.bindInput();

    const offDoc = doc.onChange((change) => {
      for (const { layer, x, y, gid } of change.tiles) {
        const tiles = this.tileLayers.get(layer);
        if (!tiles) continue;
        if (gid === 0) tiles.removeTileAt(x, y, true, false);
        else tiles.putTileAt(gid, x, y, false);
      }
      if (change.objects) {
        this.validateSelection();
        this.rebuildObjects();
      }
      if (change.roads) {
        this.validateSelection();
        this.redrawRoads();
      }
      this.session.bus.emit('doc-status', null);
    });
    const { bus } = this.session;
    const subscriptions = [
      offDoc,
      bus.on('state-changed', () => {
        if (this.session.entry.tool.kind !== 'road') this.cancelRoad();
        this.applyViewOptions();
      }),
      bus.on('command', ({ name }) => {
        void this.runCommand(name);
      }),
    ];
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('beforeunload', this.onBeforeUnload);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      for (const off of subscriptions) off();
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('beforeunload', this.onBeforeUnload);
      this.cache.tilemap.remove(MAP_CACHE_KEY);
    });

    this.scene.launch(SceneKeys.EDITOR_UI, { session: this.session, isDirty: () => this.isDirty });
  }

  get isDirty(): boolean {
    return this.session.doc.isDirty || this.nameDirty;
  }

  override update(_time: number, deltaMs: number): void {
    const camera = this.cameras.main;
    const pointer = this.input.activePointer;

    // Keyboard panning (ignored while a dialog has focus or Ctrl is held for shortcuts).
    if (!isDialogOpen()) {
      const step = (PAN_SPEED * deltaMs) / 1000 / camera.zoom;
      const [up, down, left, right] = this.panKeys.map((keys) =>
        keys.some((k) => k.isDown && !k.ctrlKey && !k.metaKey),
      );
      if (up) camera.scrollY -= step;
      if (down) camera.scrollY += step;
      if (left) camera.scrollX -= step;
      if (right) camera.scrollX += step;
    }

    // Drags are polled so they finish even if the button is released over the UI.
    if (this.drag) {
      if (pointer.isDown) this.continueDrag(pointer);
      else this.endDrag();
    }

    const overUi = this.session.isOverUi(pointer.x, pointer.y);
    const hover = overUi && !this.drag ? null : this.cellAt(pointer);
    if (
      (hover === null) !== (this.hover === null) ||
      (hover && this.hover && !sameCell(hover, this.hover))
    ) {
      this.hover = hover;
      this.session.bus.emit('hover', hover);
    }

    this.drawGrid();
    this.drawOverlay(pointer);
  }

  // ------------------------------------------------------------------ rendering

  private buildTilemap(): void {
    // Build through Phaser's Tiled parser (sparse, insertNull) so huge maps stay light.
    if (this.cache.tilemap.exists(MAP_CACHE_KEY)) this.cache.tilemap.remove(MAP_CACHE_KEY);
    this.cache.tilemap.add(MAP_CACHE_KEY, {
      format: Phaser.Tilemaps.Formats.TILED_JSON,
      data: this.session.doc.toTiled(),
    });
    const map = this.make.tilemap({ key: MAP_CACHE_KEY, insertNull: true });
    this.cache.tilemap.remove(MAP_CACHE_KEY);
    const tileset = map.addTilesetImage(TILESET.name, AssetKeys.TILESET_WORLD);
    if (!tileset) throw new Error('Editor tileset missing');
    for (const name of EDIT_LAYERS) {
      const layer = map.createLayer(name, tileset) as Phaser.Tilemaps.TilemapLayer | null;
      if (!layer) throw new Error(`Editor layer "${name}" missing`);
      layer.setDepth(LAYER_DEPTH[name]);
      this.tileLayers.set(name, layer);
    }
  }

  private redrawRoads(): void {
    this.roadGraphics?.destroy();
    this.roadGraphics = drawRoads(this, this.session.doc.roads, Depth.ROADS);
  }

  private rebuildObjects(): void {
    for (const view of this.objectViews) view.destroy();
    this.objectViews = [];
    const { doc } = this.session;
    const centre = (c: TileCell) => ({ x: (c.x + 0.5) * T, y: (c.y + 0.5) * T });

    const spawn = centre(doc.spawn);
    this.objectViews.push(
      this.add.ellipse(spawn.x, spawn.y + 10, 26, 10, 0x2fa36b, 0.8).setDepth(entityDepth(spawn.y)),
      this.add
        .image(spawn.x, spawn.y + 14, AssetKeys.PLAYER, 0)
        .setOrigin(0.5, 1)
        .setDepth(entityDepth(spawn.y + 1)),
    );

    const badges = this.add.graphics().setDepth(Depth.LABELS);
    this.objectViews.push(badges);
    for (const object of doc.objects) {
      const { x, y } = centre({ x: object.tileX, y: object.tileY });
      if (object.kind === 'door') {
        this.objectViews.push(
          this.add
            .image(x, y, AssetKeys.PROPS, object.open ? PropFrame.DOOR_OPEN : PropFrame.DOOR_CLOSED)
            .setDepth(Depth.DOORS),
        );
      } else if (object.kind === 'item') {
        this.objectViews.push(
          this.add
            .image(x, y, AssetKeys.PROPS, ITEM_FRAME[object.itemId])
            .setDepth(entityDepth(y + 8)),
        );
      } else if (object.kind === 'npc') {
        const feet = y + T / 2 - 8;
        this.objectViews.push(
          this.add
            .image(x, feet, AssetKeys.NPCS, npcIdleFrame(object.look, 'down'))
            .setOrigin(0.5, CHARACTER.ORIGIN_Y)
            .setDepth(entityDepth(feet)),
        );
      } else {
        // Signs are tiles; a small badge marks them as readable.
        badges
          .fillStyle(0xf5c33b, 1)
          .fillCircle(x + 11, y - 11, 5)
          .lineStyle(2, 0x33364a, 1)
          .strokeCircle(x + 11, y - 11, 5);
      }
      if (
        (object.kind === 'door' || object.kind === 'sign') &&
        object.place &&
        object.place.category !== 'house'
      ) {
        this.objectViews.push(
          this.add
            .image(x, y - 16, AssetKeys.ICONS, iconFrame(object.place.category))
            .setOrigin(0.5, 1)
            .setScale(20 / ICON_SIZE)
            .setDepth(Depth.LABELS),
        );
      }
    }
  }

  private applyViewOptions(): void {
    this.tileLayers.get('roofs')?.setAlpha(ROOF_ALPHA[this.session.roofs]);
    this.gridKey = '';
  }

  private drawGrid(): void {
    const camera = this.cameras.main;
    const view = camera.worldView;
    const { doc } = this.session;
    const key = [view.x, view.y, view.width, view.height, camera.zoom, this.session.grid].join(',');
    if (key === this.gridKey) return;
    this.gridKey = key;
    const g = this.gridGraphics.clear();
    const px = 1 / camera.zoom;
    const w = doc.width * T;
    const h = doc.height * T;
    if (this.session.grid && camera.zoom >= GRID_MIN_ZOOM) {
      g.lineStyle(px, 0xffffff, 0.12);
      const x0 = Math.max(0, Math.floor(view.x / T));
      const x1 = Math.min(doc.width, Math.ceil(view.right / T));
      const y0 = Math.max(0, Math.floor(view.y / T));
      const y1 = Math.min(doc.height, Math.ceil(view.bottom / T));
      for (let x = x0; x <= x1; x++) g.lineBetween(x * T, y0 * T, x * T, y1 * T);
      for (let y = y0; y <= y1; y++) g.lineBetween(x0 * T, y * T, x1 * T, y * T);
    }
    // The map edge is always shown.
    g.lineStyle(2 * px, 0xf5c33b, 0.9).strokeRect(0, 0, w, h);
  }

  private drawOverlay(pointer: Phaser.Input.Pointer): void {
    const g = this.overlay.clear();
    const zoom = this.cameras.main.zoom;
    const px = 1 / zoom;
    const { session } = this;
    const tool = session.entry.tool;
    const cellRect = (c: TileCell, color: number, fill = 0.18) => {
      g.fillStyle(color, fill).fillRect(c.x * T, c.y * T, T, T);
      g.lineStyle(2 * px, color, 0.95).strokeRect(c.x * T, c.y * T, T, T);
    };

    // Selection
    const sel = this.selection;
    if (sel?.kind === 'object') {
      const object = session.doc.objects[sel.index];
      if (object) cellRect({ x: object.tileX, y: object.tileY }, 0x36bdf7, 0.1);
    } else if (sel?.kind === 'road') {
      const road = session.doc.roads[sel.index];
      if (road) {
        g.lineStyle(3 * px, 0x36bdf7, 1);
        g.strokePoints(
          road.points.map((p) => new Phaser.Math.Vector2(p.x, p.y)),
          false,
        );
      }
    }

    // Road being drawn, with a rubber band to the pointer.
    if (this.roadPoints.length > 0 && tool.kind === 'road') {
      const end = this.snapRoadPoint(pointer);
      const pts = [...this.roadPoints, end];
      g.lineStyle(tool.widthPx, 0x454545, 0.55);
      g.strokePoints(
        pts.map((p) => new Phaser.Math.Vector2(p.x, p.y)),
        false,
      );
      g.fillStyle(0xffffff, 1);
      for (const p of this.roadPoints) g.fillCircle(p.x, p.y, 4 * px);
    }

    const drag = this.drag;
    if (drag?.kind === 'rect') {
      const x0 = Math.min(drag.start.x, drag.end.x);
      const y0 = Math.min(drag.start.y, drag.end.y);
      const w = Math.abs(drag.end.x - drag.start.x) + 1;
      const h = Math.abs(drag.end.y - drag.start.y) + 1;
      g.fillStyle(0x36bdf7, 0.2).fillRect(x0 * T, y0 * T, w * T, h * T);
      g.lineStyle(2 * px, 0x36bdf7, 1).strokeRect(x0 * T, y0 * T, w * T, h * T);
      return;
    }
    if (drag?.kind === 'move') {
      cellRect(drag.to, 0x2fa36b, 0.3);
      return;
    }

    const hover = this.hover;
    if (!hover || drag?.kind === 'pan') return;
    switch (session.tool) {
      case 'erase':
        for (const c of squareCells(hover.x, hover.y, session.brushSize)) cellRect(c, 0xff6b6b);
        return;
      case 'pick':
      case 'select':
      case 'fill':
      case 'rect':
        cellRect(hover, 0xffffff, 0.12);
        return;
      case 'paint':
        break;
    }
    if (tool.kind === 'stamp') {
      for (const p of tool.parts) cellRect({ x: hover.x + p.dx, y: hover.y + p.dy }, 0x36bdf7);
    } else if (tool.kind === 'tile' || tool.kind === 'roof' || tool.kind === 'facade') {
      for (const c of squareCells(hover.x, hover.y, session.effectiveBrushSize))
        cellRect(c, 0x36bdf7);
    } else if (tool.kind === 'roof-prop') {
      const width = tool.prop === 'laundry' ? 3 : 1;
      for (let k = 0; k < width; k++) cellRect({ x: hover.x + k, y: hover.y }, 0x36bdf7);
    } else if (tool.kind === 'object') {
      cellRect(hover, 0x2fa36b);
    } else {
      const p = this.snapRoadPoint(pointer);
      g.fillStyle(0xffffff, 1).fillCircle(p.x, p.y, 5 * px);
    }
  }

  // ------------------------------------------------------------------ input

  private bindInput(): void {
    const keyboard = this.input.keyboard;
    if (!keyboard) throw new Error('Keyboard input is not available');
    const K = Phaser.Input.Keyboard.KeyCodes;
    const keys = (...codes: number[]) => codes.map((c) => keyboard.addKey(c));
    this.panKeys = [keys(K.W, K.UP), keys(K.S, K.DOWN), keys(K.A, K.LEFT), keys(K.D, K.RIGHT)];
    this.spaceKey = keyboard.addKey(K.SPACE);

    this.input.on(Phaser.Input.Events.POINTER_DOWN, (pointer: Phaser.Input.Pointer) => {
      this.onPointerDown(pointer);
    });
    this.input.on(
      Phaser.Input.Events.POINTER_WHEEL,
      (pointer: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number) => {
        this.onWheel(pointer, dy);
      },
    );
    this.input.on(Phaser.Input.Events.GAME_OUT, () => {
      if (!this.drag) this.hover = null;
    });
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.sys.isActive() || isDialogOpen() || this.busy) return;
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    ) {
      return;
    }
    const s = this.session;
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const run = (command: EditorCommand) => {
      event.preventDefault();
      void this.runCommand(command);
    };

    if (ctrl) {
      if (key === 'z' && event.shiftKey) run('redo');
      else if (key === 'z') run('undo');
      else if (key === 'y') run('redo');
      else if (key === 's') run('save');
      return;
    }
    if (event.altKey) return;
    if (event.repeat && !['delete', 'backspace', '+', '=', '-'].includes(key)) return;

    switch (key) {
      case 'b':
        s.setTool('paint');
        break;
      case 'r':
        s.setTool('rect');
        break;
      case 'f':
        s.setTool('fill');
        break;
      case 'e':
        s.setTool('erase');
        break;
      case 'i':
        s.setTool('pick');
        break;
      case 'v':
        s.setTool('select');
        break;
      case 'g':
        s.toggleGrid();
        break;
      case 'h':
        s.cycleRoofs();
        break;
      case '[':
      case ']': {
        const i = BRUSH_SIZES.indexOf(s.brushSize) + (key === ']' ? 1 : -1);
        const size = BRUSH_SIZES[Math.max(0, Math.min(BRUSH_SIZES.length - 1, i))];
        if (size !== undefined) s.setBrushSize(size);
        break;
      }
      case '+':
      case '=':
        run('zoom-in');
        break;
      case '-':
        run('zoom-out');
        break;
      case '0':
        run('zoom-reset');
        break;
      case 'p':
        run('play');
        break;
      case 'enter':
        if (this.roadPoints.length > 0) {
          event.preventDefault();
          this.finishRoad();
        }
        break;
      case 'escape':
        if (this.roadPoints.length > 0) this.cancelRoad();
        else this.setSelection(null);
        break;
      case 'delete':
      case 'backspace':
        event.preventDefault();
        if (this.roadPoints.length > 0) {
          this.roadPoints.pop();
          this.emitRoadProgress();
        } else this.deleteSelection();
        break;
      default:
        break;
    }
  };

  private readonly onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (this.isDirty) event.preventDefault();
  };

  private onPointerDown(pointer: Phaser.Input.Pointer): void {
    if (isDialogOpen() || this.busy || this.session.isOverUi(pointer.x, pointer.y)) return;
    const camera = this.cameras.main;
    const panButton = pointer.rightButtonDown() || pointer.middleButtonDown();
    if (panButton || this.spaceKey?.isDown) {
      this.drag = {
        kind: 'pan',
        startX: pointer.x,
        startY: pointer.y,
        scrollX: camera.scrollX,
        scrollY: camera.scrollY,
        rightClick: pointer.rightButtonDown(),
        moved: false,
      };
      return;
    }

    const { session } = this;
    const { doc } = session;
    const cell = this.cellAt(pointer);
    const tool = session.entry.tool;
    switch (session.tool) {
      case 'pick':
        this.pick(cell);
        return;
      case 'select':
        this.selectAt(pointer, cell);
        return;
      case 'erase':
        doc.beginStroke();
        doc.erase(squareCells(cell.x, cell.y, session.brushSize), session.hiddenLayers());
        this.drag = { kind: 'erase', last: cell };
        return;
      case 'fill':
        if (doc.inBounds(cell.x, cell.y) && doc.floodFill(tool, cell) === 0) {
          session.toast('Nothing to fill there.');
        }
        return;
      case 'rect':
        this.drag = { kind: 'rect', start: cell, end: cell };
        return;
      case 'paint':
        break;
    }
    switch (tool.kind) {
      case 'tile':
      case 'roof':
      case 'facade':
        doc.beginStroke();
        doc.paint(tool, squareCells(cell.x, cell.y, session.effectiveBrushSize));
        this.drag = { kind: 'paint', last: cell };
        return;
      case 'stamp':
      case 'roof-prop':
        doc.paint(tool, [cell]);
        return;
      case 'road':
        this.addRoadPoint(pointer);
        return;
      case 'object':
        void this.placeObject(tool, cell);
        return;
    }
  }

  private continueDrag(pointer: Phaser.Input.Pointer): void {
    const drag = this.drag;
    if (!drag) return;
    if (drag.kind === 'pan') {
      const zoom = this.cameras.main.zoom;
      const dx = pointer.x - drag.startX;
      const dy = pointer.y - drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      this.cameras.main.setScroll(drag.scrollX - dx / zoom, drag.scrollY - dy / zoom);
      return;
    }
    const cell = this.cellAt(pointer);
    if (drag.kind === 'rect') {
      drag.end = cell;
      return;
    }
    if (drag.kind === 'move') {
      drag.to = cell;
      return;
    }
    if (sameCell(cell, drag.last)) return;
    const { session } = this;
    const path = lineCells(drag.last, cell).slice(1);
    const size = drag.kind === 'erase' ? session.brushSize : session.effectiveBrushSize;
    const cells = path.flatMap((c) => squareCells(c.x, c.y, size));
    if (drag.kind === 'erase') session.doc.erase(cells, session.hiddenLayers());
    else session.doc.paint(session.entry.tool, cells);
    drag.last = cell;
  }

  private endDrag(): void {
    const drag = this.drag;
    this.drag = null;
    if (!drag) return;
    const { session } = this;
    const { doc } = session;
    switch (drag.kind) {
      case 'paint':
      case 'erase':
        doc.endStroke();
        return;
      case 'rect':
        // A click without dragging places a single item, exactly like the paint tool.
        if (sameCell(drag.start, drag.end)) doc.paint(session.entry.tool, [drag.start]);
        else doc.fillRect(session.entry.tool, drag.start, drag.end);
        return;
      case 'move': {
        if (sameCell(drag.from, drag.to)) {
          if (drag.target !== 'spawn') void this.editObject(drag.target);
          else session.toast('Player start · drag it to move it');
          return;
        }
        const result =
          drag.target === 'spawn'
            ? doc.moveSpawn(drag.to.x, drag.to.y)
            : doc.moveObject(drag.target, drag.to.x, drag.to.y);
        if (result === 'occupied') session.toast('Something is already there.', true);
        if (result === 'out-of-bounds') session.toast('That is outside the map.', true);
        return;
      }
      case 'pan':
        // A right-click (without dragging) finishes the road being drawn.
        if (drag.rightClick && !drag.moved && this.roadPoints.length > 0) this.finishRoad();
        return;
    }
  }

  private onWheel(pointer: Phaser.Input.Pointer, dy: number): void {
    if (dy === 0 || isDialogOpen() || this.session.isOverUi(pointer.x, pointer.y)) return;
    this.applyZoom(this.zoomIndex + (dy > 0 ? -1 : 1), pointer);
  }

  /** Changes zoom, keeping the world point under the pointer (or screen centre) fixed. */
  private applyZoom(index: number, anchor?: { x: number; y: number }): void {
    const camera = this.cameras.main;
    const next = Math.max(0, Math.min(ZOOMS.length - 1, index));
    const zoom = ZOOMS[next] ?? 1;
    const sx = anchor?.x ?? camera.width / 2;
    const sy = anchor?.y ?? camera.height / 2;
    const ox = camera.width * camera.originX;
    const oy = camera.height * camera.originY;
    const worldX = camera.scrollX + ox + (sx - ox) / camera.zoom;
    const worldY = camera.scrollY + oy + (sy - oy) / camera.zoom;
    this.zoomIndex = next;
    camera.setZoom(zoom);
    camera.setScroll(worldX - ox - (sx - ox) / zoom, worldY - oy - (sy - oy) / zoom);
    this.session.bus.emit('zoom-changed', { zoom });
  }

  private cellAt(pointer: Phaser.Input.Pointer): TileCell {
    const p = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    return { x: Math.floor(p.x / T), y: Math.floor(p.y / T) };
  }

  // ------------------------------------------------------------------ tools

  private pick(cell: TileCell): void {
    const { session } = this;
    const tile = session.doc.topTile(cell.x, cell.y, session.hiddenLayers());
    const entry = tile === undefined ? undefined : paletteEntryForTile(tile);
    if (!entry) {
      session.toast('Nothing to pick there.');
      return;
    }
    session.selectEntry(entry.id);
    session.toast(`Picked ${entry.name}`);
  }

  private selectAt(pointer: Phaser.Input.Pointer, cell: TileCell): void {
    const { doc } = this.session;
    if (sameCell(cell, doc.spawn)) {
      this.setSelection(null);
      this.drag = { kind: 'move', target: 'spawn', from: cell, to: cell };
      return;
    }
    const index = doc.objectIndexAt(cell.x, cell.y);
    if (index >= 0) {
      this.setSelection({ kind: 'object', index });
      this.drag = { kind: 'move', target: index, from: cell, to: cell };
      return;
    }
    const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const road = doc.roadIndexAt(world, 4 / this.cameras.main.zoom);
    if (road >= 0) {
      this.setSelection({ kind: 'road', index: road });
      void this.editRoad(road);
      return;
    }
    this.setSelection(null);
  }

  private setSelection(selection: Selection | null): void {
    this.selection = selection;
  }

  private validateSelection(): void {
    const sel = this.selection;
    if (!sel) return;
    const exists =
      sel.kind === 'object'
        ? this.session.doc.objects[sel.index]
        : this.session.doc.roads[sel.index];
    if (!exists) this.selection = null;
  }

  private deleteSelection(): void {
    const sel = this.selection;
    if (!sel) return;
    if (sel.kind === 'object') this.session.doc.removeObject(sel.index);
    else this.session.doc.removeRoad(sel.index);
    this.selection = null;
  }

  private async placeObject(
    tool: Extract<PaletteTool, { kind: 'object' }>,
    cell: TileCell,
  ): Promise<void> {
    const { session } = this;
    const { doc } = session;
    if (!doc.inBounds(cell.x, cell.y)) return;
    const occupied = () => {
      session.toast('Something is already there.', true);
    };
    const tooMany = () => {
      session.toast(
        `Too many objects (max ${EDITOR_LIMITS.MAX_OBJECTS}, of which ${NPC_LIMITS.MAX_PER_MAP} people).`,
        true,
      );
    };
    const base = { tileX: cell.x, tileY: cell.y };
    switch (tool.object) {
      case 'spawn':
        if (doc.moveSpawn(cell.x, cell.y) === 'occupied') occupied();
        return;
      case 'item': {
        const itemId = tool.itemId ?? 'coin';
        const result = doc.addObject({
          kind: 'item',
          ...base,
          itemId,
          quantity: defaultItemQuantity(itemId),
        });
        if (result === 'occupied') occupied();
        if (result === 'limit') tooMany();
        return;
      }
      case 'door': {
        const result = doc.addObject({ kind: 'door', ...base, open: false, place: null });
        if (result === 'occupied') occupied();
        else if (result === 'limit') tooMany();
        // Let the user name the place straight away (cancel keeps a plain door).
        else await this.editObject(doc.objectIndexAt(cell.x, cell.y), true);
        return;
      }
      case 'npc': {
        const role = tool.role ?? 'resident';
        const def = npcRole(role);
        const look = defaultLookFor(role);
        const result = doc.addObject({
          kind: 'npc',
          ...base,
          role,
          look,
          name: npcName(look, cellNoise01(cell.x, cell.y)),
          behaviour: def.behaviour,
          radius: def.radius,
          place: null,
        });
        if (result === 'occupied') occupied();
        else if (result === 'limit') tooMany();
        else await this.editObject(doc.objectIndexAt(cell.x, cell.y), true);
        return;
      }
      case 'sign': {
        if (doc.objectIndexAt(cell.x, cell.y) >= 0 || sameCell(doc.spawn, cell)) {
          occupied();
          return;
        }
        const result = await this.withDialog(() =>
          signForm(this.game, { kind: 'sign', ...base, text: '', place: null }, true),
        );
        if (result?.action !== 'save') return;
        const added = doc.addObject(result.value);
        if (added === 'occupied') occupied();
        if (added === 'limit') tooMany();
        return;
      }
    }
  }

  private async editObject(index: number, isNew = false): Promise<void> {
    const { doc } = this.session;
    const object = doc.objects[index];
    if (!object) return;
    this.setSelection({ kind: 'object', index });
    const apply = (result: { action: 'save'; value: MapObject } | { action: 'delete' } | null) => {
      if (!result) return;
      // The object list may have changed while the dialog was open; re-find it by cell.
      const current = doc.objectIndexAt(object.tileX, object.tileY);
      if (current < 0) return;
      if (result.action === 'delete') {
        doc.removeObject(current);
        this.setSelection(null);
      } else doc.updateObject(current, result.value);
    };
    switch (object.kind) {
      case 'door':
        apply(await this.withDialog(() => doorForm(this.game, object, isNew)));
        break;
      case 'sign':
        apply(await this.withDialog(() => signForm(this.game, object, false)));
        break;
      case 'item':
        apply(await this.withDialog(() => itemForm(this.game, object)));
        break;
      case 'npc':
        apply(await this.withDialog(() => npcForm(this.game, object, isNew)));
        break;
    }
  }

  private async editRoad(index: number): Promise<void> {
    const { doc } = this.session;
    const road = doc.roads[index];
    if (!road) return;
    const result = await this.withDialog(() => roadForm(this.game, road));
    const current = doc.roads.indexOf(road);
    if (!result || current < 0) return;
    if (result.action === 'delete') {
      doc.removeRoad(current);
      this.setSelection(null);
    } else {
      const { surface, widthPx, centerLine } = result.value;
      doc.updateRoad(current, { surface, widthPx, centerLine });
    }
  }

  private snapRoadPoint(pointer: Phaser.Input.Pointer): Vec2 {
    const { doc } = this.session;
    const p = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const free = pointer.event instanceof MouseEvent && pointer.event.shiftKey;
    const snap = (v: number) => (free ? Math.round(v) : Math.round(v / ROAD_SNAP) * ROAD_SNAP);
    return {
      x: Math.max(0, Math.min(doc.width * T, snap(p.x))),
      y: Math.max(0, Math.min(doc.height * T, snap(p.y))),
    };
  }

  private addRoadPoint(pointer: Phaser.Input.Pointer): void {
    const now = this.time.now;
    const isDouble =
      now - this.lastClick.time < DOUBLE_CLICK_MS &&
      Math.hypot(pointer.x - this.lastClick.x, pointer.y - this.lastClick.y) < 8;
    this.lastClick = { time: now, x: pointer.x, y: pointer.y };
    if (isDouble && this.roadPoints.length > 0) {
      this.finishRoad();
      return;
    }
    const p = this.snapRoadPoint(pointer);
    const last = this.roadPoints[this.roadPoints.length - 1];
    if (last && last.x === p.x && last.y === p.y) return;
    this.roadPoints.push(p);
    this.emitRoadProgress();
    if (this.roadPoints.length >= EDITOR_LIMITS.MAX_ROAD_POINTS) this.finishRoad();
  }

  private finishRoad(): void {
    const tool = this.session.entry.tool;
    const points = this.roadPoints;
    this.roadPoints = [];
    this.emitRoadProgress();
    if (tool.kind !== 'road') return;
    if (points.length < 2) {
      this.session.toast('A road needs at least two points.', true);
      return;
    }
    const result = this.session.doc.addRoad({
      surface: tool.surface,
      widthPx: tool.widthPx,
      centerLine: tool.centerLine,
      capStart: true,
      capEnd: true,
      points,
    });
    if (result === 'limit')
      this.session.toast(`Maps can have up to ${EDITOR_LIMITS.MAX_ROADS} roads.`, true);
  }

  private cancelRoad(): void {
    if (this.roadPoints.length === 0) return;
    this.roadPoints = [];
    this.emitRoadProgress();
  }

  private emitRoadProgress(): void {
    this.session.bus.emit('road-progress', { points: this.roadPoints.length });
  }

  // ------------------------------------------------------------------ commands

  private async runCommand(name: EditorCommand): Promise<void> {
    if (this.busy || isDialogOpen() || !this.sys.isActive()) return;
    const { doc } = this.session;
    switch (name) {
      case 'undo':
        this.cancelRoad();
        if (!doc.undo()) this.session.toast('Nothing to undo.');
        return;
      case 'redo':
        this.cancelRoad();
        if (!doc.redo()) this.session.toast('Nothing to redo.');
        return;
      case 'zoom-in':
        this.applyZoom(this.zoomIndex + 1);
        return;
      case 'zoom-out':
        this.applyZoom(this.zoomIndex - 1);
        return;
      case 'zoom-reset':
        this.applyZoom(DEFAULT_ZOOM_INDEX);
        return;
      case 'save':
        await this.save();
        return;
      case 'export':
        this.export();
        return;
      case 'rename': {
        const name = await this.withDialog(() => renameForm(this.game, this.session.info.name));
        if (name && name !== this.session.info.name) {
          this.session.info = { ...this.session.info, name };
          this.nameDirty = true;
          this.session.bus.emit('doc-status', null);
        }
        return;
      }
      case 'play':
        this.playtest();
        return;
      case 'exit':
        await this.exit();
        return;
    }
  }

  /** Runs a dialog while blocking editor input, and finishes any half-done drag first. */
  private async withDialog<T>(open: () => Promise<T>): Promise<T> {
    this.finishDrag();
    return open();
  }

  /** Commits a half-done brush/erase stroke and drops any other drag (rect, move, pan). */
  private finishDrag(): void {
    if (this.drag?.kind === 'paint' || this.drag?.kind === 'erase') this.session.doc.endStroke();
    this.drag = null;
  }

  private mapJson(): Record<string, unknown> {
    return this.session.doc.toTiled([prop('name', 'string', this.session.info.name)]);
  }

  private async save(): Promise<boolean> {
    const { session } = this;
    // Finish any drag first, so what is written and what is marked as saved are the same state.
    this.finishDrag();
    this.busy = true;
    try {
      const now = Date.now();
      const info = session.info;
      const id = info.id ?? newMapId();
      const createdAt = info.createdAt ?? now;
      const attribution = session.doc.property('attribution');
      const savedState = session.doc.stateId;
      const json = this.mapJson();
      await this.services.library.save(
        {
          id,
          name: normalizeMapName(info.name),
          widthTiles: session.doc.width,
          heightTiles: session.doc.height,
          createdAt,
          updatedAt: now,
          basedOn: info.basedOn,
          attribution: typeof attribution === 'string' ? attribution.slice(0, 200) : null,
        },
        json,
      );
      session.info = { ...info, id, createdAt };
      session.doc.markSaved(savedState);
      this.nameDirty = false;
      session.bus.emit('doc-status', null);
      session.toast('Map saved');
      return true;
    } catch (error: unknown) {
      console.error('Saving the map failed', error);
      session.toast(error instanceof Error ? error.message : 'Could not save the map.', true);
      return false;
    } finally {
      this.busy = false;
    }
  }

  private export(): void {
    this.finishDrag();
    downloadJson(mapFileName(this.session.info.name), this.mapJson());
    this.session.toast('Map file downloaded');
  }

  /** Plays the current (possibly unsaved) map; M in game returns here with history intact. */
  private playtest(): void {
    this.finishDrag();
    const { session } = this;
    const problems = session.doc.validateForPlay();
    if (problems[0] !== undefined) {
      session.toast(problems[0], true);
      return;
    }
    this.cancelRoad();
    const attribution = session.doc.property('attribution');
    const data: WorldSceneData = {
      custom: {
        name: session.info.name,
        attribution: typeof attribution === 'string' ? attribution : null,
        json: this.mapJson(),
        returnTo: 'editor',
      },
    };
    this.scene.sleep(SceneKeys.EDITOR_UI);
    this.scene.sleep();
    this.scene.launch(SceneKeys.WORLD, data);
  }

  private async exit(): Promise<void> {
    this.finishDrag();
    if (this.isDirty) {
      const choice = await this.withDialog(() => unsavedChangesForm(this.game));
      if (choice === null) return;
      if (choice === 'save' && !(await this.save())) return;
    }
    this.scene.stop(SceneKeys.EDITOR_UI);
    this.scene.start(SceneKeys.MAP_LIBRARY);
  }
}
