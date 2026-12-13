/**
 * Builds the game's art from Kenney's CC0 packs (tools/vendor/kenney) plus a few hand-drawn
 * interior tiles, and generates the hand-made Maple Town map.
 *
 *   npm run assets:generate
 */
import { generateCharacterSheet, generateProps, generateTileset, PLAYER_CHARACTER } from './art';
import { generateBackdrop } from './backdrop';
import { generateChristmasTree, generateFestiveSheet } from './festiveArt';
import { generateMapleTown } from './mapleTown';
import { generateEmotes, generateNpcSheet } from './peopleArt';
import { generatePlaceIcons } from './placeArt';
import { copyUiAssets } from './uiAssets';

generateTileset();
generateCharacterSheet('sprites/player.png', PLAYER_CHARACTER);
generateProps();
generateNpcSheet();
generateEmotes();
generateFestiveSheet();
generateChristmasTree();
generatePlaceIcons();
copyUiAssets();
generateBackdrop();
generateMapleTown();
