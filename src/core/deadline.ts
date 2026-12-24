import { addDays, addMonths, daysBetween, isIsoDate, toDayNumber, type IsoDate } from "./dates.js";
import { namedHoliday, notCounted, type Holiday } from "./holidays.js";
import { LAW, regime, type CalendarId, type DayType, type RecourseWindow, type RegimeId, type RequestKind, type TimeRule } from "./law.js";

/**
 * The deadline arithmetic. Every number comes from src/data/law.json; this file
 * holds only the two ways of counting.
 *
 * Federal Acts (PIPEDA, Privacy Act): calendar days. The day of receipt is
 * not counted. If the last day is a holiday the time runs to the next day
 * that is not one. Saturday is not a holiday in the federal definition.
 *
 * BC Acts (PIPA, FIPPA): "day" does not include a holiday or a Saturday, and
 * Sunday is a holiday. Counting starts the day after receipt and only days
 * that count are counted, so the last day is always a day that counts.
 *
 * When something is uncertain the code takes the later date, so that the
 * tool never tells someone an organization is late a day before it is.
 */

export class DeadlineError extends Error {
  override name = "DeadlineError";
  constructor(
    readonly code: "bad_date" | "out_of_range" | "received_before_sent",
    message: string,
  ) {
    super(message);
  }
}

export interface DeadlineInput {
  regime: RegimeId;
  kind: RequestKind;
  /** The day the request left the requester. */
  sentOn: IsoDate;
  /** The day the organization received it. Left out: the day it was sent is used, and the result says so. */
  receivedOn?: IsoDate | undefined;
  /**
   * An extension the organization has claimed. `true`: the longest one it can
   * take on its own. A date: the new date the organization gave.
   */
  extension?: true | IsoDate | undefined;
}

export interface Step {
  /** A key in the locale file, under "step.". */
  key: string;
  params: Record<string, string | number>;
  /** Statement ids in src/data/law.json that support this step. */
  basis: string[];
}

export interface DeadlineResult {
  regime: RegimeId;
  kind: RequestKind;
  /** The day counting is measured from. It is not itself counted. */
  receivedOn: IsoDate;
  /** True when `receivedOn` was not given and the sent date stands in for it. */
  receiptAssumed: boolean;
  dayType: DayType;
  /** The statutory period. null: the statute sets none that I could find. */
  days: number | null;
  /** Last day for a response with no extension. */
  baseDueOn: IsoDate | null;
  /** Last day if the organization takes the longest extension it can take on its own. null: no such extension. */
  longestExtensionDueOn: IsoDate | null;
  /** Last day for the organization to tell the requester about an extension. null: the statute sets no such day. */
  extensionNoticeBy: IsoDate | null;
  /** The last day that applies now: the base, or the extension that was claimed. */
  dueOn: IsoDate | null;
  extended: boolean;
  /** Holidays that fell inside the count (BC) or moved the last day (federal). */
  holidays: Holiday[];
  /** When no answer comes: the first day a complaint or review can rest on silence, and the last day to file if there is one. */
  recourse: { kind: "complaint" | "review"; from: IsoDate | null; until: IsoDate | null; basis: string[]; unclear?: string };
  steps: Step[];
  /** Ids from `unclear` in src/data/law.json that apply to this result. */
  unclear: string[];
}

function assertDate(value: IsoDate, what: string): void {
  if (!isIsoDate(value)) throw new DeadlineError("bad_date", `${what} is not a date in YYYY-MM-DD form: ${JSON.stringify(value)}.`);
  if (value < LAW.supportedDates.from || value > LAW.supportedDates.to) {
    throw new DeadlineError("out_of_range", `${what} ${value} is outside ${LAW.supportedDates.from} to ${LAW.supportedDates.to}, the dates whose holiday rules I have checked.`);
  }
}

/** Federal: move a last day that is a holiday to the next day that is not. */
export function rollForward(calendar: CalendarId, date: IsoDate): { date: IsoDate; skipped: Holiday[]; sundays: number } {
  const skipped: Holiday[] = [];
  let sundays = 0;
  let current = date;
  for (;;) {
    const off = notCounted(calendar, current);
    if (!off) return { date: current, skipped, sundays };
    if (off.holiday) skipped.push(off.holiday);
    else sundays++;
    current = addDays(current, 1);
  }
}

