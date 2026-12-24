# Security

## Reporting a vulnerability

Use GitHub's private vulnerability reporting: [Report a vulnerability](https://github.com/ACHultman/right-of-access/security/advisories/new). Please do not open a public issue for something exploitable.

Fixes land on `main`, on the deployed site, and in a new tagged release. Only the latest release is supported.

A wrong date or a wrong section number is not a vulnerability, but it is the kind of bug this project cares most about. [Report it here](https://github.com/ACHultman/right-of-access/issues/new?template=error.yml).

## The web app

A static page on GitHub Pages. It has no server of its own, no account, no analytics and no third-party code. What you type is held in the page's memory until you add a request to the tracker, and then in this browser's IndexedDB.

What it defends against:

- **Sending your data anywhere.** The page's Content Security Policy is `default-src 'none'` with `script-src 'self'`, `style-src 'self'`, `img-src 'self'`, `connect-src 'none'`, `form-action 'none'` and `base-uri 'none'`. The browser refuses any network request from the page's script, including one to its own origin. `e2e/network.spec.ts` records every request during a full session in three browser engines and fails on anything but the page's own files.
- **Injected markup.** Everything you type, and everything in an imported file, is put on the page as text, never as HTML. Imported files are validated field by field and refused with a reason if anything is off.
- **Leaking where you came from.** Outbound links carry `rel="noopener noreferrer"`, and the page sets `referrer` to `no-referrer`.

What it does not defend against:

- **GitHub.** GitHub Pages serves the files and sees your IP address and browser when you load the page, like any web host. It does not see what you type.
- **Me, or whoever controls this repository.** The page runs whatever script is deployed. The policy above is in the page itself, so a changed page could carry a changed policy. The deployed commit is shown on the About page and in `version.json`. If that worries you, build it yourself and open `site/index.html` from a local server.
- **Other people who use this browser.** The tracker is not encrypted. Anyone with access to your browser profile can read it. "Delete everything" removes it.
- **Browser extensions.** An extension that can read every page can read this one.
- **Your email program.** "Open in my email program" hands the letter to it through a `mailto:` link. What happens next is between you and it.

## The MCP server

A local process that speaks MCP on stdin and stdout and reads and writes one JSON file. It opens no sockets, makes no network calls, runs no subprocesses, and has no telemetry. Its runtime dependencies are the MCP SDK and zod.

What it defends against:

- **Malformed input.** Tool arguments are validated against strict schemas with declared bounds before a handler runs. A parameter the schema does not know is refused.
- **Half-written files.** The requests file is written beside itself and renamed into place.
- **Concurrent writers.** Writes take a lock file, and a lock left by a dead process is taken over after five seconds.
- **Sending on your behalf.** There is no tool that sends, files or submits anything. It drafts.

What it does not defend against:

- **The model.** `draft_request` takes your name, address and what you are asking for as arguments, and returns a letter. All of that passes through whatever model and client you have connected, under their terms, not mine. The tracked requests, including organization names and your notes, are handed to the model by `list_requests`. If you would not type it into that assistant, do not ask the assistant to draft with it. Use the web app.
- **Other users and programs on your machine.** The file is not encrypted. On Linux and macOS it is written with mode 0600, and a directory the server creates gets mode 0700. Anything running as you can still read or edit it.
- **The install path.** `npx github:ACHultman/right-of-access` clones this repository, installs its dependencies and runs the TypeScript compiler on your machine. Pin a release tag so you get what you reviewed. A tag can be moved by whoever controls the repository.
