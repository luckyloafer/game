import type Phaser from 'phaser';
import { NPC_ACTIVITIES, NPC_LOOK_COUNT, type NpcProfile, type Vec2 } from '@lifesim/shared';
import { AssetKeys, CHARACTER } from '../config/assets';
import { Depth, entityDepth } from '../config/constants';
import {
  npcIdleFrame,
  npcWalkAnimKey,
  registerNpcAnimations,
} from '../entities/characterAnimations';
import type { NpcLive } from '../net/WorldSession';
import { COLORS, labelStyle } from '../ui/theme';

/** Activity bubbles appear within this distance of the player (px), speech a bit further. */
const BUBBLE_RANGE_PX = 320;
const SPEECH_RANGE_PX = 420;
/** Bubbles/speech float this far above the feet (px). */
const HEAD_OFFSET = 34;

interface View {
  readonly profile: NpcProfile;
  readonly sprite: Phaser.GameObjects.Sprite;
  bubble: Phaser.GameObjects.Image | undefined;
  speech: Phaser.GameObjects.Text | undefined;
  x: number;
  y: number;
  anim: string | null;
  frame: number;
}

const activityFrame = new Map(NPC_ACTIVITIES.map((a, i) => [a, i]));

/**
 * Renders the people of the map from their live state (simulated by the server online, or in
 * the browser offline). Depths are y-sorted with the player,
 * so people inside a building stay hidden under its roof until the player walks in. Bubbles and
 * speech share the person's depth for the same reason.
 */
export class NpcViews {
  private readonly views = new Map<number, View>();
  private readonly highlight: Phaser.GameObjects.Graphics;
  private zoom = 1;

  constructor(
    private readonly scene: Phaser.Scene,
    people: readonly NpcProfile[],
    private readonly live: (id: number) => NpcLive | undefined,
  ) {
    registerNpcAnimations(scene.anims, AssetKeys.NPCS, NPC_LOOK_COUNT);
    for (const profile of people) {
      const agent = live(profile.id);
      if (!agent) continue;
      const sprite = scene.add
        .sprite(
          agent.position.x,
          agent.position.y,
          AssetKeys.NPCS,
          npcIdleFrame(profile.look, agent.facing),
        )
        .setOrigin(0.5, CHARACTER.ORIGIN_Y)
        .setDepth(entityDepth(agent.position.y))
        .setVisible(agent.present);
      this.views.set(profile.id, {
        profile,
        sprite,
        bubble: undefined,
        speech: undefined,
        x: agent.position.x,
        y: agent.position.y,
        anim: null,
        frame: -1,
      });
    }
    this.highlight = scene.add.graphics().setDepth(Depth.HIGHLIGHT);
  }

  setZoom(zoom: number): void {
    this.zoom = zoom;
  }

  /** Syncs sprites with the simulation. Only people near the player get bubbles and speech. */
  update(player: Vec2): void {
    for (const [id, view] of this.views) {
      const agent = this.live(id);
      if (!agent) continue;
      if (view.sprite.visible !== agent.present) view.sprite.setVisible(agent.present);
      if (!agent.present) {
        view.bubble?.setVisible(false);
        this.syncSpeech(agent, view, false);
        continue;
      }
      this.syncSprite(agent, view);
      const d = Math.hypot(agent.position.x - player.x, agent.position.y - player.y);
      this.syncBubble(agent, view, d <= BUBBLE_RANGE_PX && !agent.isTalking);
      this.syncSpeech(agent, view, d <= SPEECH_RANGE_PX);
    }
  }

  setHighlight(agent: NpcLive | undefined): void {
    this.highlight.clear();
    if (!agent) return;
    const { x, y } = agent.position;
    this.highlight.lineStyle(1, 0xffffff, 0.85).strokeEllipse(x, y - 1, 24, 9);
  }

  private syncSprite(agent: NpcLive, view: View): void {
    const { x, y } = agent.position;
    if (x !== view.x || y !== view.y) {
      view.sprite.setPosition(x, y).setDepth(entityDepth(y));
      view.x = x;
      view.y = y;
    }
    const look = view.profile.look;
    if (agent.moving) {
      const key = npcWalkAnimKey(AssetKeys.NPCS, look, agent.facing);
      if (view.anim !== key) {
        view.sprite.anims.play(key, true);
        view.anim = key;
        view.frame = -1;
      }
    } else {
      const frame = npcIdleFrame(look, agent.facing);
      if (view.anim !== null || view.frame !== frame) {
        view.sprite.anims.stop();
        view.sprite.setFrame(frame);
        view.anim = null;
        view.frame = frame;
      }
    }
  }

  private syncBubble(agent: NpcLive, view: View, show: boolean): void {
    const frame = agent.activity !== null && show ? activityFrame.get(agent.activity) : undefined;
    if (frame === undefined) {
      view.bubble?.setVisible(false);
      return;
    }
    view.bubble ??= this.scene.add.image(0, 0, AssetKeys.EMOTES, frame).setOrigin(0.5, 1);
    view.bubble
      .setFrame(frame)
      .setVisible(true)
      .setPosition(agent.position.x + 6, agent.position.y - HEAD_OFFSET + 6)
      .setDepth(entityDepth(agent.position.y) + 0.5);
  }

  private syncSpeech(agent: NpcLive, view: View, show: boolean): void {
    if (agent.speech === null || !show) {
      if (view.speech) {
        view.speech.destroy();
        view.speech = undefined;
      }
      return;
    }
    if (!view.speech) {
      view.speech = this.scene.add
        .text(
          0,
          0,
          '',
          labelStyle({
            fontSize: '12px',
            color: COLORS.ink,
            backgroundColor: '#ffffffee',
            padding: { x: 6, y: 3 },
          }),
        )
        .setOrigin(0.5, 1);
    }
    const s = 1 / this.zoom;
    if (view.speech.text !== agent.speech) view.speech.setText(agent.speech);
    view.speech
      .setScale(s)
      .setPosition(agent.position.x, agent.position.y - HEAD_OFFSET - 2)
      .setDepth(entityDepth(agent.position.y) + 0.6);
  }
}
