/**
 * Calendar dates as "YYYY-MM-DD" strings and whole-day arithmetic in UTC.
 * A deadline is a date, not an instant. Keeping time zones out of it is what
 * stops a request sent at 11 pm in Vancouver from being counted a day late.
 */
export type IsoDate = string;

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== "string") return false;
  const match = ISO.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Days since 1970-01-01. */
export function toDayNumber(date: IsoDate): number {
  const match = ISO.exec(date);
  if (!match) throw new RangeError(`Not a date: ${date}`);
  return Math.round(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY_MS);
}

export function fromDayNumber(day: number): IsoDate {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export const addDays = (date: IsoDate, days: number): IsoDate => fromDayNumber(toDayNumber(date) + days);
export const daysBetween = (from: IsoDate, to: IsoDate): number => toDayNumber(to) - toDayNumber(from);

/** 0 is Sunday, 6 is Saturday. */
export const weekday = (date: IsoDate): number => (((toDayNumber(date) + 4) % 7) + 7) % 7;

export const parts = (date: IsoDate): { year: number; month: number; day: number } => ({
  year: Number(date.slice(0, 4)),
  month: Number(date.slice(5, 7)),
  day: Number(date.slice(8, 10)),
});

const pad = (n: number, width = 2) => String(n).padStart(width, "0");
export const makeDate = (year: number, month: number, day: number): IsoDate => `${pad(year, 4)}-${pad(month)}-${pad(day)}`;

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * A number of months after a day: the day with the same number in the last
 * month, or that month's last day if it has no such day.
 */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const { year, month, day } = parts(date);
  const index = year * 12 + (month - 1) + months;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return makeDate(y, m, Math.min(day, daysInMonth(y, m)));
}

/** The local calendar date of an instant. The only place a clock is read. */
export function localToday(now: Date = new Date()): IsoDate {
  return makeDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Monday, February 8, 2027". Written out, so 02/08 is never read as August 2. */
export function formatLong(date: IsoDate): string {
  const { year, month, day } = parts(date);
  return `${WEEKDAYS[weekday(date)] ?? ""}, ${MONTHS[month - 1] ?? ""} ${day}, ${year}`;
}

/** "February 8, 2027". */
export function formatDate(date: IsoDate): string {
  const { year, month, day } = parts(date);
  return `${MONTHS[month - 1] ?? ""} ${day}, ${year}`;
}
