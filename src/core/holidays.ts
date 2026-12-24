import { addDays, makeDate, parts, weekday, type IsoDate } from "./dates.js";
import { LAW, type CalendarId, type HolidayRule } from "./law.js";

/**
 * Which days a statute does not count. The lists come from src/data/law.json,
 * where each holiday names the passage that makes it one. This file only
 * turns "the third Monday of February" into a date.
 */

/** Easter Sunday in the Gregorian calendar (the anonymous Gregorian algorithm). */
export function easterSunday(year: number): IsoDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return makeDate(year, month, day);
}

function dateOf(rule: HolidayRule, year: number): IsoDate {
  const month = rule.month ?? 1;
  const day = rule.day ?? 1;
  switch (rule.rule) {
    case "fixed":
      return makeDate(year, month, day);
    case "fixed_not_sunday": {
      // Holidays Act, s. 2: when July 1 is a Sunday, the holiday is July 2.
      const date = makeDate(year, month, day);
      return weekday(date) === 0 ? addDays(date, 1) : date;
    }
    case "easter":
      return addDays(easterSunday(year), rule.offset ?? 0);
    case "nth_monday": {
      const first = makeDate(year, month, 1);
      const toMonday = (8 - weekday(first)) % 7;
      return addDays(first, toMonday + 7 * ((rule.n ?? 1) - 1));
    }
    case "monday_before": {
      // "The first Monday immediately preceding May 25": never May 25 itself.
      const anchor = makeDate(year, month, day);
      const back = weekday(anchor) === 1 ? 7 : (weekday(anchor) + 6) % 7;
      return addDays(anchor, -back);
    }
  }
}

export interface Holiday {
  date: IsoDate;
  id: string;
  name: string;
  basis: string[];
  unclear?: string;
}

const cache = new Map<string, Map<IsoDate, Holiday>>();

/** The named holidays of one year, by date. */
export function holidaysIn(calendar: CalendarId, year: number): Map<IsoDate, Holiday> {
  const key = `${calendar}:${year}`;
  let found = cache.get(key);
  if (!found) {
    found = new Map();
    for (const rule of LAW.calendars[calendar].holidays) {
      const date = dateOf(rule, year);
      found.set(date, { date, id: rule.id, name: rule.name, basis: rule.basis, ...(rule.unclear ? { unclear: rule.unclear } : {}) });
    }
    cache.set(key, found);
  }
  return found;
}

export function namedHoliday(calendar: CalendarId, date: IsoDate): Holiday | undefined {
  return holidaysIn(calendar, parts(date).year).get(date);
}

/** Why a date is not counted, or null if it is an ordinary day. */
export function notCounted(calendar: CalendarId, date: IsoDate): { reason: "saturday" | "sunday" | "holiday"; holiday?: Holiday } | null {
  const holiday = namedHoliday(calendar, date);
  if (holiday) return { reason: "holiday", holiday };
  const weekly = LAW.calendars[calendar].weekly;
  const day = weekday(date);
  if (day === 0 && weekly.includes("sunday")) return { reason: "sunday" };
  if (day === 6 && weekly.includes("saturday")) return { reason: "saturday" };
  return null;
}
