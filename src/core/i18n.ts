import { formatDate, formatLong, isIsoDate } from "./dates.js";
import { LAW } from "./law.js";
import { en } from "./locales/en.js";

/**
 * All text a person reads lives in a locale file, keyed by name. There is
 * one locale, English. French is the obvious second: add locales/fr.ts with
 * the same keys (test/strings.test.ts compares key sets) and pass it here.
 *
 * Placeholders:
 *   {name}        a parameter, as is
 *   {name|date}   a YYYY-MM-DD parameter written out: "February 8, 2027"
 *   {name|long}   with the weekday: "Monday, February 8, 2027"
 *   {#id}         the section a statement in src/data/law.json cites: "s. 8(3)"
 *   {@id}         the same with the Act's short name: "PIPEDA, s. 8(3)"
 * Section numbers reach the text only through {#id} and {@id}, so the text
 * cannot cite a section the data file does not hold.
 */
export type Locale = Record<string, string>;
export type Params = Record<string, string | number>;

export const LOCALES = { en } as const;
export type LocaleId = keyof typeof LOCALES;

export function has(key: string, locale: Locale = en): boolean {
  return Object.hasOwn(locale, key);
}

export function t(key: string, params: Params = {}, locale: Locale = en): string {
  const template = locale[key];
  if (template === undefined) throw new Error(`No text for "${key}"`);
  return template.replace(/\{([#@]?)([A-Za-z0-9_.]+)(?:\|(date|long))?\}/g, (_whole, sigil: string, name: string, format: string | undefined) => {
    if (sigil !== "") {
      const statement = LAW.statements[name];
      if (!statement) throw new Error(`Text "${key}" cites "${name}", which is not in src/data/law.json`);
      return sigil === "#" ? statement.cite : `${LAW.sources[statement.source]?.short ?? ""}, ${statement.cite}`;
    }
    const value = params[name];
    if (value === undefined) throw new Error(`Text "${key}" needs a value for "${name}"`);
    if (format && typeof value === "string" && isIsoDate(value)) return format === "long" ? formatLong(value) : formatDate(value);
    return String(value);
  });
}

/** "1 day" or "3 days". */
export function plural(count: number, one: string, many: string, locale: Locale = en): string {
  return `${count} ${t(count === 1 ? one : many, {}, locale)}`;
}
