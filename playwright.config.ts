import { defineConfig, devices } from "@playwright/test";

/**
 * The built site, served from site/ by a plain static server, in three
 * engines at a desktop and a phone size. Set BASE_URL to run the same tests
 * against the deployed site.
 */
const deployed = process.env.BASE_URL;
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: false, deviceScaleFactor: 2 };

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 45_000,
  use: { baseURL: deployed ?? "http://127.0.0.1:4787/", trace: "retain-on-failure", timezoneId: "America/Vancouver", locale: "en-CA" },
  ...(deployed ? {} : { webServer: { command: "node scripts/serve-site.mjs 4787", url: "http://127.0.0.1:4787/", reuseExistingServer: false } }),
  projects: [
    { name: "chromium-desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox-desktop", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit-desktop", use: { ...devices["Desktop Safari"] } },
    { name: "chromium-phone", use: { ...devices["Desktop Chrome"], ...phone } },
    { name: "firefox-phone", use: { ...devices["Desktop Firefox"], ...phone, hasTouch: false } },
    { name: "webkit-phone", use: { ...devices["iPhone 14"] } },
  ],
});
