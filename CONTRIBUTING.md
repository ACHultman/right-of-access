# Contributing

## Running it

Node 22 or later.

```sh
npm install      # also builds dist/
npm run check    # lint, typecheck, unit tests, and a packed-tarball smoke test
npm run site     # build the web app into site/
npm run e2e      # browser tests: npx playwright install once first
npm run sources  # fetch every cited source and check each quoted passage (needs the network)
npm run pedant   # audit the built MCP server with mcp-pedant
```

To look at the app: `npm run site && node scripts/serve-site.mjs`, then open http://127.0.0.1:4787/.

CI runs `check` on Linux (Node 22, 24, 26), macOS and Windows, the browser tests in Chromium, Firefox and WebKit at phone and desktop sizes, an [mcp-pedant](https://github.com/ACHultman/mcp-pedant) audit at `--fail-on low` with `--probe-writes`, and an install from git on npm 10, 11 and 12. A pull request needs all of it green.

## Where things are

- `src/data/law.json`: every source, quotation, period and section number. The only place a legal number may be written.
- `src/core/`: dates, holidays, deadlines, which-law, letters, the tracker file format, the calendar export. No DOM and no Node APIs, so the web app and the server share it.
- `src/core/locales/en.ts` and `web/strings.en.ts`: every sentence a person reads. Numbers and sections arrive through placeholders.
- `web/`: the static app. `src/server.ts`, `src/store.ts`, `src/index.ts`: the MCP server.

## Changing a legal statement

This is the part that has to be done carefully.

1. Read the primary source: the statute on the official legislation site, or the regulator's own page. Not a summary, not a law firm's blog, not a model's memory.
2. Add or change the statement in `src/data/law.json`: the source id, the section, and the passage copied exactly. Update `readOn` for that source.
3. Run `npm run sources`. It must find every passage.
4. Change the number in the regime, if one changed. Then run the tests. The deadline tests have worked examples that will need new expected dates. Work those out by hand, from the statute, before you look at what the code gives.
5. If the source does not settle the question, do not guess. Add an entry under `unclear`, write the sentence in `en.ts` that says so in plain words, and show it where it matters.

A test fails if app text contains a digit of its own, cites a statement that does not exist, or reads above about a grade-8 level.

## Adding a language

Copy `src/core/locales/en.ts` and `web/strings.en.ts`, translate, and register the locale in `src/core/i18n.ts`. The letters are built from the same strings, so they come along. The statute quotations would need the French text of each source, read and checked the same way. That is the real work, and it has not been done.

## The tests, by level

- `test/deadline.test.ts`, `test/deadline.property.test.ts`, `test/holidays.test.ts`: the arithmetic.
- `test/law-data.test.ts`, `test/strings.test.ts`, `test/readme.test.ts`: the data file, the text and the README agree.
- `test/letters.test.ts`, `test/tracker.test.ts`: the letters and the file format.
- `test/server.test.ts`: the server and an SDK client in one process, in both protocol eras.
- `test/stdio.test.ts`: the compiled binary as a child process.
- `scripts/smoke-packed.mjs`: `npm pack`, install the tarball, run what was installed.
- `e2e/`: the web app in real browsers. `network.spec.ts` is the proof that nothing leaves the page.
- `scripts/check-deployed.mjs`: the live site serves the commit it should, with the policy it should.

Use only made-up people and companies in tests and examples.

## Releasing

1. Bump `version` in `package.json` (`npm version --no-git-tag-version <x.y.z>` also updates the lockfile) and in `server.json`, in all three places it appears there.
2. Move the "Unreleased" notes in `CHANGELOG.md` under the new version, with the date.
3. Update the pinned tag in the README. `test/release.test.ts` fails if any of these disagree.
4. Tag `vX.Y.Z` on `main` and publish a GitHub Release from the changelog entry.

Publishing the release runs `.github/workflows/release.yml`, which checks the tag against `package.json`, runs `npm run check`, builds the MCP Bundle and attaches it and its `server.json` to the release. Nothing is published to npm or to the MCP Registry.
