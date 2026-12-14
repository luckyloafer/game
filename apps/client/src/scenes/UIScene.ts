import Phaser from 'phaser';
import {
  formatClock,
  ITEM_IDS,
  ITEMS,
  RIDE,
  TIME_OF_DAY_LABELS,
  type ItemId,
} from '@lifesim/shared';
import { AssetKeys, ITEM_FRAME, playerTexture } from '../config/assets';
import { SceneKeys } from '../config/constants';
import type { ConnectionStatus, GameEventMap, GameServices } from '../core/services';
import { DialogBox } from '../ui/DialogBox';
import { Minimap } from '../ui/Minimap';
import { COLORS, headingStyle, labelStyle, UI_DEPTH, UiKeys, uiTextStyle } from '../ui/theme';
import type { VoiceState } from '../net/VoiceChat';
import { ChatPanel } from '../ui/dom/ChatPanel';
import { showForm } from '../ui/dom/FormDialog';
import { SocialBar } from '../ui/dom/SocialBar';
import { Button, KeyCap, panel, RoundButton } from '../ui/widgets';
import { TouchControls } from '../ui/TouchControls';
import { NO_MOVE, type TouchAction } from '../ui/touchInput';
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
/** A press on the world that moves further than this (screen px) turns the camera instead. */
const DRAG_THRESHOLD = 8;
const CONTROLS: readonly [string, string][] = [
  ['WASD', 'Move'],
  ['E', 'Use'],
  ['F', 'Throw (hold, aim with mouse)'],
  ['Z/C', 'Turn camera'],
  ['0', 'Reset camera'],
  ['Enter', 'Chat'],
  ['V', 'Voice'],
  ['T', 'Map'],
  ['P', 'Players'],
  ['R', 'Scooter on/off'],
  ['Y / N', 'Answer a ride request'],
  ['N', 'Time'],
  ['X', 'Xmas'],
  ['1–8', 'Emotes'],
  ['K', 'Photo'],
  ['+/−', 'Zoom'],
  ['M', 'Areas'],
  ['Esc', 'Close / cancel throw'],
];
const VOICE_LABELS: Readonly<
  Record<VoiceState | 'unavailable', { label: string; variant: 'green' | 'grey' | 'yellow' }>
> = {
  off: { label: 'Voice: off', variant: 'grey' },
  starting: { label: 'Voice…', variant: 'yellow' },
  on: { label: 'Voice: on', variant: 'green' },
  denied: { label: 'Mic blocked', variant: 'yellow' },
  unsupported: { label: 'No voice', variant: 'grey' },
  insecure: { label: 'Voice needs https', variant: 'yellow' },
  unavailable: { label: 'Voice', variant: 'grey' },
};

/** Something laid out in the Settings panel: its size, and how to put it somewhere. */
interface Slot {
  readonly w: number;
  readonly h: number;
  readonly place: (x: number, y: number) => void;
}

/**
 * Screen-space HUD. Presentational: renders state pushed by the world and sends player intents.
 * Only the minimap, a Settings button and (on touch screens) the joystick stay on screen; every
 * other option lives in the Settings panel. Prompts, dialogs, toasts and chat come and go.
 */
export class UIScene extends Phaser.Scene {
  private dialog!: DialogBox;
  private minimap!: Minimap;
  private worldMap!: WorldMapOverlay;
  private playerList!: PlayerList;
  private areaName = '';
  private toastTimer: Phaser.Time.TimerEvent | undefined;

  // Minimap card (always on screen) and the Settings button under it.
  private mapCard!: Phaser.GameObjects.NineSlice;
  private mapHeader!: Phaser.GameObjects.NineSlice;
  private areaTitle!: Phaser.GameObjects.Text;
  private attribution!: Phaser.GameObjects.Text;
  private settingsButton!: Button;
  private cameraButton!: Button;
  private rideButton!: Button;
  private rideCard!: Phaser.GameObjects.NineSlice;
  private rideText!: Phaser.GameObjects.Text;
  private rideAccept!: Button;
  private rideDecline!: Button;
  private rideRequest: { from: string; name: string } | null = null;
  private rideTimer: Phaser.Time.TimerEvent | undefined;
  private cameraAvailable = false;

