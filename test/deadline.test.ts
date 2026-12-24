import { describe, expect, it } from "vitest";

import { DeadlineError, computeDeadline, recourseAfterResponse, standing } from "../src/core/deadline.js";
import { REGIME_IDS, type RegimeId } from "../src/core/law.js";

/**
 * Worked examples. Every expected date here was counted by hand on a
 * calendar. 2027-01-01 is a Friday.
 */
const due = (regime: RegimeId, receivedOn: string, extra: Partial<Parameters<typeof computeDeadline>[0]> = {}) =>
  computeDeadline({ regime, kind: "access", sentOn: receivedOn, receivedOn, ...extra });

describe("federal Acts: calendar days", () => {
  it.each(["pipeda", "privacy_act"] as const)("%s: day 30 after receipt, the day of receipt not counted", (regime) => {
    const result = due(regime, "2027-01-04");
    expect(result).toMatchObject({ dayType: "calendar", days: 30, baseDueOn: "2027-02-03", dueOn: "2027-02-03", extended: false, receiptAssumed: false });
    expect(result.longestExtensionDueOn).toBe("2027-03-05");
  });

  it("leaves a last day on a Saturday where it is: Saturday is not a holiday in the federal Act", () => {
    expect(due("pipeda", "2027-01-07").dueOn).toBe("2027-02-06");
  });

  it("moves a last day on a Sunday to Monday", () => {
    const result = due("pipeda", "2027-01-08");
    expect(result.dueOn).toBe("2027-02-08");
    expect(result.steps.map((step) => step.key)).toContain("rolled");
  });

  it("moves a last day on Easter Monday to Tuesday", () => {
    const result = due("privacy_act", "2027-02-27");
    expect(result.dueOn).toBe("2027-03-30");
    expect(result.holidays.map((holiday) => holiday.id)).toEqual(["easter_monday"]);
  });

  it("moves Christmas Day to December 26, which is not a federal holiday on its own", () => {
    expect(due("pipeda", "2026-11-25").dueOn).toBe("2026-12-26");
  });

  it("keeps moving through a holiday and a Sunday in a row", () => {
    // 2027-12-25 is a Saturday and Christmas; the 26th is a Sunday.
    expect(due("pipeda", "2027-11-25").dueOn).toBe("2027-12-27");
    // 2029-07-01 is a Sunday; Canada Day is then July 2.
    expect(due("pipeda", "2029-06-01").dueOn).toBe("2029-07-03");
  });

  it("counts an extension as 30 more days from receipt, 60 in all, and moves that day too", () => {
    expect(due("pipeda", "2027-01-04", { extension: true })).toMatchObject({ dueOn: "2027-03-05", extended: true, baseDueOn: "2027-02-03" });
    // 60 days after 2027-01-08 is 2027-03-09, a Tuesday.
    expect(due("pipeda", "2027-01-08", { extension: true }).dueOn).toBe("2027-03-09");
    // 60 days after 2027-01-28 is 2027-03-29, Easter Monday.
    expect(due("privacy_act", "2027-01-28", { extension: true }).dueOn).toBe("2027-03-30");
  });

  it("counts PIPEDA's notice of extension from the date of the request, and the Privacy Act's from receipt", () => {
    const pipeda = computeDeadline({ regime: "pipeda", kind: "access", sentOn: "2027-01-04", receivedOn: "2027-01-11" });
    expect(pipeda.baseDueOn).toBe("2027-02-10");
    expect(pipeda.extensionNoticeBy).toBe("2027-02-03");
    expect(pipeda.unclear).toContain("pipeda_extension_notice_start");
    const act = computeDeadline({ regime: "privacy_act", kind: "access", sentOn: "2027-01-04", receivedOn: "2027-01-11" });
    expect(act.extensionNoticeBy).toBe("2027-02-10");
  });

  it("gives six months after the time limit expires to complain under PIPEDA", () => {
    expect(due("pipeda", "2027-01-04").recourse).toMatchObject({ kind: "complaint", from: "2027-02-04", until: "2027-08-03" });
    // Six months after 2027-08-31 has no 31st: the last day of February 2028.
    expect(due("pipeda", "2027-08-01").baseDueOn).toBe("2027-08-31");
    expect(due("pipeda", "2027-08-01").recourse.until).toBe("2028-02-29");
  });

  it("says it found no time limit for a Privacy Act complaint, instead of inventing one", () => {
    const result = due("privacy_act", "2027-01-04");
    expect(result.recourse).toMatchObject({ from: "2027-02-04", until: null, unclear: "privacy_act_complaint_limit" });
    expect(result.unclear).toContain("privacy_act_complaint_limit");
  });
});

