import Phaser from 'phaser';
import { PLACE_CATEGORIES, PLACE_LABELS, TILE_SIZE, type PlaceCategory } from '@lifesim/shared';
import { AssetKeys, iconFrame } from '../config/assets';
import { drawViewMarkers, type MinimapInfo, type ViewInfo } from './Minimap';
import { COLORS, headingStyle, labelStyle, UI_DEPTH, UiKeys, uiTextStyle } from './theme';
import { panel, RoundButton } from './widgets';

const OUTER_MARGIN = 24;
const PAD = 16;
const HEADER = 48;
const FOOTER = 34;
const LEGEND_WIDTH = 190;
const ICON_SCALE = 0.75;
/** Hover distance (screen px) for showing a place's name. */
const TOOLTIP_RADIUS = 14;

export interface MapPlace {
  readonly x: number;
  readonly y: number;
  readonly category: PlaceCategory;
  readonly name: string | null;
}

/** Full-screen map: click anywhere to teleport there. Toggled with T. */
export class WorldMapOverlay {
  private readonly backdrop: Phaser.GameObjects.Rectangle;
  private readonly frame: Phaser.GameObjects.NineSlice;
  private readonly header: Phaser.GameObjects.NineSlice;
  private readonly title: Phaser.GameObjects.Text;
  private readonly closeButton: RoundButton;
  private readonly hint: Phaser.GameObjects.Text;
  private readonly legendTitle: Phaser.GameObjects.Text;
  private readonly markers: Phaser.GameObjects.Graphics;
  private readonly cursor: Phaser.GameObjects.Graphics;
  private readonly tooltip: Phaser.GameObjects.Text;
  private legend: { icon: Phaser.GameObjects.Image; label: Phaser.GameObjects.Text }[] = [];
  private image: Phaser.GameObjects.Image | undefined;
  private info: MinimapInfo | undefined;
  private view: ViewInfo | undefined;
  private places: { place: MapPlace; icon: Phaser.GameObjects.Image }[] = [];
  private visible = false;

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
    this.hint = scene.add
      .text(
        0,
        0,
        'Click anywhere on the map to teleport  ·  T / Esc to close',
        uiTextStyle({ fontSize: '13px', color: COLORS.muted }),
      )
      .setOrigin(0.5, 0.5)
      .setDepth(d + 3);
    this.legendTitle = scene.add
      .text(0, 0, 'Places', headingStyle({ fontSize: '14px' }))
      .setDepth(d + 3);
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
      .setDepth(d + 6);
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
      .setDepth(UI_DEPTH.MAP_OVERLAY + 3)
      .setInteractive({ useHandCursor: true })
      // Input is top-only (Phaser default), so a click here never reaches the backdrop below.
      .on(
        Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN,
        (_pointer: Phaser.Input.Pointer, localX: number, localY: number) => {
          this.onTeleport(localX * TILE_SIZE, localY * TILE_SIZE);
        },
      )
      .on(
        Phaser.Input.Events.GAMEOBJECT_POINTER_MOVE,
        (_pointer: Phaser.Input.Pointer, localX: number, localY: number) => {
          this.drawCursor(localX, localY);
        },
      )
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => {
        this.cursor.clear();
        this.tooltip.setVisible(false);
      });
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

  updateView(view: ViewInfo): void {
    this.view = view;
    if (this.visible && this.image) drawViewMarkers(this.markers, this.image, view, 5);
  }

  open(): void {
    if (!this.image) return;
    this.setVisible(true);
    this.layout(this.scene.scale.width, this.scene.scale.height);
  }

  close(): void {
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
    this.hint.setPosition(Math.round(x + w / 2), y + h - FOOTER / 2 - 4);

    const showLegend = this.legend.length > 0 && w > 720;
    const mapX = x + PAD;
    const mapY = y + HEADER + PAD;
    const mapW = w - PAD * 2 - (showLegend ? LEGEND_WIDTH + PAD : 0);
    const mapH = h - HEADER - FOOTER - PAD * 2;

    const lx = x + w - PAD - LEGEND_WIDTH;
    let ly = mapY;
    this.legendTitle.setPosition(lx, ly).setVisible(this.visible && showLegend);
    ly += 30;
    for (const { icon, label } of this.legend) {
      icon.setPosition(lx, ly + 12).setVisible(this.visible && showLegend);
      label.setPosition(lx + 32, ly + 12).setVisible(this.visible && showLegend);
      ly += 30;
    }

    if (this.image && this.info) {
      const scale = Math.min(mapW / this.info.widthTiles, mapH / this.info.heightTiles);
      this.image.setScale(Math.max(scale, 0.1));
      this.image.setPosition(
        Math.round(mapX + (mapW - this.image.displayWidth) / 2),
        Math.round(mapY + (mapH - this.image.displayHeight) / 2),
      );
      for (const { place, icon } of this.places) {
        const p = this.toScreen(place.x, place.y);
        icon.setPosition(p.x, p.y);
      }
    }
    if (this.view) this.updateView(this.view);
  }

  private toScreen(worldX: number, worldY: number): { x: number; y: number } {
    const img = this.image;
    if (!img) return { x: 0, y: 0 };
    return {
      x: img.x + (worldX / TILE_SIZE) * img.scaleX,
      y: img.y + (worldY / TILE_SIZE) * img.scaleY,
    };
  }

  private updateTooltip(x: number, y: number): void {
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
    if (!nearest) {
      this.tooltip.setVisible(false);
      return;
    }
    const label = PLACE_LABELS[nearest.category];
    this.tooltip.setText(nearest.name ? `${nearest.name}  ·  ${label}` : label);
    // Keep the tooltip on screen: flip to the left of the cursor near the right edge.
    const fitsRight = x + 14 + this.tooltip.width <= this.scene.scale.width - 8;
    this.tooltip
      .setOrigin(fitsRight ? 0 : 1, 1)
      .setPosition(Math.round(fitsRight ? x + 14 : x - 14), Math.round(Math.max(y - 10, 30)))
      .setVisible(true);
  }

  private drawCursor(localX: number, localY: number): void {
    if (!this.image) return;
    const x = this.image.x + localX * this.image.scaleX;
    const y = this.image.y + localY * this.image.scaleY;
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
    ]) {
      obj.setVisible(visible);
    }
    this.closeButton.setVisible(visible);
    this.image?.setVisible(visible);
    for (const { icon } of this.places) icon.setVisible(visible);
    if (!visible) {
      this.legendTitle.setVisible(false);
      for (const { icon, label } of this.legend) {
        icon.setVisible(false);
        label.setVisible(false);
      }
      this.cursor.clear();
      this.tooltip.setVisible(false);
    }
  }
}
