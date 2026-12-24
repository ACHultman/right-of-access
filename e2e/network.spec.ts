import { expect, test } from "@playwright/test";

import { addToTracker, draftGymLetter, readDownload, setToday } from "./helpers.js";

/**
 * The proof behind the sentence on the first screen. Every request the
 * browser makes is recorded while a whole request is drafted, tracked,
 * exported and followed up. The only ones allowed are the page's own four
 * files, fetched once, before the first keystroke.
 */
test("nothing typed leaves the page: the only requests are the page's own files", async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL ?? "").origin;
  const requests: { url: string; method: string; body: string | null; afterLoad: boolean }[] = [];
  let loaded = false;
  context.on("request", (request) => {
    requests.push({ url: request.url(), method: request.method(), body: request.postData(), afterLoad: loaded });
  });
  const blockedByPolicy: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy|content-security-policy/i.test(message.text())) blockedByPolicy.push(message.text());
  });

  await setToday(page, "2027-01-04");
  await page.goto("./");
  await expect(page.locator("html")).toHaveAttribute("data-ready", "true");
  await page.waitForLoadState("networkidle");
  loaded = true;

  await draftGymLetter(page);
  await readDownload(page, () => page.getByRole("button", { name: "Download as text" }).click());
  await addToTracker(page, "2027-01-04");
  await setToday(page, "2027-03-01");
  await page.reload();
  await page.getByRole("button", { name: "Write the follow-up letter" }).click();
  await page.getByRole("button", { name: "Write the draft" }).click();
  await page.goto("./#/tracker");
  await readDownload(page, () => page.getByRole("button", { name: "Export file" }).click());
  await readDownload(page, () => page.getByRole("button", { name: "Calendar file" }).click());
  await page.goto("./#/sources");
  await page.goto("./#/about");
  await page.waitForLoadState("networkidle");

  const real = requests.filter((request) => !request.url.startsWith("blob:") && !request.url.startsWith("data:"));
  // Same origin, GET, no body, and only the files the site is made of.
  const allowed = new Set(["", "index.html", "app.js", "styles.css", "icon.svg"].map((file) => new URL(file, new URL("./", baseURL)).href));
  for (const request of real) {
    expect(new URL(request.url).origin, request.url).toBe(origin);
    expect(request.method, request.url).toBe("GET");
    expect(request.body, request.url).toBeNull();
    expect(allowed.has(request.url.split("#")[0] ?? ""), `unexpected request: ${request.url}`).toBe(true);
    expect(request.url, "what was typed must not appear in any address").not.toMatch(/maya|okafor|northgate|48213|alder/i);
  }
  expect(real.length).toBeGreaterThan(0);
  expect(blockedByPolicy).toEqual([]);

  // The browser's own storage that could carry data to a server on a later visit: none is used.
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length }))).toEqual({ local: 0, session: 0 });
  expect(await page.evaluate(() => "serviceWorker" in navigator ? navigator.serviceWorker.getRegistrations().then((found) => found.length) : 0)).toBe(0);
});

test("the page's own policy forbids it from sending anything, even to its own server", async ({ page }) => {
  await page.goto("./");
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(policy).toBe("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'");
  expect(await page.locator('meta[name="referrer"]').getAttribute("content")).toBe("no-referrer");

  const attempts = await page.evaluate(async () => {
    const tryFetch = (url: string) => fetch(url, { method: "POST", body: "x" }).then(() => "sent", () => "blocked");
    const beacon = (() => { try { return navigator.sendBeacon("https://example.com/collect", "x") ? "queued" : "blocked"; } catch { return "blocked"; } })();
    const socket = await new Promise<string>((resolve) => {
      try {
        const ws = new WebSocket("wss://example.com/");
        ws.onopen = () => { resolve("opened"); };
        ws.onerror = () => { resolve("blocked"); };
      } catch { resolve("blocked"); }
    });
    const image = await new Promise<string>((resolve) => {
      const img = new Image();
      img.onload = () => { resolve("loaded"); };
      img.onerror = () => { resolve("blocked"); };
      img.src = "https://example.com/pixel.gif?x=1";
    });
    return { other: await tryFetch("https://example.com/collect"), own: await tryFetch("./collect"), beacon, socket, image };
  });
  expect(attempts.other).toBe("blocked");
  expect(attempts.own).toBe("blocked");
  expect(attempts.socket).toBe("blocked");
  expect(attempts.image).toBe("blocked");

  // No script, style, font or frame comes from anywhere but the site itself.
  const outside = await page.evaluate(() => [...document.querySelectorAll("script[src], link[href], img[src], iframe[src]")].map((el) => el.getAttribute("src") ?? el.getAttribute("href") ?? "").filter((url) => /^(https?:)?\/\//.test(url)));
  expect(outside).toEqual([]);
});