describe("BC Acts: days that are not Saturdays or holidays", () => {
  it.each(["bc_pipa", "bc_fippa"] as const)("%s: the 30th counted day, skipping Family Day", (regime) => {
    const result = due(regime, "2027-01-04");
    expect(result).toMatchObject({ dayType: "business", days: 30, baseDueOn: "2027-02-16", dueOn: "2027-02-16" });
    expect(result.holidays.map((holiday) => holiday.id)).toEqual(["family_day"]);
  });

  it("skips Christmas, December 26 and New Year's Day", () => {
    const result = due("bc_pipa", "2026-12-18");
    expect(result.dueOn).toBe("2027-02-02");
    expect(result.holidays.map((holiday) => holiday.date)).toEqual(["2026-12-25", "2026-12-26", "2027-01-01"]);
  });

  it("starts at the next counted day when the request arrives on a weekend or a holiday", () => {
    // Received Friday, Saturday or Sunday: the first counted day is the same Monday.
    const friday = due("bc_fippa", "2027-01-08").dueOn;
    expect(friday).toBe("2027-02-22");
    expect(due("bc_fippa", "2027-01-09").dueOn).toBe(friday);
    expect(due("bc_fippa", "2027-01-10").dueOn).toBe(friday);
    // Received Monday: the first counted day is Tuesday, so the last day is a day later.
    expect(due("bc_fippa", "2027-01-11").dueOn).toBe("2027-02-23");
    // Received on Good Friday 2027-03-26: counting starts Tuesday 2027-03-30, after Easter Monday.
    expect(due("bc_fippa", "2027-03-26").steps.find((step) => step.key === "count_business")?.params.first).toBe("2027-03-30");
  });

  it("skips Easter, Victoria Day, Canada Day and the rest through a year", () => {
    // Counted by hand: 30 counted days after Monday 2027-03-01 skips Good Friday and Easter Monday.
    expect(due("bc_pipa", "2027-03-01").dueOn).toBe("2027-04-14");
    // After Monday 2027-06-21: Canada Day (Thursday 2027-07-01) and British Columbia Day (2027-08-02).
    expect(due("bc_pipa", "2027-06-21").dueOn).toBe("2027-08-04");
    // After Tuesday 2027-09-07: Truth and Reconciliation (Thu 09-30) and Thanksgiving (Mon 10-11).
    expect(due("bc_pipa", "2027-09-07").dueOn).toBe("2027-10-21");
  });

  it("counts an extension as 30 more counted days, 60 in all", () => {
    // 30 more counted days after 2027-02-16: 27 of them by Thursday 03-25, then Good Friday
    // and Easter Monday are skipped, then 03-30, 03-31 and 04-01.
    expect(due("bc_pipa", "2027-01-04", { extension: true })).toMatchObject({ dueOn: "2027-04-01", extended: true });
    expect(due("bc_fippa", "2027-01-04").longestExtensionDueOn).toBe("2027-04-01");
  });

  it("sets no last day to ask for a review about silence, and 30 counted days after a response", () => {
    expect(due("bc_pipa", "2027-01-04").recourse).toMatchObject({ kind: "review", from: "2027-02-17", until: null });
    expect(due("bc_pipa", "2027-01-04").recourse.unclear).toBeUndefined();
    expect(recourseAfterResponse("bc_fippa", "2027-01-04").until).toBe("2027-02-16");
    expect(recourseAfterResponse("pipeda", "2027-02-03").until).toBe("2027-08-03");
    expect(recourseAfterResponse("privacy_act", "2027-02-03")).toMatchObject({ until: null, unclear: "privacy_act_complaint_limit" });
  });
});

