import Phaser from 'phaser';
import { PLACE_CATEGORIES, PLACE_LABELS, TILE_SIZE, type PlaceCategory } from '@lifesim/shared';
import { AssetKeys, iconFrame } from '../config/assets';
import type { PlayerMarker } from '../core/services';
import type { MinimapInfo, ViewInfo } from './Minimap';
import { COLORS, headingStyle, labelStyle, UI_DEPTH, UiKeys, uiTextStyle } from './theme';
import { Button, panel, RoundButton } from './widgets';

const OUTER_MARGIN = 24;
const PAD = 16;
const HEADER = 48;
const FOOTER = 34;
const LEGEND_WIDTH = 190;
const ICON_SCALE = 0.75;
/** Hover distance (screen px) for showing a place's name. */
const TOOLTIP_RADIUS = 14;
/** Tap distance (screen px) for picking a player on the map. */
const PICK_RADIUS = 18;
/** A press that moves further than this (screen px) is a drag, not a tap. */
const DRAG_THRESHOLD = 6;
/** Closest zoom: this many screen px per tile. */
const MAX_TILE_PX = 28;
/** Zoom used when following someone from a zoomed-out map (× the fitted size). */
const FOLLOW_ZOOM = 4;
const WHEEL_STEP = 1.25;
const BUTTON_STEP = 1.6;
/** Players listed beside the map (the rest are counted). */
const MAX_LISTED = 8;
const SELF_COLOR = 0xff4d4d;
const OTHER_COLOR = 0x2e86de;
const FOLLOW_COLOR = 0xf5c33b;

export interface MapPlace {
  readonly x: number;
  readonly y: number;
  readonly category: PlaceCategory;
  readonly name: string | null;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Full-screen map: drag to pan, wheel / pinch / buttons to zoom, tap a player to follow them,
 * tap anywhere else to teleport there. Toggled with T.
 */
export class WorldMapOverlay {
  private readonly backdrop: Phaser.GameObjects.Rectangle;
  private readonly frame: Phaser.GameObjects.NineSlice;
  private readonly header: Phaser.GameObjects.NineSlice;
  private readonly title: Phaser.GameObjects.Text;
  private readonly closeButton: RoundButton;
  private readonly zoomInButton: RoundButton;
  private readonly zoomOutButton: RoundButton;
  private readonly meButton: Button;
  private readonly hint: Phaser.GameObjects.Text;
  private readonly followText: Phaser.GameObjects.Text;
  private readonly playersTitle: Phaser.GameObjects.Text;
  private readonly playersMore: Phaser.GameObjects.Text;
  private readonly legendTitle: Phaser.GameObjects.Text;
  private readonly surface: Phaser.GameObjects.Zone;
  private readonly markers: Phaser.GameObjects.Graphics;
  private readonly cursor: Phaser.GameObjects.Graphics;
  private readonly tooltip: Phaser.GameObjects.Text;
  private legend: { icon: Phaser.GameObjects.Image; label: Phaser.GameObjects.Text }[] = [];
  private playerRows: Phaser.GameObjects.Text[] = [];
  private readonly playerTags = new Map<string, Phaser.GameObjects.Text>();
  private image: Phaser.GameObjects.Image | undefined;
  private info: MinimapInfo | undefined;
  private view: ViewInfo | undefined;
  private places: { place: MapPlace; icon: Phaser.GameObjects.Image }[] = [];
  private players: readonly PlayerMarker[] = [];
  private visible = false;
  private showLegend = false;

