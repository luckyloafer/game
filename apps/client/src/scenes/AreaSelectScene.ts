import Phaser from 'phaser';
import { PLAYER_NAME, type AreaDefinition } from '@lifesim/shared';
import { AssetKeys } from '../config/assets';
import { SceneKeys } from '../config/constants';
import type { GameServices } from '../core/services';
import { isDialogOpen, showForm } from '../ui/dom/FormDialog';
import { COLORS, headingStyle, labelStyle, UiKeys, uiTextStyle } from '../ui/theme';
import { Button, KeyCap, panel } from '../ui/widgets';

const CARD_WIDTH = 560;
const CARD_PAD = 18;
const CARD_GAP = 14;

interface Card {
  readonly area: AreaDefinition;
  readonly bg: Phaser.GameObjects.NineSlice;
  readonly highlight: Phaser.GameObjects.NineSlice;
  readonly name: Phaser.GameObjects.Text;
  readonly tagBg: Phaser.GameObjects.NineSlice;
  readonly tag: Phaser.GameObjects.Text;
  readonly description: Phaser.GameObjects.Text;
  readonly button: Button;
}

/** Start screen: choose which area to explore (mouse or keyboard). */
export class AreaSelectScene extends Phaser.Scene {
  private selected = 0;
  private cards: Card[] = [];
  private backdrop!: Phaser.GameObjects.TileSprite;
  private shade!: Phaser.GameObjects.Rectangle;
  private title!: Phaser.GameObjects.Text;
  private subtitle!: Phaser.GameObjects.Text;
  private footer!: Phaser.GameObjects.Text;
  private hints: { key: KeyCap; label: Phaser.GameObjects.Text }[] = [];
  private editorButton!: Button;
  private playingAs!: Phaser.GameObjects.Text;
  private nameButton!: Button;

  constructor(private readonly services: GameServices) {
    super({ key: SceneKeys.AREA_SELECT });
  }

