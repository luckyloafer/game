import Phaser from 'phaser';
import { parseAreaManifest } from '@lifesim/shared';
import { AssetKeys, AssetPaths, ICON_SIZE, SPRITE_FRAME_SIZE } from '../config/assets';
import { SceneKeys } from '../config/constants';
import type { GameServices } from '../core/services';
import { COLORS, headingStyle, UI_FILES, UiKeys, uiTextStyle } from '../ui/theme';

/**
 * Loads shared assets and the area manifest, then opens the area picker
 * (or jumps straight into an area when the URL has a valid `?area=<id>`).
 */
export class PreloadScene extends Phaser.Scene {
  private failed = false;

  constructor(private readonly services: GameServices) {
    super({ key: SceneKeys.PRELOAD });
  }

  preload(): void {
    this.failed = false;
    this.createProgressBar();

    this.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, (file: Phaser.Loader.File) => {
      this.failed = true;
      console.error(`Failed to load asset "${file.key}" from ${file.src}`);
    });

    this.load.image(AssetKeys.TILESET_WORLD, AssetPaths.TILESET_WORLD);
    this.load.json(AssetKeys.AREA_MANIFEST, AssetPaths.AREA_MANIFEST);
    const frame = { frameWidth: SPRITE_FRAME_SIZE, frameHeight: SPRITE_FRAME_SIZE };
    this.load.spritesheet(AssetKeys.PLAYER, AssetPaths.PLAYER, frame);
    this.load.spritesheet(AssetKeys.PLAYER_FEMALE, AssetPaths.PLAYER_FEMALE, frame);
    this.load.spritesheet(AssetKeys.NPCS, AssetPaths.NPCS, frame);
    this.load.spritesheet(AssetKeys.EMOTES, AssetPaths.EMOTES, frame);
    this.load.spritesheet(AssetKeys.FESTIVE, AssetPaths.FESTIVE, frame);
    this.load.image(AssetKeys.XMAS_TREE, AssetPaths.XMAS_TREE);
    this.load.spritesheet(AssetKeys.PROPS, AssetPaths.PROPS, frame);
    this.load.spritesheet(AssetKeys.ICONS, AssetPaths.ICONS, {
      frameWidth: ICON_SIZE,
      frameHeight: ICON_SIZE,
    });
    this.load.image(AssetKeys.BACKDROP, AssetPaths.BACKDROP);
    for (const [name, key] of Object.entries(UiKeys) as [keyof typeof UiKeys, string][]) {
      this.load.image(key, AssetPaths.UI_DIR + UI_FILES[name]);
    }
  }

  create(): void {
    if (this.failed) {
      this.showError('Some game files failed to load. Please refresh the page.');
      return;
    }
    try {
      this.services.areas.set(parseAreaManifest(this.cache.json.get(AssetKeys.AREA_MANIFEST)));
    } catch (error: unknown) {
      console.error(error);
      this.showError('The list of areas is invalid. Please refresh the page.');
      return;
    }

    const requested = new URLSearchParams(window.location.search).get('area');
    if (requested !== null && this.services.areas.get(requested)) {
      this.scene.start(SceneKeys.WORLD, { areaId: requested });
    } else {
      this.scene.start(SceneKeys.AREA_SELECT);
    }
  }

  private createProgressBar(): void {
    const { width, height } = this.scale;
    const barWidth = Math.min(360, width - 64);
    const x = Math.round((width - barWidth) / 2);
    const y = Math.round(height / 2);
    const bar = this.add.graphics();
    const label = this.add
      .text(width / 2, y - 34, 'LifeSim', headingStyle({ fontSize: '28px', color: COLORS.white }))
      .setOrigin(0.5);

    this.load.on(Phaser.Loader.Events.PROGRESS, (progress: number) => {
      bar
        .clear()
        .fillStyle(0x146587, 1)
        .fillRoundedRect(x, y, barWidth, 22, 6)
        .fillStyle(0x36bdf7, 1)
        .fillRoundedRect(x + 4, y + 4, Math.max(14, (barWidth - 8) * progress), 14, 4);
    });
    this.load.once(Phaser.Loader.Events.COMPLETE, () => {
      bar.destroy();
      label.destroy();
    });
  }

  private showError(message: string): void {
    const { width, height } = this.scale;
    this.add
      .text(width / 2, height / 2, message, uiTextStyle({ color: '#ff8a80', align: 'center' }))
      .setOrigin(0.5);
  }
}
