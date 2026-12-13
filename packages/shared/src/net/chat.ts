import { TILE_SIZE } from '../constants/game';
import { sanitizeLabel } from '../text/sanitize';

/** Proximity text chat. */
export const CHAT = {
  MAX_LENGTH: 200,
  /** Only players this close to the speaker (px) receive a message (~12 tiles). */
  RANGE_PX: 12 * TILE_SIZE,
  /** Per player: a short burst, then a steady rate. */
  BURST: 5,
  PER_MINUTE: 30,
  /** The same message again within this window is dropped (spam). */
  REPEAT_WINDOW_MS: 15_000,
  /** Speech bubbles stay up this long (ms). */
  BUBBLE_MS: 6000,
} as const;

/** Proximity voice chat (peer-to-peer audio between nearby players). */
export const VOICE = {
  /** Players start talking to each other within this distance (px, ~10 tiles)… */
  RANGE_PX: 10 * TILE_SIZE,
  /** …and are disconnected beyond this one (hysteresis, so edges don't flap). */
  DROP_PX: 14 * TILE_SIZE,
  /** Voices fade from full volume at this distance to silence at DROP_PX. */
  FULL_VOLUME_PX: 3 * TILE_SIZE,
  /** At most this many simultaneous voice connections (the closest players win). */
  MAX_PEERS: 6,
  /** Session descriptions are small (audio only); anything bigger is refused. */
  SDP_MAX: 10_000,
  /** Per player: connection set-up messages. */
  SIGNAL_BURST: 20,
  SIGNALS_PER_MINUTE: 60,
} as const;

/**
 * A small default list of offensive words masked in chat. Operators extend it with the
 * server's CHAT_BLOCKLIST setting. Matching is whole-word and case-insensitive.
 */
export const DEFAULT_CHAT_BLOCKLIST: readonly string[] = [
  'fuck',
  'fucking',
  'shit',
  'bitch',
  'bastard',
  'asshole',
  'dick',
  'cunt',
  'slut',
  'whore',
  'madarchod',
  'behenchod',
  'bhenchod',
  'chutiya',
  'gandu',
  'randi',
];

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Builds a masking function for a word list (compiled once). */
export function chatFilter(words: readonly string[]): (text: string) => string {
  const cleaned = [
    ...new Set(words.map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2)),
  ];
  if (cleaned.length === 0) return (text) => text;
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${cleaned.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`,
    'giu',
  );
  return (text) => text.replace(pattern, (match) => '*'.repeat(Array.from(match).length));
}

const defaultFilter = chatFilter(DEFAULT_CHAT_BLOCKLIST);

/**
 * Makes a chat message safe to show: one line, no control or bidi characters, bounded length,
 * blocked words masked. Returns null when nothing is left to say.
 */
export function normalizeChatText(
  raw: string,
  filter: (text: string) => string = defaultFilter,
): string | null {
  const text = sanitizeLabel(raw.normalize('NFC'), CHAT.MAX_LENGTH);
  return text === '' ? null : filter(text);
}

/**
 * True for a session description that only negotiates audio: voice chat must never be used to
 * open a camera or a data channel with someone.
 */
export function isAudioOnlySdp(sdp: string): boolean {
  if (!sdp.startsWith('v=0')) return false;
  const media = sdp.split(/\r?\n/).filter((line) => line.startsWith('m='));
  return media.length > 0 && media.every((line) => line.startsWith('m=audio '));
}