/** BC: the nth counted day after `from`. `from` itself is never counted. */
export function addCountedDays(calendar: CalendarId, from: IsoDate, days: number): { date: IsoDate; skipped: Holiday[] } {
  const skipped: Holiday[] = [];
  let current = from;
  let counted = 0;
  while (counted < days) {
    current = addDays(current, 1);
    const off = notCounted(calendar, current);
    if (!off) counted++;
    else if (off.holiday) skipped.push(off.holiday);
  }
  return { date: current, skipped };
}

function addPeriod(calendar: CalendarId, dayType: DayType, from: IsoDate, days: number): { date: IsoDate; holidays: Holiday[]; rolled: boolean; raw: IsoDate } {
  if (dayType === "business") {
    const { date, skipped } = addCountedDays(calendar, from, days);
    return { date, holidays: skipped, rolled: false, raw: date };
  }
  const raw = addDays(from, days);
  const { date, skipped } = rollForward(calendar, raw);
  return { date, holidays: skipped, rolled: date !== raw, raw };
}

function windowEnd(calendar: CalendarId, from: IsoDate, window: RecourseWindow): IsoDate | null {
  if (!window.limit) return null;
  if ("months" in window.limit) return rollForward(calendar, addMonths(from, window.limit.months)).date;
  return addPeriod(calendar, window.limit.dayType, from, window.limit.days).date;
}

export function computeDeadline(input: DeadlineInput): DeadlineResult {
  const law = regime(input.regime);
  const rule: TimeRule = law[input.kind];
  const calendar = law.calendar;

  assertDate(input.sentOn, "The sent date");
  if (input.receivedOn !== undefined) {
    assertDate(input.receivedOn, "The received date");
    if (input.receivedOn < input.sentOn) {
      throw new DeadlineError("received_before_sent", `The received date ${input.receivedOn} is before the sent date ${input.sentOn}.`);
    }
  }
  const receivedOn = input.receivedOn ?? input.sentOn;
  const receiptAssumed = input.receivedOn === undefined;

  const steps: Step[] = [];
  const unclear = new Set<string>();
  const holidays: Holiday[] = [];
  const note = (found: Holiday[]) => {
    for (const holiday of found) {
      if (!holidays.some((h) => h.date === holiday.date)) holidays.push(holiday);
      if (holiday.unclear) unclear.add(holiday.unclear);
    }
  };

  steps.push({ key: receiptAssumed ? "start_assumed" : "start", params: { date: receivedOn }, basis: [] });
  if (receiptAssumed) unclear.add("receipt_date");
  if (rule.unclear) unclear.add(rule.unclear);

  let baseDueOn: IsoDate | null = null;
  let longestExtensionDueOn: IsoDate | null = null;
  let extensionNoticeBy: IsoDate | null = null;

  if (rule.days === null) {
    steps.push({ key: "no_period", params: { law: law.short }, basis: rule.basis });
  } else {
    const base = addPeriod(calendar, rule.dayType, receivedOn, rule.days);
    baseDueOn = base.date;
    note(base.holidays);
    if (rule.dayType === "business") {
      steps.push({ key: "count_business", params: { days: rule.days, law: law.short, first: addCountedDays(calendar, receivedOn, 1).date }, basis: [...rule.basis, ...rule.counting] });
      if (base.holidays.length > 0) {
        steps.push({ key: "skipped_holidays", params: { count: base.holidays.length, list: base.holidays.map((h) => `${h.name} (${h.date})`).join(", ") }, basis: LAW.calendars[calendar].basis });
      }
      unclear.add("proclaimed_holidays");
      unclear.add("clock_pauses");
    } else {
      steps.push({ key: "count_calendar", params: { days: rule.days, law: law.short, first: addDays(receivedOn, 1), raw: base.raw }, basis: [...rule.basis, ...rule.counting.filter((id) => id !== "interp_fed.holiday_roll")] });
      if (base.rolled) {
        steps.push({ key: "rolled", params: { raw: base.raw, date: base.date, why: describeOff(calendar, base.raw) }, basis: ["interp_fed.holiday_roll", "interp_fed.holiday"] });
      }
      unclear.add("federal_provincial_holidays");
    }
    steps.push({ key: "base_due", params: { date: base.date }, basis: rule.basis });

    if (rule.extension) {
      const longest = addPeriod(calendar, rule.dayType, receivedOn, rule.days + rule.extension.days);
      longestExtensionDueOn = longest.date;
      if (rule.extension.notice) {
        const from = rule.extension.notice.from === "request" ? input.sentOn : receivedOn;
        extensionNoticeBy = addPeriod(calendar, rule.dayType, from, rule.extension.notice.days).date;
        if (rule.extension.notice.from === "request") unclear.add("pipeda_extension_notice_start");
      }
      unclear.add("longer_extensions");
    }
  }

  let dueOn = baseDueOn;
  let extended = false;
  if (input.extension !== undefined && baseDueOn !== null) {
    if (input.extension === true) {
      if (longestExtensionDueOn !== null && rule.extension) {
        dueOn = longestExtensionDueOn;
        extended = true;
        const longest = addPeriod(calendar, rule.dayType, receivedOn, (rule.days ?? 0) + rule.extension.days);
        note(longest.holidays);
        steps.push({ key: "extended_longest", params: { days: rule.extension.days, date: longestExtensionDueOn, total: (rule.days ?? 0) + rule.extension.days }, basis: rule.extension.basis });
      } else {
        steps.push({ key: "no_extension", params: { law: law.short }, basis: rule.basis });
      }
    } else {
      assertDate(input.extension, "The extended date");
      if (input.extension <= baseDueOn) {
        // A "new date" that is not later than the statutory one changes nothing. Keep the later date.
        steps.push({ key: "extended_earlier", params: { date: input.extension, base: baseDueOn }, basis: rule.basis });
      } else {
        dueOn = input.extension;
        extended = true;
        const beyond = longestExtensionDueOn === null || input.extension > longestExtensionDueOn;
        steps.push({
          key: !rule.extension ? "extended_unprovided" : beyond ? "extended_beyond" : "extended_given",
          params: { date: input.extension, longest: longestExtensionDueOn ?? "", law: law.short },
          basis: rule.extension ? [...rule.extension.basis, ...(beyond ? rule.extension.longer : [])] : rule.basis,
        });
      }
    }
  }

  const window = law.recourse.afterNoResponse;
  const from = dueOn === null ? null : addDays(dueOn, 1);
  const until = dueOn === null ? null : windowEnd(calendar, dueOn, window);
  if (window.unclear) unclear.add(window.unclear);
  if (dueOn !== null) {
    steps.push({
      key: until ? "recourse_until" : window.unclear ? "recourse_no_limit_found" : "recourse_no_limit",
      params: { from: from ?? "", until: until ?? "", regulator: LAW.regulators[law.regulator].short, kind: law.recourse.kind },
      basis: [...rule.deemedRefusal, ...window.basis],
    });
  }

  return {
    regime: input.regime,
    kind: input.kind,
    receivedOn,
    receiptAssumed,
    dayType: rule.dayType,
    days: rule.days,
    baseDueOn,
    longestExtensionDueOn,
    extensionNoticeBy,
    dueOn,
    extended,
    holidays: holidays.sort((a, b) => a.date.localeCompare(b.date)),
    recourse: { kind: law.recourse.kind, from, until, basis: [...rule.deemedRefusal, ...window.basis], ...(window.unclear ? { unclear: window.unclear } : {}) },
    steps,
    unclear: LAW.unclear.filter((id) => unclear.has(id)),
  };
}

