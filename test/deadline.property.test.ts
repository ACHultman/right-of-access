import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { addDays, daysBetween, weekday } from "../src/core/dates.js";
import { computeDeadline } from "../src/core/deadline.js";
import { holidaysIn, notCounted } from "../src/core/holidays.js";
import { LAW, regime, type RegimeId } from "../src/core/law.js";

/**
 * Properties that have to hold for every date, checked against an oracle
 * that is written differently from the code under test: it walks the
 * calendar one day at a time and asks a plain question of each day.
 */
const first = LAW.supportedDates.from;
const span = daysBetween(first, "2034-12-31");
const anyDate = fc.integer({ min: 0, max: span }).map((offset) => addDays(first, offset));
const federal = fc.constantFrom<RegimeId>("pipeda", "privacy_act");
const bc = fc.constantFrom<RegimeId>("bc_pipa", "bc_fippa");
const anyRegime = fc.constantFrom<RegimeId>("pipeda", "privacy_act", "bc_pipa", "bc_fippa");
const RUNS = { numRuns: 2000 };

/** The oracle's own idea of a BC holiday: a lookup in the year's list, plus the weekend. */
const bcOff = (date: string): boolean => weekday(date) === 0 || weekday(date) === 6 || holidaysIn("bc", Number(date.slice(0, 4))).has(date);
const federalOff = (date: string): boolean => weekday(date) === 0 || holidaysIn("federal", Number(date.slice(0, 4))).has(date);

describe("properties of the BC count", () => {
  it("the last day is a counted day, and exactly 30 counted days lie after receipt up to and including it", async () => {
    await fc.assert(
      fc.property(bc, anyDate, (id, receivedOn) => {
        const result = computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn });
        const due = result.baseDueOn ?? "";
        expect(bcOff(due)).toBe(false);
        let counted = 0;
        for (let day = addDays(receivedOn, 1); day <= due; day = addDays(day, 1)) if (!bcOff(day)) counted++;
        expect(counted).toBe(regime(id).access.days);
      }),
      RUNS,
    );
  });

  it("30 counted days is never fewer than 40 calendar days, and never more than 50", async () => {
    await fc.assert(
      fc.property(bc, anyDate, (id, receivedOn) => {
        const gap = daysBetween(receivedOn, computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn }).baseDueOn ?? "");
        expect(gap).toBeGreaterThanOrEqual(40);
        expect(gap).toBeLessThanOrEqual(50);
      }),
      RUNS,
    );
  });

  it("the longest extension is 60 counted days after receipt", async () => {
    await fc.assert(
      fc.property(bc, anyDate, (id, receivedOn) => {
        const due = computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn }).longestExtensionDueOn ?? "";
        let counted = 0;
        for (let day = addDays(receivedOn, 1); day <= due; day = addDays(day, 1)) if (!bcOff(day)) counted++;
        expect(counted).toBe(60);
        expect(bcOff(due)).toBe(false);
      }),
      RUNS,
    );
  });
});

describe("properties of the federal count", () => {
  it("the last day is day 30, or the first day after it that is not a Sunday or a holiday", async () => {
    await fc.assert(
      fc.property(federal, anyDate, (id, receivedOn) => {
        const due = computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn }).baseDueOn ?? "";
        let expected = addDays(receivedOn, 30);
        while (federalOff(expected)) expected = addDays(expected, 1);
        expect(due).toBe(expected);
        expect(daysBetween(receivedOn, due)).toBeGreaterThanOrEqual(30);
        // A Sunday next to a holiday moves it two days; nothing in the list moves it more than three.
        expect(daysBetween(receivedOn, due)).toBeLessThanOrEqual(33);
      }),
      RUNS,
    );
  });

  it("never moves a last day because it is a Saturday", async () => {
    await fc.assert(
      fc.property(federal, anyDate, (id, receivedOn) => {
        const raw = addDays(receivedOn, 30);
        fc.pre(weekday(raw) === 6 && !holidaysIn("federal", Number(raw.slice(0, 4))).has(raw));
        expect(computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn }).baseDueOn).toBe(raw);
      }),
      RUNS,
    );
  });
});

describe("properties of every regime", () => {
  it("a later receipt never gives an earlier last day", async () => {
    await fc.assert(
      fc.property(anyRegime, anyDate, fc.integer({ min: 1, max: 20 }), (id, receivedOn, later) => {
        const a = computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn }).baseDueOn ?? "";
        const b = computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn: addDays(receivedOn, later) }).baseDueOn ?? "";
        expect(b >= a).toBe(true);
      }),
      RUNS,
    );
  });

  it("an extension never moves the last day earlier, and the order base <= claimed <= longest holds", async () => {
    await fc.assert(
      fc.property(anyRegime, anyDate, fc.integer({ min: -10, max: 80 }), (id, receivedOn, shift) => {
        const base = computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn });
        const longest = computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn, extension: true });
        expect((longest.dueOn ?? "") > (base.dueOn ?? "")).toBe(true);
        expect(longest.dueOn).toBe(base.longestExtensionDueOn);
        const given = computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn, extension: addDays(base.dueOn ?? "", shift) });
        expect((given.dueOn ?? "") >= (base.dueOn ?? "")).toBe(true);
        expect(given.extended).toBe(shift > 0);
      }),
      RUNS,
    );
  });

  it("the regulator's door opens the day after the last day, and never closes before it opens", async () => {
    await fc.assert(
      fc.property(anyRegime, anyDate, (id, receivedOn) => {
        const result = computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn });
        expect(result.recourse.from).toBe(addDays(result.dueOn ?? "", 1));
        if (result.recourse.until !== null) expect(result.recourse.until > (result.recourse.from ?? "")).toBe(true);
      }),
      RUNS,
    );
  });

  it("the same input always gives the same answer, and the result's own account of off days agrees with the calendar", async () => {
    await fc.assert(
      fc.property(anyRegime, anyDate, (id, receivedOn) => {
        const a = computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn });
        expect(computeDeadline({ regime: id, kind: "access", sentOn: receivedOn, receivedOn })).toEqual(a);
        for (const holiday of a.holidays) expect(notCounted(regime(id).calendar, holiday.date)?.reason).toBe("holiday");
      }),
      RUNS,
    );
  });
});
