import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ERAS, call, scratch, textOf } from "./helpers.js";

/**
 * The compiled server as a real child process, the way a client starts it.
 * test/build.ts has already compiled it. Everything a host depends on and an
 * in-memory test cannot see is here: the shebang file, the arguments, what
 * goes to stdout, and what happens when stdin closes.
 */
const BIN = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

let dir: string;
let cleanup: () => void;
beforeEach(() => {
  ({ dir, remove: cleanup } = scratch());
});
afterEach(() => {
  cleanup();
});

const env = (extra: Record<string, string> = {}): Record<string, string> => ({
  ...(process.env as Record<string, string>),
  RIGHT_OF_ACCESS_DATA_DIR: dir,
  ...extra,
});
const run = (...args: string[]) => spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: env() });

async function connect(mode: (typeof ERAS)[number]["mode"]): Promise<Client> {
  const client = new Client({ name: "stdio-test", version: "0" }, { versionNegotiation: { mode } });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [BIN], env: env(), stderr: "ignore" }),
  );
  return client;
}

describe("the command line", () => {
  it("prints its version and exits", () => {
    expect(run("--version")).toMatchObject({ status: 0, stdout: `${version}\n`, stderr: "" });
  });

  it("prints help that names its environment variable", () => {
    const help = run("--help");
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("RIGHT_OF_ACCESS_DATA_DIR");
  });

  it("refuses an argument it does not know instead of sitting on stdin", () => {
    expect(run("--verison")).toMatchObject({ status: 2, stdout: "" });
    expect(run("--verison").stderr).toMatch(/unknown argument "--verison"/);
  });

  it("refuses a relative data directory at startup, in words", () => {
    const result = spawnSync(process.execPath, [BIN], { encoding: "utf8", env: env({ RIGHT_OF_ACCESS_DATA_DIR: "requests" }) });
    expect(result).toMatchObject({ status: 1, stdout: "" });
    expect(result.stderr).toMatch(/has to be an absolute path/);
  });
});

describe.each(ERAS)("the built server over stdio, $era", ({ mode, negotiated }) => {
  it("serves the same session a host would have", async () => {
    const client = await connect(mode);
    try {
      expect(client.getNegotiatedProtocolVersion()).toBe(negotiated);
      expect(client.getServerVersion()).toMatchObject({ name: "right-of-access", version });
      expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(["which_law", "draft_request", "compute_deadline", "list_requests", "draft_follow_up", "save_request", "update_request"]);

      const saved = await call(client, "save_request", { regime: "bc_pipa", kind: "access", organization: "Northgate Fitness Ltd.", sent_on: "2024-03-04", sent_by: "email", received_on: "2024-03-04" });
      expect(saved.structuredContent).toMatchObject({ created: true, request: { due_on: "2024-04-17", stage: "overdue" } });
      const found = await call(client, "list_requests", { filter: "overdue" });
      expect(found.structuredContent).toMatchObject({ total: 1 });

      const refused = await call(client, "draft_follow_up", { id: "r-0000000000000000", document: "follow_up" });
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toMatch(/no request "r-0000000000000000"/);
    } finally {
      await client.close();
    }
  });
});

describe("the process", () => {
  it("writes only protocol messages to stdout, and exits when stdin closes", async () => {
    const child = spawn(process.execPath, [BIN], { env: env(), stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));

    const request = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "raw", version: "0" } },
    };
    child.stdin.write(`${JSON.stringify(request)}\n`);
    await once(child.stdout, "data");
    // Closing stdin is the transport's shutdown signal. No kill, no timeout.
    child.stdin.end();
    const [code] = (await once(child, "exit")) as [number | null];

    expect(code).toBe(0);
    const lines = stdout.split("\n").filter(Boolean);
    expect(lines.length).toBeGreaterThan(0);
    for (const text of lines) expect(JSON.parse(text)).toMatchObject({ jsonrpc: "2.0" });
    expect(stderr).toContain(`right-of-access ${version} on stdio`);
  });

  // Two clients on one machine means two of these processes and one requests file.
  it("loses nothing when several processes write at the same moment", async () => {
    const clients = await Promise.all(Array.from({ length: 6 }, () => connect("legacy")));
    const [reader] = clients;
    try {
      const results = await Promise.all(
        clients.map((client, i) => call(client, "save_request", { regime: "pipeda", kind: "access", organization: `Company ${i}`, sent_on: "2027-01-04", sent_by: "email" })),
      );
      expect(results.filter((result) => result.isError)).toEqual([]);
      if (!reader) throw new Error("no clients");
      const all = await call(reader, "list_requests", { limit: 100 });
      const requests = (all.structuredContent as { requests: { organization: string }[] }).requests;
      expect(requests.map((request) => request.organization).sort()).toEqual(["Company 0", "Company 1", "Company 2", "Company 3", "Company 4", "Company 5"]);
    } finally {
      await Promise.all(clients.map((client) => client.close()));
    }
  });
});
