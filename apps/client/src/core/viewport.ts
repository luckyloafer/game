/**
 * Reference view (CSS px) used to pick an integer zoom so pixel art stays crisp.
 * e.g. 1024x768 → 2x, 1366x768 → 2x, 1920x1080 → 3x, 2560x1440 → 4x.
 */
const REFERENCE_VIEW = { width: 480, height: 320 } as const;

/** Zoom steps offered to the player. Below 1x lets you survey large real-world areas. */
export const ZOOM_LEVELS = [0.25, 0.5, 1, 2, 3, 4] as const;

export function computeWorldZoom(viewWidth: number, viewHeight: number): number {
  const fit = Math.min(viewWidth / REFERENCE_VIEW.width, viewHeight / REFERENCE_VIEW.height);
  return Math.max(1, Math.floor(fit));
}

/** Index into ZOOM_LEVELS of the default (largest level not above the auto zoom). */
export function defaultZoomIndex(viewWidth: number, viewHeight: number): number {
  const auto = computeWorldZoom(viewWidth, viewHeight);
  let index = 0;
  ZOOM_LEVELS.forEach((level, i) => {
    if (level <= auto) index = i;
  });
  return index;
}

/** Moves one zoom step in or out, clamped to the available levels. */
export function stepZoomIndex(index: number, step: -1 | 1): number {
  return Math.min(ZOOM_LEVELS.length - 1, Math.max(0, index + step));
}
