import { addDays, type IsoDate } from "./dates.js";
import { t, type Locale } from "./i18n.js";
import { regime } from "./law.js";
import { en } from "./locales/en.js";
import { statusOf, type TrackedRequest } from "./tracker.js";

/**
 * An iCalendar file with one all-day event per open deadline. RFC 5545:
 * CRLF line ends, lines folded at 75 octets, text escaped.
 */

const escapeText = (text: string): string => text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Fold at 75 octets without splitting a UTF-8 character. */
export function fold(line: string): string {
  const encoder = new TextEncoder();
  const out: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    const limit = out.length === 0 ? 75 : 74;
    if (size + bytes > limit) {
      out.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += bytes;
  }
  out.push(current);
  return out.join("\r\n ");
}

const compact = (date: IsoDate): string => date.replace(/-/g, "");

export function toIcs(requests: readonly TrackedRequest[], today: IsoDate, now: Date, locale: Locale = en): string {
  const stamp = `${now.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ACHultman//right-of-access//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const request of requests) {
    const status = statusOf(request, today);
    const due = status.deadline.dueOn;
    if (due === null || status.stage === "answered" || status.stage === "escalated") continue;
    const law = regime(request.regime);
    const steps = status.deadline.steps.map((step) => t(`step.${step.key}`, step.params, locale)).join("\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${request.id}-due@right-of-access`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(due)}`,
      `DTEND;VALUE=DATE:${compact(addDays(due, 1))}`,
      fold(`SUMMARY:${escapeText(`Last day for ${request.organization} to respond (${law.short})`)}`),
      fold(`DESCRIPTION:${escapeText(`${steps}\n\n${t("legal.notice", {}, locale)}`)}`),
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}
