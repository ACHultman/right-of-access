import { expect, type Page } from "@playwright/test";

/** Everyone and everything here is made up. */
export const MAYA = { name: "Maya Okafor", address: "204-1180 Alder Lane\nVancouver BC  V6Z 0A0", email: "maya@example.org", phone: "604-555-0142" };
export const GYM = { name: "Northgate Fitness Ltd.", address: "Privacy Office\n88 Quay Street\nVancouver BC  V6B 0B0", email: "privacy@northgate.example" };

/** Noon in Vancouver on a given day, so "today" is the same in every engine. */
export async function setToday(page: Page, date: string): Promise<void> {
  await page.clock.setFixedTime(new Date(`${date}T12:00:00-08:00`));
}

export async function ready(page: Page, hash = ""): Promise<void> {
  await page.goto(`./${hash}`);
  await expect(page.locator("html")).toHaveAttribute("data-ready", "true");
}

export const next = (page: Page) => page.getByRole("button", { name: "Next", exact: true }).click();

/** Walks the four steps for a BC gym and stops on the letter. */
export async function draftGymLetter(page: Page): Promise<void> {
  await ready(page, "#/new");
  await page.getByLabel("A company, non-profit, landlord or union").check();
  await page.getByRole("group", { name: "Is it federally regulated?" }).getByLabel("No", { exact: true }).check();
  await page.getByLabel("British Columbia", { exact: true }).check();
  await expect(page.getByRole("region", { name: "The law that applies" })).toContainText("Personal Information Protection Act (British Columbia) (BC PIPA)");
  await next(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New request: What do you want?");
  await page.getByLabel("How they have used it").check();
  await page.getByLabel("Who they have given it to").check();
  await page.getByLabel("What should they look for?").fill("My membership file and door-access logs, 2024 to 2026.");
  await page.getByLabel("Account, file or member numbers").fill("Member 48213");
  await next(page);
  await page.getByLabel("Your full name").fill(MAYA.name);
  await page.getByLabel("Your mailing address").fill(MAYA.address);
  await page.getByLabel("Your email address").fill(MAYA.email);
  await page.getByLabel("Your phone number").fill(MAYA.phone);
  await page.getByLabel("Its name").fill(GYM.name);
  await page.getByLabel("Mailing address of its privacy office").fill(GYM.address);
  await page.getByLabel("Email address of its privacy office").fill(GYM.email);
  await next(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New request: Your letter");
}

/** Records the drafted letter as sent and received on the given day. */
export async function addToTracker(page: Page, sentOn: string, receivedOn = sentOn): Promise<void> {
  await page.getByLabel("The day you sent it").fill(sentOn);
  await page.getByLabel("The day they received it").fill(receivedOn);
  await page.getByRole("button", { name: "Add to my requests" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Request to ${GYM.name}`);
}

export async function readDownload(page: Page, click: () => Promise<void>): Promise<{ name: string; text: string }> {
  const [download] = await Promise.all([page.waitForEvent("download"), click()]);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), text: Buffer.concat(chunks).toString("utf8") };
}
