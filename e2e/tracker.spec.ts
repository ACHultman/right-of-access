import { expect, test } from "@playwright/test";

import { GYM, addToTracker, draftGymLetter, readDownload, ready, setToday } from "./helpers.js";

test.beforeEach(async ({ page }) => {
  await setToday(page, "2027-01-04");
});

test("a request survives a reload, exports to a file, and comes back from that file after everything is deleted", async ({ page }) => {
  await draftGymLetter(page);
  await addToTracker(page, "2027-01-04");
  await page.getByLabel("Notes").fill("Sent from the library.\nKeep the receipt.");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");

  await page.reload();
  await page.getByRole("link", { name: "My requests" }).first().click();
  const card = page.getByRole("listitem").filter({ hasText: GYM.name });
  await expect(card).toContainText("Waiting");
  await expect(card).toContainText("BC PIPA · Sent January 4, 2027 · Last day February 16, 2027");

  const exported = await readDownload(page, () => page.getByRole("button", { name: "Export file" }).click());
  expect(exported.name).toBe("right-of-access-2027-01-04.json");
  const file = JSON.parse(exported.text) as { format: string; version: number; requests: Record<string, unknown>[] };
  expect(file).toMatchObject({ format: "right-of-access", version: 1 });
  expect(file.requests).toHaveLength(1);
  expect(file.requests[0]).toMatchObject({
    regime: "bc_pipa", kind: "access", wants: ["copy", "use", "disclosure"], organization: GYM.name, sentOn: "2027-01-04", sentBy: "email", receivedOn: "2027-01-04",
    notes: "Sent from the library.\nKeep the receipt.", contact: "privacy@northgate.example\nPrivacy Office\n88 Quay Street\nVancouver BC  V6B 0B0",
  });
  expect(String(file.requests[0]?.letter)).toContain("Dear Privacy Officer,");

  const calendar = await readDownload(page, () => page.getByRole("button", { name: "Calendar file" }).click());
  expect(calendar.name).toBe("right-of-access-2027-01-04.ics");
  expect(calendar.text).toContain("DTSTART;VALUE=DATE:20270216\r\n");
  expect(calendar.text).toContain("SUMMARY:Last day for Northgate Fitness Ltd. to respond (BC PIPA)");

  // Delete everything asks first, and Cancel is the safe default.
  await page.getByRole("button", { name: "Delete everything" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete everything?" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: "Delete everything" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Yes, delete everything" }).click();
  await expect(page.getByText("No requests yet.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("No requests yet.")).toBeVisible();
  // The database itself was removed and made again empty, not only hidden.
  expect(await page.evaluate(() => new Promise<number>((resolve) => {
    const open = indexedDB.open("right-of-access");
    open.onsuccess = () => { const count = open.result.transaction("requests").objectStore("requests").count(); count.onsuccess = () => { resolve(count.result); }; };
  }))).toBe(0);

  // The exported file brings it all back, byte for byte on the next export.
  await page.locator("#import-file").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(exported.text) });
  await expect(page.getByRole("status")).toHaveText("Imported 1 request. Requests with the same id were replaced.");
  await expect(page.getByRole("listitem").filter({ hasText: GYM.name })).toContainText("Last day February 16, 2027");
  const again = await readDownload(page, () => page.getByRole("button", { name: "Export file" }).click());
  const strip = (text: string) => JSON.stringify((JSON.parse(text) as { requests: unknown[] }).requests);
  expect(strip(again.text)).toBe(strip(exported.text));
});

test("a file that is not one of its own is refused in words, and nothing is changed", async ({ page }) => {
  await ready(page, "#/tracker");
  await page.locator("#import-file").setInputFiles({ name: "other.json", mimeType: "application/json", buffer: Buffer.from('{"hello":"world"}') });
  await expect(page.locator(".import-error")).toHaveText('This file does not say "format": "right-of-access", so it is not a file this tool wrote.');
  await page.locator("#import-file").setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ format: "right-of-access", version: 1, requests: [{ id: "x", regime: "gdpr" }] })) });
  await expect(page.locator(".import-error")).toContainText('Request 1: "regime" has to be one of pipeda, privacy_act, bc_pipa, bc_fippa.');
  await expect(page.getByText("No requests yet.")).toBeVisible();
});

test("a request already sent can be added without drafting a letter, and an extension moves its last day", async ({ page }) => {
  await ready(page, "#/tracker");
  await page.getByText("Add a request I already sent").click();
  await page.getByLabel("The law it was made under").selectOption("pipeda");
  await page.getByLabel("Its name").fill("Harbourline Mobile Inc.");
  await page.getByLabel("The day you sent it").fill("2027-01-04");
  await page.getByLabel("The day they received it").fill("2027-01-04");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Request to Harbourline Mobile Inc.");
  const summary = page.getByRole("region", { name: "Where it stands" });
  await expect(summary).toContainText("Wednesday, February 3, 2027");
  await expect(summary).toContainText("A complaint about a failure to respond must be filed by Tuesday, August 3, 2027");

  await page.getByLabel("Yes, and they gave no new date").check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(summary).toContainText("Friday, March 5, 2027");
  await expect(summary).toContainText("The longest it can take on its own is 30 more days, 60 in all.");

  await page.getByLabel("Yes, and they gave a new date").check();
  await page.getByLabel("The new date they gave").fill("2027-04-15");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(summary).toContainText("Thursday, April 15, 2027");
  await expect(summary).toContainText("That is later than the longest extension it can take on its own. Ask which rule it relies on.");

  await page.getByRole("button", { name: "Delete this request" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Yes, delete it" }).click();
  await expect(page.getByText("No requests yet.")).toBeVisible();
});

test("the sources page lists every source with its link and the day it was read", async ({ page }) => {
  await ready(page, "#/sources");
  await expect(page.getByRole("heading", { level: 2, name: "Personal Information Protection and Electronic Documents Act, S.C. 2000, c. 5" })).toBeVisible();
  await expect(page.getByRole("link", { name: "https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/96165_00_multi" })).toBeVisible();
  await expect(page.getByText("read December 24, 2026").first()).toBeVisible();
  await expect(page.getByText("I could not find a time limit in the Privacy Act for complaining to the Privacy Commissioner.")).toBeVisible();
  await expect(page.getByText("Monday, February 15, 2027: Family Day")).toBeVisible();
});
