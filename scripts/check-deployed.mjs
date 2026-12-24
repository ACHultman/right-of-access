#!/usr/bin/env node
// Checks the live site, not the build: it serves the commit it should, the
// page carries the policy that stops it from sending anything, and the page
// loads nothing from anywhere else.
//
//   node scripts/check-deployed.mjs https://achultman.github.io/right-of-access/ [commit]
//
// With a commit, waits up to five minutes for the deploy to reach it.
import assert from "node:assert/strict";

const base = new URL(process.argv[2] ?? "https://achultman.github.io/right-of-access/");
const want = (process.argv[3] ?? "").slice(0, 12);
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'";

const get = async (path) => {
  const response = await fetch(new URL(`${path}${path.includes("?") ? "&" : "?"}t=${Date.now()}`, base), { signal: AbortSignal.timeout(20_000), cache: "no-store" });
  assert.equal(response.status, 200, `${path} answered ${response.status}`);
  return { text: await response.text(), type: response.headers.get("content-type") ?? "" };
};

let version;
for (let attempt = 0; ; attempt++) {
  try {
    version = JSON.parse((await get("version.json")).text);
    if (!want || version.commit === want) break;
  } catch (error) {
    if (attempt >= 30) throw error;
  }
  if (attempt >= 30) throw new Error(`The site serves commit ${version?.commit}, expected ${want}.`);
  await new Promise((resolve) => setTimeout(resolve, 10_000));
}
console.log(`ok: ${base.href} serves ${version.name} ${version.version}, commit ${version.commit}, law read ${version.lawReadOn}`);

const page = await get("");
assert.match(page.type, /text\/html/);
const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(page.text)?.[1];
assert.equal(policy, POLICY, "the page's Content Security Policy");
console.log("ok: the page carries the policy that forbids every outgoing request");

const loaded = [...page.text.matchAll(/<(?:script|link|img|iframe)\b[^>]*?\b(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
assert.deepEqual(loaded.sort(), ["app.js", "icon.svg", "styles.css"], "what the page loads");
assert.doesNotMatch(page.text, /<script(?![^>]*\bsrc=)/, "no inline script");
console.log(`ok: the page loads only ${loaded.join(", ")}`);

const script = await get("app.js");
assert.match(script.type, /javascript/);
// The bundle may name outside addresses only as links for a person to click, never as something it calls.
for (const call of ["fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "EventSource", "importScripts", "serviceWorker"]) {
  assert.ok(!script.text.includes(call), `app.js mentions ${call}`);
}
assert.match((await get("styles.css")).type, /css/);
assert.doesNotMatch((await get("styles.css")).text, /url\(|@import/, "the stylesheet loads nothing");
console.log("ok: the script has no way to call out, and the stylesheet loads nothing");
