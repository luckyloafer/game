import Phaser from 'phaser';
import type { PlayerMarker } from '../core/services';
import { COLORS, headingStyle, labelStyle, UI_DEPTH, UiKeys, uiTextStyle } from './theme';
import { panel, RoundButton } from './widgets';

const WIDTH = 330;
const PAD = 12;
const TITLE_H = 34;
const ROW_H = 28;
/** World px per metre (a 32 px tile is 2 m). */
const PX_PER_M = 16;

/** Things you can do to another player from the list. */
export type PlayerAction = 'kudos' | 'gift' | 'block' | 'report';
const ACTIONS: readonly { action: PlayerAction; icon: string }[] = [
  { action: 'kudos', icon: '👍' },
  { action: 'gift', icon: '🎁' },
  { action: 'block', icon: '⛔' },
  { action: 'report', icon: '⚠️' },
];
const ACTION_W = 24;

interface Row {
  readonly bg: Phaser.GameObjects.Rectangle;
  readonly dot: Phaser.GameObjects.Arc;
  readonly name: Phaser.GameObjects.Text;
  readonly info: Phaser.GameObjects.Text;
  readonly actions: Phaser.GameObjects.Text[];
}

/**
 * Who has joined the area (P or the Players button): you first, then everyone else with how
 * far away they are, their thumbs-ups and apple-fight score. Clicking someone shows them on the
 * map; the icons give a thumbs-up or a gift, block or report them. Names are canvas text, never
 * HTML.
 */
