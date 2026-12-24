#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { SERVER_NAME, SERVER_VERSION, createServer } from "./server.js";
import { RequestStore, defaultDataDir } from "./store.js";

const HELP = `${SERVER_NAME} ${SERVER_VERSION}
Draft a Canadian personal-data access request, compute the legal deadline, track what is overdue.
It speaks MCP over stdio and is meant to be started by an MCP client, not run by hand.

Usage: ${SERVER_NAME} [--version | --help]

Environment:
  RIGHT_OF_ACCESS_DATA_DIR   Where requests.json is kept: the same file the
                             web app exports and imports. An absolute path,
                             or one starting with ~/. Defaults to the XDG data
                             directory, or %LOCALAPPDATA% on Windows.

It drafts letters and computes dates. It never sends anything.
The web app: https://achultman.github.io/right-of-access/
https://github.com/ACHultman/right-of-access
`;

function main(): void {
  const args = process.argv.slice(2);
  // No process.exit() after these: it can cut off output still on its way down a pipe.
  if (args[0] === "--version" || args[0] === "-v") {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }
  if (args[0] === "--help" || args[0] === "-h") {
    process.stdout.write(HELP);
    return;
  }
  if (args.length > 0) {
    // Starting anyway would leave a typo waiting on stdin for a client that is not there.
    process.stderr.write(`${SERVER_NAME}: unknown argument ${JSON.stringify(args[0])}. Try --help.\n`);
    process.exitCode = 2;
    return;
  }

  // One store for the life of the process, shared by every connection.
  const store = new RequestStore(defaultDataDir());

  // serveStdio reads the client's opening message and serves whichever
  // protocol era it speaks: 2026-07-28, or the 2025 initialize handshake.
  // It also closes when stdin does, which is how a client says goodbye.
  const handle = serveStdio(() => createServer({ store }), {
    onerror: (error) => {
      console.error(`${SERVER_NAME}: ${error.message}`);
    },
  });

  // stdout belongs to the protocol. Anything for a human goes to stderr.
  console.error(`${SERVER_NAME} ${SERVER_VERSION} on stdio, requests in ${store.dir}`);

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void handle.close().finally(() => process.exit(0));
    });
  }
}

try {
  main();
} catch (error) {
  console.error(`${SERVER_NAME}: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
