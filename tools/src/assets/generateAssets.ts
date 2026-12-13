/**
 * Builds the game's art from Kenney's CC0 packs (tools/vendor/kenney) plus a few hand-drawn
 * interior tiles, generates the hand-made Maple Town map and prepares the 3D city-kit models.
 *
 *   npm run assets:generate
 */
import {
  generateCharacterSheet,
  generateProps,
  generateTileset,
  PLAYER_CHARACTER,
  PLAYER_CHARACTER_FEMALE,
} from './art';
import { generateBackdrop } from './backdrop';
import { buildCityModels } from './cityModels';
import { generateChristmasTree, generateFestiveSheet } from './festiveArt';
import { generateMapleTown } from './mapleTown';
import { generateEmotes, generateNpcSheet } from './peopleArt';
import { generatePlaceIcons } from './placeArt';
import { copyUiAssets } from './uiAssets';

generateTileset();
generateCharacterSheet('sprites/player.png', PLAYER_CHARACTER);
generateCharacterSheet('sprites/player-female.png', PLAYER_CHARACTER_FEMALE);
generateProps();
generateNpcSheet();
generateEmotes();
generateFestiveSheet();
generateChristmasTree();
generatePlaceIcons();
copyUiAssets();
generateBackdrop();
generateMapleTown();
await buildCityModels();
