import data from "../data/law.json" with { type: "json" };

import type { IsoDate } from "./dates.js";

/**
 * Typed access to src/data/law.json, the one file that holds every legal fact
 * this project states: the sources, the quoted passages, and the numbers the
 * deadline arithmetic uses. Nothing in the app or the server hard-codes a
 * period or a section number; it reads them from here.
 */

export type RegimeId = "pipeda" | "privacy_act" | "bc_pipa" | "bc_fippa";
export const REGIME_IDS: readonly RegimeId[] = ["pipeda", "privacy_act", "bc_pipa", "bc_fippa"];
export type RequestKind = "access" | "correction";
export type Want = "copy" | "use" | "disclosure";
export const WANTS: readonly Want[] = ["copy", "use", "disclosure"];
export type DayType = "calendar" | "business";
export type CalendarId = "federal" | "bc";

export interface Source {
  title: string;
  short: string;
  publisher: string;
  url: string;
  fetch: string;
  currentTo: string;
  readOn: IsoDate;
}

export interface Statement {
  source: string;
  cite: string;
  quote: string;
}

export interface ExtensionRule {
  days: number;
  basis: string[];
  notice: { days: number; from: "request" | "receipt"; basis: string[] } | null;
  longer: string[];
}

export interface TimeRule {
  /** null: the statute sets no period that I could find. */
  days: number | null;
  dayType: DayType;
  basis: string[];
  counting: string[];
  extension: ExtensionRule | null;
  deemedRefusal: string[];
  unclear?: string;
}

export interface RecourseWindow {
  limit: { months: number } | { days: number; dayType: DayType } | null;
  basis: string[];
  unclear?: string;
}

export interface Regime {
  source: string;
  name: string;
  short: string;
  recipient: string;
  regulator: "opc" | "oipc_bc";
  calendar: CalendarId;
  /** "right": the statute says so in terms. "records": the right is to records, which may show it. */
  wants: Record<Want, "right" | "records">;
  wantsBasis: string[];
  written: string[];
  officer: string[];
  fee: { rule: "minimal" | "none"; basis: string[] };
  access: TimeRule;
  correction: TimeRule;
  recourse: {
    kind: "complaint" | "review";
    basis: string[];
    afterNoResponse: RecourseWindow;
    afterResponse: RecourseWindow;
    first: string[];
  };
}

export interface HolidayRule {
  id: string;
  name: string;
  rule: "fixed" | "fixed_not_sunday" | "easter" | "nth_monday" | "monday_before";
  month?: number;
  day?: number;
  n?: number;
  offset?: number;
  basis: string[];
  unclear?: string;
}

export interface CalendarRule {
  note: string;
  weekly: ("saturday" | "sunday")[];
  basis: string[];
  holidays: HolidayRule[];
}

export interface Link {
  label: string;
  url: string;
  checkedOn: IsoDate;
}

export interface Law {
  schema: number;
  readOn: IsoDate;
  sources: Record<string, Source>;
  statements: Record<string, Statement>;
  links: Record<string, Link>;
  regulators: Record<"opc" | "oipc_bc", { name: string; short: string; form: string; guide: string }>;
  regimes: Record<RegimeId, Regime>;
  calendars: Record<CalendarId, CalendarRule>;
  supportedDates: { from: IsoDate; to: IsoDate; why: string };
  unclear: string[];
}

export const LAW = data as unknown as Law;

export const isRegimeId = (value: unknown): value is RegimeId => REGIME_IDS.includes(value as RegimeId);

export function regime(id: RegimeId): Regime {
  return LAW.regimes[id];
}

export interface Citation {
  id: string;
  /** "PIPEDA, s. 8(3)" */
  label: string;
  quote: string;
  url: string;
  sourceTitle: string;
  readOn: IsoDate;
}

/** A statement with everything needed to show it: where, what it says, when it was read. */
export function cite(id: string): Citation {
  const statement = LAW.statements[id];
  if (!statement) throw new Error(`No statement "${id}" in src/data/law.json`);
  const source = LAW.sources[statement.source];
  if (!source) throw new Error(`Statement "${id}" names source "${statement.source}", which is not in src/data/law.json`);
  return { id, label: `${source.short}, ${statement.cite}`, quote: statement.quote, url: source.url, sourceTitle: source.title, readOn: source.readOn };
}

export function link(id: string): Link {
  const found = LAW.links[id];
  if (!found) throw new Error(`No link "${id}" in src/data/law.json`);
  return found;
}

export function regulatorOf(id: RegimeId): { name: string; short: string; form: Link; guide: Link } {
  const regulator = LAW.regulators[regime(id).regulator];
  return { name: regulator.name, short: regulator.short, form: link(regulator.form), guide: link(regulator.guide) };
}
