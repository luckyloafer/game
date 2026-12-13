import Phaser from 'phaser';
import { formatClock, ITEM_IDS, TIME_OF_DAY_LABELS, type ItemId } from '@lifesim/shared';
import { AssetKeys, ITEM_FRAME, playerTexture } from '../config/assets';
import { SceneKeys } from '../config/constants';
import type { ConnectionStatus, GameEventMap, GameServices } from '../core/services';
import { DialogBox } from '../ui/DialogBox';
import { Minimap } from '../ui/Minimap';
import { COLORS, headingStyle, labelStyle, UI_DEPTH, UiKeys, uiTextStyle } from '../ui/theme';
import type { VoiceState } from '../net/VoiceChat';
import { ChatPanel } from '../ui/dom/ChatPanel';
import { Button, KeyCap, panel, RoundButton } from '../ui/widgets';
import { TouchControls } from '../ui/TouchControls';
import { NO_MOVE } from '../ui/touchInput';
import { PlayerList } from '../ui/PlayerList';
import { WorldMapOverlay } from '../ui/WorldMapOverlay';

/** Phones and tablets: a coarse primary pointer (others get the controls on first touch). */
const prefersTouch = (): boolean => window.matchMedia('(pointer: coarse)').matches;

const TOAST_VISIBLE_MS = 1600;
const CONNECTION_LABELS: Readonly<Record<ConnectionStatus, { text: string; color: string }>> = {
  online: { text: '● Online', color: '#2e9e5b' },
  reconnecting: { text: '● Reconnecting…', color: '#c98a12' },
  offline: { text: 'Offline', color: COLORS.muted },
};
const MARGIN = 14;
const HEADER = 36;
const CONTROLS: readonly [string, string][] = [
  ['WASD', 'Move'],
  ['E', 'Use'],
  ['F', 'Throw'],
  ['Z/C', 'Turn'],
  ['Enter', 'Chat'],
  ['V', 'Voice'],
  ['T', 'Map'],
  ['P', 'Players'],
  ['N', 'Time'],
  ['X', 'Xmas'],
  ['B', '2D/3D'],
  ['M', 'Areas'],
];
const VOICE_LABELS: Readonly<
  Record<VoiceState | 'unavailable', { label: string; variant: 'green' | 'grey' | 'yellow' }>
> = {
  off: { label: 'Voice: off', variant: 'grey' },
  starting: { label: 'Voice…', variant: 'yellow' },
  on: { label: 'Voice: on', variant: 'green' },
  denied: { label: 'Mic blocked', variant: 'yellow' },
  unsupported: { label: 'No voice', variant: 'grey' },
  unavailable: { label: 'Voice', variant: 'grey' },
};

/** Screen-space HUD. Presentational: renders state pushed by the world and sends player intents. */
export class UIScene extends Phaser.Scene {
  private dialog!: DialogBox;
  private minimap!: Minimap;
  private worldMap!: WorldMapOverlay;
  private areaName = '';
  private toastTimer: Phaser.Time.TimerEvent | undefined;

  // Player card
  private card!: Phaser.GameObjects.NineSlice;
  private avatar!: Phaser.GameObjects.Image;
  private playerName!: Phaser.GameObjects.Text;
  private statusText!: Phaser.GameObjects.Text;
  private itemIcons: Phaser.GameObjects.Image[] = [];
  private itemCounts: Phaser.GameObjects.Text[] = [];

  // Minimap card + zoom controls
  private mapCard!: Phaser.GameObjects.NineSlice;
  private mapHeader!: Phaser.GameObjects.NineSlice;
  private areaTitle!: Phaser.GameObjects.Text;
  private zoomOut!: RoundButton;
  private zoomIn!: RoundButton;
  private zoomLabel!: Button;
  private mapButton!: Button;
  private timeButton!: Button;
  private xmasButton!: Button;
  private voiceButton!: Button;
  private playersButton!: Button;
  private playerList!: PlayerList;
  private playerCount = 0;
  private chat: ChatPanel | undefined;
  private touch: TouchControls | undefined;