  // Settings panel
  private settingsOpen = false;
  private settingsBackdrop!: Phaser.GameObjects.Rectangle;
  private settingsBg!: Phaser.GameObjects.NineSlice;
  private settingsTitle!: Phaser.GameObjects.Text;
  private settingsClose!: RoundButton;
  private sectionTitles!: Record<'view' | 'world' | 'people' | 'keys', Phaser.GameObjects.Text>;
  private avatar!: Phaser.GameObjects.Image;
  private playerName!: Phaser.GameObjects.Text;
  private statusText!: Phaser.GameObjects.Text;
  private itemIcons: Phaser.GameObjects.Image[] = [];
  private itemCounts: Phaser.GameObjects.Text[] = [];
  private zoomOut!: RoundButton;
  private zoomIn!: RoundButton;
  private zoomLabel!: Button;
  private mapButton!: Button;
  private timeButton!: Button;
  private xmasButton!: Button;
  private playersButton!: Button;
  private voiceButton!: Button;
  private exitButton!: Button;
  private controls: { key: KeyCap; label: Phaser.GameObjects.Text }[] = [];
  private voiceAvailable = false;
  private playerCount = 0;

  private chat: ChatPanel | undefined;
  private social: SocialBar | undefined;
  /** Your items (to pick a gift from). */
  private items: Partial<Record<ItemId, number>> = {};
  private touch: TouchControls | undefined;

  // Prompt (tap it to use) and toast
  private promptBg!: Phaser.GameObjects.NineSlice;
  private promptKey!: KeyCap;
  private promptTap!: KeyCap;
  private promptText!: Phaser.GameObjects.Text;
  private toastBg!: Phaser.GameObjects.NineSlice;
  private toastText!: Phaser.GameObjects.Text;

  constructor(private readonly services: GameServices) {
    super({ key: SceneKeys.UI });
  }