  /** The map area on screen, and what it shows: zoom (1 = whole map fits) and centre (tiles). */
  private rect: Rect = { x: 0, y: 0, w: 1, h: 1 };
  private zoom = 1;
  private center = { x: 0, y: 0 };
  /** Player the map keeps centred on, if any. */
  private follow: string | null = null;
  /** Pointers pressed on the map (screen px), for dragging and pinching. */
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private drag: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
  private pinch: { distance: number; zoom: number } | null = null;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly onTeleport: (worldX: number, worldY: number) => void,
    private readonly onClose: () => void,
  ) {
    const d = UI_DEPTH.MAP_OVERLAY;
    // The backdrop swallows clicks so nothing underneath (e.g. the minimap) reacts.
    this.backdrop = scene.add
      .rectangle(0, 0, 1, 1, 0x0d0e12, 0.72)
      .setOrigin(0, 0)
      .setDepth(d)
      .setInteractive()
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
        this.onClose();
      });
    this.frame = panel(scene, 0, 0, 100, 100, UiKeys.PANEL_DEPTH).setDepth(d + 1);
    // The frame itself is interactive so clicks on its border don't fall through and close it.
    this.frame.setInteractive();
    this.header = panel(scene, 0, 0, 100, HEADER, UiKeys.HEADER_BLUE).setDepth(d + 2);
    this.title = scene.add
      .text(0, 0, '', labelStyle({ fontSize: '18px', color: COLORS.white }))
      .setOrigin(0, 0.5)
      .setDepth(d + 3);
    this.closeButton = new RoundButton(scene, '×', () => {
      this.onClose();
    }).setDepth(d + 3);
    this.zoomInButton = new RoundButton(scene, '+', () => {
      this.zoomBy(BUTTON_STEP);
    }).setDepth(d + 7);
    this.zoomOutButton = new RoundButton(scene, '−', () => {
      this.zoomBy(1 / BUTTON_STEP);
    }).setDepth(d + 7);
    this.meButton = new Button(scene, {
      label: 'Find me',
      variant: 'yellow',
      fontSize: 13,
      bodyFont: true,
      onClick: () => {
        const me = this.players.find((p) => p.self);
        if (me) this.track(me.id);
      },
    }).setDepth(d + 7);
    this.hint = scene.add
      .text(0, 0, '', uiTextStyle({ fontSize: '13px', color: COLORS.muted }))
      .setOrigin(0.5, 0.5)
      .setDepth(d + 3);
    this.followText = scene.add
      .text(
        0,
        0,
        '',
        labelStyle({
          fontSize: '13px',
          color: COLORS.ink,
          backgroundColor: '#f5c33bee',
          padding: { x: 8, y: 4 },
        }),
      )
      .setOrigin(0, 1)
      .setDepth(d + 7);
    this.playersTitle = scene.add
      .text(0, 0, 'Players', headingStyle({ fontSize: '14px' }))
      .setDepth(d + 3);
    this.playersMore = scene.add
      .text(0, 0, '', uiTextStyle({ fontSize: '13px', color: COLORS.muted }))
      .setDepth(d + 3);
    this.legendTitle = scene.add
      .text(0, 0, 'Places', headingStyle({ fontSize: '14px' }))
      .setDepth(d + 3);
    // Map input lands on this zone (the image is cropped, but its hit area would not be).
    this.surface = scene.add
      .zone(0, 0, 1, 1)
      .setOrigin(0, 0)
      .setDepth(d + 3)
      .setInteractive({ useHandCursor: true })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, this.onPointerDown)
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
        this.cursor.clear();
        this.tooltip.setVisible(false);
      });
    this.markers = scene.add.graphics().setDepth(d + 4);
    this.cursor = scene.add.graphics().setDepth(d + 5);
    this.tooltip = scene.add
      .text(
        0,
        0,
        '',
        uiTextStyle({
          fontSize: '14px',
          color: COLORS.white,
          backgroundColor: '#1b1d26ee',
          padding: { x: 8, y: 4 },
        }),
      )
      .setOrigin(0, 1)
      .setDepth(d + 8);
    const input = scene.input;
    input.on(Phaser.Input.Events.POINTER_MOVE, this.onPointerMove);
    input.on(Phaser.Input.Events.POINTER_UP, this.onPointerUp);
    input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onPointerUp);
    input.on(Phaser.Input.Events.POINTER_WHEEL, this.onWheel);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      input.off(Phaser.Input.Events.POINTER_MOVE, this.onPointerMove);
      input.off(Phaser.Input.Events.POINTER_UP, this.onPointerUp);
      input.off(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onPointerUp);
      input.off(Phaser.Input.Events.POINTER_WHEEL, this.onWheel);
    });
    this.setVisible(false);
  }

  get isOpen(): boolean {
    return this.visible;
  }

  setTexture(info: MinimapInfo, areaName: string): void {
    this.info = info;
    this.title.setText(areaName);
    this.image?.destroy();
    this.image = this.scene.add
      .image(0, 0, info.textureKey)
      .setOrigin(0, 0)
      .setDepth(UI_DEPTH.MAP_OVERLAY + 2);
    this.zoom = 1;
    this.center = { x: info.widthTiles / 2, y: info.heightTiles / 2 };
    this.setVisible(this.visible);
    this.layout(this.scene.scale.width, this.scene.scale.height);
  }

  /** Category icons for the area's places (names on hover) and the legend. */
  setPlaces(places: readonly MapPlace[]): void {
    for (const p of this.places) p.icon.destroy();
    for (const l of this.legend) {
      l.icon.destroy();
      l.label.destroy();
    }
    const d = UI_DEPTH.MAP_OVERLAY;
    this.places = places.map((place) => ({
      place,
      icon: this.scene.add
        .image(0, 0, AssetKeys.ICONS, iconFrame(place.category))
        .setScale(ICON_SCALE)
        .setDepth(d + 4),
    }));
    const counts = new Map<PlaceCategory, number>();
    for (const p of places) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    this.legend = PLACE_CATEGORIES.filter((c) => counts.has(c)).map((category) => ({
      icon: this.scene.add
        .image(0, 0, AssetKeys.ICONS, iconFrame(category))
        .setOrigin(0, 0.5)
        .setDepth(d + 3),
      label: this.scene.add
        .text(
          0,
          0,
          `${PLACE_LABELS[category]}  ${counts.get(category) ?? 0}`,
          uiTextStyle({ fontSize: '14px' }),
        )
        .setOrigin(0, 0.5)
        .setDepth(d + 3),
    }));
    this.setVisible(this.visible);
    this.layout(this.scene.scale.width, this.scene.scale.height);
  }

  /** Everyone in the area: dots with names on the map, and the list beside it. */
  setPlayers(players: readonly PlayerMarker[]): void {
    const listChanged =
      players.length !== this.players.length ||
      players.some((p, i) => {
        const before = this.players[i];
        return before === undefined || p.id !== before.id || p.name !== before.name;
      });
    this.players = players;
    if (this.follow !== null && !players.some((p) => p.id === this.follow)) this.follow = null;
    if (listChanged) this.rebuildPlayerRows();
    if (!this.visible) return;
    if (listChanged) this.layout(this.scene.scale.width, this.scene.scale.height);
    else this.refresh();
  }

  /** Opens the map (if needed) centred on a player, and keeps following them. */
  track(id: string): void {
    const p = this.players.find((q) => q.id === id);
    if (!p) return;
    this.follow = id;
    this.zoom = Math.max(this.zoom, Math.min(FOLLOW_ZOOM, this.maxZoom()));
    this.center = { x: p.x / TILE_SIZE, y: p.y / TILE_SIZE };
    if (this.visible) this.refresh();
  }

  /** Zoom keys while the map is open: in, out, or back to the whole map. */
  zoomStep(step: -1 | 0 | 1): void {
    if (step === 0) {
      this.follow = null;
      this.zoom = 1;
      this.refresh();
      return;
    }
    this.zoomBy(step > 0 ? BUTTON_STEP : 1 / BUTTON_STEP);
  }

  updateView(view: ViewInfo): void {
    this.view = view;
    if (this.visible) this.refresh();
  }

  open(): void {
    if (!this.image) return;
    this.setVisible(true);
    this.layout(this.scene.scale.width, this.scene.scale.height);
  }

  close(): void {
    this.pointers.clear();
    this.drag = null;
    this.pinch = null;
    this.setVisible(false);
  }

  layout(width: number, height: number): void {
    const x = OUTER_MARGIN;
    const y = OUTER_MARGIN;
    const w = width - OUTER_MARGIN * 2;
    const h = height - OUTER_MARGIN * 2;
    this.backdrop.setSize(width, height);
    this.frame.setPosition(x, y).setSize(w, h);
    this.header.setPosition(x, y).setSize(w, HEADER);
    this.title.setPosition(x + PAD, y + HEADER / 2 - 2);
    this.closeButton.setPosition(
      x + w - PAD / 2 - this.closeButton.size,
      y + (HEADER - this.closeButton.size) / 2 - 2,
    );
    this.hint
      .setText(
        w > 760
          ? 'Drag to move  ·  wheel or pinch to zoom  ·  click a player to follow them  ·  click anywhere else to teleport  ·  T / Esc to close'
          : 'Drag · pinch to zoom · tap a player to follow · tap to teleport',
      )
      .setPosition(Math.round(x + w / 2), y + h - FOOTER / 2 - 4);

    this.showLegend = w > 720;
    const mapX = x + PAD;
    const mapY = y + HEADER + PAD;
    const mapW = w - PAD * 2 - (this.showLegend ? LEGEND_WIDTH + PAD : 0);
    const mapH = h - HEADER - FOOTER - PAD * 2;
    this.rect = { x: mapX, y: mapY, w: Math.max(mapW, 1), h: Math.max(mapH, 1) };
    this.surface.setPosition(mapX, mapY).setSize(this.rect.w, this.rect.h);

    // Zoom buttons and "Find me" in the map's top-right corner.
    const bx = mapX + this.rect.w - 8;
    this.zoomInButton.setPosition(bx - this.zoomInButton.size, mapY + 8);
    this.zoomOutButton.setPosition(
      bx - this.zoomOutButton.size,
      mapY + 14 + this.zoomInButton.size,
    );
    this.meButton.setPosition(bx - this.zoomInButton.size - 8 - this.meButton.width, mapY + 8);

    // Legend column: players first, then places.
    const lx = x + w - PAD - LEGEND_WIDTH;
    let ly = mapY;
    const legendVisible = this.visible && this.showLegend;
    this.playersTitle
      .setText(`Players  ${String(this.players.length)}`)
      .setPosition(lx, ly)
      .setVisible(legendVisible);
    ly += 28;
    for (const row of this.playerRows) {
      row.setPosition(lx, ly).setVisible(legendVisible);
      ly += 24;
    }
    const more = this.players.length - this.playerRows.length;
    this.playersMore
      .setText(more > 0 ? `+ ${String(more)} more` : '')
      .setPosition(lx, ly)
      .setVisible(legendVisible && more > 0);
    if (more > 0) ly += 24;
    ly += 12;
    this.legendTitle.setPosition(lx, ly).setVisible(legendVisible);
    ly += 30;
    const legendBottom = y + h - FOOTER;
    for (const { icon, label } of this.legend) {
      const fits = ly + 24 <= legendBottom;
      icon.setPosition(lx, ly + 12).setVisible(legendVisible && fits);
      label.setPosition(lx + 32, ly + 12).setVisible(legendVisible && fits);
      ly += 30;
    }
    this.refresh();
  }

  /** Re-positions the map image, icons, players and the view box for the current pan/zoom. */
  private refresh(): void {
    const img = this.image;
    const info = this.info;
    if (!img || !info) return;
    const followed = this.follow ? this.players.find((p) => p.id === this.follow) : undefined;
    if (followed) this.center = { x: followed.x / TILE_SIZE, y: followed.y / TILE_SIZE };
    this.clampView();
    const s = this.scale();
    const r = this.rect;
    img.setScale(s);
    img.setPosition(r.x + r.w / 2 - this.center.x * s, r.y + r.h / 2 - this.center.y * s);
    // Show only the part of the map inside the map area.
    const x0 = Math.max(0, (r.x - img.x) / s);
    const y0 = Math.max(0, (r.y - img.y) / s);
    const x1 = Math.min(info.widthTiles, (r.x + r.w - img.x) / s);
    const y1 = Math.min(info.heightTiles, (r.y + r.h - img.y) / s);
    img.setCrop(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));

    for (const { place, icon } of this.places) {
      const p = this.toScreen(place.x, place.y);
      icon.setPosition(p.x, p.y).setVisible(this.visible && this.inside(p.x, p.y));
    }
    this.drawMarkers();

    this.followText.setVisible(this.visible && followed !== undefined);
    if (followed) {
      this.followText
        .setText(followed.self ? 'Following you' : `Following ${followed.name}`)
        .setPosition(r.x + 8, r.y + r.h - 8);
    }
    const canZoomIn = this.zoom < this.maxZoom() - 1e-6;
    this.zoomInButton.bg.setAlpha(canZoomIn ? 1 : 0.5);
    this.zoomOutButton.bg.setAlpha(this.zoom > 1 + 1e-6 ? 1 : 0.5);
  }

  private drawMarkers(): void {
    const g = this.markers;
    g.clear();
    if (!this.visible) return;
    const r = this.rect;
    const view = this.view;
    if (view) {
      const tl = this.toScreen(view.view.x, view.view.y);
      const br = this.toScreen(view.view.x + view.view.width, view.view.y + view.view.height);
      const left = Math.max(r.x, tl.x);
      const top = Math.max(r.y, tl.y);
      const right = Math.min(r.x + r.w, br.x);
      const bottom = Math.min(r.y + r.h, br.y);
      if (right > left && bottom > top) {
        g.lineStyle(2, 0xffffff, 0.95).strokeRect(left, top, right - left, bottom - top);
      }
    }
    const seen = new Set<string>();
    // Others first, so your own dot is drawn on top.
    const ordered = [...this.players].sort((a, b) => Number(a.self) - Number(b.self));
    for (const p of ordered) {
      const self = p.self && view ? view.player : p;
      const s = this.toScreen(self.x, self.y);
      const tag = this.tagFor(p);
      seen.add(p.id);
      if (!this.inside(s.x, s.y)) {
        tag.setVisible(false);
        continue;
      }
      const radius = p.self ? 6 : 5;
      if (p.id === this.follow) g.lineStyle(3, FOLLOW_COLOR, 1).strokeCircle(s.x, s.y, radius + 5);
      g.fillStyle(0xffffff, 1).fillCircle(s.x, s.y, radius + 1.5);
      g.fillStyle(p.self ? SELF_COLOR : OTHER_COLOR, 1).fillCircle(s.x, s.y, radius);
      tag.setPosition(Math.round(s.x), Math.round(s.y - radius - 4)).setVisible(true);
    }
    for (const [id, tag] of this.playerTags) {
      if (seen.has(id)) continue;
      tag.destroy();
      this.playerTags.delete(id);
    }
  }

  private tagFor(p: PlayerMarker): Phaser.GameObjects.Text {
    let tag = this.playerTags.get(p.id);
    if (!tag) {
      tag = this.scene.add
        .text(
          0,
          0,
          '',
          labelStyle({
            fontSize: '12px',
            color: COLORS.white,
            backgroundColor: '#1b2a44dd',
            padding: { x: 5, y: 2 },
          }),
        )
        .setOrigin(0.5, 1)
        .setDepth(UI_DEPTH.MAP_OVERLAY + 6);
      this.playerTags.set(p.id, tag);
    }
    const text = p.self ? `${p.name} (you)` : p.name;
    if (tag.text !== text) tag.setText(text);
    tag.setBackgroundColor(p.self ? '#c0392bdd' : '#1b2a44dd');
    return tag;
  }

  private rebuildPlayerRows(): void {
    for (const row of this.playerRows) row.destroy();
    const d = UI_DEPTH.MAP_OVERLAY;
    this.playerRows = this.players.slice(0, MAX_LISTED).map((p) =>
      this.scene.add
        .text(0, 0, `● ${p.self ? `${p.name} (you)` : p.name}`, labelStyle({ fontSize: '14px' }))
        .setColor(p.self ? '#c0392b' : '#2e86de')
        .setDepth(d + 3)
        .setInteractive({ useHandCursor: true })
        .on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
          this.track(p.id);
        }),
    );
  }

  private readonly onPointerDown = (pointer: Phaser.Input.Pointer): void => {
    if (!this.visible) return;
    this.pointers.set(pointer.id, { x: pointer.x, y: pointer.y });
    if (this.pointers.size >= 2) {
      this.drag = null;
      this.pinch = { distance: this.pointerDistance(), zoom: this.zoom };
      return;
    }
    this.drag = { x: pointer.x, y: pointer.y, cx: this.center.x, cy: this.center.y, moved: false };
  };

  private readonly onPointerMove = (pointer: Phaser.Input.Pointer): void => {
    if (!this.visible) return;
    if (this.pointers.has(pointer.id)) {
      this.pointers.set(pointer.id, { x: pointer.x, y: pointer.y });
    }
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      if (!a || !b) return;
      const distance = this.pointerDistance();
      if (this.pinch.distance > 0) {
        this.zoomAt(
          (a.x + b.x) / 2,
          (a.y + b.y) / 2,
          (this.pinch.zoom * distance) / this.pinch.distance / this.zoom,
        );
      }
      return;
    }
    const drag = this.drag;
    if (drag && pointer.isDown && this.pointers.has(pointer.id)) {
      const dx = pointer.x - drag.x;
      const dy = pointer.y - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      drag.moved = true;
      this.follow = null;
      this.cursor.clear();
      this.tooltip.setVisible(false);
      const s = this.scale();
      this.center = { x: drag.cx - dx / s, y: drag.cy - dy / s };
      this.refresh();
      return;
    }
    if (this.inside(pointer.x, pointer.y) && this.pointers.size === 0) {
      this.drawCursor(pointer.x, pointer.y);
    }
  };

  private readonly onPointerUp = (pointer: Phaser.Input.Pointer): void => {
    if (!this.pointers.delete(pointer.id)) return;
    if (this.pinch) {
      // Lifting one finger of a pinch neither drags nor teleports.
      if (this.pointers.size < 2) this.pinch = null;
      this.drag = null;
      return;
    }
    const drag = this.drag;
    this.drag = null;
    if (!drag || drag.moved || !this.visible || !this.inside(pointer.x, pointer.y)) return;
    const picked = this.playerAt(pointer.x, pointer.y);
    if (picked) {
      this.track(picked.id);
      return;
    }
    const world = this.toWorld(pointer.x, pointer.y);
    if (!this.info) return;
    if (world.x < 0 || world.y < 0) return;
    if (world.x > this.info.widthTiles * TILE_SIZE || world.y > this.info.heightTiles * TILE_SIZE)
      return;
    this.onTeleport(world.x, world.y);
  };

  private readonly onWheel = (
    pointer: Phaser.Input.Pointer,
    _over: unknown,
    _dx: number,
    dy: number,
  ): void => {
    if (!this.visible || dy === 0 || !this.inside(pointer.x, pointer.y)) return;
    this.zoomAt(pointer.x, pointer.y, dy > 0 ? 1 / WHEEL_STEP : WHEEL_STEP);
  };

  private pointerDistance(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  /** Zooms keeping the map point under (sx, sy) in place (unless following someone). */
  private zoomAt(sx: number, sy: number, factor: number): void {
    const before = this.toWorld(sx, sy);
    this.zoom = Phaser.Math.Clamp(this.zoom * factor, 1, this.maxZoom());
    if (this.follow === null) {
      const s = this.scale();
      const r = this.rect;
      this.center = {
        x: before.x / TILE_SIZE - (sx - (r.x + r.w / 2)) / s,
        y: before.y / TILE_SIZE - (sy - (r.y + r.h / 2)) / s,
      };
    }
    this.refresh();
  }

  private zoomBy(factor: number): void {
    const r = this.rect;
    this.zoomAt(r.x + r.w / 2, r.y + r.h / 2, factor);
  }

  private fitScale(): number {
    const info = this.info;
    if (!info) return 1;
    return Math.max(0.1, Math.min(this.rect.w / info.widthTiles, this.rect.h / info.heightTiles));
  }

  private scale(): number {
    return this.fitScale() * this.zoom;
  }

  private maxZoom(): number {
    return Math.max(1, MAX_TILE_PX / this.fitScale());
  }

  /** Keeps the map in view: centred when it is smaller than the area, else edge to edge. */
  private clampView(): void {
    const info = this.info;
    if (!info) return;
    this.zoom = Phaser.Math.Clamp(this.zoom, 1, this.maxZoom());
    const s = this.scale();
    const clampAxis = (c: number, size: number, view: number): number => {
      const half = view / 2 / s;
      return size * s <= view ? size / 2 : Phaser.Math.Clamp(c, half, size - half);
    };
    this.center = {
      x: clampAxis(this.center.x, info.widthTiles, this.rect.w),
      y: clampAxis(this.center.y, info.heightTiles, this.rect.h),
    };
  }

  private inside(x: number, y: number): boolean {
    const r = this.rect;
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  private toScreen(worldX: number, worldY: number): { x: number; y: number } {
    const img = this.image;
    if (!img) return { x: 0, y: 0 };
    return {
      x: img.x + (worldX / TILE_SIZE) * img.scaleX,
      y: img.y + (worldY / TILE_SIZE) * img.scaleY,
    };
  }

  private toWorld(sx: number, sy: number): { x: number; y: number } {
    const img = this.image;
    if (!img) return { x: 0, y: 0 };
    return {
      x: ((sx - img.x) / img.scaleX) * TILE_SIZE,
      y: ((sy - img.y) / img.scaleY) * TILE_SIZE,
    };
  }

  private playerAt(x: number, y: number): PlayerMarker | undefined {
    let best: PlayerMarker | undefined;
    let bestD = PICK_RADIUS;
    for (const p of this.players) {
      const s = this.toScreen(p.x, p.y);
      const d = Math.hypot(s.x - x, s.y - y);
      if (d <= bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  private updateTooltip(x: number, y: number): void {
    const player = this.playerAt(x, y);
    let text: string | null = null;
    if (player) {
      text = player.self ? `${player.name} (you)` : `${player.name}  ·  click to follow`;
    } else {
      let nearest: MapPlace | undefined;
      let best = TOOLTIP_RADIUS;
      for (const { place } of this.places) {
        const p = this.toScreen(place.x, place.y);
        const d = Math.hypot(p.x - x, p.y - y);
        if (d <= best) {
          best = d;
          nearest = place;
        }
      }
      if (nearest) {
        const label = PLACE_LABELS[nearest.category];
        text = nearest.name ? `${nearest.name}  ·  ${label}` : label;
      }
    }
    if (text === null) {
      this.tooltip.setVisible(false);
      return;
    }
    this.tooltip.setText(text);
    // Keep the tooltip on screen: flip to the left of the cursor near the right edge.
    const fitsRight = x + 14 + this.tooltip.width <= this.scene.scale.width - 8;
    this.tooltip
      .setOrigin(fitsRight ? 0 : 1, 1)
      .setPosition(Math.round(fitsRight ? x + 14 : x - 14), Math.round(Math.max(y - 10, 30)))
      .setVisible(true);
  }

  private drawCursor(x: number, y: number): void {
    this.updateTooltip(x, y);
    this.cursor
      .clear()
      .lineStyle(2, 0xf5c33b, 1)
      .strokeCircle(x, y, 8)
      .lineBetween(x - 14, y, x - 4, y)
      .lineBetween(x + 4, y, x + 14, y)
      .lineBetween(x, y - 14, x, y - 4)
      .lineBetween(x, y + 4, x, y + 14);
  }

  private setVisible(visible: boolean): void {
    this.visible = visible;
    for (const obj of [
      this.backdrop,
      this.frame,
      this.header,
      this.title,
      this.hint,
      this.markers,
      this.cursor,
      this.surface,
    ]) {
      obj.setVisible(visible);
    }
    this.closeButton.setVisible(visible);
    if (this.surface.input) this.surface.input.enabled = visible;
    this.zoomInButton.setVisible(visible);
    this.zoomOutButton.setVisible(visible);
    this.meButton.setVisible(visible);
    this.image?.setVisible(visible);
    for (const { icon } of this.places) icon.setVisible(visible);
    if (!visible) {
      for (const obj of [
        this.legendTitle,
        this.playersTitle,
        this.playersMore,
        this.followText,
        this.tooltip,
        ...this.playerRows,
        ...this.playerTags.values(),
      ]) {
        obj.setVisible(false);
      }
      for (const { icon, label } of this.legend) {
        icon.setVisible(false);
        label.setVisible(false);
      }
      this.markers.clear();
      this.cursor.clear();
    }
  }
}
