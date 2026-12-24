import { describe, expect, it } from "vitest";

import { computeDeadline } from "../src/core/deadline.js";
import { LAW, REGIME_IDS, type RegimeId } from "../src/core/law.js";
import { FOLLOW_UP_GRACE_DAYS, draftComplaint, draftFollowUp, draftRequest, mailto } from "../src/core/letters.js";
import { requestId, type TrackedRequest } from "../src/core/tracker.js";

/** Everyone here is made up. */
const maya = { name: "Maya Okafor", address: "204-1180 Alder Lane\nVancouver BC  V6Z 0A0", email: "maya@example.org", phone: "604-555-0142" };
const base = { date: "2027-01-04", requester: maya, organization: { name: "Northgate Fitness Ltd.", address: "Privacy Office\n88 Quay Street\nVancouver BC  V6B 0B0" } };

const tracked = (regime: RegimeId, extra: Partial<TrackedRequest> = {}): TrackedRequest => ({
  id: requestId({ regime, kind: "access", organization: "Northgate Fitness Ltd.", sentOn: "2027-01-04" }),
  regime,
  kind: "access",
  wants: ["copy"],
  organization: "Northgate Fitness Ltd.",
  sentOn: "2027-01-04",
  sentBy: "email",
  receivedOn: "2027-01-04",
  createdAt: "2027-01-04T18:00:00.000Z",
  updatedAt: "2027-01-04T18:00:00.000Z",
  ...extra,
});

describe("the request letter", () => {
  it("is a complete letter: sender, date, recipient, subject, body, signature", () => {
    const letter = draftRequest({ ...base, regime: "bc_pipa", kind: "access", wants: ["copy", "use", "disclosure"], details: "My membership file and door-access logs, 2024 to 2026.", identifiers: "Member 48213" });
    expect(letter.text).toMatchInlineSnapshot(`
      "Maya Okafor
      204-1180 Alder Lane
      Vancouver BC  V6Z 0A0
      maya@example.org
      604-555-0142

      January 4, 2027

      Privacy Officer
      Northgate Fitness Ltd.
      Privacy Office
      88 Quay Street
      Vancouver BC  V6B 0B0

      Re: Request for access to my personal information under the Personal Information Protection Act

      Dear Privacy Officer,

      I am asking for access to my personal information. I make this request under British Columbia's Personal Information Protection Act (PIPA), s. 23(1)(a) and s. 27.

      Please give me:
      1. My personal information under your organization's control (s. 23(1)(a)).
      2. Information about the ways that personal information has been and is being used by your organization (s. 23(1)(b)).
      3. The names of the individuals and organizations to whom it has been disclosed (s. 23(1)(c)).

      To help you find my records:
      What I am looking for: My membership file and door-access logs, 2024 to 2026.
      Account, file or reference numbers: Member 48213

      PIPA requires you to respond not later than 30 days after you receive this request (s. 29(1)(a)). In PIPA a day does not include a Saturday or a holiday (s. 1, "day"). If you extend that time, you must tell me the reason and when I can expect your response (s. 31(2)(a) and s. 31(2)(b)).

      You may charge only a minimal fee, and no fee for employee personal information (s. 32(1) and s. 32(2)). If you intend to charge a fee, please send me a written estimate first (s. 32(3)(a)).

      If you need more information to confirm who I am, tell me what you need.

      Please send your response and the information by email to maya@example.org.

      You can reach me at maya@example.org or 604-555-0142 if you need anything from me to answer this request.

      If you are not the right person to answer this, please pass it to the person responsible for privacy in your organization and tell me who that is.

      Sincerely,

      Maya Okafor
      "
    `);
  });

  it.each(REGIME_IDS)("%s: states the period the data file holds, and cites only sections from the data file", (regime) => {
    for (const kind of ["access", "correction"] as const) {
      const letter = draftRequest({ ...base, regime, kind, wants: ["copy", "use", "disclosure"], details: "Everything in my file.", correction: { wrong: "My birth year is shown as 1990.", right: "It is 1991." } });
      const rule = LAW.regimes[regime][kind];
      if (rule.days !== null) expect(letter.text).toContain(`${rule.days} days`);
      else expect(letter.text).not.toMatch(/\d+ days/);
      const cites = new Set(Object.values(LAW.statements).map((statement) => statement.cite));
      // Every "s. N" or "clause N" in the letter is a cite string from the data file.
      for (const match of letter.text.matchAll(/(?:Schedule 1, clause [\d.]+(?:\([a-z]\))?|s\. [\d.]+(?:\([\da-z.]+\))*(?: and \(\d\))?(?:, "[a-z]+")?)/g)) {
        const found = match[0].replace(/\.$/, "");
        expect([...cites].some((cite) => cite === found || cite.startsWith(found)), `${regime} ${kind}: ${found}`).toBe(true);
      }
      expect(letter.basis.length).toBeGreaterThan(0);
      expect(letter.text).toContain("Northgate Fitness Ltd.");
      expect(letter.text).not.toMatch(/[{}]|undefined/);
    }
  });

  it("asks only for what was ticked, in a fixed order, and for a copy when nothing was", () => {
    const one = draftRequest({ ...base, regime: "pipeda", kind: "access", wants: ["disclosure"] });
    expect(one.text).toContain("1. An account of the third parties");
    expect(one.text).not.toContain("2. ");
    expect(draftRequest({ ...base, regime: "pipeda", kind: "access", wants: [] }).text).toContain("1. A copy of all the personal information");
    const all = draftRequest({ ...base, regime: "pipeda", kind: "access", wants: ["disclosure", "copy", "use"] }).text;
    expect(all.indexOf("1. A copy")).toBeLessThan(all.indexOf("2. An account of how"));
  });

  it("says, under the Acts that give a right to records only, that it is asking for records", () => {
    for (const regime of ["privacy_act", "bc_fippa"] as const) {
      expect(LAW.regimes[regime].wants).toEqual({ copy: "right", use: "records", disclosure: "records" });
      expect(draftRequest({ ...base, regime, kind: "access", wants: ["use"] }).text).toContain("Any records that show how that information has been used.");
    }
  });

  it("writes a correction with both halves, and leaves a visible gap when one is missing", () => {
    const letter = draftRequest({ ...base, regime: "bc_fippa", kind: "correction", correction: { wrong: "My address is listed as 12 Elm Road.", right: "It is 204-1180 Alder Lane." } });
    expect(letter.text).toContain("The information that is wrong or incomplete: My address is listed as 12 Elm Road.");
    expect(letter.text).toContain("What it should say: It is 204-1180 Alder Lane.");
    expect(letter.text).not.toMatch(/\d+ days/);
    expect(draftRequest({ ...base, regime: "pipeda", kind: "correction" }).text).toContain("[describe it]");
  });

  it("asks for a reply by mail when there is no email", () => {
    const letter = draftRequest({ ...base, regime: "pipeda", kind: "access", requester: { name: "Maya Okafor", address: "204-1180 Alder Lane" } });
    expect(letter.text).toContain("by mail to the address above");
    expect(letter.text).not.toContain("You can reach me at");
  });
});

