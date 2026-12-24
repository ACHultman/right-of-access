import { test } from "@playwright/test";

import { addToTracker, draftGymLetter, ready, setToday } from "./helpers.js";

/**
 * Writes the pictures in docs/screenshots. Not part of the normal run:
 * `SCREENSHOTS=1 npx playwright test screenshots --project=chromium-desktop --project=chromium-phone`.
 */
test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to write the pictures");

test("pictures", async ({ page }, info) => {
  const size = info.project.name.endsWith("phone") ? "phone" : "desktop";
  const shot = (name: string, fullPage = true) => page.screenshot({ path: `docs/screenshots/${name}-${size}.png`, fullPage });
  await setToday(page, "2027-01-04");
  await ready(page);
  await shot("home");
  await ready(page, "#/new");
  await page.getByLabel("A company, non-profit, landlord or union").check();
  await page.getByRole("group", { name: "Is it federally regulated?" }).getByLabel("No", { exact: true }).check();
  await page.getByLabel("British Columbia", { exact: true }).check();
  await page.getByText("Sources").first().click();
  await shot("which-law");
  await draftGymLetter(page);
  await page.getByLabel("The day they received it").fill("2027-01-04");
  await shot("letter");
  await addToTracker(page, "2027-01-04");
  await setToday(page, "2027-02-24");
  await page.reload();
  await page.getByRole("button", { name: "Write the follow-up letter" }).click();
  await shot("overdue");
  await ready(page, "#/tracker");
  await shot("tracker");
  if (size === "desktop") {
    await page.emulateMedia({ colorScheme: "dark" });
    await shot("tracker-dark");
    await ready(page, "#/sources");
    await shot("sources-dark", false);
  }
});
