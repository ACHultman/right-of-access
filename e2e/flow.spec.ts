import { expect, test } from "@playwright/test";

import { GYM, MAYA, addToTracker, draftGymLetter, next, readDownload, ready, setToday } from "./helpers.js";

test.beforeEach(async ({ page }) => {
  await setToday(page, "2027-01-04");
});

test("the first screen says what it is, the legal notice once, and the privacy sentence", async ({ page }) => {
  await ready(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ask a company or a government office for the information it holds about you");
  await expect(page.getByText("This is legal information, not legal advice, and I am an engineer, not a lawyer.")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Report an error" })).toHaveAttribute("href", "https://github.com/ACHultman/right-of-access/issues/new?template=error.yml");
  await expect(page.getByText("Everything you type stays in this browser")).toBeVisible();
  await expect(page.getByText("You are not tracking any requests yet.")).toBeVisible();
});

test("from the first question to a tracked request, then the follow-up and the regulator draft", async ({ page }) => {
  await draftGymLetter(page);

  const letter = page.getByLabel("Letter text");
  await expect(letter).toContainText("Maya Okafor\n204-1180 Alder Lane");
  await expect(letter).toContainText("January 4, 2027");
  await expect(letter).toContainText("Re: Request for access to my personal information under the Personal Information Protection Act");
  await expect(letter).toContainText("PIPA requires you to respond not later than 30 days after you receive this request (s. 29(1)(a)).");
  await expect(letter).toContainText("3. The names of the individuals and organizations to whom it has been disclosed (s. 23(1)(c)).");
  await expect(letter).toContainText("What I am looking for: My membership file and door-access logs, 2024 to 2026.");

  // The three ways out: a text file, the person's own mail program, the printer.
  const file = await readDownload(page, () => page.getByRole("button", { name: "Download as text" }).click());
  expect(file.name).toBe("request-northgate-fitness-ltd.txt");
  expect(file.text).toBe(await letter.innerText().then((text) => (text.endsWith("\n") ? text : `${text}\n`)));
  const mail = await page.getByRole("link", { name: "Open in my email program" }).getAttribute("href");
  expect(mail).toMatch(/^mailto:privacy@northgate\.example\?subject=Request%20for%20access/);
  expect(new URL(mail ?? "").searchParams.get("body")).toContain("Dear Privacy Officer,\r\n\r\nI am asking for access to my personal information.");

  // The deadline appears before anything is saved, with its working shown.
  const sent = page.getByRole("region", { name: "After you send it" });
  await expect(sent).toContainText("Earliest last day, until you enter the day they received it");
  await expect(sent).toContainText("Tuesday, February 16, 2027");
  await page.getByLabel("The day they received it").fill("2027-01-04");
  await expect(sent).toContainText("Last day for a response");
  await expect(sent).toContainText("Holidays inside the count, which were skipped: Family Day (2027-02-15).");
  await expect(sent).toContainText("With the longest extension they can take on their own");
  await expect(sent).toContainText("Thursday, April 1, 2027");
  await sent.getByText("Sources").first().click();
  await expect(sent.getByRole("link", { name: "BC PIPA, s. 29(1)(a)" })).toHaveAttribute("href", "https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/03063_01");

  await addToTracker(page, "2027-01-04");
  await expect(page.getByText("Waiting")).toBeVisible();
  await expect(page.getByText("43 days left")).toBeVisible();
  await expect(page.getByText("The follow-up letter is ready the day after the last day.")).toBeVisible();

  // The last day itself is not late.
  await setToday(page, "2027-02-16");
  await page.reload();
  await expect(page.getByText("Due today")).toBeVisible();
  await expect(page.getByText("The last day is today")).toBeVisible();

  await setToday(page, "2027-02-17");
  await page.reload();
  await expect(page.getByText("Overdue", { exact: true })).toBeVisible();
  await expect(page.getByText("1 day overdue")).toBeVisible();
  await page.getByLabel("Your name, to sign it").fill(MAYA.name);
  await page.getByRole("button", { name: "Write the follow-up letter" }).click();
  const followUp = page.getByLabel("Follow-up letter", { exact: true });
  await expect(followUp).toContainText("On January 4, 2027 I sent you a request for access to my personal information under BC PIPA. You received it on January 4, 2027. BC PIPA required you to respond by February 16, 2027.");
  await expect(followUp).toContainText("Please send me your full response by February 27, 2027. I chose that date myself.");
  await expect(followUp).toContainText("Sincerely,\n\nMaya Okafor");

  // Record the follow-up; the next step becomes the regulator.
  await page.getByLabel("The day you sent a follow-up").fill("2027-02-17");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Overdue, follow-up sent")).toBeVisible();
  await expect(page.getByText("You followed up and still have no answer. Take it to the regulator.")).toBeVisible();
  await page.getByRole("button", { name: "Write the draft" }).click();
  const draft = page.getByLabel("Request for review to the Office of the Information and Privacy Commissioner for British Columbia: no response to my request");
  await expect(draft).toContainText("Organization: Northgate Fitness Ltd.");
  await expect(draft).toContainText("Last day for a response: February 16, 2027.");
  await expect(draft).toContainText("I wrote to the organization again on February 17, 2027");
  await expect(page.getByRole("link", { name: "OIPC BC complaint and request for review form" }).last()).toHaveAttribute("href", "https://www.oipc.bc.ca/forms/individuals/complaint-and-request-for-review/");

  // A response ends the countdown.
  await page.getByRole("group", { name: "Did they respond?" }).getByLabel("Yes").check();
  await page.getByLabel("The day the response arrived").fill("2027-02-20");
  await page.getByLabel("I got some of it").check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Answered February 20, 2027")).toBeVisible();
  await expect(page.getByText("If it is a refusal or it looks incomplete, you can take it to the regulator.")).toBeVisible();
  await expect(page.getByText(GYM.email)).toHaveCount(0);
});

test("each kind of organization gets the right law, and the uncovered ones are told so", async ({ page }) => {
  await ready(page, "#/new");
  const answer = page.getByRole("region", { name: "The law that applies" });
  await expect(answer).toContainText("Answer the questions above");

  await page.getByLabel("A federal government department or agency").check();
  await expect(answer).toContainText("Privacy Act (Privacy Act)");
  await page.getByLabel("A British Columbia public body").check();
  await expect(answer).toContainText("Freedom of Information and Protection of Privacy Act (British Columbia) (BC FIPPA)");

  await page.getByLabel("A company, non-profit, landlord or union").check();
  await expect(answer).toContainText("Answer the questions above");
  await page.getByRole("group", { name: "Is it federally regulated?" }).getByLabel("Yes").check();
  await expect(answer).toContainText("Personal Information Protection and Electronic Documents Act (PIPEDA)");
  await expect(answer).toContainText("The sources say this in plain terms.");

  await page.getByRole("group", { name: "Is it federally regulated?" }).getByLabel("No", { exact: true }).check();
  await page.getByLabel("Quebec").check();
  await expect(answer).toContainText("This tool cannot write this letter");
  await expect(answer).toContainText("Quebec has its own private-sector privacy law");
  await expect(page.getByRole("button", { name: "Next", exact: true })).toHaveCount(0);

  await page.getByLabel("Outside Canada, or I am not sure").check();
  await expect(answer).toContainText("This is uncertain.");
  await expect(answer).toContainText("I could not find a simple rule");

  await page.getByLabel("Another province", { exact: true }).check();
  await page.getByLabel("As an employee, former employee or job applicant").check();
  await expect(answer).toContainText("PIPEDA covers employee information only at federally regulated organizations.");
  await expect(answer).toContainText("This tool cannot write this letter");
});

test("it does not let a step go by with what the letter needs missing", async ({ page }) => {
  await ready(page, "#/new");
  await next(page);
  await expect(page.getByText("Choose an answer for each question before you go on.").first()).toBeVisible();
  await page.getByLabel("A British Columbia public body").check();
  await next(page);
  await page.getByLabel("A correction").check();
  await next(page);
  await expect(page.getByText("Fill in both boxes, so the letter says what to change.").first()).toBeVisible();
  await expect(page.getByLabel("What is wrong or missing?")).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("What is wrong or missing?").fill("My address is listed as 12 Elm Road.");
  await page.getByLabel("What should it say?").fill("It is 204-1180 Alder Lane.");
  await next(page);
  await next(page);
  await expect(page.locator("main .error", { hasText: "Enter your name. The letter has to say who is asking." })).toBeVisible();
  await page.getByLabel("Your full name").fill(MAYA.name);
  await page.getByLabel("Its name").fill("City of Port Meridian");
  await next(page);
  // BC FIPPA sets no period for a correction, and the page says so instead of inventing one.
  await expect(page.getByLabel("Letter text")).toContainText("I make this request under British Columbia's Freedom of Information and Protection of Privacy Act (FIPPA), s. 29(1).");
  await expect(page.getByRole("region", { name: "After you send it" })).toContainText("No last day");
  await expect(page.getByRole("region", { name: "After you send it" })).toContainText("I could not find a time limit in BC FIPPA for answering a correction request.");
});

test("printing sends the letter and nothing else to the page", async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => { document.documentElement.dataset.printed = "true"; };
  });
  await draftGymLetter(page);
  await page.getByRole("button", { name: "Print or save as PDF" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-printed", "true");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#print-sheet")).toBeVisible();
  await expect(page.locator("#print-sheet")).toContainText("Dear Privacy Officer,");
  await expect(page.locator("main")).toBeHidden();
  await expect(page.locator("header.site")).toBeHidden();
  await expect(page.locator("footer.site")).toBeHidden();
});
