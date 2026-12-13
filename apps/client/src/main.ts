import Phaser from 'phaser';
import './styles.css';
import { createGameConfig } from './config/gameConfig';
import { createServices } from './core/services';
import { AreaSelectScene } from './scenes/AreaSelectScene';
import { EditorScene } from './scenes/EditorScene';
import { EditorUIScene } from './scenes/EditorUIScene';
import { MapLibraryScene } from './scenes/MapLibraryScene';
import { PreloadScene } from './scenes/PreloadScene';
import { UIScene } from './scenes/UIScene';
import { WorldScene } from './scenes/WorldScene';

const FONT_TIMEOUT_MS = 3000;

/**
 * Canvas text is rasterised once, so the Kenney font must be ready before any text exists.
 * If it fails to load (offline, blocked), the game still starts with a fallback font.
 */
async function loadFonts(): Promise<void> {
  const fonts = ['16px "Kenney Future"'].map((f) => document.fonts.load(f));
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, FONT_TIMEOUT_MS));
  try {
    await Promise.race([Promise.all(fonts), timeout]);
  } catch (error: unknown) {
    console.warn('UI fonts failed to load; using fallbacks', error);
  }
}

await loadFonts();

const services = createServices();

// Order matters: later scenes render on top (UI over World, editor UI over the editor).
const game = new Phaser.Game(
  createGameConfig([
    new PreloadScene(services),
    new AreaSelectScene(services),
    new MapLibraryScene(services),
    new WorldScene(services),
    new UIScene(services),
    new EditorScene(services),
    new EditorUIScene(),
  ]),
);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    services.bus.removeAll();
    game.destroy(true);
  });
}
