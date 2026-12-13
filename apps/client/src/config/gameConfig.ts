import Phaser from 'phaser';

export function createGameConfig(
  scenes: Phaser.Types.Scenes.SceneType[],
): Phaser.Types.Core.GameConfig {
  return {
    type: Phaser.AUTO,
    parent: 'game-root',
    backgroundColor: '#1b1d23',
    pixelArt: true,
    // The 3D world is drawn behind the game canvas; empty parts of it stay see-through.
    transparent: true,
    banner: import.meta.env.DEV,
    disableContextMenu: true,
    scale: {
      mode: Phaser.Scale.RESIZE,
      autoCenter: Phaser.Scale.NO_CENTER,
    },
    input: { keyboard: true, mouse: true, touch: true, gamepad: false },
    // No audio yet; avoids creating an AudioContext before the user interacts.
    audio: { noAudio: true },
    scene: scenes,
  };
}