  create(): void {
    const { bus } = this.services;
    this.toastTimer = undefined;
    this.settingsOpen = false;
    this.itemIcons = [];
    this.itemCounts = [];
    const act = (action: TouchAction) => {
      bus.emit('touch-action', { action });
    };

    this.createMapCard();
    this.createSettings();
    this.createPromptAndToast();
    this.touch = new TouchControls(
      this,
      (move, vector) => {
        bus.emit('touch-move', { move, vector });
      },
      (aim) => {
        bus.emit('throw-aim', { aim });
      },
      () => {
        bus.emit('throw-release', null);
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

    // Dragging the world (not the HUD or a stick) turns and tilts the 3D camera.
    let drag: {
      id: number;
      x: number;
      y: number;
      startX: number;
      startY: number;
      moved: boolean;
    } | null = null;
    const onDragStart = (pointer: Phaser.Input.Pointer) => {
      if (drag || this.worldMap.isOpen || this.touch?.owns(pointer)) return;
      if (this.input.hitTestPointer(pointer).length > 0) return;
      drag = {
        id: pointer.id,
        x: pointer.x,
        y: pointer.y,
        startX: pointer.x,
        startY: pointer.y,
        moved: false,
      };
    };
    const onDragMove = (pointer: Phaser.Input.Pointer) => {
      if (!drag || pointer.id !== drag.id || !pointer.isDown) return;
      if (!drag.moved) {
        if (Math.hypot(pointer.x - drag.startX, pointer.y - drag.startY) < DRAG_THRESHOLD) return;
        drag.moved = true;
      }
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
    const onEscape = () => {
      if (this.settingsOpen) this.setSettingsOpen(false);
    };
    this.input.keyboard?.on('keydown-ESC', onEscape);
    // Answering a ride request: Y / N.
    const onYes = () => {
      this.answerRide(true);
    };
    const onNo = () => {
      this.answerRide(false);
    };
    this.input.keyboard?.on('keydown-Y', onYes);
    this.input.keyboard?.on('keydown-N', onNo);

    this.chat = new ChatPanel(this.game, {
      send: (text, to) => {
        bus.emit('chat-send-requested', { text, to });
      },
      mute: (id, name) => {
        bus.emit('mute-toggle-requested', { id, name });
      },
    });

    // Tapping a dialog closes it (like E), so touch screens need no Use button.
    this.dialog = new DialogBox(this, () => {
      act('interact');
    });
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
      (action, player) => {
        switch (action) {
          case 'kudos':
            bus.emit('kudos-requested', { id: player.id });
            break;
          case 'gift':
            void this.chooseGift(player.id, player.name);
            break;
          case 'block':
            bus.emit('block-toggle-requested', { id: player.id, name: player.name });
            break;
          case 'report':
            this.playerList.setVisible(false);
            bus.emit('report-requested', { id: player.id, name: player.name });
            break;
        }
      },
    );
    this.social = new SocialBar({
      emote: (emote) => {
        bus.emit('emote-requested', { emote });
      },
      photo: () => {
        bus.emit('photo-requested', null);
      },
      invite: () => {
        bus.emit('invite-requested', null);
      },
      room: (mode) => {
        bus.emit('room-requested', { mode });
      },
    });

    const unsubscribe = [
      bus.on('area-entered', ({ name, attribution, exitLabel }) => {
        this.areaName = name;
        this.areaTitle.setText(name);
        this.attribution.setText(attribution ? `Map data ${attribution}` : '');
        this.attribution.setVisible(attribution !== null);
        this.controls.find((c) => c.key.label.text === 'M')?.label.setText(exitLabel);
        this.exitButton.setLabel(`Leave: ${exitLabel}`);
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
        this.chat?.setContacts(
          players.filter((p) => !p.self).map((p) => ({ id: p.id, name: p.name })),
        );
        if (players.length !== this.playerCount) {
          this.playerCount = players.length;
          this.playersButton.setLabel(`Players: ${String(players.length)}`);
          this.layout();
        }
      }),
      bus.on('players-toggle-requested', () => {
        this.setSettingsOpen(false);
        this.playerList.setVisible(!this.playerList.isOpen);
      }),
      bus.on('map-zoom-requested', ({ step }) => {
        this.worldMap.zoomStep(step);
      }),
      bus.on('ride-state', ({ riding, passenger }) => {
        this.rideButton
          .setLabel(passenger ? '🛵 Get off' : riding ? '🛵 Get off' : '🛵 Ride')
          .setVariant(riding ? 'yellow' : 'green');
        if (!riding) this.hideRideRequest();
        this.layout();
      }),
      bus.on('ride-request', ({ from, name }) => {
        this.showRideRequest(from, name);
      }),
      bus.on('camera-mode', ({ available, following }) => {
        this.cameraAvailable = available;
        // Yellow once you've turned the camera yourself: tap to go back behind the player.
        this.cameraButton.setVariant(following ? 'grey' : 'yellow');
        this.layout();
      }),
      bus.on('zoom-changed', ({ zoom }) => {
        this.zoomLabel.setLabel(`${Math.round(zoom * 100)}%`);
        this.layout();
      }),
      bus.on('map-toggle-requested', () => {
        this.setWorldMapOpen(!this.worldMap.isOpen);
      }),
      bus.on('inventory-changed', ({ items }) => {
        this.items = items;
        this.renderInventory(items);
      }),
      bus.on('prompt-changed', ({ text }) => {
        this.promptText.setText(text ?? '');
        this.layoutPrompt();
      }),
      bus.on('dialog-opened', ({ title, text }) => {
        this.dialog.show(title, text, this.scale.width, this.dialogBottom());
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
        this.social?.setVisible(true);
      }),
      bus.on('room-changed', ({ code }) => {
        this.social?.setRoom(code);
      }),
      bus.on('chat-open-requested', () => {
        this.chat?.open();
      }),
      bus.on('chat-line', (line) => {
        this.chat?.add(line);
      }),
      bus.on('voice-state', ({ state, peers }) => {
        const { label, variant } = VOICE_LABELS[state];
        this.voiceAvailable = state !== 'unavailable';
        this.voiceButton
          .setLabel(state === 'on' && peers > 0 ? `Voice: ${String(peers)} near` : label)
          .setVariant(variant);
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
      this.input.keyboard?.off('keydown-ESC', onEscape);
      this.input.keyboard?.off('keydown-Y', onYes);
      this.input.keyboard?.off('keydown-N', onNo);
      for (const off of unsubscribe) off();
      this.chat?.destroy();
      this.chat = undefined;
      this.social?.destroy();
      this.social = undefined;
      this.touch?.destroy();
      this.touch = undefined;
      bus.emit('touch-move', { move: NO_MOVE, vector: null });
    });
    bus.emit('ui-ready', null);
  }

  private createMapCard(): void {
    const d = UI_DEPTH.MINIMAP;
    this.mapCard = panel(this, 0, 0, 200, 100, UiKeys.PANEL_DEPTH).setDepth(d);
    this.mapHeader = panel(this, 0, 0, 200, HEADER, UiKeys.HEADER_BLUE).setDepth(d + 1);
    this.areaTitle = this.add
      .text(0, 0, '', labelStyle({ fontSize: '14px', color: COLORS.white }))
      .setOrigin(0, 0.5)
      .setDepth(d + 2);
    // OpenStreetMap's licence asks for the credit on the map itself: small, under the minimap.
    this.attribution = this.add
      .text(0, 0, '', uiTextStyle({ fontSize: '10px', color: COLORS.muted }))
      .setDepth(d + 2)
      .setVisible(false);
    this.settingsButton = new Button(this, {
      label: '⚙ Settings',
      variant: 'blue',
      fontSize: 14,
      bodyFont: true,
      onClick: () => {
        this.setSettingsOpen(!this.settingsOpen);
      },
    }).setDepth(d);
    // Back to the default view (behind the player); highlighted once you've turned it yourself.
    this.cameraButton = new Button(this, {
      label: '⟲ Camera',
      variant: 'grey',
      fontSize: 13,
      bodyFont: true,
      height: 34,
      onClick: () => {
        this.services.bus.emit('camera-reset-requested', null);
      },
    })
      .setDepth(d)
      .setVisible(false);
    // Get on / off your scooter (R).
    this.rideButton = new Button(this, {
      label: '🛵 Ride',
      variant: 'green',
      fontSize: 13,
      bodyFont: true,
      height: 34,
      onClick: () => {
        this.services.bus.emit('ride-toggle-requested', null);
      },
    }).setDepth(d);
    this.createRideRequestCard();
  }

  /** "Asha wants a ride" with Accept / Decline (Y / N), shown to the rider. */
  private createRideRequestCard(): void {
    const d = UI_DEPTH.PROMPT + 5;
    this.rideCard = panel(this, 0, 0, 300, 96, UiKeys.PANEL_DEPTH).setDepth(d).setVisible(false);
    this.rideCard.setInteractive();
    this.rideText = this.add
      .text(0, 0, '', labelStyle({ fontSize: '15px' }))
      .setOrigin(0.5, 0)
      .setDepth(d + 1)
      .setVisible(false);
    const answer = (accept: boolean) => () => {
      this.answerRide(accept);
    };
    this.rideAccept = new Button(this, {
      label: 'Accept (Y)',
      variant: 'green',
      fontSize: 13,
      bodyFont: true,
      onClick: answer(true),
    })
      .setDepth(d + 1)
      .setVisible(false);
    this.rideDecline = new Button(this, {
      label: 'Decline (N)',
      variant: 'grey',
      fontSize: 13,
      bodyFont: true,
      onClick: answer(false),
    })
      .setDepth(d + 1)
      .setVisible(false);
  }

  private showRideRequest(from: string, name: string): void {
    this.rideRequest = { from, name };
    this.services.bus.emit('ride-request-open', { open: true });
    this.rideText.setText(`🛵 ${name} wants a ride on your scooter`);
    this.rideTimer?.remove();
    this.rideTimer = this.time.delayedCall(RIDE.REQUEST_TTL_MS, () => {
      this.hideRideRequest();
    });
    this.layoutRideRequest();
  }

  private answerRide(accept: boolean): void {
    const request = this.rideRequest;
    if (!request) return;
    this.services.bus.emit('ride-answer', { from: request.from, accept });
    this.hideRideRequest();
  }

  private hideRideRequest(): void {
    if (this.rideRequest) this.services.bus.emit('ride-request-open', { open: false });
    this.rideRequest = null;
    this.rideTimer?.remove();
    this.rideTimer = undefined;
    this.layoutRideRequest();
  }

  private layoutRideRequest(): void {
    const visible = this.rideRequest !== null;
    for (const obj of [this.rideCard, this.rideText]) obj.setVisible(visible);
    this.rideAccept.setVisible(visible);
    this.rideDecline.setVisible(visible);
    if (!visible) return;
    const w = Math.min(this.scale.width - 24, Math.max(300, this.rideText.width + 40));
    const x = Math.round((this.scale.width - w) / 2);
    const y = MARGIN + 52;
    this.rideCard.setPosition(x, y).setSize(w, 100);
    this.rideText.setPosition(Math.round(this.scale.width / 2), y + 14);
    const buttonsW = this.rideAccept.width + 10 + this.rideDecline.width;
    const bx = Math.round((this.scale.width - buttonsW) / 2);
    this.rideAccept.setPosition(bx, y + 46);
    this.rideDecline.setPosition(bx + this.rideAccept.width + 10, y + 46);
  }

  private createSettings(): void {
    const { bus } = this.services;
    const d = UI_DEPTH.SETTINGS;
    const act = (action: TouchAction) => {
      bus.emit('touch-action', { action });
    };
    // The backdrop takes clicks outside the panel (closing it) so they never reach the world.
    this.settingsBackdrop = this.add
      .rectangle(0, 0, 1, 1, 0x0d0e12, 0.45)
      .setOrigin(0, 0)
      .setDepth(d)
      .setInteractive()
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
        this.setSettingsOpen(false);
      });
    this.settingsBg = panel(this, 0, 0, 100, 100, UiKeys.PANEL_DEPTH).setDepth(d + 1);
    this.settingsBg.setInteractive();
    this.settingsTitle = this.add
      .text(0, 0, 'Settings', headingStyle({ fontSize: '18px' }))
      .setDepth(d + 2);
    this.settingsClose = new RoundButton(
      this,
      '×',
      () => {
        this.setSettingsOpen(false);
      },
      { size: 32 },
    ).setDepth(d + 2);
    // Body font: the display font draws K like H ("Keyboard").
    const title = (text: string) =>
      this.add
        .text(0, 0, text, labelStyle({ fontSize: '13px', color: COLORS.muted }))
        .setDepth(d + 2);
    this.sectionTitles = {
      view: title('View'),
      world: title('World'),
      people: title('People'),
      keys: title('Keyboard'),
    };

    const depth = d + 2;
    this.avatar = this.add
      .image(0, 0, AssetKeys.PLAYER, 0)
      .setOrigin(0, 0)
      .setScale(1.5)
      .setDepth(depth);
    // The name is chosen by the player: bold body font, drawn as plain canvas text.
    this.playerName = this.add.text(0, 0, '', labelStyle({ fontSize: '15px' })).setDepth(depth);
    this.statusText = this.add
      .text(0, 0, '', labelStyle({ fontSize: '12px', color: COLORS.muted }))
      .setDepth(depth);
    for (const id of ITEM_IDS) {
      this.itemIcons.push(
        this.add
          .image(0, 0, AssetKeys.PROPS, ITEM_FRAME[id])
          .setOrigin(0, 0.5)
          .setScale(0.75)
          .setDepth(depth),
      );
      this.itemCounts.push(
        this.add
          .text(0, 0, '0', headingStyle({ fontSize: '14px' }))
          .setOrigin(0, 0.5)
          .setDepth(depth),
      );
    }

    const zoom = (step: -1 | 0 | 1) => () => {
      bus.emit('zoom-requested', { step });
    };
    const button = (
      label: string,
      variant: 'blue' | 'grey' | 'yellow' | 'green',
      onClick: () => void,
    ) =>
      new Button(this, { label, variant, fontSize: 13, bodyFont: true, onClick }).setDepth(depth);
    this.zoomOut = new RoundButton(this, '−', zoom(-1)).setDepth(depth);
    this.zoomIn = new RoundButton(this, '+', zoom(1)).setDepth(depth);
    this.zoomLabel = button('100%', 'grey', zoom(0));
    this.mapButton = button('Map', 'blue', () => {
      this.setSettingsOpen(false);
      this.setWorldMapOpen(true);
    });
    this.timeButton = button('Day', 'yellow', () => {
      bus.emit('environment-change-requested', { kind: 'time' });
    });
    // Body font: the display font draws "X" like "H".
    this.xmasButton = button('Xmas', 'green', () => {
      bus.emit('environment-change-requested', { kind: 'christmas' });
    });
    this.playersButton = button('Players: 1', 'blue', () => {
      this.setSettingsOpen(false);
      this.playerList.setVisible(true);
    });
    this.voiceButton = button('Voice', 'grey', () => {
      bus.emit('voice-toggle-requested', null);
    });
    this.exitButton = button('Leave: Areas', 'yellow', () => {
      this.setSettingsOpen(false);
      act('exit');
    });
    this.controls = CONTROLS.map(([key, label]) => ({
      key: new KeyCap(this, key, 26).setDepth(depth),
      label: this.add
        .text(0, 0, label, uiTextStyle({ fontSize: '14px' }))
        .setOrigin(0, 0.5)
        .setDepth(depth),
    }));
  }

  /** Picks one of your items to hand to a player next to you. */
  private async chooseGift(id: string, name: string): Promise<void> {
    const owned = ITEM_IDS.filter((item) => (this.items[item] ?? 0) > 0);
    if (owned.length === 0) {
      this.showToast('You have nothing to give yet: pick up coins, apples or gifts first.');
      return;
    }
    const first = owned[0] ?? 'coin';
    const result = await showForm(this.game, {
      title: `Give ${name} a gift`,
      message: 'Stand next to them to hand it over.',
      fields: [
        {
          kind: 'select',
          name: 'item',
          label: 'Gift',
          value: first,
          options: owned.map((item) => ({
            value: item,
            label: `${ITEMS[item].name} (you have ${String(this.items[item] ?? 0)})`,
          })),
        },
      ],
      submitLabel: 'Give',
      cancelLabel: 'Cancel',
    });
    if (result?.action !== 'submit') return;
    const item = owned.find((i) => i === result.values.item);
    if (item) this.services.bus.emit('gift-requested', { id, item });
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

  private createPromptAndToast(): void {
    const d = UI_DEPTH.PROMPT;
    // Tapping (or clicking) the prompt does what it says, like E: touch screens need no button.
    this.promptBg = panel(this, 0, 0, 100, 48, UiKeys.PANEL_DEPTH)
      .setDepth(d)
      .setInteractive({ useHandCursor: true })
      .on(Phaser.Input.Events.GAMEOBJECT_POINTER_DOWN, () => {
        this.services.bus.emit('touch-action', { action: 'interact' });
      });
    this.promptKey = new KeyCap(this, 'E').setDepth(d + 1);
    this.promptTap = new KeyCap(this, 'Tap').setDepth(d + 1);
    this.promptText = this.add
      .text(0, 0, '', labelStyle({ fontSize: '16px' }))
      .setOrigin(0, 0.5)
      .setDepth(d + 1);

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

  private setSettingsOpen(open: boolean): void {
    if (open === this.settingsOpen) return;
    this.settingsOpen = open;
    if (open) this.playerList.setVisible(false);
    this.settingsButton.setVariant(open ? 'yellow' : 'blue');
    this.layoutSettings();
  }

  private readonly layout = (): void => {
    const { width, height } = this.scale;

    // Minimap card (top-right); narrower on phones.
    const minMap = width < 560 ? 112 : 180;
    const cardW = Phaser.Math.Clamp(Math.round(width * 0.22), minMap, 260) + 16;
    const cardX = width - MARGIN - cardW;
    const used = this.minimap.layout(
      cardX + 8,
      MARGIN + HEADER + 8,
      cardW - 16,
      (cardW - 16) * 0.8,
    );
    let cardH = HEADER + 8 + used.height + (this.minimap.ready ? 14 : 4);
    if (this.attribution.visible) {
      this.attribution
        .setWordWrapWidth(cardW - 16, true)
        .setPosition(cardX + 8, MARGIN + HEADER + 8 + used.height + 4);
      cardH += this.attribution.height;
    }
    this.mapCard.setPosition(cardX, MARGIN).setSize(cardW, cardH);
    this.mapHeader.setPosition(cardX, MARGIN).setSize(cardW, HEADER);
    this.areaTitle.setPosition(cardX + 12, MARGIN + HEADER / 2 - 1);
    this.fitText(this.areaTitle, this.areaName, cardW - 24);

    // Settings under the card, right-aligned, with the camera button beside it; the player
    // list drops below.
    const rowY = MARGIN + cardH + 8;
    this.settingsButton.setPosition(width - MARGIN - this.settingsButton.width, rowY);
    const smallY = rowY + this.settingsButton.height - this.cameraButton.height;
    this.cameraButton
      .setPosition(width - MARGIN - this.settingsButton.width - 6 - this.cameraButton.width, smallY)
      .setVisible(this.cameraAvailable);
    // Ride sits under the Settings / Camera row.
    this.rideButton.setPosition(
      width - MARGIN - this.rideButton.width,
      rowY + this.settingsButton.height + 6,
    );
    this.layoutRideRequest();
    const listTop = rowY + this.settingsButton.height + 6 + this.rideButton.height + 8;
    const listBottom =
      this.touch?.visible === true ? height - this.touch.height - 8 : height - MARGIN;
    this.playerList.layout(width - MARGIN, listTop, Math.max(120, listBottom - listTop));

    this.touch?.layout(width, height);
    this.toastBg.setY(MARGIN + 4);
    this.layoutPrompt();
    this.layoutToast();
    this.layoutSettings();
    this.dialog.setTouch(this.touch?.visible ?? false);
    this.dialog.layout(width, this.dialogBottom());
    this.worldMap.layout(width, height);
  };

  /** Dialogs sit above the joystick on touch screens. */
  private dialogBottom(): number {
    const touch = this.touch;
    return touch?.visible === true ? this.scale.height - touch.height + 12 : this.scale.height;
  }

  /** The Settings panel: centred, its contents flowing into rows that fit its width. */
  private layoutSettings(): void {
    const { width, height } = this.scale;
    const open = this.settingsOpen;
    const keyboard = !(this.touch?.visible ?? false);
    const voice = this.voiceAvailable;

    const always = [
      this.settingsBackdrop,
      this.settingsBg,
      this.settingsTitle,
      this.avatar,
      this.playerName,
      this.statusText,
      this.sectionTitles.view,
      this.sectionTitles.world,
      this.sectionTitles.people,
      ...this.itemIcons,
      ...this.itemCounts,
    ];
    for (const obj of always) obj.setVisible(open);
    for (const b of [this.settingsClose, this.zoomOut, this.zoomIn]) b.setVisible(open);
    for (const b of [
      this.zoomLabel,
      this.mapButton,
      this.timeButton,
      this.xmasButton,
      this.playersButton,
      this.exitButton,
    ]) {
      b.setVisible(open);
    }
    this.voiceButton.setVisible(open && voice);
    this.sectionTitles.keys.setVisible(open && keyboard);
    for (const { key, label } of this.controls) {
      key.setVisible(open && keyboard);
      label.setVisible(open && keyboard);
    }
    if (!open) return;

    const pad = 16;
    const gap = 8;
    const panelW = Math.min(500, width - 24);
    const innerW = panelW - pad * 2;
    const button = (b: Button): Slot => ({
      w: b.width,
      h: b.height,
      place: (x, y) => b.setPosition(x, y),
    });
    const round = (b: RoundButton): Slot => ({
      w: b.size,
      h: b.size,
      place: (x, y) => b.setPosition(x, y),
    });
    const title = (t: Phaser.GameObjects.Text): Slot => ({
      w: innerW,
      h: 24,
      place: (x, y) => t.setPosition(x, y + 4),
    });
    const player: Slot = {
      w: innerW,
      h: 66,
      place: (x, y) => {
        this.avatar.setPosition(x, y + 4);
        this.playerName.setPosition(x + 60, y + 6);
        this.statusText.setPosition(x + 60 + this.playerName.width + 10, y + 9);
        let ix = x + 60;
        this.itemIcons.forEach((icon, k) => {
          icon.setPosition(ix - 4, y + 44);
          const count = this.itemCounts[k];
          count?.setPosition(ix + 22, y + 44);
          ix += 22 + (count?.width ?? 0) + 20;
        });
      },
    };
    const rows: Slot[][] = [
      [player],
      [title(this.sectionTitles.view)],
      [round(this.zoomOut), button(this.zoomLabel), round(this.zoomIn), button(this.mapButton)],
      [title(this.sectionTitles.world)],
      [button(this.timeButton), button(this.xmasButton)],
      [title(this.sectionTitles.people)],
      [
        button(this.playersButton),
        ...(voice ? [button(this.voiceButton)] : []),
        button(this.exitButton),
      ],
    ];
    if (keyboard) {
      rows.push([title(this.sectionTitles.keys)]);
      rows.push(
        this.controls.map(({ key, label }) => ({
          w: key.width + 6 + label.width + 10,
          h: 30,
          place: (x: number, y: number) => {
            key.setPosition(x, y);
            label.setPosition(x + key.width + 6, y + 12);
          },
        })),
      );
    }

    // Flow each row's slots left to right, wrapping at the panel's inner width.
    const flow = (apply: boolean, ox: number, oy: number): number => {
      let y = 0;
      for (const row of rows) {
        let x = 0;
        let lineH = 0;
        for (const slot of row) {
          if (x > 0 && x + slot.w > innerW) {
            x = 0;
            y += lineH + gap;
            lineH = 0;
          }
          if (apply) slot.place(ox + x, oy + y);
          x += slot.w + gap;
          lineH = Math.max(lineH, slot.h);
        }
        y += lineH + gap;
      }
      return y - gap;
    };
    const headerH = 44;
    const panelH = Math.min(height - 24, headerH + flow(false, 0, 0) + pad * 2);
    const px = Math.round((width - panelW) / 2);
    const py = Math.round(Math.max(12, (height - panelH) / 2));
    this.settingsBackdrop.setSize(width, height);
    this.settingsBg.setPosition(px, py).setSize(panelW, panelH);
    this.settingsTitle.setPosition(px + pad, py + 14);
    this.settingsClose.setPosition(px + panelW - pad - this.settingsClose.size, py + 10);
    flow(true, px + pad, py + headerH + pad / 2);
  }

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
    const touch = this.touch?.visible ?? false;
    const key = touch ? this.promptTap : this.promptKey;
    const w = 12 + key.width + 10 + this.promptText.width + 18;
    const x = Math.round((this.scale.width - w) / 2);
    const above = touch && this.touch ? this.touch.height + 24 : MARGIN + 12;
    const y = this.scale.height - above - 48;
    this.promptBg.setPosition(x, y).setSize(w, 48).setVisible(visible);
    this.promptKey.setPosition(x + 12, y + 8).setVisible(visible && !touch);
    this.promptTap.setPosition(x + 12, y + 8).setVisible(visible && touch);
    this.promptText.setPosition(x + 12 + key.width + 10, y + 21).setVisible(visible);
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
