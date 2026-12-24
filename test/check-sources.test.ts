import { describe, expect, it } from "vitest";

// @ts-expect-error a plain script, with no types of its own
import { checkAll, normalize, toMarkdown } from "../scripts/check-sources.mjs";

const norm = normalize as (text: string) => string;
interface Report { found: number; missing: { statement: string }[]; unreachable: { source: string }[] }
const check = checkAll as (get: (url: string) => Promise<string>) => Promise<Report>;
const markdown = toMarkdown as (report: unknown) => string;

/** The weekly check is only as good as its matching. These pin how it matches. */
describe("the source check", () => {
  it("finds a passage however the publisher nests its markup", () => {
    const page = norm('<p>An organization shall respond <span class="x">with due diligence</span> and <b>in any case</b> not later than thirty days</p>');
    expect(page).toContain(norm("respond with due diligence and in any case not later than thirty days"));
  });

  it("treats curly quotes, entities and odd spaces as the plain ones", () => {
    expect(norm("the individual&rsquo;s &ldquo;day&rdquo;&nbsp;does not include")).toBe("the individual's \"day\" does not include");
    expect(norm("s.&#160;8 ( 3 ) , and")).toBe("s. 8 (3), and");
  });

  it("does not find a passage whose number has changed", () => {
    const page = norm("<p>not later than <em>forty-five</em> days after receipt of the request</p>");
    expect(page).not.toContain(norm("not later than thirty days after receipt of the request"));
  });

  it("ignores words that are only in a script or a style block", () => {
    expect(norm("<script>var thirty = 'thirty days'</script><p>sixty days</p>")).toBe("sixty days");
  });

  it("writes an issue that says which passage went missing and where to read it", () => {
    const text = markdown({
      checkedAt: "2027-01-04T00:00:00.000Z", found: 126, unreachable: [{ source: "bc_foi", title: "A page", url: "https://example.org/a", error: "HTTP 503", statements: 2 }],
      missing: [{ statement: "pipeda.thirty_days", source: "pipeda", title: "PIPEDA", cite: "s. 8(3)", url: "https://example.org/p", quote: "not later than thirty days" }],
    });
    expect(text).toContain("- **pipeda.thirty_days**: PIPEDA, s. 8(3)");
    expect(text).toContain('Quoted: "not later than thirty days"');
    expect(text).toContain("- **bc_foi**: A page (2 passages not checked)");
    expect(text).toContain("126 passages found, 1 missing, 1 sources unreachable.");
  });

  it("reports every passage of a source whose page has been emptied, and every source that will not load", async () => {
    const { LAW } = await import("../src/core/law.js");
    const total = Object.keys(LAW.statements).length;
    const emptied = await check(() => Promise.resolve("<html><body>This page has moved.</body></html>"));
    expect(emptied.found).toBe(0);
    expect(emptied.missing).toHaveLength(total);
    const down = await check(() => Promise.reject(new Error("HTTP 503")));
    expect(down.missing).toHaveLength(0);
    expect(down.unreachable).toHaveLength(Object.keys(LAW.sources).length);
  });
});