export class PlayerList {
  private readonly bg: Phaser.GameObjects.NineSlice;
  private readonly title: Phaser.GameObjects.Text;
  private readonly hint: Phaser.GameObjects.Text;
  private readonly closeButton: RoundButton;
  private rows: Row[] = [];
  private players: readonly PlayerMarker[] = [];
  private visible = false;
  private x = 0;
  private y = 0;
  private maxHeight = 400;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly onPick: (id: string) => void,
    private readonly onClose: () => void,
    private readonly onAction: (action: PlayerAction, player: PlayerMarker) => void,
  ) {
    const d = UI_DEPTH.PLAYER_LIST;
    this.bg = panel(scene, 0, 0, WIDTH, 100, UiKeys.PANEL).setDepth(d);
    // Clicks on the panel must not fall through to the world (camera drag).
    this.bg.setInteractive();
    this.title = scene.add
      .text(0, 0, 'Players', headingStyle({ fontSize: '15px' }))
      .setDepth(d + 1);
    this.hint = scene.add
      .text(
        0,
        0,
        'Click a name to find them on the map',
        uiTextStyle({ fontSize: '12px', color: COLORS.muted }),
      )
      .setDepth(d + 1);
    this.closeButton = new RoundButton(
      scene,
      '×',
      () => {
        this.onClose();
      },
      { size: 28 },
    ).setDepth(d + 1);
    this.setVisible(false);
  }

  get isOpen(): boolean {
    return this.visible;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.bg.setVisible(visible);
    this.title.setVisible(visible);
    this.hint.setVisible(visible);
    this.closeButton.setVisible(visible);
    if (visible) this.render();
    else for (const row of this.rows) this.showRow(row, false);
  }

  setPlayers(players: readonly PlayerMarker[]): void {
    this.players = players;
    if (this.visible) this.render();
  }

  /** Anchors the panel by its top-right corner. */
  layout(right: number, top: number, maxHeight: number): void {
    this.x = right - WIDTH;
    this.y = top;
    this.maxHeight = maxHeight;
    if (this.visible) this.render();
  }

  private render(): void {
    const { x, y } = this;
    const fit = Math.max(1, Math.floor((this.maxHeight - TITLE_H - PAD * 2 - 22) / ROW_H));
    const shown = this.players.slice(0, fit);
    while (this.rows.length < shown.length) this.rows.push(this.createRow());
    const me = this.players.find((p) => p.self);
    shown.forEach((p, i) => {
      const row = this.rows[i];
      if (!row) return;
      const ry = y + TITLE_H + PAD + i * ROW_H;
      row.bg.setPosition(x + 6, ry).setData('id', p.id);
      row.dot.setPosition(x + PAD + 6, ry + ROW_H / 2).setFillStyle(p.self ? 0xff4d4d : 0x2e86de);
      const score = `${p.kudos > 0 ? ` 👍${String(p.kudos)}` : ''}${p.hits > 0 ? ` 🍎${String(p.hits)}` : ''}`;
      row.name
        .setText(`${p.voice ? '🎙 ' : ''}${p.name}${p.self ? ' (you)' : ''}${score}`)
        .setPosition(x + PAD + 18, ry + ROW_H / 2);
      const metres =
        me && !p.self ? Math.round(Math.hypot(p.x - me.x, p.y - me.y) / PX_PER_M) : null;
      const actionsW = p.self ? 0 : ACTIONS.length * ACTION_W;
      row.info
        .setText(metres === null ? '' : `${String(metres)} m`)
        .setPosition(x + WIDTH - PAD - actionsW, ry + ROW_H / 2);
      row.actions.forEach((a, k) => {
        a.setPosition(
          x + WIDTH - PAD - actionsW + k * ACTION_W + ACTION_W / 2,
          ry + ROW_H / 2,
        ).setData('player', p);
      });
      // Long names are shortened so they never run into the distance.
      const room = WIDTH - PAD * 2 - 18 - row.info.width - actionsW - 8;
      let n = row.name.text.length;
      while (row.name.width > room && n > 4) {
        n--;
        row.name.setText(`${row.name.text.slice(0, n).trimEnd()}…`);
      }
      this.showRow(row, true, !p.self);
    });
    for (const row of this.rows.slice(shown.length)) this.showRow(row, false);
    const more = this.players.length - shown.length;
    const count = this.players.length;
    this.title.setText(`Players  ${String(count)} here`).setPosition(x + PAD, y + 10);
    this.closeButton.setPosition(x + WIDTH - PAD - 24, y + 6);
    const listBottom = y + TITLE_H + PAD + shown.length * ROW_H;
    this.hint
      .setText(
        count <= 1
          ? 'Nobody else is here yet'
          : more > 0
            ? `+ ${String(more)} more · open the map (T) to see all`
            : '👍 thumbs-up · 🎁 gift · ⛔ block · ⚠️ report',
      )
      .setPosition(x + PAD, listBottom + 2);
    this.bg.setPosition(x, y).setSize(WIDTH, listBottom + 24 + PAD - y);
  }

  private createRow(): Row {
    const d = UI_DEPTH.PLAYER_LIST + 1;
    const bg = this.scene.add
      .rectangle(0, 0, WIDTH - 12, ROW_H - 2, 0x2e86de, 0)
      .setOrigin(0, 0)
      .setDepth(d)
      .setInteractive({ useHandCursor: true });
    bg.on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => bg.setFillStyle(0x2e86de, 0.12))
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_OUT, () => bg.setFillStyle(0x2e86de, 0))
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
        const id: unknown = bg.getData('id');
        if (typeof id === 'string') this.onPick(id);
      });
    const dot = this.scene.add
      .circle(0, 0, 5, 0x2e86de)
      .setStrokeStyle(2, 0xffffff)
      .setDepth(d + 1);
    const name = this.scene.add
      .text(0, 0, '', labelStyle({ fontSize: '14px' }))
      .setOrigin(0, 0.5)
      .setDepth(d + 1);
    const info = this.scene.add
      .text(0, 0, '', uiTextStyle({ fontSize: '13px', color: COLORS.muted }))
      .setOrigin(1, 0.5)
      .setDepth(d + 1);
    const actions = ACTIONS.map(({ action, icon }) => {
      const text = this.scene.add
        .text(0, 0, icon, { fontSize: '15px' })
        .setOrigin(0.5, 0.5)
        .setDepth(d + 2)
        .setInteractive({ useHandCursor: true });
      text.on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
        const player: unknown = text.getData('player');
        if (player && typeof player === 'object') this.onAction(action, player as PlayerMarker);
      });
      return text;
    });
    return { bg, dot, name, info, actions };
  }

  private showRow(row: Row, visible: boolean, actions = visible): void {
    for (const a of row.actions) {
      a.setVisible(actions);
      if (a.input) a.input.enabled = actions;
    }
    row.bg.setVisible(visible);
    if (row.bg.input) row.bg.input.enabled = visible;
    row.dot.setVisible(visible);
    row.name.setVisible(visible);
    row.info.setVisible(visible);
  }
}
