import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { LAW, draftRequest, t } from "../src/core/index.js";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");

/** The README makes claims about the law too. These hold it to the same data file. */
describe("the README", () => {
  it("shows a letter the code writes today, word for word", () => {
    const letter = draftRequest({
      regime: "bc_pipa", kind: "access", wants: ["copy", "use", "disclosure"], date: "2027-01-04",
      requester: { name: "Maya Okafor", address: "204-1180 Alder Lane\nVancouver BC  V6Z 0A0", email: "maya@example.org" },
      organization: { name: "Northgate Fitness Ltd.", address: "88 Quay Street\nVancouver BC  V6B 0B0" },
      details: "My membership file and door-access logs, 2024 to 2026.", identifiers: "Member 48213",
    });
    expect(readme).toContain(letter.text.trimEnd());
  });

  it("links every source in the data file", () => {
    for (const source of Object.values(LAW.sources)) expect(readme, source.title).toContain(`(${source.url})`);
  });

  it("repeats every sentence the app uses to say the law is unclear", () => {
    for (const id of LAW.unclear) expect(readme, id).toContain(t(`unclear.${id}`));
  });

  it("gives the periods the data file gives", () => {
    for (const id of ["pipeda", "privacy_act", "bc_pipa", "bc_fippa"] as const) expect(LAW.regimes[id].access.days).toBe(30);
    expect(readme.match(/\| 30 (calendar )?days/g)).toHaveLength(4);
    expect(readme).toContain(`the date I read it (${LAW.readOn})`);
    expect(readme).toContain(`Each of the ${Object.keys(LAW.statements).length} statements`);
  });

  it("carries the notice, and no em dashes", () => {
    expect(readme).toContain(t("legal.notice"));
    expect(readme).not.toMatch(/\u2014/);
  });
});
