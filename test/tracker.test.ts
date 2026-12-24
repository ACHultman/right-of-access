import { describe, expect, it } from "vitest";

import { fold, toIcs } from "../src/core/ics.js";
import { FileError, MAX_REQUESTS, byUrgency, parseFile, requestId, serializeFile, statusOf, type TrackedRequest } from "../src/core/tracker.js";

const make = (extra: Partial<TrackedRequest> = {}): TrackedRequest => {
  const fields = { regime: "pipeda" as const, kind: "access" as const, organization: "Harbourline Mobile Inc.", sentOn: "2027-01-04", ...extra };
  return { id: requestId(fields), wants: ["copy"], sentBy: "email", receivedOn: fields.sentOn, createdAt: "2027-01-04T18:00:00.000Z", updatedAt: "2027-01-04T18:00:00.000Z", ...fields };
};
const now = new Date("2027-02-10T20:00:00.000Z");

describe("the file format", () => {
  it("round-trips every field", () => {
    const requests = [
      make({ contact: "privacy@harbourline.example", notes: "Sent from my phone.\nSecond line.", letter: "Dear Privacy Officer,\n\u2026" }),
      make({ regime: "bc_fippa", organization: "City of Port Meridian", sentBy: "mail", sentOn: "2027-01-06", receivedOn: "2027-01-11", extension: "2027-04-01" }),
      make({ regime: "bc_pipa", organization: "Northgate Fitness Ltd.", sentOn: "2027-01-08", extension: true, response: { on: "2027-02-01", outcome: "partial" }, followedUpOn: "2027-02-20", escalatedOn: "2027-03-01" }),
      make({ regime: "privacy_act", kind: "correction", wants: [], organization: "Department of Tides", sentOn: "2027-01-12" }),
    ];
    const text = serializeFile(requests, now);
    const back = parseFile(text);
    expect(back).toMatchObject({ format: "right-of-access", version: 1, exportedAt: now.toISOString() });
    expect(back.requests).toEqual([...requests].sort((a, b) => a.sentOn.localeCompare(b.sentOn)));
    // Writing what was read, and reading that, gives the same bytes from then on.
    const second = serializeFile(back.requests, now);
    expect(serializeFile(parseFile(second).requests, now)).toBe(second);
  });

  it.each([
    ["not json", "nope", /not a JSON file/],
    ["another tool's file", '{"format":"other","version":1,"requests":[]}', /not a file this tool wrote/],
    ["a newer version", '{"format":"right-of-access","version":2,"requests":[]}', /reads version 1/],
    ["no list", '{"format":"right-of-access","version":1}', /no "requests" list/],
  ])("refuses %s, in a sentence", (_name, text, message) => {
    expect(() => parseFile(text)).toThrow(FileError);
    expect(() => parseFile(text)).toThrow(message);
  });

  it.each([
    ["an unknown law", { regime: "gdpr" }, /"regime" has to be one of/],
    ["a day that does not exist", { sentOn: "2027-02-30" }, /"sentOn" has to be a date/],
    ["a date out of range", { sentOn: "2019-01-01" }, /between 2024-01-01 and 2035-12-31/],
    ["received before sent", { receivedOn: "2027-01-01" }, /"receivedOn" is before "sentOn"/],
    ["a field it does not know", { colour: "blue" }, /does not know, "colour"/],
    ["an empty organization", { organization: "  " }, /"organization" has to be text/],
    ["a bad outcome", { response: { on: "2027-02-01", outcome: "maybe" } }, /"response" has to be/],
    ["a bad extension", { extension: "soon" }, /"extension" has to be true or a date/],
    ["a repeated want", { wants: ["copy", "copy"] }, /each at most once/],
    ["an id with a slash", { id: "../x" }, /"id" may only hold/],
  ])("refuses a request with %s", (_name, change, message) => {
    const file = { format: "right-of-access", version: 1, exportedAt: now.toISOString(), requests: [{ ...make(), ...change }] };
    expect(() => parseFile(JSON.stringify(file))).toThrow(message);
  });

  it("refuses two requests with one id, and more requests than the limit", () => {
    const file = (requests: unknown[]) => JSON.stringify({ format: "right-of-access", version: 1, requests });
    expect(() => parseFile(file([make(), make()]))).toThrow(/same id/);
    expect(() => parseFile(file(Array.from({ length: MAX_REQUESTS + 1 }, () => make())))).toThrow(/limit is 500/);
  });

  it("gives the same request the same id wherever it is made, whatever the spacing or case", () => {
    const a = requestId({ regime: "pipeda", kind: "access", organization: "Harbourline Mobile Inc.", sentOn: "2027-01-04" });
    expect(requestId({ regime: "pipeda", kind: "access", organization: "  harbourline  MOBILE inc. ", sentOn: "2027-01-04" })).toBe(a);
    expect(requestId({ regime: "pipeda", kind: "access", organization: "Harbourline Mobile Inc.", sentOn: "2027-01-05" })).not.toBe(a);
    expect(requestId({ regime: "bc_pipa", kind: "access", organization: "Harbourline Mobile Inc.", sentOn: "2027-01-04" })).not.toBe(a);
    expect(a).toMatch(/^r-[0-9a-f]{16}$/);
    // Pinned, so the browser and the server can never drift apart unnoticed.
    expect(a).toBe("r-3ce5cbebe7b45aed");
  });
});

