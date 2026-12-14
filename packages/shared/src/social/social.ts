import { z } from 'zod';
import { ITEM_IDS } from '../items/items';
import { PLAYER_NAME, ROOM_CODE_PATTERN } from '../net/protocol';

/**
 * Social features shared by the client and the server: emotes, kudos, gifts, reports, private
 * party rooms, outfits and the hourly street party. Everything a client sends is validated
 * against these schemas; the server rate-limits and range-checks on top.
 */

/** Quick reactions shown over a player's head (keys 1–8, or the emote bar). */
export const EMOTES = [
  { id: 'wave', emoji: '👋', label: 'Wave' },
  { id: 'laugh', emoji: '😂', label: 'Laugh' },
  { id: 'love', emoji: '❤️', label: 'Love' },
  { id: 'dance', emoji: '💃', label: 'Dance' },
  { id: 'clap', emoji: '👏', label: 'Clap' },
  { id: 'namaste', emoji: '🙏', label: 'Namaste' },
  { id: 'follow', emoji: '👉', label: 'Follow me!' },
  { id: 'cool', emoji: '😎', label: 'Cool' },
] as const;
export type EmoteId = (typeof EMOTES)[number]['id'];
export const EMOTE_IDS = EMOTES.map((e) => e.id) as [EmoteId, ...EmoteId[]];
export const emoteOf = (id: EmoteId): (typeof EMOTES)[number] =>
  EMOTES.find((e) => e.id === id) ?? EMOTES[0];

export const SOCIAL = {
  /** Emotes reach players this close (px). */
  RANGE_PX: 420,
  /** You can hand a gift or a thumbs-up to someone this close (px). */
  GIFT_RANGE_PX: 120,
  /** How long an emote shows over a head (ms). */
  EMOTE_MS: 3000,
  EMOTE_BURST: 4,
  EMOTES_PER_MINUTE: 30,
  REPORT_REASON_MAX: 200,
  REPORTS_PER_HOUR: 10,
} as const;

export const ROOM_CODE_LENGTH = 5;
/** Letters and digits that can't be mistaken for each other (no 0/O, 1/I). */
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A fresh private-room code from `random` (0..1). */
export function makeRoomCode(random: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[Math.floor(random() * ROOM_CODE_ALPHABET.length)] ?? 'A';
  }
  return code;
}

/** Normalises a typed or linked room code; null if it isn't one. */
export function normalizeRoomCode(raw: string): string | null {
  const code = raw.trim().toUpperCase();
  return ROOM_CODE_PATTERN.test(code) ? code : null;
}

const sessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);

export const SOCIAL_CLIENT_MESSAGES = {
  EMOTE: 'emote',
  /** A thumbs-up to another player (once per player per visit). */
  KUDOS: 'kudos',
  /** Hand one of your items to a player next to you. */
  GIFT: 'gift',
  /** Report a player to the moderators. */
  REPORT: 'report',
} as const;

export const SOCIAL_SERVER_MESSAGES = {
  /** Someone nearby emoted. */
  EMOTE: 'emote',
} as const;

export const emoteSchema = z.strictObject({ emote: z.enum(EMOTE_IDS) });
export const kudosSchema = z.strictObject({ to: sessionIdSchema });
export const giftSchema = z.strictObject({ to: sessionIdSchema, item: z.enum(ITEM_IDS) });
export const reportSchema = z.strictObject({
  to: sessionIdSchema,
  reason: z.string().max(SOCIAL.REPORT_REASON_MAX),
});

export interface EmoteMessage {
  readonly from: string;
  readonly emote: EmoteId;
}
export const emoteMessageSchema = z.strictObject({
  from: z.string().max(64),
  emote: z.enum(EMOTE_IDS),
}) satisfies z.ZodType<EmoteMessage>;

/** The street party: every hour, for the first PARTY_MINUTES (world clock). */
export const PARTY_MINUTES = 5;
export const isPartyTime = (minuteOfDay: number): boolean =>
  ((Math.floor(minuteOfDay) % 60) + 60) % 60 < PARTY_MINUTES;

/** Names in invite links and summaries are clipped like everywhere else. */
export const clipName = (name: string): string =>
  Array.from(name).slice(0, PLAYER_NAME.MAX).join('');

/** What a player did during one visit, for the summary card when they leave. */
export interface VisitStats {
  readonly seconds: number;
  readonly distancePx: number;
  readonly playersMet: number;
  readonly applesThrown: number;
  readonly hits: number;
  readonly rides: number;
  readonly emotes: number;
  readonly kudos: number;
}

/** The summary as lines of text (shown on the card and shared). */
export function visitSummary(area: string, s: VisitStats): string[] {
  const minutes = Math.max(1, Math.round(s.seconds / 60));
  const metres = Math.round(s.distancePx / 32);
  const plural = (n: number, word: string) => `${String(n)} ${word}${n === 1 ? '' : 's'}`;
  const lines = [`⏱ ${String(minutes)} min in ${area}`, `🚶 ${String(metres)} m explored`];
  if (s.playersMet > 0) lines.push(`🤝 Met ${plural(s.playersMet, 'player')}`);
  if (s.applesThrown > 0) {
    lines.push(`🍎 ${plural(s.applesThrown, 'apple')} thrown, ${plural(s.hits, 'hit')}`);
  }
  if (s.rides > 0) lines.push(`🛵 ${plural(s.rides, 'scooter ride')}`);
  if (s.emotes > 0) lines.push(`😀 ${plural(s.emotes, 'emote')}`);
  if (s.kudos > 0) lines.push(`👍 ${String(s.kudos)} kudos received`);
  return lines;
}
