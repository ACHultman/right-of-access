import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { LOCALES, t } from "../src/core/i18n.js";
import { LAW } from "../src/core/law.js";
import { en } from "../src/core/locales/en.js";
import { ui } from "../web/strings.en.js";

/** The words a person reads. They may not carry a legal number of their own. */
const all = { ...en, ...ui };

const syllables = (word: string): number => {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length <= 3) return 1;
  const groups = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "").match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups?.length ?? 1);
};
/** Flesch-Kincaid grade level. Rough, but it moves the right way when a sentence gets longer. */
export function grade(text: string): number {
  const sentences = Math.max(1, (text.match(/[.!?]+(\s|$)/g) ?? []).length);
  const words = text.split(/\s+/).filter((word) => /[A-Za-z]/.test(word));
  const count = words.reduce((sum, word) => sum + syllables(word), 0);
  return 0.39 * (words.length / sentences) + 11.8 * (count / Math.max(1, words.length)) - 15.59;
}

describe("the text", () => {
  it("has no digits of its own: periods, dates and sections come from the data file", () => {
    for (const [key, text] of Object.entries(all)) {
      const bare = text.replace(/\{[^}]*\}/g, "");
      expect(bare, key).not.toMatch(/\d/);
    }
  });

  it("cites only passages the data file holds", () => {
    for (const [key, text] of Object.entries(all)) {
      for (const match of text.matchAll(/\{[#@]([A-Za-z0-9_.]+)\}/g)) expect(LAW.statements[match[1] ?? ""], `${key} cites ${match[1] ?? ""}`).toBeDefined();
    }
  });

  it("renders every key without a leftover brace", () => {
    for (const key of Object.keys(all)) {
      const names = [...(all[key] ?? "").matchAll(/\{([A-Za-z0-9_]+)(?:\|\w+)?\}/g)].map((match) => match[1] ?? "");
      const params = Object.fromEntries(names.map((name) => [name, "2027-01-04"]));
      expect(t(key, params, all), key).not.toMatch(/[{}]/);
    }
  });

  it("says the legal notice once, in these words", () => {
    expect(en["legal.notice"]).toBe("This is legal information, not legal advice, and I am an engineer, not a lawyer.");
    expect(Object.values(all).filter((text) => text.includes("not legal advice"))).toHaveLength(1);
  });

  it("has no em dashes", () => {
    for (const [key, text] of Object.entries(all)) expect(text, key).not.toMatch(/\u2014/);
  });

  it("reads at about a grade 8 level", () => {
    // Letters are written to an organization, in its register. Everything else is for the person.
    const forPeople = Object.entries(all)
      .filter(([key]) => !key.startsWith("letter.") && !key.startsWith("followup.") && !key.startsWith("complaint."))
      .map(([, text]) => text.replace(/\{[^}]*\}/g, "it"))
      .filter((text) => /[.!?]$/.test(text))
      .join(" ");
    const level = grade(forPeople);
    console.log(`reading level of the app text: grade ${level.toFixed(1)}`);
    expect(level).toBeLessThan(9);
  });

  it("is structured so a second language is a second file with the same keys", () => {
    expect(Object.keys(LOCALES)).toEqual(["en"]);
    for (const [key, value] of Object.entries(all)) expect(typeof value, key).toBe("string");
  });
});

describe("the web app's use of strings", () => {
  const source = readFileSync(new URL("../web/app.ts", import.meta.url), "utf8");

  it("asks only for strings that exist", () => {
    const literal = [...source.matchAll(/\bt\("([a-z_.]+)"/g)].map((match) => match[1] ?? "");
    expect(literal.length).toBeGreaterThan(100);
    expect(literal.filter((key) => !(key in all))).toEqual([]);
  });

  it("builds keys only from prefixes that have strings", () => {
    const prefixes = [...source.matchAll(/\bt\(`([a-z_.]+)\$\{/g)].map((match) => match[1] ?? "");
    expect(prefixes.length).toBeGreaterThan(10);
    expect(prefixes.filter((prefix) => !Object.keys(all).some((key) => key.startsWith(prefix)))).toEqual([]);
  });

  it("has no string that nothing uses", () => {
    const unused = Object.keys(ui).filter((key) => {
      if (source.includes(`"${key}"`)) return false;
      // The four step headings: t(`${step}.title`).
      if (/^(who|what|details|letter)\.title$/.test(key)) return false;
      const parts = key.split(".");
      // Keys built at run time: t(`who.place.${value}`) and the like.
      return ![1, 2].some((drop) => parts.length > drop && source.includes(`\`${parts.slice(0, -drop).join(".")}.\${`));
    });
    expect(unused).toEqual([]);
  });
});