  // Bottom: prompt, controls, attribution, toast
  private promptBg!: Phaser.GameObjects.NineSlice;
  private promptKey!: KeyCap;
  private promptText!: Phaser.GameObjects.Text;
  private controlsBg!: Phaser.GameObjects.NineSlice;
  private controls: { key: KeyCap; label: Phaser.GameObjects.Text }[] = [];
  private attribution!: Phaser.GameObjects.Text;
  private toastBg!: Phaser.GameObjects.NineSlice;
  private toastText!: Phaser.GameObjects.Text;

  constructor(private readonly services: GameServices) {
    super({ key: SceneKeys.UI });
  }

  create(): void {
    const { bus } = this.services;
    this.toastTimer = undefined;

    this.createPlayerCard();
    this.createMapCard();
    this.createBottomBar();
    this.touch = new TouchControls(
      this,
      (move) => {
        bus.emit('touch-move', move);
      },
      (action) => {
        bus.emit('touch-action', { action });
      },
    );
    this.touch.setVisible(prefersTouch());
    // Touch laptops and phones that don't report a coarse pointer: show on the first touch.
    const onFirstTouch = (pointer: Phaser.Input.Pointer) => {
      if (!pointer.wasTouch || this.touch?.visible) return;
      this.touch?.setVisible(true);
      this.layout();
    };
    this.input.on(Phaser.Input.Events.POINTER_DOWN, onFirstTouch);

    // Dragging the world (not a button or the joystick) turns and tilts the 3D camera.
    let drag: { id: number; x: number; y: number } | null = null;
    const onDragStart = (pointer: Phaser.Input.Pointer) => {
      if (this.worldMap.isOpen || this.touch?.owns(pointer)) return;
      if (this.input.hitTestPointer(pointer).length > 0) return;
      drag = { id: pointer.id, x: pointer.x, y: pointer.y };
    };
    const onDragMove = (pointer: Phaser.Input.Pointer) => {
      if (!drag || pointer.id !== drag.id || !pointer.isDown) return;
      bus.emit('camera-drag', { dx: pointer.x - drag.x, dy: pointer.y - drag.y });
      drag.x = pointer.x;
      drag.y = pointer.y;
    };
    const onDragEnd = (pointer: Phaser.Input.Pointer) => {
      if (drag?.id === pointer.id) drag = null;
    };
    this.input.on(Phaser.Input.Events.POINTER_DOWN, onDragStart);
    this.input.on(Phaser.Input.Events.POINTER_MOVE, onDragMove);
    this.input.on(Phaser.Input.Events.POINTER_UP, onDragEnd);
    this.input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, onDragEnd);
    this.chat = new ChatPanel(this.game, {
      send: (text) => {
        bus.emit('chat-send-requested', { text });
      },
      mute: (id, name) => {
        bus.emit('mute-toggle-requested', { id, name });
      },
    });

    this.dialog = new DialogBox(this);
    const teleport = (x: number, y: number) => {
      bus.emit('teleport-requested', { x, y });
    };
    this.minimap = new Minimap(this, teleport);
    this.worldMap = new WorldMapOverlay(
      this,
      (x, y) => {
        teleport(x, y);
        this.setWorldMapOpen(false);
      },
      () => {
        this.setWorldMapOpen(false);
      },
    );
    this.playerList = new PlayerList(
      this,
      (id) => {
        this.playerList.setVisible(false);
        this.setWorldMapOpen(true);
        this.worldMap.track(id);
      },
      () => {
        this.playerList.setVisible(false);
      },
    );

