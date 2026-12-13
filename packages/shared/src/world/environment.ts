import { z } from 'zod';

/** Lighting and mood of the world: from the world clock online, chosen by the player offline. */
export const TIMES_OF_DAY = ['day', 'evening', 'night'] as const;
export type TimeOfDay = (typeof TIMES_OF_DAY)[number];

export interface Environment {
  readonly timeOfDay: TimeOfDay;
  /** Christmas decorations, the festive plaza and its people. */
  readonly christmas: boolean;
}

const environmentSchema = z.object({
  timeOfDay: z.enum(TIMES_OF_DAY),
  christmas: z.boolean(),
});

/** Defaults: daytime, with Christmas switched on during December. */
export function defaultEnvironment(now: Date = new Date()): Environment {
  return { timeOfDay: 'day', christmas: now.getMonth() === 11 };
}

/** Parses stored settings (untrusted, e.g. from localStorage); falls back to defaults. */
export function parseEnvironment(json: unknown, now: Date = new Date()): Environment {
  const result = environmentSchema.safeParse(json);
  return result.success ? result.data : defaultEnvironment(now);
}

export function nextTimeOfDay(current: TimeOfDay): TimeOfDay {
  const i = TIMES_OF_DAY.indexOf(current);
  return TIMES_OF_DAY[(i + 1) % TIMES_OF_DAY.length] ?? 'day';
}

export const TIME_OF_DAY_LABELS: Readonly<Record<TimeOfDay, string>> = {
  day: 'Day',
  evening: 'Evening',
  night: 'Night',
};

/** The online world runs on Hyderabad time. */
export const WORLD_TIME_ZONE = 'Asia/Kolkata';

/** Minutes after midnight when each part of the day starts (dusk and dawn count as evening). */
const DAY_STARTS = 6 * 60 + 30;
const EVENING_STARTS = 17 * 60 + 30;
const NIGHT_STARTS = 20 * 60;
const DAWN_STARTS = 5 * 60 + 30;

export interface WorldClock {
  /** 0-1439. */
  readonly minuteOfDay: number;
  /** 1-12. */
  readonly month: number;
  readonly day: number;
}

/** Wall-clock time in a time zone (default: the world's). */
export function worldClock(now: Date, timeZone: string = WORLD_TIME_ZONE): WorldClock {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hourCycle: 'h23',
    hour: 'numeric',
    minute: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { minuteOfDay: get('hour') * 60 + get('minute'), month: get('month'), day: get('day') };
}

export function timeOfDayAt(minuteOfDay: number): TimeOfDay {
  if (minuteOfDay >= NIGHT_STARTS || minuteOfDay < DAWN_STARTS) return 'night';
  if (minuteOfDay >= EVENING_STARTS || minuteOfDay < DAY_STARTS) return 'evening';
  return 'day';
}

/** The shared online environment: Hyderabad's time of day, and Christmas through December. */
export function environmentAt(now: Date, timeZone: string = WORLD_TIME_ZONE): Environment {
  const clock = worldClock(now, timeZone);
  return { timeOfDay: timeOfDayAt(clock.minuteOfDay), christmas: clock.month === 12 };
}

/** "9:05 PM" for a minute of the day. */
export function formatClock(minuteOfDay: number): string {
  const h = Math.floor(minuteOfDay / 60) % 24;
  const m = minuteOfDay % 60;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
