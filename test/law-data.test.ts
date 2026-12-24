import { readFileSync, readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { isIsoDate } from "../src/core/dates.js";
import { has } from "../src/core/i18n.js";
import { LAW, REGIME_IDS, type TimeRule } from "../src/core/law.js";
import { en } from "../src/core/locales/en.js";

/**
 * src/data/law.json is the one place a legal fact is written down. These
 * tests hold the rest of the project to it: every number the arithmetic
 * uses has to appear in a quoted passage, every passage has to have a
 * source, and nothing outside the file may cite a section.
 */
const WORDS: Record<number, string> = { 6: "six", 30: "thirty" };
const supports = (ids: string[], n: number, unit: string): boolean =>
  ids.some((id) => {
    const quote = LAW.statements[id]?.quote.toLowerCase() ?? "";
    return quote.includes(`${n} ${unit}`) || quote.includes(`${WORDS[n] ?? "?"} ${unit}`);
  });
const allBasis = (): string[] => {
  const found: string[] = [];
  const walk = (value: unknown, key = ""): void => {
    if (Array.isArray(value)) {
      if (["basis", "counting", "longer", "deemedRefusal", "written", "officer", "first", "wantsBasis"].includes(key)) found.push(...(value as string[]));
      else value.forEach((item) => { walk(item); });
    } else if (typeof value === "object" && value !== null) {
      for (const [k, v] of Object.entries(value)) walk(v, k);
    }
  };
  walk(LAW.regimes);
  walk(LAW.calendars);
  return found;
};

describe("the data file", () => {
  it("gives every source a title, an https link, a fetch address and the day it was read", () => {
    for (const [id, source] of Object.entries(LAW.sources)) {
      expect(source.title.length, id).toBeGreaterThan(5);
      expect(source.url, id).toMatch(/^https:\/\//);
      expect(source.fetch, id).toMatch(/^https:\/\//);
      expect(isIsoDate(source.readOn), id).toBe(true);
      expect(source.readOn <= LAW.readOn, id).toBe(true);
    }
  });

  it("reads statutes from the official publishers only", () => {
    const hosts = new Set(Object.values(LAW.sources).map((source) => new URL(source.fetch).host));
    expect([...hosts].sort()).toEqual(["raw.githubusercontent.com", "www.bclaws.gov.bc.ca", "www.canada.ca", "www.oipc.bc.ca", "www.priv.gc.ca", "www2.gov.bc.ca"]);
    // The federal consolidations are fetched from Justice Canada's own repository.
    for (const source of Object.values(LAW.sources)) {
      if (new URL(source.fetch).host === "raw.githubusercontent.com") expect(source.fetch).toMatch(/^https:\/\/raw\.githubusercontent\.com\/justicecanada\/laws-lois-xml\/main\/eng\//);
    }
  });

  it("ties every passage to a source, with a section and real words", () => {
    for (const [id, statement] of Object.entries(LAW.statements)) {
      expect(LAW.sources[statement.source], id).toBeDefined();
      expect(statement.cite.length, id).toBeGreaterThan(2);
      expect(statement.quote.trim().length, id).toBeGreaterThanOrEqual(12);
      expect(statement.quote, id).toBe(statement.quote.trim());
    }
  });

  it("only relies on passages that exist, and uses every passage it holds", () => {
    const inText = Object.values(en).flatMap((text) => [...text.matchAll(/\{[#@]([A-Za-z0-9_.]+)\}/g)].map((match) => match[1] ?? ""));
    const inCode = readdirSync(new URL("../src/core/", import.meta.url))
      .filter((name) => name.endsWith(".ts"))
      .flatMap((name) => [...readFileSync(new URL(`../src/core/${name}`, import.meta.url), "utf8").matchAll(/"([a-z_]+\.[a-z_0-9]+)"/g)].map((match) => match[1] ?? ""))
      .filter((id) => id in LAW.statements);
    const used = new Set([...allBasis(), ...inText, ...inCode]);
    for (const id of used) expect(LAW.statements[id], `"${id}" is relied on but is not in the data file`).toBeDefined();
    expect(Object.keys(LAW.statements).filter((id) => !used.has(id))).toEqual([]);
  });

  it("has a regime for each of the four laws, each with a regulator whose links exist", () => {
    expect(Object.keys(LAW.regimes).sort()).toEqual([...REGIME_IDS].sort());
    for (const law of Object.values(LAW.regimes)) {
      const regulator = LAW.regulators[law.regulator];
      expect(LAW.links[regulator.form]?.url).toMatch(/^https:\/\//);
      expect(LAW.links[regulator.guide]?.url).toMatch(/^https:\/\//);
      expect(LAW.sources[law.source]).toBeDefined();
    }
  });
});

describe("the numbers the arithmetic uses", () => {
  const rules: [string, TimeRule][] = REGIME_IDS.flatMap((id) => [[`${id} access`, LAW.regimes[id].access] as [string, TimeRule], [`${id} correction`, LAW.regimes[id].correction] as [string, TimeRule]]);

  it.each(rules)("%s: the period is in a quoted passage", (_name, rule) => {
    if (rule.days === null) {
      expect(rule.unclear).toBeDefined();
      return;
    }
    expect(supports(rule.basis, rule.days, "days")).toBe(true);
  });

  it.each(rules)("%s: the extension and its notice period are in quoted passages", (_name, rule) => {
    if (!rule.extension) return;
    expect(supports(rule.extension.basis, rule.extension.days, "days")).toBe(true);
    if (rule.extension.notice) expect(supports(rule.extension.notice.basis, rule.extension.notice.days, "days")).toBe(true);
  });

  it("calls days \"business\" only where the Act's own definition leaves out Saturdays and holidays", () => {
    for (const id of REGIME_IDS) {
      const law = LAW.regimes[id];
      for (const rule of [law.access, law.correction]) {
        if (rule.days === null) continue;
        const saysSo = rule.basis.some((basis) => LAW.statements[basis]?.quote === '"day" does not include a holiday or a Saturday;');
        expect(saysSo, id).toBe(rule.dayType === "business");
        expect(law.calendar, id).toBe(rule.dayType === "business" ? "bc" : "federal");
      }
    }
  });

  it("takes each time limit for going to the regulator from a quoted passage, or says none was found", () => {
    for (const id of REGIME_IDS) {
      for (const window of [LAW.regimes[id].recourse.afterNoResponse, LAW.regimes[id].recourse.afterResponse]) {
        if (window.limit === null) {
          // Either the Act says there is no limit (a passage is cited), or I found none and say so.
          expect(window.basis.length > 0 || window.unclear !== undefined, id).toBe(true);
        } else if ("months" in window.limit) {
          expect(supports(window.basis, window.limit.months, "months"), id).toBe(true);
        } else {
          expect(supports(window.basis, window.limit.days, "days"), id).toBe(true);
        }
      }
    }
  });

  it("names a passage for every holiday, and the passage names the holiday", () => {
    for (const [calendarId, calendar] of Object.entries(LAW.calendars)) {
      for (const holiday of calendar.holidays) {
        expect(holiday.basis.length, `${calendarId} ${holiday.id}`).toBeGreaterThan(0);
        if (holiday.unclear) continue;
        const quotes = holiday.basis.map((id) => LAW.statements[id]?.quote ?? "").join(" ");
        expect(quotes, `${calendarId} ${holiday.id}`).toContain(holiday.name.replace("Thanksgiving Day", "thanksgiving"));
      }
    }
  });

  it("has words for every place it says the law is unclear", () => {
    for (const id of LAW.unclear) expect(has(`unclear.${id}`), id).toBe(true);
    const named = [...JSON.stringify(LAW.regimes).matchAll(/"unclear":"([a-z_]+)"/g), ...JSON.stringify(LAW.calendars).matchAll(/"unclear":"([a-z_]+)"/g)].map((match) => match[1]);
    for (const id of named) expect(LAW.unclear).toContain(id);
  });
});
