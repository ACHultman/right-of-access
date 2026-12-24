#!/usr/bin/env node
// Re-fetches every source in src/data/law.json and checks that every quoted
// passage is still there, word for word. Run by .github/workflows/sources.yml
// on a schedule, and by hand: `npm run sources`.
//
//   node scripts/check-sources.mjs [--json report.json]
//
// Exit code 0: every passage found. 1: a passage is missing or a source could
// not be fetched. The report says which, because they mean different things:
// a missing passage may be a change in the law; a failed fetch is usually not.
import { readFileSync, writeFileSync } from "node:fs";

const law = JSON.parse(readFileSync(new URL("../src/data/law.json", import.meta.url), "utf8"));

/** Entities the sources actually use. Anything else is left alone. */
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', mdash: "\u2014", ndash: "\u2013" };

/**
 * Markup to comparable text. Tags become spaces, so a quote never depends on
 * how the publisher nests its elements; then spaces that only exist because
 * of a tag boundary next to punctuation are removed. The same function is
 * applied to the quote, so both sides are treated alike.
 */
export function normalize(text) {
  return text
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (whole, name) => ENTITIES[name] ?? whole)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u00a0\u2009\u202f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/ ([,.;:)])/g, "$1")
    .replace(/\( /g, "(")
    .trim();
}

async function fetchText(url) {
  let last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { "user-agent": "right-of-access source check (+https://github.com/ACHultman/right-of-access)", accept: "text/html,application/xml,*/*" },
        redirect: "follow",
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } catch (error) {
      last = error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }
  throw last;
}

export async function checkAll(get = fetchText) {
  const report = { checkedAt: new Date().toISOString(), unreachable: [], missing: [], found: 0 };
  for (const [id, source] of Object.entries(law.sources)) {
    const statements = Object.entries(law.statements).filter(([, s]) => s.source === id);
    let text;
    try {
      text = normalize(await get(source.fetch));
    } catch (error) {
      report.unreachable.push({ source: id, title: source.title, url: source.fetch, error: String(error?.message ?? error), statements: statements.length });
      continue;
    }
    for (const [statementId, statement] of statements) {
      if (text.includes(normalize(statement.quote))) report.found++;
      else report.missing.push({ statement: statementId, source: id, title: source.title, cite: statement.cite, url: source.url, quote: statement.quote });
    }
  }
  return report;
}

export function toMarkdown(report) {
  const lines = [];
  if (report.missing.length > 0) {
    lines.push("## Passages that are no longer in the source", "", "Each of these is quoted in `src/data/law.json` and shown in the app. The source no longer contains the quoted words. The law or the guidance may have changed. Read the source, then update the data file, the tests and the app text together.", "");
    for (const m of report.missing) lines.push(`- **${m.statement}**: ${m.title}, ${m.cite}`, `  - ${m.url}`, `  - Quoted: "${m.quote}"`);
    lines.push("");
  }
  if (report.unreachable.length > 0) {
    lines.push("## Sources that could not be fetched", "", "This is usually the publisher's site and not a change in the law. If it repeats, check the address.", "");
    for (const u of report.unreachable) lines.push(`- **${u.source}**: ${u.title} (${u.statements} passages not checked)`, `  - ${u.url}`, `  - ${u.error}`);
    lines.push("");
  }
  lines.push(`Checked ${report.checkedAt}. ${report.found} passages found, ${report.missing.length} missing, ${report.unreachable.length} sources unreachable.`);
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const report = await checkAll();
  const jsonAt = process.argv.indexOf("--json");
  if (jsonAt !== -1) writeFileSync(process.argv[jsonAt + 1], JSON.stringify(report, null, 2));
  const mdAt = process.argv.indexOf("--markdown");
  if (mdAt !== -1) writeFileSync(process.argv[mdAt + 1], toMarkdown(report));
  console.log(toMarkdown(report));
  process.exitCode = report.missing.length > 0 || report.unreachable.length > 0 ? 1 : 0;
}
