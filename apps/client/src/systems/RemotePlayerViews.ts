import type Phaser from 'phaser';
import { AssetKeys, CHARACTER, playerTexture } from '../config/assets';
import { entityDepth } from '../config/constants';
import {
  idleFrame,
  registerCharacterAnimations,
  walkAnimKey,
} from '../entities/characterAnimations';
import type { OtherPlayer } from '../net/WorldSession';
import { COLORS, labelStyle } from '../ui/theme';

/** Name tags float this far above the feet (px). */
export const NAME_OFFSET = 36;
/** Name tag colours: plain, and with voice chat on. */
const TAG_BG = '#1b2a44cc';
const TAG_BG_VOICE = '#1f7a45e6';

interface View {
  readonly sprite: Phaser.GameObjects.Sprite;
  readonly label: Phaser.GameObjects.Text;
  readonly texture: string;
  anim: string | null;
  voice: boolean;
}

/**
 * Other players in the area: a character with their name above it. Names are drawn on the
 * canvas as plain text (never HTML), so whatever someone types can't inject markup.
 */
export class RemotePlayerViews {
  private readonly views = new Map<string, View>();
  private zoom = 1;

  constructor(private readonly scene: Phaser.Scene) {
    registerCharacterAnimations(scene.anims, AssetKeys.PLAYER);
    registerCharacterAnimations(scene.anims, AssetKeys.PLAYER_FEMALE);
  }

  setZoom(zoom: number): void {
    this.zoom = zoom;
  }

  /** Creates, moves and removes sprites to match the players in the area. */
  update(players: Iterable<OtherPlayer>): void {
    const seen = new Set<string>();
    for (const p of players) {
      seen.add(p.id);
      const view = this.views.get(p.id) ?? this.create(p);
      const { x, y } = p.position;
      const depth = entityDepth(y);
      view.sprite.setPosition(x, y).setDepth(depth);
      view.label
        .setScale(1 / this.zoom)
        .setPosition(x, y - NAME_OFFSET)
        .setDepth(depth + 0.6);
      const anim = p.moving ? walkAnimKey(view.texture, p.facing) : null;
      if (anim !== view.anim) {
        view.anim = anim;
        if (anim) view.sprite.anims.play(anim, true);
        else view.sprite.anims.stop();
      }
      if (!anim) view.sprite.setFrame(idleFrame(p.facing));
      if (p.voice !== view.voice) {
        view.voice = p.voice;
        view.label
          .setText(p.voice ? `🎙 ${p.name}` : p.name)
          .setBackgroundColor(p.voice ? TAG_BG_VOICE : TAG_BG);
      }
    }
    for (const [id, view] of this.views) {
      if (seen.has(id)) continue;
      view.sprite.destroy();
      view.label.destroy();
      this.views.delete(id);
    }
  }

  private create(p: OtherPlayer): View {
    const texture = playerTexture(p.gender);
    const sprite = this.scene.add
      .sprite(p.position.x, p.position.y, texture, idleFrame(p.facing))
      .setOrigin(0.5, CHARACTER.ORIGIN_Y)
      // A slight tint tells other players apart from you at a glance.
      .setTint(0xdfe9ff);
    const label = this.scene.add
      .text(
        0,
        0,
        p.name,
        labelStyle({
          fontSize: '12px',
          color: COLORS.white,
          backgroundColor: TAG_BG,
          padding: { x: 5, y: 2 },
        }),
      )
      .setOrigin(0.5, 1);
    const view: View = { sprite, label, texture, anim: null, voice: false };
    this.views.set(p.id, view);
    return view;
  }
}