    const unsubscribe = [
      bus.on('area-entered', ({ name, attribution, exitLabel }) => {
        this.areaName = name;
        this.areaTitle.setText(name);
        this.attribution.setText(attribution ? `Map data ${attribution}` : '');
        this.attribution.setVisible(attribution !== null);
        this.controls.find((c) => c.key.label.text === 'M')?.label.setText(exitLabel);
        this.layout();
      }),
      bus.on('minimap-ready', (info) => {
        this.minimap.setTexture(info);
        this.worldMap.setTexture(info, this.areaName);
        this.layout();
      }),
      bus.on('places-ready', ({ places }) => {
        this.worldMap.setPlaces(places);
      }),
      bus.on('view-changed', (view) => {
        this.minimap.updateView(view);
        this.worldMap.updateView(view);
      }),
      bus.on('players-changed', ({ players }) => {
        this.minimap.setPlayers(players);
        this.worldMap.setPlayers(players);
        this.playerList.setPlayers(players);
        if (players.length !== this.playerCount) {
          this.playerCount = players.length;
          this.playersButton.setLabel(`Players: ${String(players.length)}`);
          this.layout();
        }
      }),
      bus.on('players-toggle-requested', () => {
        this.playerList.setVisible(!this.playerList.isOpen);
      }),
      bus.on('map-zoom-requested', ({ step }) => {
        this.worldMap.zoomStep(step);
      }),
      bus.on('zoom-changed', ({ zoom }) => {
        this.zoomLabel.setLabel(`${Math.round(zoom * 100)}%`);
        this.layout();
      }),
      bus.on('map-toggle-requested', () => {
        this.setWorldMapOpen(!this.worldMap.isOpen);
      }),
      bus.on('inventory-changed', ({ items }) => {
        this.renderInventory(items);
      }),
      bus.on('prompt-changed', ({ text }) => {
        this.promptText.setText(text ?? '');
        this.layoutPrompt();
      }),
      bus.on('dialog-opened', ({ title, text }) => {
        this.dialog.show(title, text, this.scale.width, this.scale.height);
        this.layoutPrompt();
      }),
      bus.on('dialog-closed', () => {
        this.dialog.hide();
        this.layoutPrompt();
      }),
      bus.on('toast', ({ text }) => {
        this.showToast(text);
      }),
      bus.on('world-environment', (payload) => {
        this.renderEnvironment(payload);
      }),
      bus.on('chat-available', ({ available }) => {
        this.chat?.setAvailable(available);
      }),
      bus.on('chat-open-requested', () => {
        this.chat?.open();
      }),
      bus.on('chat-line', (line) => {
        this.chat?.add(line);
      }),
      bus.on('voice-state', ({ state, peers }) => {
        const { label, variant } = VOICE_LABELS[state];
        this.voiceButton
          .setLabel(state === 'on' && peers > 0 ? `Voice: ${String(peers)} near` : label)
          .setVariant(variant)
          .setVisible(state !== 'unavailable');
        this.layout();
      }),
      bus.on('player-status', ({ name, gender, connection }) => {
        const { text, color } = CONNECTION_LABELS[connection];
        this.playerName.setText(name);
        this.avatar.setTexture(playerTexture(gender), 0);
        this.statusText.setText(text).setColor(color);
        this.layout();
      }),
    ];

