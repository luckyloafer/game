import Phaser from 'phaser';
import { TILE_SIZE } from '@lifesim/shared';
import type { GameEventMap, PlayerMarker } from '../core/services';
import { UI_DEPTH } from './theme';

export type MinimapInfo = GameEventMap['minimap-ready'];
export type ViewInfo = GameEventMap['view-changed'];

const PLAYER_COLOR = 0xff4d4d;
const OTHER_COLOR = 0x2e86de;
const VIEW_COLOR = 0xffffff;

/** Draws the camera view rectangle, other players and your own dot over a map image. */
export function drawViewMarkers(
  g: Phaser.GameObjects.Graphics,
  image: Phaser.GameObjects.Image,
  view: ViewInfo,
  dotRadius: number,
  players: readonly PlayerMarker[] = [],
): void {
  const toScreen = (wx: number, wy: number) => ({
    x: image.x + (wx / TILE_SIZE) * image.scaleX,
    y: image.y + (wy / TILE_SIZE) * image.scaleY,
  });
  const imgRight = image.x + image.displayWidth;
  const imgBottom = image.y + image.displayHeight;
  const tl = toScreen(view.view.x, view.view.y);
  const br = toScreen(view.view.x + view.view.width, view.view.y + view.view.height);
  const left = Math.max(image.x, tl.x);
  const top = Math.max(image.y, tl.y);
  const right = Math.min(imgRight, br.x);
  const bottom = Math.min(imgBottom, br.y);
  const p = toScreen(view.player.x, view.player.y);

  g.clear();
  if (right > left && bottom > top) {
    g.lineStyle(2, VIEW_COLOR, 0.95).strokeRect(left, top, right - left, bottom - top);
  }
  for (const other of players) {
    if (other.self) continue;
    const o = toScreen(other.x, other.y);
    if (o.x < image.x || o.y < image.y || o.x > imgRight || o.y > imgBottom) continue;
    g.fillStyle(0xffffff, 1).fillCircle(o.x, o.y, dotRadius);
    g.fillStyle(OTHER_COLOR, 1).fillCircle(o.x, o.y, dotRadius - 1);
  }
  g.fillStyle(0xffffff, 1).fillCircle(p.x, p.y, dotRadius + 1.5);
  g.fillStyle(PLAYER_COLOR, 1).fillCircle(p.x, p.y, dotRadius);
}

/** Overview of the current area, laid out by the HUD. Click it to teleport. */
export class Minimap {
  private image: Phaser.GameObjects.Image | undefined;
  private readonly markers: Phaser.GameObjects.Graphics;
  private info: MinimapInfo | undefined;
  private view: ViewInfo | undefined;
  private players: readonly PlayerMarker[] = [];

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly onTeleport: (worldX: number, worldY: number) => void,
  ) {
    this.markers = scene.add.graphics().setDepth(UI_DEPTH.MINIMAP + 2);
  }

  get ready(): boolean {
    return this.image !== undefined;
  }

  setTexture(info: MinimapInfo): void {
    this.info = info;
    this.image?.destroy();
    this.image = this.scene.add
      .image(0, 0, info.textureKey)
      .setOrigin(0, 0)
      .setDepth(UI_DEPTH.MINIMAP + 1)
      .setInteractive({ useHandCursor: true })
      .on(
        Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN,
        (_pointer: Phaser.Input.Pointer, localX: number, localY: number) => {
          // Local coordinates are in texture pixels, i.e. tiles.
          this.onTeleport(localX * TILE_SIZE, localY * TILE_SIZE);
        },
      );
  }

  updateView(view: ViewInfo): void {
    this.view = view;
    if (this.image) drawViewMarkers(this.markers, this.image, view, 3, this.players);
  }

  /** Other players appear as blue dots. */
  setPlayers(players: readonly PlayerMarker[]): void {
    this.players = players;
    if (this.view) this.updateView(this.view);
  }

  /** Fits the map inside the box, top-centred; returns the size actually used. */
  layout(
    x: number,
    y: number,
    maxWidth: number,
    maxHeight: number,
  ): { width: number; height: number } {
    if (!this.image || !this.info) return { width: maxWidth, height: 0 };
    const scale = Math.min(maxWidth / this.info.widthTiles, maxHeight / this.info.heightTiles);
    this.image.setScale(scale);
    this.image.setPosition(Math.round(x + (maxWidth - this.image.displayWidth) / 2), Math.round(y));
    if (this.view) this.updateView(this.view);
    return { width: this.image.displayWidth, height: this.image.displayHeight };
  }
}
