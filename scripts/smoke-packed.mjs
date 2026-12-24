#!/usr/bin/env node
// Pack the project the way npm would ship it, install the tarball somewhere
// clean, and use what got installed: --version through the bin shim, then a
// real session in both protocol eras. This is the test that notices a file
// missing from "files" in package.json. In Node, not bash, so it runs on Windows.
//
//   npm run smoke
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const root = fileURLToPath(new URL("..", import.meta.url));
const windows = process.platform === "win32";
// npm and the bin shims are .cmd files on Windows, which need a shell to start.
const run = (command, args, options = {}) =>
  execFileSync(command, args, { encoding: "utf8", shell: windows, ...options });
const { name, version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const work = mkdtempSync(join(tmpdir(), `${name}-smoke-`));
try {
  // `npm pack` runs the prepare script, so the tarball is built from this source.
  const tarball = run("npm", ["pack", "--silent", "--pack-destination", work], { cwd: root }).trim().split(/\r?\n/).at(-1);
  writeFileSync(join(work, "package.json"), JSON.stringify({ name: "smoke", private: true }));
  run("npm", ["install", "--silent", "--no-audit", "--no-fund", `./${tarball}`], { cwd: work });

  const shim = join(work, "node_modules", ".bin", windows ? `${name}.cmd` : name);
  const reported = run(windows ? `"${shim}"` : shim, ["--version"]).trim();
  assert.equal(reported, version, "--version from the installed bin");

  const entry = join(work, "node_modules", name, "dist", "index.js");
  const env = { ...process.env, RIGHT_OF_ACCESS_DATA_DIR: join(work, "data") };
  for (const mode of [{ pin: "2026-07-28" }, "legacy"]) {
    const client = new Client({ name: "smoke", version: "0" }, { versionNegotiation: { mode } });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], env, stderr: "ignore" }));
    try {
      assert.deepEqual(client.getServerVersion()?.version, version);
      // The data file has to have made it into the tarball: the deadline comes from it.
      const due = await client.callTool({ name: "compute_deadline", arguments: { regime: "bc_pipa", kind: "access", sent_on: "2027-01-04", received_on: "2027-01-04" } });
      assert.notEqual(due.isError, true, JSON.stringify(due.content));
      assert.equal(due.structuredContent.due_on, "2027-02-16");
      const saved = await client.callTool({ name: "save_request", arguments: { regime: "pipeda", kind: "access", organization: "Harbourline Mobile Inc.", sent_on: "2027-01-04", sent_by: "email" } });
      assert.notEqual(saved.isError, true, JSON.stringify(saved.content));
      const listed = await client.callTool({ name: "list_requests", arguments: {} });
      assert.equal(listed.structuredContent.total, 1);
      console.log(`ok: ${client.getNegotiatedProtocolVersion()} session against the installed package`);
    } finally {
      await client.close();
    }
  }
  console.log(`ok: ${tarball} installs, reports ${reported}, and serves both protocol eras`);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 3 });
}
