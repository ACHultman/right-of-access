import { describe, expect, it } from "vitest";

import { addDays, addMonths, formatLong, isIsoDate, weekday } from "../src/core/dates.js";
import { easterSunday, holidaysIn, notCounted } from "../src/core/holidays.js";

/**
 * Holiday dates checked by hand against a calendar, not against the code.
 * The rules behind them are in src/data/law.json with their sources.
 */
const BC: Record<number, Record<string, string>> = {
  2024: { new_year: "2024-01-01", family_day: "2024-02-19", good_friday: "2024-03-29", easter_monday: "2024-04-01", victoria_day: "2024-05-20", canada_day: "2024-07-01", bc_day: "2024-08-05", labour_day: "2024-09-02", truth_reconciliation: "2024-09-30", thanksgiving: "2024-10-14", remembrance_day: "2024-11-11", christmas: "2024-12-25", december_26: "2024-12-26" },
  2025: { new_year: "2025-01-01", family_day: "2025-02-17", good_friday: "2025-04-18", easter_monday: "2025-04-21", victoria_day: "2025-05-19", canada_day: "2025-07-01", bc_day: "2025-08-04", labour_day: "2025-09-01", truth_reconciliation: "2025-09-30", thanksgiving: "2025-10-13", remembrance_day: "2025-11-11", christmas: "2025-12-25", december_26: "2025-12-26" },
  2026: { new_year: "2026-01-01", family_day: "2026-02-16", good_friday: "2026-04-03", easter_monday: "2026-04-06", victoria_day: "2026-05-18", canada_day: "2026-07-01", bc_day: "2026-08-03", labour_day: "2026-09-07", truth_reconciliation: "2026-09-30", thanksgiving: "2026-10-12", remembrance_day: "2026-11-11", christmas: "2026-12-25", december_26: "2026-12-26" },
  2027: { new_year: "2027-01-01", family_day: "2027-02-15", good_friday: "2027-03-26", easter_monday: "2027-03-29", victoria_day: "2027-05-24", canada_day: "2027-07-01", bc_day: "2027-08-02", labour_day: "2027-09-06", truth_reconciliation: "2027-09-30", thanksgiving: "2027-10-11", remembrance_day: "2027-11-11", christmas: "2027-12-25", december_26: "2027-12-26" },
};

describe("dates", () => {
  it("knows what day of the week a date is", () => {
    expect(weekday("2026-12-24")).toBe(4); // a Thursday
    expect(weekday("2027-01-01")).toBe(5);
    expect(weekday("2024-02-29")).toBe(4);
    expect(formatLong("2027-02-08")).toBe("Monday, February 8, 2027");
  });

  it("refuses days that do not exist", () => {
    expect(isIsoDate("2027-02-29")).toBe(false);
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2027-13-01")).toBe(false);
    expect(isIsoDate("27-01-01")).toBe(false);
    expect(isIsoDate(20270101)).toBe(false);
  });

  it("adds days across months, years and leap days", () => {
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });

  it("adds months the way the federal Interpretation Act says: same day number, or the month's last day", () => {
    expect(addMonths("2027-02-03", 6)).toBe("2027-08-03");
    expect(addMonths("2027-08-31", 6)).toBe("2028-02-29");
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonths("2027-10-15", 6)).toBe("2028-04-15");
  });
});

describe("holidays", () => {
  it("finds Easter", () => {
    expect([2024, 2025, 2026, 2027, 2028, 2029, 2030].map(easterSunday)).toEqual(["2024-03-31", "2025-04-20", "2026-04-05", "2027-03-28", "2028-04-16", "2029-04-01", "2030-04-21"]);
  });

  it.each(Object.keys(BC).map(Number))("lists the BC holidays of %i on the right dates", (year) => {
    const found = Object.fromEntries([...holidaysIn("bc", year).values()].map((holiday) => [holiday.id, holiday.date]));
    expect(found).toEqual(BC[year]);
  });

  it("lists the federal holidays: the BC ones without Family Day, British Columbia Day and December 26", () => {
    const expected = { ...BC[2027] };
    delete expected.family_day;
    delete expected.bc_day;
    delete expected.december_26;
    expect(Object.fromEntries([...holidaysIn("federal", 2027).values()].map((holiday) => [holiday.id, holiday.date]))).toEqual(expected);
  });

  it("moves Canada Day to July 2 when July 1 is a Sunday, and only then", () => {
    expect(weekday("2029-07-01")).toBe(0);
    expect(holidaysIn("bc", 2029).get("2029-07-02")?.id).toBe("canada_day");
    expect(holidaysIn("bc", 2029).has("2029-07-01")).toBe(false);
    // A Saturday July 1 stays put: the Holidays Act only speaks of Sunday.
    expect(weekday("2028-07-01")).toBe(6);
    expect(holidaysIn("federal", 2028).get("2028-07-01")?.id).toBe("canada_day");
  });

  it("puts Victoria Day a full week back when May 25 is itself a Monday", () => {
    expect(weekday("2026-05-25")).toBe(1);
    expect(holidaysIn("federal", 2026).get("2026-05-18")?.id).toBe("victoria_day");
  });

  it("does not count Saturday in BC, and does count it federally", () => {
    expect(notCounted("bc", "2027-01-09")).toEqual({ reason: "saturday" });
    expect(notCounted("federal", "2027-01-09")).toBeNull();
    expect(notCounted("bc", "2027-01-10")).toEqual({ reason: "sunday" });
    expect(notCounted("federal", "2027-01-10")).toEqual({ reason: "sunday" });
    expect(notCounted("bc", "2027-01-11")).toBeNull();
  });

  it("marks Thanksgiving as resting on a proclamation I did not read", () => {
    expect(holidaysIn("bc", 2027).get("2027-10-11")?.unclear).toBe("thanksgiving_proclamation");
    expect(holidaysIn("federal", 2027).get("2027-10-11")?.unclear).toBe("thanksgiving_proclamation");
  });
});