describe("corrections", () => {
  it("BC PIPA: the same 30 counted days, and no extension", () => {
    const result = computeDeadline({ regime: "bc_pipa", kind: "correction", sentOn: "2027-01-04", receivedOn: "2027-01-04" });
    expect(result).toMatchObject({ baseDueOn: "2027-02-16", longestExtensionDueOn: null });
    expect(computeDeadline({ regime: "bc_pipa", kind: "correction", sentOn: "2027-01-04", extension: true })).toMatchObject({ dueOn: "2027-02-16", extended: false });
  });

  it("BC FIPPA: no period in the Act, so no date, and it says so", () => {
    const result = computeDeadline({ regime: "bc_fippa", kind: "correction", sentOn: "2027-01-04" });
    expect(result).toMatchObject({ days: null, baseDueOn: null, dueOn: null });
    expect(result.unclear).toContain("fippa_correction_limit");
    expect(result.steps.map((step) => step.key)).toContain("no_period");
  });

  it("PIPEDA: 30 days, flagged as my reading", () => {
    const result = computeDeadline({ regime: "pipeda", kind: "correction", sentOn: "2027-01-04", receivedOn: "2027-01-04" });
    expect(result.dueOn).toBe("2027-02-03");
    expect(result.unclear).toContain("pipeda_correction_limit");
  });

  it("Privacy Act: 30 days under the Regulations, no extension", () => {
    expect(computeDeadline({ regime: "privacy_act", kind: "correction", sentOn: "2027-01-04", receivedOn: "2027-01-04" })).toMatchObject({ dueOn: "2027-02-03", longestExtensionDueOn: null });
  });
});

describe("what was entered", () => {
  it("counts from the sent date when no received date is given, and says the date may be later", () => {
    const result = computeDeadline({ regime: "pipeda", kind: "access", sentOn: "2027-01-04" });
    expect(result).toMatchObject({ receiptAssumed: true, receivedOn: "2027-01-04", dueOn: "2027-02-03" });
    expect(result.unclear).toContain("receipt_date");
    expect(due("pipeda", "2027-01-04").unclear).not.toContain("receipt_date");
  });

  it("uses a new date the organization gave, and says when it is beyond what the Act lets it take alone", () => {
    const within = due("pipeda", "2027-01-04", { extension: "2027-02-20" });
    expect(within).toMatchObject({ dueOn: "2027-02-20", extended: true });
    expect(within.steps.map((step) => step.key)).toContain("extended_given");
    const beyond = due("pipeda", "2027-01-04", { extension: "2027-04-01" });
    expect(beyond.dueOn).toBe("2027-04-01");
    expect(beyond.steps.map((step) => step.key)).toContain("extended_beyond");
  });

  it("keeps the later date when the organization's new date is not later than the Act's own", () => {
    const result = due("pipeda", "2027-01-04", { extension: "2027-01-20" });
    expect(result).toMatchObject({ dueOn: "2027-02-03", extended: false });
    expect(result.steps.map((step) => step.key)).toContain("extended_earlier");
  });

  it("refuses dates it cannot stand behind", () => {
    const code = (work: () => unknown) => {
      try {
        work();
      } catch (error) {
        return error instanceof DeadlineError ? error.code : "other";
      }
      return "none";
    };
    expect(code(() => computeDeadline({ regime: "pipeda", kind: "access", sentOn: "2027-02-30" }))).toBe("bad_date");
    expect(code(() => computeDeadline({ regime: "pipeda", kind: "access", sentOn: "2019-05-01" }))).toBe("out_of_range");
    expect(code(() => computeDeadline({ regime: "pipeda", kind: "access", sentOn: "2027-01-04", receivedOn: "2027-01-03" }))).toBe("received_before_sent");
    expect(code(() => due("pipeda", "2027-01-04", { extension: "nope" }))).toBe("bad_date");
  });

  it("gives every step a sentence and every cited passage a source", async () => {
    const { t } = await import("../src/core/i18n.js");
    const { cite } = await import("../src/core/law.js");
    for (const regime of REGIME_IDS) {
      for (const kind of ["access", "correction"] as const) {
        for (const extension of [undefined, true, "2027-06-01"] as const) {
          const result = computeDeadline({ regime, kind, sentOn: "2027-01-04", extension });
          for (const step of result.steps) {
            expect(t(`step.${step.key}`, step.params)).not.toMatch(/[{}]/);
            for (const id of step.basis) expect(cite(id).quote.length).toBeGreaterThan(0);
          }
          for (const id of result.unclear) expect(t(`unclear.${id}`).length).toBeGreaterThan(20);
        }
      }
    }
  });
});

describe("where a deadline stands", () => {
  it("is overdue only from the day after the last day", () => {
    expect(standing("2027-02-03", "2027-02-01")).toEqual({ standing: "waiting", daysLeft: 2, daysOverdue: null });
    expect(standing("2027-02-03", "2027-02-03")).toEqual({ standing: "due_today", daysLeft: 0, daysOverdue: null });
    expect(standing("2027-02-03", "2027-02-04")).toEqual({ standing: "overdue", daysLeft: null, daysOverdue: 1 });
    expect(standing(null, "2027-02-04").standing).toBe("no_deadline");
  });
});
