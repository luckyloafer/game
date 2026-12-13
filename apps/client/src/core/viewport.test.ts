import { describe, expect, it } from 'vitest';
import { computeWorldZoom, defaultZoomIndex, stepZoomIndex, ZOOM_LEVELS } from './viewport';

describe('computeWorldZoom', () => {
  it('picks the largest integer zoom that fits the reference view', () => {
    expect(computeWorldZoom(1024, 768)).toBe(2);
    expect(computeWorldZoom(1920, 1080)).toBe(3);
    expect(computeWorldZoom(2560, 1440)).toBe(4);
  });

  it('never goes below 1x on tiny screens', () => {
    expect(computeWorldZoom(320, 200)).toBe(1);
  });
});

describe('zoom steps', () => {
  it('starts at the auto zoom level', () => {
    expect(ZOOM_LEVELS[defaultZoomIndex(1920, 1080)]).toBe(3);
    expect(ZOOM_LEVELS[defaultZoomIndex(9999, 9999)]).toBe(4);
  });

  it('clamps at the most zoomed-out and zoomed-in levels', () => {
    expect(stepZoomIndex(0, -1)).toBe(0);
    expect(stepZoomIndex(ZOOM_LEVELS.length - 1, 1)).toBe(ZOOM_LEVELS.length - 1);
    expect(ZOOM_LEVELS[stepZoomIndex(defaultZoomIndex(1024, 768), -1)]).toBe(1);
  });
});
