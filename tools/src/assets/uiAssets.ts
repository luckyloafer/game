import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CLIENT_ASSETS_DIR } from '../paths';
import { KENNEY_DIR } from './kenney';

/** Kenney UI pack images and fonts, copied as-is (they are already game-ready). */
export function copyUiAssets(): void {
  const copyDir = (from: string, to: string, ext: string) => {
    mkdirSync(to, { recursive: true });
    for (const file of readdirSync(from)) {
      if (!file.endsWith(ext)) continue;
      copyFileSync(join(from, file), join(to, file));
      console.info(`copied ${join(to, file).slice(CLIENT_ASSETS_DIR.length + 1)}`);
    }
  };
  copyDir(join(KENNEY_DIR, 'ui-pack'), join(CLIENT_ASSETS_DIR, 'ui'), '.png');
  copyDir(join(KENNEY_DIR, 'kenney-fonts'), join(CLIENT_ASSETS_DIR, 'fonts'), '.ttf');
}