describe("where a request stands", () => {
  it("walks through its life", () => {
    const request = make();
    expect(statusOf(request, "2027-01-20")).toMatchObject({ stage: "waiting", daysLeft: 14, next: "wait" });
    expect(statusOf(request, "2027-02-03")).toMatchObject({ stage: "due_today", daysLeft: 0 });
    expect(statusOf(request, "2027-02-04")).toMatchObject({ stage: "overdue", daysOverdue: 1, next: "follow_up" });
    expect(statusOf({ ...request, followedUpOn: "2027-02-05" }, "2027-02-20")).toMatchObject({ stage: "followed_up", daysOverdue: 17, next: "escalate" });
    expect(statusOf({ ...request, escalatedOn: "2027-02-25" }, "2027-03-01")).toMatchObject({ stage: "escalated", next: "none" });
    expect(statusOf({ ...request, response: { on: "2027-01-30", outcome: "complete" } }, "2027-03-01")).toMatchObject({ stage: "answered", next: "none" });
    expect(statusOf({ ...request, response: { on: "2027-01-30", outcome: "refused" } }, "2027-03-01")).toMatchObject({ stage: "answered", next: "review_response" });
  });

  it("is not overdue while an extension runs", () => {
    expect(statusOf(make({ extension: true }), "2027-02-10")).toMatchObject({ stage: "waiting", daysLeft: 23 });
  });

  it("asks for the delivery day when a mailed letter has none", () => {
    const mailed = make({ sentBy: "mail" });
    delete mailed.receivedOn;
    expect(statusOf(mailed, "2027-01-10").next).toBe("confirm_receipt");
  });

  it("has no deadline where the Act sets none", () => {
    expect(statusOf(make({ regime: "bc_fippa", kind: "correction", wants: [] }), "2028-01-01")).toMatchObject({ stage: "no_deadline", daysLeft: null, daysOverdue: null });
  });

  it("sorts the most overdue first, then the soonest due, then the settled", () => {
    const requests = [
      make({ organization: "Answered Co.", response: { on: "2027-01-20", outcome: "complete" } }),
      make({ organization: "Due Later Ltd.", sentOn: "2027-02-01" }),
      make({ organization: "A Little Late Inc.", sentOn: "2027-01-08" }),
      make({ organization: "Very Late Corp.", sentOn: "2027-01-04" }),
    ];
    expect(byUrgency(requests, "2027-02-10").map(({ request }) => request.organization)).toEqual(["Very Late Corp.", "A Little Late Inc.", "Due Later Ltd.", "Answered Co."]);
  });
});

describe("the calendar file", () => {
  it("has one all-day event per open deadline, in the form RFC 5545 asks for", () => {
    const ics = toIcs([make(), make({ organization: "Answered Co.", response: { on: "2027-01-20", outcome: "complete" } }), make({ regime: "bc_fippa", kind: "correction", wants: [], organization: "City of Port Meridian" })], "2027-01-10", now);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain("DTSTART;VALUE=DATE:20270203\r\nDTEND;VALUE=DATE:20270204\r\n");
    expect(ics).toContain("SUMMARY:Last day for Harbourline Mobile Inc. to respond (PIPEDA)");
    expect(ics).toContain("DTSTAMP:20270210T200000Z");
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/\n/);
  });

  it("escapes what the format reserves and folds without cutting a character in half", () => {
    const ics = toIcs([make({ organization: "Caf\u00e9 Lumi\u00e8re; Fils, Ltd." })], "2027-01-10", now);
    expect(ics).toContain("Caf\u00e9 Lumi\u00e8re\\; Fils\\, Ltd.");
    const folded = fold(`X:${"\u00e9".repeat(100)}`);
    expect(folded.split("\r\n ").join("")).toBe(`X:${"\u00e9".repeat(100)}`);
    for (const line of folded.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});