function describeOff(calendar: CalendarId, date: IsoDate): string {
  return namedHoliday(calendar, date)?.name ?? "a Sunday";
}

/**
 * The last day to ask the regulator to look at a response the requester did
 * get (a refusal, or an answer they think is incomplete). null: no limit in
 * the statute that I could find.
 */
export function recourseAfterResponse(regimeId: RegimeId, respondedOn: IsoDate): { until: IsoDate | null; basis: string[]; unclear?: string } {
  assertDate(respondedOn, "The response date");
  const law = regime(regimeId);
  const window = law.recourse.afterResponse;
  return { until: windowEnd(law.calendar, respondedOn, window), basis: window.basis, ...(window.unclear ? { unclear: window.unclear } : {}) };
}

export type Standing = "waiting" | "due_today" | "overdue" | "no_deadline";

/** Where a deadline stands on a given day. A response on the last day is in time, so "overdue" starts the day after. */
export function standing(dueOn: IsoDate | null, today: IsoDate): { standing: Standing; daysLeft: number | null; daysOverdue: number | null } {
  if (dueOn === null) return { standing: "no_deadline", daysLeft: null, daysOverdue: null };
  const left = daysBetween(today, dueOn);
  if (left > 0) return { standing: "waiting", daysLeft: left, daysOverdue: null };
  if (left === 0) return { standing: "due_today", daysLeft: 0, daysOverdue: null };
  return { standing: "overdue", daysLeft: null, daysOverdue: -left };
}

/** Exposed for tests: day numbers make "is this date later" a subtraction. */
export const dayNumber = toDayNumber;