describe("the follow-up", () => {
  it("states the last day the arithmetic gives, cites the deemed refusal, and owns its own date", () => {
    const request = tracked("pipeda");
    const letter = draftFollowUp(request, "2027-02-10", "Maya Okafor");
    const deadline = computeDeadline({ regime: "pipeda", kind: "access", sentOn: "2027-01-04", receivedOn: "2027-01-04" });
    expect(deadline.dueOn).toBe("2027-02-03");
    expect(letter.text).toContain("PIPEDA required you to respond by February 3, 2027.");
    expect(letter.text).toContain("deemed to have refused the request (s. 8(5))");
    expect(letter.replyBy).toBe("2027-02-20");
    expect(FOLLOW_UP_GRACE_DAYS).toBe(10);
    expect(letter.text).toContain("by February 20, 2027. I chose that date myself. It is not a period set by the Act");
    expect(letter.text).toContain("file a complaint with the Office of the Privacy Commissioner of Canada");
  });

  it("speaks of a review in BC, and of the extension when there was one", () => {
    const letter = draftFollowUp(tracked("bc_fippa", { extension: true }), "2027-04-05", "Maya Okafor");
    expect(letter.text).toContain("You extended the time to respond. The extended time ended on April 1, 2027.");
    expect(letter.text).toContain("ask the Office of the Information and Privacy Commissioner for British Columbia to review your failure to respond");
    expect(letter.text).toContain("treated as a decision to refuse access (s. 53(3))");
  });

  it("says how it was sent when the received day is not known", () => {
    const request = tracked("bc_pipa", { sentBy: "mail" });
    delete request.receivedOn;
    expect(draftFollowUp(request, "2027-03-01").text).toContain("I sent it by mail.");
  });
});

describe("the draft for the regulator", () => {
  it("lays out the dates and the arithmetic, and lists what to attach", () => {
    const draft = draftComplaint(tracked("bc_pipa", { followedUpOn: "2027-02-18" }), "2027-03-05");
    expect(draft.title).toBe("Request for review to the Office of the Information and Privacy Commissioner for British Columbia: no response to my request");
    expect(draft.text).toContain("Last day for a response: February 16, 2027.");
    expect(draft.text).toContain("Holidays inside the count, which were skipped: Family Day (2027-02-15).");
    expect(draft.text).toContain("I wrote to the organization again on February 18, 2027");
    expect(draft.text).toContain("As of March 5, 2027 I have received no response.");
    expect(draft.text).toContain("- A copy of my follow-up letter.");
    expect(draft.regulator.form.url).toBe("https://www.oipc.bc.ca/forms/individuals/complaint-and-request-for-review/");
    expect(draft.fileBy).toBeNull();
  });

  it("gives the six-month date under PIPEDA and the OPC's condition", () => {
    const draft = draftComplaint(tracked("pipeda"), "2027-03-05");
    expect(draft.fileBy).toBe("2027-08-03");
    expect(draft.notes.join(" ")).toContain("the OPC expects you to raise the problem with the organization");
    expect(draft.regulator.form.url).toBe("https://services.priv.gc.ca/plainte-complaint/en/triage");
  });

  it("changes shape when there was a response", () => {
    const draft = draftComplaint(tracked("bc_fippa", { response: { on: "2027-02-10", outcome: "refused" } }), "2027-02-12");
    expect(draft.title).toContain("the response to my request");
    expect(draft.text).toContain("The organization responded on February 10, 2027. Outcome: they refused.");
    expect(draft.notes.join(" ")).toContain("30 business days");
  });

  it("says no limit was found for a Privacy Act complaint", () => {
    expect(draftComplaint(tracked("privacy_act"), "2027-03-05").notes.join(" ")).toContain("I could not find a time limit in the Privacy Act");
  });
});

describe("mailto", () => {
  it("builds a link the person's own mail program opens, with nothing lost", () => {
    const link = mailto("privacy@northgate.example", "Request & more", "Line one\nLine two: 100% of it?");
    expect(link.startsWith("mailto:privacy@northgate.example?subject=Request%20%26%20more&body=")).toBe(true);
    const url = new URL(link);
    expect(url.searchParams.get("body")).toBe("Line one\r\nLine two: 100% of it?");
  });
});
