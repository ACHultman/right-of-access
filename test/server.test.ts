import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { serveStdio, type StdioServerHandle } from "@modelcontextprotocol/server/stdio";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { parseFile } from "../src/core/tracker.js";
import { SERVER_VERSION, SOURCES_URI, createServer } from "../src/server.js";
import { FILE_NAME, RequestStore } from "../src/store.js";
import { ERAS, call, scratch, textOf } from "./helpers.js";

const TOOLS = ["which_law", "draft_request", "compute_deadline", "list_requests", "draft_follow_up", "save_request", "update_request"];
const NOTICE = "This is legal information, not legal advice, and I am an engineer, not a lawyer.";
const sent = { regime: "pipeda", kind: "access", organization: "Harbourline Mobile Inc.", sent_on: "2027-01-04", sent_by: "email", received_on: "2027-01-04" };

/**
 * The server and an SDK client in one process, joined by an in-memory pipe.
 * It goes through serveStdio, the same entry the real binary uses, so the
 * era decision is under test too. Each test gets an empty data directory
 * and a clock fixed at 2027-02-10.
 */
describe.each(ERAS)("the server over $era", ({ mode, negotiated }) => {
  let client: Client;
  let handle: StdioServerHandle;
  let store: RequestStore;
  let dir: string;
  let cleanup: () => void;
  let clock = new Date(2027, 1, 10, 12);

  beforeEach(async () => {
    const made = scratch();
    dir = made.dir;
    cleanup = made.remove;
    clock = new Date(2027, 1, 10, 12);
    store = new RequestStore(dir);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    handle = serveStdio(() => createServer({ store, now: () => clock }), { transport: serverSide });
    client = new Client({ name: "test", version: "0" }, { versionNegotiation: { mode } });
    await client.connect(clientSide);
  });

  afterEach(async () => {
    await client.close();
    await handle.close();
    cleanup();
  });

  it("negotiates the era it was asked for and says who it is", () => {
    expect(client.getNegotiatedProtocolVersion()).toBe(negotiated);
    expect(client.getServerVersion()).toMatchObject({ name: "right-of-access", version: SERVER_VERSION });
    expect(client.getInstructions()).toMatch(/which_law/);
    expect(client.getInstructions()).toContain(NOTICE);
    expect(client.getServerCapabilities()).toMatchObject({ tools: {}, resources: {}, prompts: {} });
  });

  it("lists its tools, each with a title, strict schemas and honest annotations", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(TOOLS);
    for (const tool of tools) {
      expect(tool.title).toBeTruthy();
      expect(tool.description).toMatch(/Use it/);
      expect(tool.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
      expect(tool.outputSchema?.type).toBe("object");
      expect(tool.annotations?.openWorldHint).toBe(false);
      for (const [name, schema] of Object.entries(tool.inputSchema.properties as Record<string, Record<string, unknown>>)) {
        expect(schema.description, `${tool.name}.${name} has no description`).toBeTruthy();
      }
    }
    const hints = Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations]));
    for (const name of TOOLS.slice(0, 5)) expect(hints[name], name).toMatchObject({ readOnlyHint: true });
    expect(hints.save_request).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
    expect(hints.update_request).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });
  });

  it("declares in the schema the limits on what a call may send", async () => {
    const { tools } = await client.listTools();
    const props = (name: string) => tools.find((tool) => tool.name === name)?.inputSchema.properties as Record<string, Record<string, unknown>>;
    expect(props("draft_request").requester_name).toMatchObject({ minLength: 1, maxLength: 120 });
    expect(props("draft_request").details).toMatchObject({ maxLength: 2000 });
    expect(props("draft_request").wants).toMatchObject({ maxItems: 3 });
    expect(props("save_request").organization).toMatchObject({ minLength: 1, maxLength: 200 });
    expect(props("save_request").notes).toMatchObject({ maxLength: 4000 });
    expect(props("list_requests").limit).toMatchObject({ minimum: 1, maximum: 500 });
    expect(props("compute_deadline").sent_on).toMatchObject({ pattern: expect.any(String) as string });
    expect(props("update_request").id).toMatchObject({ pattern: expect.any(String) as string });
  });

  it("says which law applies, with reasons and sources, and asks for what it still needs", async () => {
    const bc = await call(client, "which_law", { org_type: "private", federally_regulated: "no", place: "bc" });
    expect(bc.structuredContent).toMatchObject({ regime: "bc_pipa", confidence: "likely", missing: [] });
    const reasons = (bc.structuredContent as { reasons: { text: string; sources: { label: string; url: string; quote: string }[] }[] }).reasons;
    expect(reasons[0]?.sources.map((source) => source.label)).toContain("SOR/2004-220, s. 1");
    expect(textOf(bc)).toContain("Personal Information Protection Act (British Columbia)");

    const bank = await call(client, "which_law", { org_type: "private", federally_regulated: "yes" });
    expect(bank.structuredContent).toMatchObject({ regime: "pipeda", confidence: "clear" });
    expect((await call(client, "which_law", { org_type: "federal_public" })).structuredContent).toMatchObject({ regime: "privacy_act" });
    expect((await call(client, "which_law", { org_type: "bc_public" })).structuredContent).toMatchObject({ regime: "bc_fippa" });

    const more = await call(client, "which_law", { org_type: "private" });
    expect(more.structuredContent).toMatchObject({ regime: null, missing: ["federally_regulated", "place"] });
    const none = await call(client, "which_law", { org_type: "private", federally_regulated: "no", place: "quebec" });
    expect(none.isError).toBeFalsy();
    expect(none.structuredContent).toMatchObject({ regime: null, missing: [] });
    expect(textOf(none)).toMatch(/does not cover/);
  });

  it("drafts a letter and sends nothing", async () => {
    const result = await call(client, "draft_request", {
      regime: "pipeda",
      kind: "access",
      wants: ["copy", "disclosure"],
      requester_name: "Maya Okafor",
      requester_email: "maya@example.org",
      organization_name: "Harbourline Mobile Inc.",
      details: "My account and call records, 2025 and 2026.",
    });
    const out = result.structuredContent as { subject: string; letter: string; send_to: string; unclear: string[]; sources: { label: string }[]; notice: string };
    expect(out.subject).toBe("Request for access to my personal information under PIPEDA");
    expect(out.letter).toContain("February 10, 2027");
    expect(out.letter).toContain("not later than 30 days after you receive this request (s. 8(3))");
    expect(out.letter).toContain("2. An account of the third parties");
    expect(out.send_to).toMatch(/privacy officer/);
    expect(out.notice).toBe(NOTICE);
    expect(out.sources.map((source) => source.label)).toContain("PIPEDA, s. 8(3)");
    expect(textOf(result)).toContain(NOTICE);
    // Nothing was recorded: drafting is not sending.
    expect(await store.list()).toEqual([]);
  });

  it("refuses a correction with nothing to correct, in words the model can act on", async () => {
    const result = await call(client, "draft_request", { regime: "bc_pipa", kind: "correction", requester_name: "Maya Okafor", organization_name: "Northgate Fitness Ltd." });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/correction_wrong .* and correction_right/);
  });

  it("computes a deadline with its steps, its sources and what is unclear", async () => {
    const result = await call(client, "compute_deadline", { regime: "bc_fippa", kind: "access", sent_on: "2027-01-04", received_on: "2027-01-04" });
    expect(result.structuredContent).toMatchObject({
      day_type: "business",
      due_on: "2027-02-16",
      base_due_on: "2027-02-16",
      longest_extension_due_on: "2027-04-01",
      regulator_from: "2027-02-17",
      regulator_until: null,
      receipt_assumed: false,
      notice: NOTICE,
    });
    expect(textOf(result)).toContain("Family Day (2027-02-15)");
    const federal = await call(client, "compute_deadline", { regime: "pipeda", kind: "access", sent_on: "2027-01-08" });
    expect(federal.structuredContent).toMatchObject({ due_on: "2027-02-08", receipt_assumed: true, regulator_until: "2027-08-09" });
    expect(textOf(federal)).toMatch(/Unclear: The clock starts when the organization receives/);
    const extended = await call(client, "compute_deadline", { regime: "pipeda", kind: "access", sent_on: "2027-01-04", extension_claimed: true });
    expect(extended.structuredContent).toMatchObject({ due_on: "2027-03-05" });
  });

  it.each([
    ["a day that does not exist", { regime: "pipeda", kind: "access", sent_on: "2027-02-30" }, /does not exist/],
    ["a date in another shape", { regime: "pipeda", kind: "access", sent_on: "Jan 4 2027" }, /YYYY-MM-DD/],
    ["a date outside the checked range", { regime: "pipeda", kind: "access", sent_on: "2019-01-04" }, /outside 2024-01-01 to 2035-12-31/],
    ["received before sent", { regime: "pipeda", kind: "access", sent_on: "2027-01-04", received_on: "2027-01-01" }, /before the sent date/],
    ["a law it does not cover", { regime: "gdpr", kind: "access", sent_on: "2027-01-04" }, /regime/],
    ["a parameter it does not know", { regime: "pipeda", kind: "access", sent_on: "2027-01-04", sentOn: "2027-01-04" }, /sentOn/],
  ])("refuses %s as a result the model can read", async (_name, args, message) => {
    const result = await call(client, "compute_deadline", args);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(message);
  });

  it("saves a request once however often it is asked, and writes the file the web app reads", async () => {
    const first = await call(client, "save_request", sent);
    expect(first.structuredContent).toMatchObject({ created: true, request: { organization: "Harbourline Mobile Inc.", due_on: "2027-02-03", stage: "overdue", days_overdue: 7 } });
    const before = readFileSync(join(dir, FILE_NAME), "utf8");
    const again = await call(client, "save_request", { ...sent, organization: "  harbourline mobile INC. ", notes: "a second try" });
    expect(again.structuredContent).toMatchObject({ created: false, request: { organization: "Harbourline Mobile Inc." } });
    expect(readFileSync(join(dir, FILE_NAME), "utf8")).toBe(before);
    const file = parseFile(before);
    expect(file.requests).toHaveLength(1);
    expect(file.requests[0]).toMatchObject({ regime: "pipeda", wants: ["copy"], sentBy: "email", receivedOn: "2027-01-04" });
  });

  it("refuses to save what it cannot stand behind, and writes nothing", async () => {
    for (const args of [{ ...sent, sent_on: "2019-01-04", received_on: "2019-01-04" }, { ...sent, received_on: "2027-01-01" }, { ...sent, organization: "   " }, { ...sent, sent_by: "pigeon" }]) {
      const result = await call(client, "save_request", args);
      expect(result.isError, JSON.stringify(args)).toBe(true);
    }
    expect(await store.list()).toEqual([]);
  });

  it("lists what is overdue, most urgent first", async () => {
    await call(client, "save_request", sent);
    await call(client, "save_request", { ...sent, regime: "bc_pipa", organization: "Northgate Fitness Ltd." });
    await call(client, "save_request", { ...sent, organization: "Answered Co." });
    const id = ((await call(client, "list_requests")).structuredContent as { requests: { id: string; organization: string }[] }).requests.find((r) => r.organization === "Answered Co.")?.id ?? "";
    await call(client, "update_request", { id, response_on: "2027-01-20", response_outcome: "complete" });

    const all = await call(client, "list_requests");
    expect(all.structuredContent).toMatchObject({ today: "2027-02-10", total: 3 });
    expect((all.structuredContent as { requests: { organization: string; stage: string }[] }).requests.map((r) => [r.organization, r.stage])).toEqual([
      ["Harbourline Mobile Inc.", "overdue"],
      ["Northgate Fitness Ltd.", "waiting"],
      ["Answered Co.", "answered"],
    ]);
    const overdue = await call(client, "list_requests", { filter: "overdue" });
    expect(overdue.structuredContent).toMatchObject({ total: 1 });
    expect(textOf(overdue)).toContain("7 days overdue (was due 2027-02-03)");
    expect((await call(client, "list_requests", { filter: "open" })).structuredContent).toMatchObject({ total: 2 });
    expect((await call(client, "list_requests", { limit: 1 })).structuredContent).toMatchObject({ total: 3, requests: [{ organization: "Harbourline Mobile Inc." }] });
  });

  it("updates a request, and a repeated update changes nothing", async () => {
    const saved = await call(client, "save_request", { ...sent, received_on: undefined });
    const id = (saved.structuredContent as { request: { id: string } }).request.id;
    const updated = await call(client, "update_request", { id, received_on: "2027-01-06", extension_claimed: true });
    expect(updated.structuredContent).toMatchObject({ request: { received_on: "2027-01-06", due_on: "2027-03-08", stage: "waiting" } });
    const before = readFileSync(join(dir, FILE_NAME), "utf8");
    clock = new Date(2027, 1, 11, 9);
    await call(client, "update_request", { id, received_on: "2027-01-06", extension_claimed: true });
    expect(readFileSync(join(dir, FILE_NAME), "utf8")).toBe(before);

    const cleared = await call(client, "update_request", { id, extension_claimed: false });
    expect(cleared.structuredContent).toMatchObject({ request: { due_on: "2027-02-05", stage: "overdue" } });
    const dated = await call(client, "update_request", { id, extended_to: "2027-02-26" });
    expect(dated.structuredContent).toMatchObject({ request: { due_on: "2027-02-26" } });
  });

  it.each([
    ["an id that does not exist", { id: "r-0000000000000000", notes: "x" }, /no request "r-0000000000000000".*list_requests/],
    ["nothing to change", { id: "r-0000000000000000" }, /at least one field/],
    ["half a response", { id: "r-0000000000000000", response_on: "2027-02-01" }, /go together/],
    ["a new date and a cleared extension at once", { id: "r-0000000000000000", extended_to: "2027-03-01", extension_claimed: false }, /one or the other/],
    ["an id that is not an id", { id: "../../etc/passwd", notes: "x" }, /letters, digits/],
  ])("refuses an update with %s", async (_name, args, message) => {
    const result = await call(client, "update_request", args);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(message);
  });

  it("refuses a response dated before the request was sent", async () => {
    const saved = await call(client, "save_request", sent);
    const id = (saved.structuredContent as { request: { id: string } }).request.id;
    const result = await call(client, "update_request", { id, response_on: "2027-01-01", response_outcome: "complete" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/"response.on" is before "sentOn"/);
  });

  it("drafts the follow-up only when the last day has passed", async () => {
    const late = (await call(client, "save_request", sent)).structuredContent as { request: { id: string } };
    const early = (await call(client, "save_request", { ...sent, regime: "bc_pipa", organization: "Northgate Fitness Ltd." })).structuredContent as { request: { id: string } };

    const letter = await call(client, "draft_follow_up", { id: late.request.id, document: "follow_up", requester_name: "Maya Okafor" });
    const out = letter.structuredContent as { title: string; text: string; file_by: string; regulator: { form_url: string } };
    expect(out.title).toBe("No response to my request of January 4, 2027");
    expect(out.text).toContain("PIPEDA required you to respond by February 3, 2027.");
    expect(out.text).toContain("Maya Okafor");
    expect(out.file_by).toBe("2027-08-03");
    expect(out.regulator.form_url).toBe("https://services.priv.gc.ca/plainte-complaint/en/triage");

    const refused = await call(client, "draft_follow_up", { id: early.request.id, document: "follow_up" });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/is not overdue. The last day for a response is 2027-02-16 and today is 2027-02-10/);
    const tooSoon = await call(client, "draft_follow_up", { id: early.request.id, document: "regulator" });
    expect(tooSoon.isError).toBe(true);

    const complaint = await call(client, "draft_follow_up", { id: late.request.id, document: "regulator" });
    expect((complaint.structuredContent as { title: string }).title).toMatch(/^Complaint to the Office of the Privacy Commissioner of Canada/);
    expect(textOf(complaint)).toContain("As of February 10, 2027 I have received no response.");
    const missing = await call(client, "draft_follow_up", { id: "r-ffffffffffffffff", document: "follow_up" });
    expect(textOf(missing)).toMatch(/no request "r-ffffffffffffffff"/);
  });

  it("reads a file the web app exported, and says so plainly when a file is not one", async () => {
    const exported = {
      format: "right-of-access",
      version: 1,
      exportedAt: "2027-02-01T00:00:00.000Z",
      requests: [{ id: "8c5f0a52-1b7e-4d0c-9a51-0c1d2e3f4a5b", regime: "bc_fippa", kind: "access", wants: ["copy"], organization: "City of Port Meridian", sentOn: "2027-01-04", sentBy: "mail", createdAt: "2027-01-04T00:00:00.000Z", updatedAt: "2027-01-04T00:00:00.000Z" }],
    };
    writeFileSync(join(dir, FILE_NAME), JSON.stringify(exported));
    const listed = await call(client, "list_requests");
    expect(listed.structuredContent).toMatchObject({ total: 1, requests: [{ organization: "City of Port Meridian", due_on: "2027-02-16", stage: "waiting", next: expect.stringMatching(/Find out when your letter arrived/) as string }] });

    writeFileSync(join(dir, FILE_NAME), '{"format":"something else"}');
    const broken = await call(client, "list_requests");
    expect(broken.isError).toBe(true);
    expect(textOf(broken)).toMatch(/is not usable.*not a file this tool wrote.*Export a fresh file/);
    const refused = await call(client, "save_request", sent);
    expect(refused.isError).toBe(true);
    expect(readFileSync(join(dir, FILE_NAME), "utf8")).toBe('{"format":"something else"}');
  });

  it("answers an unknown tool, resource or prompt with a protocol error", async () => {
    await expect(client.callTool({ name: "send_letter", arguments: {} })).rejects.toMatchObject({ code: -32602 });
    await expect(client.readResource({ uri: "right-of-access://nope" })).rejects.toMatchObject({ code: -32602 });
    await expect(client.getPrompt({ name: "no-such-prompt" })).rejects.toMatchObject({ code: -32602 });
  });

  it("has no tool that sends, and none that reaches outside the machine", async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) {
      expect(tool.name).not.toMatch(/send|email|submit|file_complaint/);
      expect(tool.annotations?.openWorldHint).toBe(false);
    }
  });

  it("offers the sources as a resource and one prompt, both of which work", async () => {
    const { resources } = await client.listResources();
    expect(resources).toMatchObject([{ uri: SOURCES_URI, mimeType: "application/json" }]);
    expect(resources[0]?.description).toBeTruthy();
    const read = await client.readResource({ uri: SOURCES_URI });
    const body = JSON.parse((read.contents[0] as { text: string }).text) as { readOn: string; sources: { id: string; url: string; passages: { quote: string }[] }[] };
    expect(body.readOn).toBe("2026-12-24");
    expect(body.sources.find((source) => source.id === "pipeda")?.passages.some((passage) => passage.quote.includes("not later than thirty days after receipt"))).toBe(true);

    const { prompts } = await client.listPrompts();
    expect(prompts.map((prompt) => prompt.name)).toEqual(["check-my-requests"]);
    expect(prompts[0]?.description).toBeTruthy();
    const prompt = await client.getPrompt({ name: "check-my-requests" });
    expect(JSON.stringify(prompt.messages)).toContain("list_requests");
  });
});