    this.layout();
    this.scale.on(Phaser.Scale.Events.RESIZE, this.layout);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.layout);
      this.input.off(Phaser.Input.Events.POINTER_DOWN, onFirstTouch);
      this.input.off(Phaser.Input.Events.POINTER_DOWN, onDragStart);
      this.input.off(Phaser.Input.Events.POINTER_MOVE, onDragMove);
      this.input.off(Phaser.Input.Events.POINTER_UP, onDragEnd);
      this.input.off(Phaser.Input.Events.POINTER_UP_OUTSIDE, onDragEnd);
      for (const off of unsubscribe) off();
      this.chat?.destroy();
      this.chat = undefined;
      this.touch?.destroy();
      this.touch = undefined;
      bus.emit('touch-move', NO_MOVE);
    });
    bus.emit('ui-ready', null);
  }

  private createPlayerCard(): void {
    this.card = panel(this, 0, 0, 220, 72, UiKeys.PANEL_DEPTH);
    this.avatar = this.add.image(0, 0, AssetKeys.PLAYER, 0).setOrigin(0, 0).setScale(1.5);
    // The name is chosen by the player: bold body font, drawn as plain canvas text.
    this.playerName = this.add.text(0, 0, '', labelStyle({ fontSize: '15px' }));
    this.statusText = this.add.text(
      0,
      0,
      '',
      labelStyle({ fontSize: '12px', color: COLORS.muted }),
    );
    for (const id of ITEM_IDS) {
      this.itemIcons.push(
        this.add.image(0, 0, AssetKeys.PROPS, ITEM_FRAME[id]).setOrigin(0, 0.5).setScale(0.75),
      );
      this.itemCounts.push(
        this.add.text(0, 0, '0', headingStyle({ fontSize: '14px' })).setOrigin(0, 0.5),
      );
    }
  }

  private createMapCard(): void {
    const { bus } = this.services;
    const d = UI_DEPTH.MINIMAP;
    this.mapCard = panel(this, 0, 0, 200, 100, UiKeys.PANEL_DEPTH).setDepth(d);
    this.mapHeader = panel(this, 0, 0, 200, HEADER, UiKeys.HEADER_BLUE).setDepth(d + 1);
    this.areaTitle = this.add
      .text(0, 0, '', labelStyle({ fontSize: '14px', color: COLORS.white }))
      .setOrigin(0, 0.5)
      .setDepth(d + 2);
    const zoom = (step: -1 | 0 | 1) => () => {
      bus.emit('zoom-requested', { step });
    };
    this.zoomOut = new RoundButton(this, '−', zoom(-1)).setDepth(d);
    this.zoomIn = new RoundButton(this, '+', zoom(1)).setDepth(d);
    this.zoomLabel = new Button(this, {
      label: '100%',
      bodyFont: true,
      variant: 'grey',
      fontSize: 13,
      onClick: zoom(0),
    }).setDepth(d);
    this.mapButton = new Button(this, {
      label: 'Map',
      variant: 'blue',
      fontSize: 14,
      onClick: () => {
        this.setWorldMapOpen(!this.worldMap.isOpen);
      },
    }).setDepth(d);
    this.timeButton = new Button(this, {
      label: 'Day',
      variant: 'yellow',
      fontSize: 13,
      bodyFont: true,
      onClick: () => {
        this.services.bus.emit('environment-change-requested', { kind: 'time' });
      },
    }).setDepth(d);
    // Body font: the display font draws "X" like "H".
    this.xmasButton = new Button(this, {
      label: 'Xmas',
      variant: 'green',
      fontSize: 13,
      bodyFont: true,
      onClick: () => {
        this.services.bus.emit('environment-change-requested', { kind: 'christmas' });
      },
    }).setDepth(d);
    this.voiceButton = new Button(this, {
      label: 'Voice',
      variant: 'grey',
      fontSize: 13,
      bodyFont: true,
      onClick: () => {
        this.services.bus.emit('voice-toggle-requested', null);
      },
    })
      .setDepth(d)
      .setVisible(false);
    this.playersButton = new Button(this, {
      label: 'Players: 1',
      variant: 'blue',
      fontSize: 13,
      bodyFont: true,
      onClick: () => {
        this.playerList.setVisible(!this.playerList.isOpen);
      },
    }).setDepth(d);
  }

  private renderEnvironment({ env, clockMinute }: GameEventMap['world-environment']): void {
    const label = TIME_OF_DAY_LABELS[env.timeOfDay];
    this.timeButton
      .setLabel(clockMinute === null ? label : `${formatClock(clockMinute)} · ${label}`)
      .setVariant(
        env.timeOfDay === 'day' ? 'yellow' : env.timeOfDay === 'evening' ? 'grey' : 'blue',
      );
    this.xmasButton
      .setLabel(env.christmas ? 'Xmas: on' : 'Xmas: off')
      .setVariant(env.christmas ? 'green' : 'grey');
    this.layout();
  }

  private createBottomBar(): void {
    const d = UI_DEPTH.PROMPT;
    this.promptBg = panel(this, 0, 0, 100, 48, UiKeys.PANEL_DEPTH).setDepth(d);
    this.promptKey = new KeyCap(this, 'E').setDepth(d + 1);
    this.promptText = this.add
      .text(0, 0, '', labelStyle({ fontSize: '16px' }))
      .setOrigin(0, 0.5)
      .setDepth(d + 1);

    this.controlsBg = panel(this, 0, 0, 100, 44, UiKeys.PANEL);
    this.controls = CONTROLS.map(([key, label]) => ({
      key: new KeyCap(this, key, 26),
      label: this.add.text(0, 0, label, uiTextStyle({ fontSize: '14px' })).setOrigin(0, 0.5),
    }));

    this.attribution = this.add
      .text(
        0,
        0,
        '',
        uiTextStyle({ fontSize: '12px', backgroundColor: '#ffffffd9', padding: { x: 8, y: 4 } }),
      )
      .setOrigin(1, 1)
      .setVisible(false);

    this.toastBg = panel(this, 0, 0, 100, 40, UiKeys.BUTTON_GREEN).setDepth(d).setVisible(false);
    this.toastText = this.add
      .text(0, 0, '', labelStyle({ fontSize: '15px', color: COLORS.white }))
      .setOrigin(0.5, 0.5)
      .setDepth(d + 1)
      .setVisible(false);
  }

  private setWorldMapOpen(open: boolean): void {
    if (open === this.worldMap.isOpen) return;
    if (open) this.worldMap.open();
    else this.worldMap.close();
    // The overlay may refuse to open (no minimap yet); report the real state.
    this.services.bus.emit('map-visibility-changed', { open: this.worldMap.isOpen });
  }

  private readonly layout = (): void => {
    const { width, height } = this.scale;

    // Player card (top-left)
    this.card.setPosition(MARGIN, MARGIN);
    this.avatar.setPosition(MARGIN + 10, MARGIN + 8);
    this.playerName.setPosition(MARGIN + 70, MARGIN + 10);
    this.statusText.setPosition(MARGIN + 70 + this.playerName.width + 10, MARGIN + 13);
    let ix = MARGIN + 70;
    this.itemIcons.forEach((icon, k) => {
      icon.setPosition(ix - 4, MARGIN + 46);
      const count = this.itemCounts[k];
      count?.setPosition(ix + 22, MARGIN + 46);
      ix += 22 + (count?.width ?? 0) + 20;
    });
    const nameRight = this.statusText.x + this.statusText.width + 14;
    this.card.setSize(Math.max(200, ix - MARGIN, nameRight - MARGIN), 72);

    // Minimap card (top-right); narrower on phones so it clears the player card.
    const minMap = width < 560 ? 112 : 180;
    const cardW = Phaser.Math.Clamp(Math.round(width * 0.22), minMap, 260) + 16;
    const cardX = width - MARGIN - cardW;
    const used = this.minimap.layout(
      cardX + 8,
      MARGIN + HEADER + 8,
      cardW - 16,
      (cardW - 16) * 0.8,
    );
    const cardH = HEADER + 8 + used.height + (this.minimap.ready ? 14 : 4);
    this.mapCard.setPosition(cardX, MARGIN).setSize(cardW, cardH);
    this.mapHeader.setPosition(cardX, MARGIN).setSize(cardW, HEADER);
    this.areaTitle.setPosition(cardX + 12, MARGIN + HEADER / 2 - 1);
    this.fitText(this.areaTitle, this.areaName, cardW - 24);

    // Zoom + map controls under the card, right-aligned.
    const rowY = MARGIN + cardH + 8;
    let x = width - MARGIN;
    x -= this.mapButton.width;
    this.mapButton.setPosition(x, rowY);
    x -= 6 + this.zoomIn.size;
    this.zoomIn.setPosition(x, rowY);
    x -= 6 + this.zoomLabel.width;
    this.zoomLabel.setPosition(x, rowY);
    x -= 6 + this.zoomOut.size;
    this.zoomOut.setPosition(x, rowY);

    // Time of day and Christmas, right-aligned under the zoom row.
    const envY = rowY + 48;
    let ex = width - MARGIN - this.xmasButton.width;
    this.xmasButton.setPosition(ex, envY);
    ex -= 6 + this.timeButton.width;
    this.timeButton.setPosition(ex, envY);
    this.voiceButton.setPosition(width - MARGIN - this.voiceButton.width, envY + 48);
    // Players: left of the voice button (when there is one), with the list dropping below.
    const voiceShown = this.voiceButton.bg.visible;
    const playersX =
      width - MARGIN - this.playersButton.width - (voiceShown ? this.voiceButton.width + 6 : 0);
    this.playersButton.setPosition(playersX, envY + 48);
    const listTop = envY + 96;
    const listBottom =
      this.touch?.visible === true ? height - this.touch.height - 8 : height - MARGIN - 56;
    this.playerList.layout(width - MARGIN, listTop, Math.max(120, listBottom - listTop));

    // Controls bar (bottom-left); hidden when it would collide with the attribution.
    let cx = MARGIN + 12;
    const barY = height - MARGIN - 44;
    for (const { key, label } of this.controls) {
      key.setPosition(cx, barY + 7);
      label.setPosition(cx + key.width + 6, barY + 19);
      cx += key.width + 6 + label.width + 16;
    }
    const barW = cx - MARGIN - 4;
    this.controlsBg.setPosition(MARGIN, barY).setSize(barW, 44);
    // Keyboard hints are useless on a touch screen; the on-screen controls take their place.
    const touch = this.touch?.visible ?? false;
    const roomForBar =
      !touch &&
      width - (this.attribution.visible ? this.attribution.width + 24 : 0) > barW + MARGIN * 2;
    this.controlsBg.setVisible(roomForBar);
    for (const { key, label } of this.controls) {
      key.setVisible(roomForBar);
      label.setVisible(roomForBar);
    }

    // The attribution moves above the touch controls so the buttons stay reachable.
    const bottom = touch && this.touch ? height - this.touch.height : height - MARGIN;
    this.attribution.setPosition(width - MARGIN, bottom);
    this.touch?.layout(width, height);
    this.toastBg.setY(MARGIN + 4);
    this.layoutPrompt();
    this.layoutToast();
    this.dialog.layout(width, height);
    this.worldMap.layout(width, height);
  };

  /** Shows text, shortening it with an ellipsis until it fits. */
  private fitText(text: Phaser.GameObjects.Text, full: string, maxWidth: number): void {
    text.setText(full);
    let n = full.length;
    while (text.width > maxWidth && n > 4) {
      n--;
      text.setText(`${full.slice(0, n).trimEnd()}…`);
    }
  }

  private layoutPrompt(): void {
    const visible = this.promptText.text.length > 0 && !this.dialog.isOpen;
    const w = 12 + this.promptKey.width + 10 + this.promptText.width + 18;
    const x = Math.round((this.scale.width - w) / 2);
    const above = this.touch?.visible ? this.touch.height + 24 : MARGIN + 44 + 12;
    const y = this.scale.height - above - 48;
    this.promptBg.setPosition(x, y).setSize(w, 48).setVisible(visible);
    this.promptKey.setPosition(x + 12, y + 8).setVisible(visible);
    this.promptText.setPosition(x + 12 + this.promptKey.width + 10, y + 21).setVisible(visible);
  }

  private layoutToast(): void {
    const w = this.toastText.width + 36;
    const x = Math.round((this.scale.width - w) / 2);
    this.toastBg.setPosition(x, MARGIN + 4).setSize(w, 40);
    this.toastText.setPosition(Math.round(this.scale.width / 2), MARGIN + 4 + 18);
  }

  private renderInventory(items: Partial<Record<ItemId, number>>): void {
    ITEM_IDS.forEach((id, k) => this.itemCounts[k]?.setText(String(items[id] ?? 0)));
    this.layout();
  }

  private showToast(text: string): void {
    this.toastText.setText(text).setVisible(true);
    this.toastBg.setVisible(true);
    this.layoutToast();
    this.toastTimer?.remove();
    this.toastTimer = this.time.delayedCall(TOAST_VISIBLE_MS, () => {
      this.toastText.setVisible(false);
      this.toastBg.setVisible(false);
    });
  }
}
