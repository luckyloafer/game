import type Phaser from 'phaser';

const FADED_ALPHA = 0.12;
const FADE_MS = 180;
/** Safety cap on a single roof flood fill (the largest DLF building is ~10k tiles). */
const MAX_ROOF_TILES = 60_000;

type Tile = Phaser.Tilemaps.Tile;

/**
 * Hides a building's roof while the player is inside it, so interiors are visible and
 * the outside keeps the "real city" look. Touching roof tiles are treated as one building.
 */
export class RoofFader {
  private faded: Tile[] = [];
  private fadedSet = new Set<Tile>();
  private running: { tween: Phaser.Tweens.Tween; tiles: Tile[]; to: number }[] = [];

  /**
   * @param onFade told which roof tiles are faded (empty when none), e.g. to switch off that
   *   building's lit windows.
   */
  constructor(
    private readonly scene: Phaser.Scene,
    private readonly layer: Phaser.Tilemaps.TilemapLayer,
    private readonly onFade: (tiles: readonly Tile[]) => void = () => undefined,
  ) {}

  /** Call whenever the player's tile changes. */
  update(tileX: number, tileY: number): void {
    const tile = this.layer.getTileAt(tileX, tileY);
    const unchanged = tile ? this.fadedSet.has(tile) : this.faded.length === 0;
    if (unchanged) return;

    // Snap any in-flight fade so overlapping animations can never fight.
    for (const r of this.running) {
      r.tween.stop();
      for (const t of r.tiles) t.alpha = r.to;
    }
    this.running = [];

    if (this.faded.length > 0) this.animate(this.faded, 1);
    this.faded = tile ? this.collect(tile) : [];
    this.fadedSet = new Set(this.faded);
    if (this.faded.length > 0) this.animate(this.faded, FADED_ALPHA);
    this.onFade(this.faded);
  }

  private collect(start: Tile): Tile[] {
    const seen = new Set<Tile>([start]);
    const stack = [start];
    while (stack.length > 0 && seen.size < MAX_ROOF_TILES) {
      const t = stack.pop();
      if (!t) break;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const n = this.layer.getTileAt(t.x + dx, t.y + dy);
        if (n && !seen.has(n)) {
          seen.add(n);
          stack.push(n);
        }
      }
    }
    return [...seen];
  }

  private animate(tiles: Tile[], to: number): void {
    const state = { a: tiles[0]?.alpha ?? 1 };
    const entry = { tiles, to, tween: undefined as unknown as Phaser.Tweens.Tween };
    entry.tween = this.scene.tweens.add({
      targets: state,
      a: to,
      duration: FADE_MS,
      ease: 'Quad.easeOut',
      onUpdate: () => {
        for (const t of tiles) t.alpha = state.a;
      },
      onComplete: () => {
        this.running = this.running.filter((r) => r !== entry);
      },
    });
    this.running.push(entry);
  }
}
