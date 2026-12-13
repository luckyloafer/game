import type Phaser from 'phaser';

/**
 * Kenney Future (CC0) for headings, buttons and labels — it is an all-caps display face, so
 * longer body text uses the platform's UI sans for readability.
 */
export const FONTS = {
  heading: '"Kenney Future", "Trebuchet MS", sans-serif',
  body: '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif',
} as const;

export const COLORS = {
  ink: '#33364a',
  muted: '#6b6f85',
  white: '#ffffff',
  blue: '#1c9fd7',
  green: '#2fa36b',
  yellow: '#f5c33b',
  shadow: '#1b1d2699',
} as const;

/** Texture keys of the Kenney UI pack images (see assets/ui). */
export const UiKeys = {
  PANEL: 'ui-panel',
  PANEL_DEPTH: 'ui-panel-depth',
  BUTTON_BLUE: 'ui-button-blue',
  BUTTON_GREY: 'ui-button-grey',
  BUTTON_YELLOW: 'ui-button-yellow',
  BUTTON_GREEN: 'ui-button-green',
  ROUND_BLUE: 'ui-round-blue',
  ROUND_GREY: 'ui-round-grey',
  KEY: 'ui-key',
  HEADER_BLUE: 'ui-header-blue',
  DIVIDER: 'ui-divider',
} as const;

export const UI_FILES: Readonly<Record<keyof typeof UiKeys, string>> = {
  PANEL: 'panel.png',
  PANEL_DEPTH: 'panel-depth.png',
  BUTTON_BLUE: 'button-blue.png',
  BUTTON_GREY: 'button-grey.png',
  BUTTON_YELLOW: 'button-yellow.png',
  BUTTON_GREEN: 'button-green.png',
  ROUND_BLUE: 'round-blue.png',
  ROUND_GREY: 'round-grey.png',
  KEY: 'key.png',
  HEADER_BLUE: 'header-blue.png',
  DIVIDER: 'divider.png',
};

/** Draw order of HUD layers within the UI scene. */
export const UI_DEPTH = {
  HUD: 0,
  MINIMAP: 10,
  PROMPT: 20,
  PLAYER_LIST: 30,
  DIALOG: 50,
  SETTINGS: 60,
  MAP_OVERLAY: 100,
} as const;

/**
 * Text style. Resolution stays at 1: in RESIZE mode the canvas is CSS-pixel sized and
 * pixelArt uses NEAREST filtering, so a higher resolution would be downsampled unevenly.
 */
export function uiTextStyle(
  overrides: Phaser.Types.GameObjects.Text.TextStyle = {},
): Phaser.Types.GameObjects.Text.TextStyle {
  return {
    fontFamily: FONTS.body,
    fontSize: '16px',
    color: COLORS.ink,
    ...overrides,
  };
}

export function headingStyle(
  overrides: Phaser.Types.GameObjects.Text.TextStyle = {},
): Phaser.Types.GameObjects.Text.TextStyle {
  return uiTextStyle({ fontFamily: FONTS.heading, ...overrides });
}

/**
 * Bold body font for names and messages that come from data or the player (place names, map
 * names, prompts, toasts). Kenney Future is for fixed labels: at small canvas sizes its K and X
 * become hard to tell from H.
 */
export function labelStyle(
  overrides: Phaser.Types.GameObjects.Text.TextStyle = {},
): Phaser.Types.GameObjects.Text.TextStyle {
  return uiTextStyle({ fontStyle: 'bold', ...overrides });
}