  create(): void {
    const areas = this.services.areas.list();
    this.selected = Math.min(this.selected, Math.max(0, areas.length - 1));
    this.cameras.main.setBackgroundColor('#1b1d23');

    this.backdrop = this.add
      .tileSprite(0, 0, this.scale.width, this.scale.height, AssetKeys.BACKDROP)
      .setOrigin(0, 0);
    this.shade = this.add.rectangle(0, 0, 1, 1, 0x101218, 0.55).setOrigin(0, 0);

    this.title = this.add
      .text(
        0,
        0,
        'LifeSim',
        headingStyle({
          fontSize: '46px',
          color: COLORS.white,
          stroke: '#1b1d26',
          strokeThickness: 8,
        }),
      )
      .setOrigin(0.5, 0);
    this.subtitle = this.add
      .text(
        0,
        0,
        'Choose where you want to go',
        headingStyle({ fontSize: '16px', color: '#e6edf5', stroke: '#1b1d26', strokeThickness: 4 }),
      )
      .setOrigin(0.5, 0);

    this.cards = areas.map((area, i) => this.createCard(area, i));
    this.hints = (
      [
        ['↑↓', 'Choose'],
        ['Enter', 'Explore'],
      ] as const
    ).map(([key, label]) => ({
      key: new KeyCap(this, key, 26),
      label: this.add
        .text(0, 0, label, uiTextStyle({ fontSize: '14px', color: COLORS.white }))
        .setOrigin(0, 0.5),
    }));
    this.footer = this.add
      .text(
        0,
        0,
        'Art & fonts by Kenney.nl (CC0)  ·  Real-world map data © OpenStreetMap contributors',
        uiTextStyle({ fontSize: '12px', color: '#c9d1dc' }),
      )
      .setOrigin(0.5, 1);
    this.playingAs = this.add
      .text(
        0,
        0,
        '',
        labelStyle({
          fontSize: '15px',
          color: COLORS.white,
          stroke: '#1b1d26',
          strokeThickness: 4,
        }),
      )
      .setOrigin(0, 0.5);
    this.nameButton = new Button(this, {
      label: 'Change name',
      variant: 'grey',
      fontSize: 13,
      height: 34,
      onClick: () => {
        void this.changeName();
      },
    });
    this.renderName();
    this.editorButton = new Button(this, {
      label: 'Map Editor',
      variant: 'green',
      onClick: () => {
        this.scene.start(SceneKeys.MAP_LIBRARY);
      },
    });

    this.bindKeys();
    this.select(this.selected, true);
    this.layout();
    this.scale.on(Phaser.Scale.Events.RESIZE, this.layout);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.layout);
    });
  }

  override update(_time: number, delta: number): void {
    this.backdrop.tilePositionX += delta * 0.01;
    this.backdrop.tilePositionY += delta * 0.006;
  }

  private createCard(area: AreaDefinition, index: number): Card {
    const real = area.source === 'openstreetmap';
    const highlight = panel(this, 0, 0, 100, 100, UiKeys.BUTTON_YELLOW).setVisible(false);
    const bg = panel(this, 0, 0, 100, 100, UiKeys.PANEL_DEPTH)
      .setInteractive({ useHandCursor: true })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_OVER, () => {
        this.select(index);
      })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_UP, () => {
        this.select(index);
        this.enter();
      });
    const name = this.add.text(0, 0, area.name, headingStyle({ fontSize: '20px' }));
    const tag = this.add
      .text(
        0,
        0,
        real ? 'REAL WORLD' : 'HAND-MADE',
        headingStyle({ fontSize: '11px', color: COLORS.white }),
      )
      .setOrigin(0.5, 0.5)
      .setDepth(1);
    const tagBg = panel(
      this,
      0,
      0,
      tag.width + 18,
      24,
      real ? UiKeys.HEADER_BLUE : UiKeys.BUTTON_GREEN,
    );
    const description = this.add.text(
      0,
      0,
      area.description,
      uiTextStyle({ fontSize: '15px', color: COLORS.muted, lineSpacing: 4 }),
    );
    const button = new Button(this, {
      label: 'Play',
      variant: 'blue',
      onClick: () => {
        this.select(index);
        this.enter();
      },
    });
    return { area, bg, highlight, name, tagBg, tag, description, button };
  }

  private bindKeys(): void {
    const keyboard = this.input.keyboard;
    if (!keyboard) throw new Error('Keyboard input is not available');
    const up = () => {
      this.move(-1);
    };
    const down = () => {
      this.move(1);
    };
    const confirm = (event: KeyboardEvent) => {
      if (!event.repeat) this.enter();
    };
    const handlers: [string, (event: KeyboardEvent) => void][] = [
      ['keydown-UP', up],
      ['keydown-W', up],
      ['keydown-DOWN', down],
      ['keydown-S', down],
      ['keydown-ENTER', confirm],
      ['keydown-SPACE', confirm],
      ['keydown-E', confirm],
    ];
    for (const [event, handler] of handlers) keyboard.on(event, handler);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      for (const [event, handler] of handlers) keyboard.off(event, handler);
    });
  }

  private move(delta: number): void {
    if (this.cards.length === 0) return;
    this.select((this.selected + delta + this.cards.length) % this.cards.length);
  }

  private select(index: number, force = false): void {
    if (index === this.selected && !force) return;
    this.selected = index;
    this.cards.forEach((card, i) => card.highlight.setVisible(i === index));
  }

  private renderName(): void {
    this.playingAs.setText(`Playing as ${this.services.profile.name}`);
  }

  /** Display name for online play, validated with the same rules as the server. */
  private async changeName(): Promise<void> {
    let message = `Other players see this name. ${PLAYER_NAME.MIN}-${PLAYER_NAME.MAX} letters or numbers.`;
    for (;;) {
      const result = await showForm(this.game, {
        title: 'Your name',
        message,
        fields: [
          {
            kind: 'text',
            name: 'name',
            label: 'Name',
            value: this.services.profile.name,
            maxLength: PLAYER_NAME.MAX,
            required: true,
          },
        ],
        submitLabel: 'Save',
        cancelLabel: 'Cancel',
      });
      if (result?.action !== 'submit') return;
      const value = result.values['name'];
      if (typeof value === 'string' && this.services.profile.setName(value)) break;
      message = `That name can't be used. Use ${PLAYER_NAME.MIN}-${PLAYER_NAME.MAX} letters, numbers and spaces (- _ . ' are fine too).`;
    }
    if (!this.scene.isActive()) return;
    this.renderName();
    this.layout();
  }

  private enter(): void {
    if (isDialogOpen()) return;
    const card = this.cards[this.selected];
    if (card) this.scene.start(SceneKeys.WORLD, { areaId: card.area.id });
  }

  private readonly layout = (): void => {
    const { width, height } = this.scale;
    const cx = Math.round(width / 2);
    this.backdrop.setSize(width, height);
    this.shade.setSize(width, height);

    const cardW = Math.min(CARD_WIDTH, width - 32);
    const textW = cardW - CARD_PAD * 2 - 130;
    for (const card of this.cards) card.description.setWordWrapWidth(textW, true);
    const cardHeights = this.cards.map((c) =>
      Math.max(112, CARD_PAD * 2 + 34 + c.description.height + 4),
    );
    const total =
      this.title.height +
      6 +
      this.subtitle.height +
      28 +
      cardHeights.reduce((a, b) => a + b, 0) +
      CARD_GAP * Math.max(0, this.cards.length - 1) +
      // hints row + name row + editor button
      40 +
      this.nameButton.height +
      12 +
      this.editorButton.height +
      12;
    let y = Math.max(24, Math.round((height - total) / 2) - 20);

    this.title.setPosition(cx, y);
    y += this.title.height + 6;
    this.subtitle.setPosition(cx, y);
    y += this.subtitle.height + 28;

    const x = Math.round((width - cardW) / 2);
    this.cards.forEach((card, i) => {
      const h = cardHeights[i] ?? 96;
      card.highlight.setPosition(x - 5, y - 5).setSize(cardW + 10, h + 10);
      card.bg.setPosition(x, y).setSize(cardW, h);
      card.name.setPosition(x + CARD_PAD, y + CARD_PAD - 2);
      // Tag top-right, button bottom-right; the name and description use the left column.
      card.tagBg.setPosition(x + cardW - CARD_PAD - card.tagBg.width, y + CARD_PAD);
      card.tag.setPosition(card.tagBg.x + card.tagBg.width / 2, card.tagBg.y + 11);
      card.description.setPosition(x + CARD_PAD, y + CARD_PAD + 32);
      card.button.setPosition(
        x + cardW - CARD_PAD - card.button.width,
        y + h - CARD_PAD - card.button.height + 4,
      );
      y += h + CARD_GAP;
    });

    // Keyboard hints, centred under the cards.
    const hintsW = this.hints.reduce((sum, h) => sum + h.key.width + 6 + h.label.width + 20, -20);
    let hx = Math.round(cx - hintsW / 2);
    const hy = y + 10;
    for (const { key, label } of this.hints) {
      key.setPosition(hx, hy);
      label.setPosition(hx + key.width + 6, hy + 12);
      hx += key.width + 6 + label.width + 20;
    }
    const nameY = hy + 42;
    const nameW = this.playingAs.width + 12 + this.nameButton.width;
    this.playingAs.setPosition(Math.round(cx - nameW / 2), nameY + this.nameButton.height / 2);
    this.nameButton.setPosition(this.playingAs.x + this.playingAs.width + 12, nameY);
    this.editorButton.setPosition(
      cx - this.editorButton.width / 2,
      nameY + this.nameButton.height + 12,
    );
    this.footer.setPosition(cx, height - 12);
  };
}
