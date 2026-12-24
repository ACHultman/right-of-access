# Changelog

Notable changes to right-of-access. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Tool names, parameters and output fields, and the exported file format, are the public interface: a change to any of them is listed under "Changed". A change to a legal statement, a period or a way of counting is listed under "Law". Until 1.0, a minor version may change the interface.

## [Unreleased]

## [0.1.0] - 2026-12-24

### Added

- A web app at https://achultman.github.io/right-of-access/. It says which law applies, writes an access or correction letter, computes the last day for a response, tracks requests in the browser, writes the follow-up letter and the draft for the regulator, and exports text, a printable page, a `mailto:` link, a JSON file and an .ics calendar.
- An MCP server over the same code and the same file. Seven tools: `which_law`, `draft_request`, `compute_deadline`, `list_requests`, `draft_follow_up`, `save_request`, `update_request`. One resource, `right-of-access://sources`. One prompt, `check-my-requests`. Both protocol eras: 2026-07-28 and the 2025 `initialize` handshake.
- A weekly workflow that fetches every cited source and opens an issue if a quoted passage is no longer there.
- `server.json` for the MCP Registry, and an MCP Bundle built by the release workflow. Not published to the registry or to npm.

### Law

- Four laws: PIPEDA, the federal Privacy Act, BC PIPA and BC FIPPA. Every source was read on 2026-12-24.
- English only.

[Unreleased]: https://github.com/ACHultman/right-of-access/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/ACHultman/right-of-access/releases/tag/v0.1.0
