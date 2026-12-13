import type Phaser from 'phaser';
import type { Interactable } from '@lifesim/shared';
import { AssetKeys, ITEM_FRAME, PropFrame } from '../config/assets';
import { Depth, entityDepth } from '../config/constants';

/** Renders doors and items and keeps their visuals in sync with the world's state. */
export class InteractableViews {
  private readonly sprites = new Map<number, Phaser.GameObjects.Sprite>();
  private readonly highlight: Phaser.GameObjects.Graphics;

  constructor(
    private readonly scene: Phaser.Scene,
    objects: Iterable<Interactable>,
    private readonly isDoorOpen: (doorId: number) => boolean,
  ) {
    for (const it of objects) this.create(it);
    this.highlight = scene.add.graphics().setDepth(Depth.HIGHLIGHT);
  }

  private create(it: Interactable): void {
    const { x, y } = it.position;
    if (it.kind === 'door') {
      const sprite = this.scene.add
        .sprite(x, y, AssetKeys.PROPS, this.doorFrame(it.id))
        .setDepth(Depth.DOORS);
      this.sprites.set(it.id, sprite);
    } else if (it.kind === 'item') {
      const sprite = this.scene.add
        .sprite(x, y, AssetKeys.PROPS, ITEM_FRAME[it.itemId])
        .setDepth(entityDepth(y + 8));
      this.scene.tweens.add({
        targets: sprite,
        y: y - 2,
        duration: 900,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut',
      });
      this.sprites.set(it.id, sprite);
    }
    // Signs are static tiles in the map; no sprite needed.
  }

  private doorFrame(doorId: number): number {
    return this.isDoorOpen(doorId) ? PropFrame.DOOR_OPEN : PropFrame.DOOR_CLOSED;
  }

  refreshDoor(doorId: number): void {
    this.sprites.get(doorId)?.setFrame(this.doorFrame(doorId));
  }

  /** Plays a pickup effect and removes the item sprite. */
  removeItem(itemId: number): void {
    const sprite = this.sprites.get(itemId);
    if (!sprite) return;
    this.sprites.delete(itemId);
    this.scene.tweens.killTweensOf(sprite);
    this.scene.tweens.add({
      targets: sprite,
      y: sprite.y - 12,
      alpha: 0,
      duration: 250,
      ease: 'Quad.easeOut',
      onComplete: () => {
        sprite.destroy();
      },
    });
  }

  setHighlight(target: Interactable | undefined): void {
    this.highlight.clear();
    if (!target) return;
    const size = 30;
    this.highlight
      .lineStyle(1, 0xffffff, 0.85)
      .strokeRoundedRect(target.position.x - size / 2, target.position.y - size / 2, size, size, 4);
  }
}
