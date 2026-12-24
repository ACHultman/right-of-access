import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { addToTracker, draftGymLetter, next, ready, setToday } from "./helpers.js";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

async function clean(page: Page, where: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(results.violations.map((v) => `${where}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target.join(" ") ?? ""}`)).toEqual([]);
}

for (const scheme of ["light", "dark"] as const) {
  test(`every screen passes axe at WCAG AA, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await setToday(page, "2027-01-04");
    await ready(page);
    await clean(page, "home");

    await ready(page, "#/new");
    await next(page); // show the error state too
    await clean(page, "who, with errors");
    await page.getByLabel("A company, non-profit, landlord or union").check();
    await page.getByRole("group", { name: "Is it federally regulated?" }).getByLabel("I am not sure").check();
    await page.getByLabel("British Columbia", { exact: true }).check();
    await page.getByText("Sources").first().click();
    await clean(page, "who, answered");

    await draftGymLetter(page);
    await clean(page, "letter");
    await page.getByRole("button", { name: "Back" }).click();
    await clean(page, "details");
    await page.getByRole("button", { name: "Back" }).click();
    await clean(page, "what");
    await next(page);
    await next(page);
    await addToTracker(page, "2027-01-04");
    await clean(page, "request, waiting");

    await setToday(page, "2027-03-01");
    await page.reload();
    await page.getByRole("button", { name: "Write the follow-up letter" }).click();
    await page.getByRole("button", { name: "Write the draft" }).click();
    await clean(page, "request, overdue with drafts");
    await page.getByRole("button", { name: "Delete this request" }).click();
    await clean(page, "dialog");
    await page.getByRole("button", { name: "Cancel" }).click();

    await ready(page, "#/tracker");
    await page.getByText("Add a request I already sent").click();
    await clean(page, "tracker");
    await ready(page, "#/sources");
    await page.getByText("Passages relied on").first().click();
    await clean(page, "sources");
    await ready(page, "#/about");
    await clean(page, "about");
  });
}

test("the first step can be done with the keyboard alone, and focus follows the page", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Safari only tabs to form controls and links with a system setting Playwright cannot turn on");
  await ready(page, "#/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to the main content" })).toBeFocused();
  await page.getByRole("link", { name: "Start a request" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(page).toHaveTitle("New request: Who are you asking? · Right of Access");

  await page.keyboard.press("Tab");
  await expect(page.getByLabel("A company, non-profit, landlord or union")).toBeFocused();
  await page.keyboard.press("Space");
  // The page re-renders on every answer. Focus has to stay on the answer just given.
  await expect(page.getByLabel("A company, non-profit, landlord or union")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByLabel("A federal government department or agency")).toBeFocused();
  await expect(page.getByLabel("A federal government department or agency")).toBeChecked();
  await expect(page.getByRole("region", { name: "The law that applies" })).toContainText("Privacy Act");
  await page.getByRole("button", { name: "Next", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New request: What do you want?");
});

test("nothing is wider than the screen, and every control is big enough to touch", async ({ page }) => {
  await setToday(page, "2027-01-04");
  const fits = async (where: string) => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${where} scrolls sideways`).toBeLessThanOrEqual(1);
  };
  await ready(page);
  await fits("home");
  await draftGymLetter(page);
  await fits("letter");
  await addToTracker(page, "2027-01-04");
  await fits("request");
  await ready(page, "#/sources");
  await fits("sources");

  await ready(page, "#/tracker");
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("main .button, header nav a, main input[type=text], main select")]
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({ text: el.textContent.trim().slice(0, 30), height: Math.round(el.getBoundingClientRect().height) }))
      .filter((found) => found.height < 44));
  expect(small).toEqual([]);
});
