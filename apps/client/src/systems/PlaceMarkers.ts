import type Phaser from 'phaser';
import type { Interactable, Vec2 } from '@lifesim/shared';
import { AssetKeys, ICON_SIZE, iconFrame } from '../config/assets';
import { Depth } from '../config/constants';
import { COLORS, headingStyle } from '../ui/theme';
import { isNearby } from './nearby';

/** Gap (screen px) between the top of an entrance tile and its icon. */
const ICON_GAP = 2;
/** Name labels only appear from this zoom up, so a zoomed-out map doesn't drown in text. */
const LABEL_MIN_ZOOM = 1;

interface Marker {
  readonly anchor: Vec2;
  /** The place's own tile (its entrance or stall). */
  readonly at: Vec2;
  readonly stall: boolean;
  readonly icon: Phaser.GameObjects.Image;
  readonly label: Phaser.GameObjects.Text | undefined;
}

/**
 * Category icons (and names) above place entrances and stalls. They are counter-scaled
 * against the camera zoom so they stay the same, crisp size on screen at every zoom level.
 * Stall names only show while the player is next to the stall.
 */
export class PlaceMarkers {
  private readonly markers: Marker[] = [];
  private zoom = 1;
  private player: Vec2 | null = null;

  constructor(scene: Phaser.Scene, interactables: Iterable<Interactable>) {
    for (const it of interactables) {
      const place = it.place;
      if (!place || place.category === 'house') continue; // homes are the default; no clutter
      const anchor = { x: it.position.x, y: it.position.y - 16 };
      const icon = scene.add
        .image(anchor.x, anchor.y, AssetKeys.ICONS, iconFrame(place.category))
        .setOrigin(0.5, 1)
        .setDepth(Depth.LABELS);
      const label = place.name
        ? scene.add
            .text(
              anchor.x,
              anchor.y,
              place.name,
              headingStyle({
                fontSize: '11px',
                color: COLORS.white,
                backgroundColor: '#1b1d26d9',
                padding: { x: 6, y: 3 },
              }),
            )
            .setOrigin(0.5, 1)
            .setDepth(Depth.LABELS)
        : undefined;
      this.markers.push({
        anchor,
        at: it.position,
        stall: place.category === 'stall',
        icon,
        label,
      });
    }
  }

  setZoom(zoom: number): void {
    this.zoom = zoom;
    const s = 1 / zoom;
    for (const { anchor, icon, label } of this.markers) {
      icon.setScale(s).setPosition(anchor.x, anchor.y - ICON_GAP * s);
      label?.setScale(s).setPosition(anchor.x, anchor.y - (ICON_GAP + ICON_SIZE + 2) * s);
    }
    this.syncLabels();
  }

  /** Follows the player, showing a stall's name only while they are next to it. */
  update(player: Vec2): void {
    const before = this.player;
    this.player = player;
    if (before && before.x === player.x && before.y === player.y) return;
    this.syncLabels();
  }

  private syncLabels(): void {
    const player = this.player;
    for (const { at, stall, label } of this.markers) {
      label?.setVisible(
        this.zoom >= LABEL_MIN_ZOOM && (!stall || (player !== null && isNearby(at, player))),
      );
    }
  }
}
