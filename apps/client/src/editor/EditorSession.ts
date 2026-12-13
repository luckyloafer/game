import {
  paletteEntry,
  type EditLayer,
  type MapDocument,
  type PaletteEntry,
  type PaletteGroupId,
} from '@lifesim/shared';
import { TypedEventBus } from '../core/TypedEventBus';

export type EditorToolId = 'paint' | 'rect' | 'fill' | 'erase' | 'pick' | 'select';

export const EDITOR_TOOLS: readonly {
  readonly id: EditorToolId;
  readonly label: string;
  readonly key: string;
  readonly help: string;
}[] = [
  { id: 'paint', label: 'Paint', key: 'B', help: 'Click or drag to place the selected item' },
  { id: 'rect', label: 'Rect', key: 'R', help: 'Drag a rectangle to fill it' },
  { id: 'fill', label: 'Fill', key: 'F', help: 'Click to flood-fill a connected area' },
  { id: 'erase', label: 'Erase', key: 'E', help: 'Click or drag to remove the top item' },
  { id: 'pick', label: 'Sample', key: 'I', help: 'Click a tile to select it in the palette' },
  {
    id: 'select',
    label: 'Select',
    key: 'V',
    help: 'Click doors, signs, items or roads to edit · drag to move',
  },
];

export const BRUSH_SIZES = [1, 3, 5] as const;
export type BrushSize = (typeof BRUSH_SIZES)[number];

/** Roofs hide building interiors: fade or hide them to edit inside. Faded roofs can't be erased. */
export type RoofMode = 'on' | 'faded' | 'off';

export type EditorCommand =
  | 'save'
  | 'play'
  | 'exit'
  | 'undo'
  | 'redo'
  | 'rename'
  | 'export'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset';

/** Where the map being edited lives. `id` is null until it is first saved. */
export interface EditorMapInfo {
  readonly id: string | null;
  readonly name: string;
  readonly basedOn: string | null;
  readonly createdAt: number | null;
}

export interface EditorEventMap {
  /** Tool, palette, brush or view options changed. */
  'state-changed': null;
  /** Undo/redo availability, unsaved changes or the map name changed. */
  'doc-status': null;
  hover: { readonly x: number; readonly y: number } | null;
  toast: { readonly text: string; readonly error?: boolean };
  command: { readonly name: EditorCommand };
  'zoom-changed': { readonly zoom: number };
  /** Road being drawn: number of points so far (0 = not drawing). */
  'road-progress': { readonly points: number };
}

/** State shared by the editor's world view (EditorScene) and its UI (EditorUIScene). */
export class EditorSession {
  readonly bus = new TypedEventBus<EditorEventMap>();
  tool: EditorToolId = 'paint';
  entryId = 'tile:grass';
  group: PaletteGroupId = 'ground';
  brushSize: BrushSize = 1;
  roofs: RoofMode = 'on';
  grid = true;
  /** Set by the UI scene: is a screen point over an editor panel (so the map ignores it)? */
  isOverUi: (x: number, y: number) => boolean = () => false;

  constructor(
    readonly doc: MapDocument,
    public info: EditorMapInfo,
  ) {}

  get entry(): PaletteEntry {
    const entry = paletteEntry(this.entryId);
    if (!entry) throw new Error(`Unknown palette entry ${this.entryId}`);
    return entry;
  }

  /** Brush size only applies to single tiles and roofs (and the eraser). */
  get effectiveBrushSize(): number {
    if (this.tool === 'erase') return this.brushSize;
    const kind = this.entry.tool.kind;
    return this.tool === 'paint' && (kind === 'tile' || kind === 'roof' || kind === 'facade')
      ? this.brushSize
      : 1;
  }

  setTool(tool: EditorToolId): void {
    if (tool === this.tool) return;
    const kind = this.entry.tool.kind;
    // Rect and fill only make sense for tiles (and stamps, for rect); fall back to paint.
    if (tool === 'rect' && (kind === 'road' || kind === 'object')) {
      this.refuse('Rectangles work with tiles, stamps and roofs.');
      return;
    }
    if (tool === 'fill' && kind !== 'tile' && kind !== 'roof') {
      this.refuse('Fill works with single tiles and roofs.');
      return;
    }
    this.tool = tool;
    this.changed();
  }

  selectEntry(id: string): void {
    const entry = paletteEntry(id);
    if (!entry) return;
    this.entryId = id;
    this.group = entry.group;
    const kind = entry.tool.kind;
    if (
      this.tool === 'erase' ||
      this.tool === 'pick' ||
      this.tool === 'select' ||
      (this.tool === 'rect' && (kind === 'road' || kind === 'object')) ||
      (this.tool === 'fill' && kind !== 'tile' && kind !== 'roof')
    ) {
      this.tool = 'paint';
    }
    if (kind === 'roof' || kind === 'facade' || kind === 'roof-prop') this.roofs = 'on';
    this.changed();
  }

  showGroup(group: PaletteGroupId): void {
    this.group = group;
    this.changed();
  }

  setBrushSize(size: BrushSize): void {
    this.brushSize = size;
    this.changed();
  }

  cycleRoofs(): void {
    this.roofs = this.roofs === 'on' ? 'faded' : this.roofs === 'faded' ? 'off' : 'on';
    this.changed();
  }

  toggleGrid(): void {
    this.grid = !this.grid;
    this.changed();
  }

  /** Layers the eraser and eyedropper skip. */
  hiddenLayers(): ReadonlySet<EditLayer> {
    return new Set<EditLayer>(this.roofs === 'on' ? [] : ['roofs']);
  }

  toast(text: string, error = false): void {
    this.bus.emit('toast', { text, error });
  }

  private refuse(text: string): void {
    this.toast(text, true);
  }

  private changed(): void {
    this.bus.emit('state-changed', null);
  }
}
