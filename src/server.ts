import { readFileSync } from "node:fs";

import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import * as z from "zod/v4";

import { isIsoDate, localToday, type IsoDate } from "./core/dates.js";
import { DeadlineError, computeDeadline, type DeadlineResult } from "./core/deadline.js";
import { FEDERALLY_REGULATED, ORG_TYPES, PLACES, RELATIONSHIPS, decide } from "./core/decide.js";
import { t } from "./core/i18n.js";
import { LAW, REGIME_IDS, WANTS, cite, regime, regulatorOf } from "./core/law.js";
import { LETTER_LIMITS, draftComplaint, draftFollowUp, draftRequest } from "./core/letters.js";
import { LIMITS, OUTCOMES, SENT_BY, byUrgency, requestId, statusOf, type TrackedRequest } from "./core/tracker.js";
import { StoreError, type RequestPatch, type RequestStore } from "./store.js";

export const SERVER_NAME = "right-of-access";
/** Read from package.json, one directory up from both src/ and dist/, so there is one place to bump. */
export const SERVER_VERSION = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }
).version;

export const SOURCES_URI = "right-of-access://sources";
const NOTICE = t("legal.notice");

// What the server says about itself before any tool is chosen: how the tools
// fit together. Tool descriptions cannot do that one tool at a time.
const INSTRUCTIONS = [
  "Helps a person in Canada ask an organization for their own personal information and hold it to the legal deadline.",
  "Start with which_law if the law is not known, then draft_request. The person sends the letter themselves: nothing here sends anything.",
  "After it is sent, save_request records it; list_requests says what is overdue; draft_follow_up writes the next letter.",
  "Every date and section comes from a checked data file. Repeat the 'unclear' notes to the person instead of smoothing them over.",
  `Say once, in your own reply: "${NOTICE}"`,
].join(" ");

// ---- shared pieces of schema -----------------------------------------------

const date = (what: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "A date is written YYYY-MM-DD, e.g. 2027-01-18.")
    .refine(isIsoDate, "That day does not exist in the calendar.")
    .describe(`${what} As YYYY-MM-DD, e.g. "2027-01-18". Between ${LAW.supportedDates.from} and ${LAW.supportedDates.to}.`);

const regimeIn = z
  .enum(REGIME_IDS as [string, ...string[]])
  .describe('The law the request is made under: "pipeda" (federal, private sector), "privacy_act" (federal government bodies), "bc_pipa" (BC private sector) or "bc_fippa" (BC public bodies). Use which_law if unsure.');
const kindIn = z.enum(["access", "correction"]).describe('"access" to get a copy of the information; "correction" to fix an error in it.');
const requestIdIn = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, "An id is letters, digits, - and _. Get it from list_requests.")
  .describe('A request id from list_requests or save_request, e.g. "r-3f9a1c2b7d4e5f60".');

const sourceOut = z.object({
  label: z.string().describe('Act and section, e.g. "PIPEDA, s. 8(3)".'),
  url: z.string().describe("The official text."),
  quote: z.string().describe("The passage relied on, word for word."),
});
type SourceOut = z.infer<typeof sourceOut>;
const sources = (ids: readonly string[]): SourceOut[] => [...new Set(ids)].map((id) => cite(id)).map(({ label, url, quote }) => ({ label, url, quote }));

const deadlineOut = z.object({
  regime: z.string(),
  kind: z.string(),
  day_type: z.enum(["calendar", "business"]).describe("How the Act counts days."),
  received_on: z.string().describe("The day counted from. It is not itself counted."),
  receipt_assumed: z.boolean().describe("True when no received date was given and the sent date was used. The real last day may be later."),
  due_on: z.string().nullable().describe("Last day for a response, with any extension claimed. null: the Act sets no period for this."),
  base_due_on: z.string().nullable().describe("Last day with no extension."),
  longest_extension_due_on: z.string().nullable().describe("Last day if the organization takes the longest extension it can take on its own."),
  extension_notice_by: z.string().nullable().describe("Last day for the organization to give notice of an extension, where the Act sets one."),
  regulator_from: z.string().nullable().describe("First day the person can go to the regulator about silence."),
  regulator_until: z.string().nullable().describe("Last day to do so, where the Act sets one."),
  steps: z.array(z.string()).describe("The arithmetic, one sentence per step."),
  unclear: z.array(z.string()).describe("Where the law is unclear or could not be verified. Pass these on."),
  sources: z.array(sourceOut),
});

function deadlineWire(result: DeadlineResult): z.infer<typeof deadlineOut> {
  return {
    regime: result.regime,
    kind: result.kind,
    day_type: result.dayType,
    received_on: result.receivedOn,
    receipt_assumed: result.receiptAssumed,
    due_on: result.dueOn,
    base_due_on: result.baseDueOn,
    longest_extension_due_on: result.longestExtensionDueOn,
    extension_notice_by: result.extensionNoticeBy,
    regulator_from: result.recourse.from,
    regulator_until: result.recourse.until,
    steps: result.steps.map((step) => t(`step.${step.key}`, step.params)),
    unclear: result.unclear.map((id) => t(`unclear.${id}`)),
    sources: sources(result.steps.flatMap((step) => step.basis)),
  };
}

const requestOut = z.object({
  id: z.string().describe("Pass it to update_request and draft_follow_up."),
  organization: z.string(),
  regime: z.string(),
  kind: z.string(),
  sent_on: z.string(),
  received_on: z.string().nullable(),
  due_on: z.string().nullable().describe("Last day for a response. null: the Act sets no period for this kind of request."),
  stage: z.enum(["waiting", "due_today", "overdue", "followed_up", "escalated", "answered", "no_deadline"]),
  days_left: z.number().int().nullable(),
  days_overdue: z.number().int().nullable(),
  next: z.string().describe("What the person can usefully do now."),
});
type RequestOut = z.infer<typeof requestOut>;

function requestWire(request: TrackedRequest, today: IsoDate): RequestOut {
  const status = statusOf(request, today);
  return {
    id: request.id,
    organization: request.organization,
    regime: request.regime,
    kind: request.kind,
    sent_on: request.sentOn,
    received_on: request.receivedOn ?? null,
    due_on: status.deadline.dueOn,
    stage: status.stage,
    days_left: status.daysLeft,
    days_overdue: status.daysOverdue,
    next: t(`next.${status.next}`),
  };
}

function line(request: RequestOut): string {
  const when =
    request.days_overdue !== null ? `${request.days_overdue} days overdue (was due ${request.due_on ?? ""})` : request.due_on !== null ? `due ${request.due_on}` : "no deadline in the Act";
  return `${request.id}  ${request.organization}  ${regime(request.regime as TrackedRequest["regime"]).short}  ${t(`stage.${request.stage}`)}, ${when}`;
}

// ---- results ---------------------------------------------------------------

/**
 * A result says the same thing twice: `structuredContent` for a client that
 * wants data, checked against the tool's output schema, and text for a client
 * or a model that reads prose.
 */
function ok<T extends Record<string, unknown>>(text: string, structuredContent: T) {
  return { content: [{ type: "text" as const, text }], structuredContent };
}

/**
 * A tool execution error. The model reads the text, fixes its arguments and
 * tries again, so the text has to say what was wrong and what would be right.
 */
function fail(text: string): CallToolResult & { isError: true } {
  return { content: [{ type: "text", text }], isError: true };
}

/** Failures the core and the store expect become tool errors. Anything else is a bug, and is reported as one. */
function failure(error: unknown): CallToolResult & { isError: true } {
  if (error instanceof StoreError || error instanceof DeadlineError) return fail(error.message);
  console.error(`${SERVER_NAME}: unexpected error:`, error);
  return fail("Something went wrong inside the server. The details are in its log (stderr), not here.");
}

// ---- server ----------------------------------------------------------------

export interface ServerOptions {
  store: RequestStore;
  /** Injectable clock, so tests do not depend on today's date. */
  now?: () => Date;
}

/**
 * Builds one server instance. The stdio entry calls this once per
 * connection, so anything shared across connections (the store) is passed in.
 */
export function createServer({ store, now = () => new Date() }: ServerOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, title: "Right of Access", version: SERVER_VERSION },
    { instructions: INSTRUCTIONS },
  );
  const today = (): IsoDate => localToday(now());

  server.registerTool(
    "which_law",
    {
      title: "Which law applies",
      description: [
        "Work out which Canadian law gives a person the right to their own information from a given organization, with the reasoning and sources.",
        "Use it first, before draft_request, unless the person already named the law.",
        "It covers PIPEDA, the federal Privacy Act, BC PIPA and BC FIPPA. For anything else it says so; do not guess a law in its place.",
      ].join(" "),
      inputSchema: z.strictObject({
        org_type: z
          .enum(ORG_TYPES as [string, ...string[]])
          .describe('"private": a company, non-profit, landlord or union. "federal_public": a federal department or agency. "bc_public": a BC ministry, city, school, health authority, university, police force or Crown corporation. "other_public": another province\'s public body.'),
        federally_regulated: z
          .enum(FEDERALLY_REGULATED as [string, ...string[]])
          .optional()
          .describe('Private only. "yes" for a bank, airline, phone or internet company, railway, interprovincial carrier or broadcaster. "unsure" is allowed.'),
        place: z
          .enum(PLACES as [string, ...string[]])
          .optional()
          .describe('Private only, and not needed when federally_regulated is "yes". Where the organization dealt with the person: "bc", "alberta", "quebec", "territory", "other_province" or "outside_canada".'),
        relationship: z
          .enum(RELATIONSHIPS as [string, ...string[]])
          .optional()
          .describe('Private only. "employee" if the person is or was an employee or job applicant there. Defaults to "customer".'),
      }),
      outputSchema: z.object({
        regime: z.string().nullable().describe("The law to pass to the other tools. null: not covered, or more answers are needed."),
        law_name: z.string().nullable(),
        confidence: z.enum(["clear", "likely", "unclear"]),
        reasons: z.array(z.object({ text: z.string(), sources: z.array(sourceOut) })),
        unclear: z.array(z.string()).describe("Where the law is unclear. Pass these on."),
        missing: z.array(z.string()).describe("Parameters still needed. Ask the person, then call again."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ org_type, federally_regulated, place, relationship }) => {
      try {
        const decision = decide({
          orgType: org_type as (typeof ORG_TYPES)[number],
          federallyRegulated: federally_regulated as (typeof FEDERALLY_REGULATED)[number] | undefined,
          place: place as (typeof PLACES)[number] | undefined,
          relationship: relationship as (typeof RELATIONSHIPS)[number] | undefined,
        });
        const missing = decision.missing.map((name) => (name === "federallyRegulated" ? "federally_regulated" : name));
        const reasons = decision.reasons.map((reason) => ({ text: t(`reason.${reason.key}`), sources: sources(reason.basis) }));
        const unclear = decision.unclear.map((id) => t(`unclear.${id}`));
        const name = decision.regime ? regime(decision.regime).name : null;
        const head =
          missing.length > 0
            ? `More is needed before an answer: ${missing.join(", ")}. Ask the person, then call again.`
            : decision.regime
              ? `${name ?? ""} (regime "${decision.regime}"). ${t(`confidence.${decision.confidence}`)}`
              : "This tool does not cover the law that applies here.";
        return ok([head, ...reasons.map((r) => `- ${r.text}`), ...unclear.map((u) => `Unclear: ${u}`)].join("\n"), {
          regime: decision.regime,
          law_name: name,
          confidence: decision.confidence,
          reasons,
          unclear,
          missing,
        });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "draft_request",
    {
      title: "Draft a request letter",
      description: [
        "Write the letter a person sends to an organization to get a copy of their personal information, or to have it corrected, citing the right sections.",
        "Use it once the law is known (see which_law) and you have the person's name and the organization's name.",
        "It returns text only. It does not send anything and does not record anything: the person sends it, then save_request records it.",
        "Do not invent the person's address, account numbers or the details of what they want. Ask.",
      ].join(" "),
      inputSchema: z.strictObject({
        regime: regimeIn,
        kind: kindIn,
        wants: z
          .array(z.enum(WANTS as [string, ...string[]]))
          .max(WANTS.length)
          .optional()
          .describe('For "access": any of "copy" (the information itself), "use" (how it was used), "disclosure" (who it was given to). Defaults to ["copy"].'),
        date: date("The date on the letter. Defaults to today.").optional(),
        requester_name: z.string().min(1, "The letter needs the person's name.").max(LETTER_LIMITS.name).describe('The person\'s full name, e.g. "Maya Okafor".'),
        requester_address: z.string().max(LETTER_LIMITS.line).optional().describe("Their mailing address, lines separated by newlines."),
        requester_email: z.string().max(LETTER_LIMITS.line).optional().describe("Their email address. If given, the letter asks for the reply by email."),
        requester_phone: z.string().max(LETTER_LIMITS.line).optional().describe("A phone number they can be reached at."),
        organization_name: z.string().min(1, "The letter needs the organization's name.").max(LIMITS.organization).describe('The organization, e.g. "Northgate Fitness Ltd.".'),
        organization_address: z.string().max(LETTER_LIMITS.line).optional().describe("Its privacy office address, if the person has found it."),
        details: z.string().max(LETTER_LIMITS.details).optional().describe('What to look for and where, in the person\'s words, e.g. "My membership file and door-access logs, 2024 to 2026". Needed for privacy_act and bc_fippa.'),
        identifiers: z.string().max(LETTER_LIMITS.short).optional().describe('Account, file or member numbers that help find the records, e.g. "Member 48213".'),
        correction_wrong: z.string().max(LETTER_LIMITS.details).optional().describe('For "correction": what is wrong or missing.'),
        correction_right: z.string().max(LETTER_LIMITS.details).optional().describe('For "correction": what it should say.'),
      }),
      outputSchema: z.object({
        subject: z.string(),
        letter: z.string().describe("The whole letter, ready to print or paste."),
        send_to: z.string().describe("Who to send it to and how to find them."),
        unclear: z.array(z.string()),
        sources: z.array(sourceOut),
        notice: z.string(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (input) => {
      try {
        const regimeId = input.regime as TrackedRequest["regime"];
        if (input.kind === "correction" && (!input.correction_wrong?.trim() || !input.correction_right?.trim())) {
          return fail('A correction letter needs both correction_wrong (what is wrong) and correction_right (what it should say). Ask the person.');
        }
        const letter = draftRequest({
          regime: regimeId,
          kind: input.kind,
          wants: input.wants as ("copy" | "use" | "disclosure")[] | undefined,
          date: input.date ?? today(),
          requester: { name: input.requester_name, address: input.requester_address, email: input.requester_email, phone: input.requester_phone },
          organization: { name: input.organization_name, address: input.organization_address },
          details: input.details,
          identifiers: input.identifiers,
          correction: input.kind === "correction" ? { wrong: input.correction_wrong ?? "", right: input.correction_right ?? "" } : undefined,
        });
        const law = regime(regimeId);
        const rule = law[input.kind];
        const unclear = ["statute_naming", ...(rule.unclear ? [rule.unclear] : []), ...(regimeId === "privacy_act" ? ["privacy_act_form"] : [])].map((id) => t(`unclear.${id}`));
        const sendTo = `${t(`guide.send_to.${regimeId}`)} ${t("guide.keep_proof")}`;
        return ok(`${letter.text}\n---\n${sendTo}\n${NOTICE}`, {
          subject: letter.subject,
          letter: letter.text,
          send_to: sendTo,
          unclear,
          sources: sources([...letter.basis, ...law.officer]),
          notice: NOTICE,
        });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "compute_deadline",
    {
      title: "Compute the response deadline",
      description: [
        "Compute the last day an organization has to answer a request under one of the four laws, with each step of the arithmetic and its source.",
        "Use it when the person asks when a reply is due, or before telling them an organization is late.",
        "For a request already saved, list_requests gives the same date without re-entering anything.",
      ].join(" "),
      inputSchema: z.strictObject({
        regime: regimeIn,
        kind: kindIn,
        sent_on: date("The day the request was sent."),
        received_on: date("The day the organization received it, if known. The clock starts here.").optional(),
        extension_claimed: z.boolean().optional().describe("True if the organization said it is taking an extension but gave no date. The longest extension it can take on its own is used."),
        extended_to: date("The new date the organization gave, if it gave one.").optional(),
      }),
      outputSchema: deadlineOut.extend({ notice: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ regime: regimeId, kind, sent_on, received_on, extension_claimed, extended_to }) => {
      try {
        const result = computeDeadline({
          regime: regimeId as TrackedRequest["regime"],
          kind,
          sentOn: sent_on,
          receivedOn: received_on,
          extension: extended_to ?? (extension_claimed ? true : undefined),
        });
        const wire = deadlineWire(result);
        return ok([...wire.steps, ...wire.unclear.map((u) => `Unclear: ${u}`), NOTICE].join("\n"), { ...wire, notice: NOTICE });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "list_requests",
    {
      title: "List tracked requests",
      description: [
        "List the requests in the tracker file with each one's deadline and where it stands today, most urgent first.",
        "Use it to answer what is overdue, what is due soon, and to find an id before update_request or draft_follow_up.",
        "It reads the file the web app exports. An empty list means no file yet, not that nothing was ever sent.",
      ].join(" "),
      inputSchema: z.strictObject({
        filter: z.enum(["all", "open", "overdue"]).optional().describe('"overdue": past the last day with no answer. "open": not yet answered. Defaults to "all".'),
        limit: z.number().int().min(1).max(500).optional().describe("Most requests to return. Defaults to 50."),
      }),
      outputSchema: z.object({
        today: z.string().describe("The date the stages were worked out for."),
        total: z.number().int().describe("Matches before the limit was applied."),
        requests: z.array(requestOut).describe("Most urgent first."),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ filter = "all", limit = 50 }) => {
      try {
        const day = today();
        const all = byUrgency(await store.list(), day)
          .filter(({ status }) => (filter === "overdue" ? status.stage === "overdue" || status.stage === "followed_up" : filter === "open" ? status.stage !== "answered" : true))
          .map(({ request }) => requestWire(request, day));
        const requests = all.slice(0, limit);
        const summary = all.length === 0 ? (filter === "all" ? "No requests are tracked yet." : `No requests are ${filter}.`) : `${all.length} ${all.length === 1 ? "request" : "requests"} as of ${day}.`;
        return ok([summary, ...requests.map(line)].join("\n"), { today: day, total: all.length, requests });
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "draft_follow_up",
    {
      title: "Draft the follow-up or the regulator draft",
      description: [
        "Write the next document for a tracked request: the follow-up letter once the last day has passed, or the complaint or request for review for the regulator.",
        'Use it when a tracked request is past its last day or got a poor answer: "follow_up" first, then "regulator" after a follow-up went unanswered, a refusal or an incomplete answer.',
        "It returns text only and sends nothing. It refuses a follow-up for a request that is not yet overdue, because the letter would say something untrue.",
      ].join(" "),
      inputSchema: z.strictObject({
        id: requestIdIn,
        document: z.enum(["follow_up", "regulator"]).describe('"follow_up": a letter to the organization. "regulator": a draft for the privacy commissioner\'s form.'),
        requester_name: z.string().max(LETTER_LIMITS.name).optional().describe("The person's name, to sign a follow-up letter."),
      }),
      outputSchema: z.object({
        title: z.string(),
        text: z.string().describe("The document, ready to send or paste."),
        regulator: z.object({ name: z.string(), form_url: z.string(), guide_url: z.string() }),
        file_by: z.string().nullable().describe("Last day to go to the regulator, where the Act sets one."),
        notes: z.array(z.string()).describe("Things to tell the person before they send it."),
        sources: z.array(sourceOut),
        notice: z.string(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id, document, requester_name }) => {
      try {
        const request = await store.get(id);
        if (!request) return fail(`There is no request "${id}". Call list_requests to see the ids that exist.`);
        const day = today();
        const status = statusOf(request, day);
        const regulator = regulatorOf(request.regime);
        const regulatorWire = { name: regulator.name, form_url: regulator.form.url, guide_url: regulator.guide.url };
        const late = status.stage === "overdue" || status.stage === "followed_up";
        if (document === "follow_up") {
          if (request.response) return fail(`"${id}" already has a response recorded. A follow-up about silence would be untrue. Use document "regulator" if the response was a refusal or incomplete.`);
          if (!late) {
            return fail(
              status.deadline.dueOn === null
                ? `"${id}" has no deadline in the Act, so there is no last day that has passed.`
                : `"${id}" is not overdue. The last day for a response is ${status.deadline.dueOn} and today is ${day}. A response on the last day is in time.`,
            );
          }
          const letter = draftFollowUp(request, day, requester_name ?? "");
          return ok(`${letter.text}\n---\n${NOTICE}`, {
            title: letter.subject,
            text: letter.text,
            regulator: regulatorWire,
            file_by: letter.deadline.recourse.until,
            notes: [t("guide.keep_proof")],
            sources: sources(letter.basis),
            notice: NOTICE,
          });
        }
        if (!request.response && !late) {
          return fail(`"${id}" is not overdue and has no response recorded, so there is nothing yet for the regulator to look at. The last day is ${status.deadline.dueOn ?? "not set by the Act"}.`);
        }
        const draft = draftComplaint(request, day);
        return ok(`${draft.text}\n---\n${draft.notes.join("\n")}\n${regulator.form.label}: ${regulator.form.url}\n${NOTICE}`, {
          title: draft.title,
          text: draft.text,
          regulator: regulatorWire,
          file_by: draft.fileBy,
          notes: draft.notes,
          sources: sources(draft.basis),
          notice: NOTICE,
        });
      } catch (error) {
        return failure(error);
      }
    },
  );

  // A tool that writes but only ever adds. `destructiveHint` defaults to
  // true, so saying false here is what stops a host presenting it as a delete.
  server.registerTool(
    "save_request",
    {
      title: "Record a request that was sent",
      description: [
        "Add a request the person has sent to the tracker file, so its deadline is watched.",
        "Use it after the person confirms they sent the letter. Do not use it for a draft that has not gone out.",
        "The id is made from the law, the kind, the organization and the sent date, so saving the same request again returns the existing record and changes nothing.",
        "To change a saved request, use update_request.",
      ].join(" "),
      inputSchema: z.strictObject({
        regime: regimeIn,
        kind: kindIn,
        wants: z.array(z.enum(WANTS as [string, ...string[]])).max(WANTS.length).optional().describe('For "access": what was asked for. Defaults to ["copy"].'),
        organization: z.string().min(1, "Say which organization the request went to.").max(LIMITS.organization).describe('The organization, e.g. "Northgate Fitness Ltd.".'),
        contact: z.string().max(LIMITS.contact).optional().describe("The address or email it was sent to."),
        sent_on: date("The day it was sent."),
        sent_by: z.enum(SENT_BY as [string, ...string[]]).describe('How it was sent: "email", "mail", "in_person" or "web_form".'),
        received_on: date("The day the organization received it, if known.").optional(),
        notes: z.string().max(LIMITS.notes).optional().describe("Anything worth remembering. Not secrets: the file is plain text."),
      }),
      outputSchema: z.object({ created: z.boolean().describe("False when the request was already there."), request: requestOut }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (input) => {
      try {
        const organization = input.organization.trim().replace(/\s+/g, " ");
        if (organization === "") return fail("Say which organization the request went to.");
        if (input.received_on !== undefined && input.received_on < input.sent_on) return fail(`received_on ${input.received_on} is before sent_on ${input.sent_on}.`);
        const regimeId = input.regime as TrackedRequest["regime"];
        // Refuse dates the arithmetic cannot handle before anything is written.
        computeDeadline({ regime: regimeId, kind: input.kind, sentOn: input.sent_on, receivedOn: input.received_on });
        const stamp = now().toISOString();
        const wants = input.kind === "access" ? (input.wants && input.wants.length > 0 ? [...new Set(input.wants)] : ["copy"]) : [];
        const request: TrackedRequest = {
          id: requestId({ regime: regimeId, kind: input.kind, organization, sentOn: input.sent_on }),
          regime: regimeId,
          kind: input.kind,
          wants: wants as TrackedRequest["wants"],
          organization,
          ...(input.contact?.trim() ? { contact: input.contact.trim() } : {}),
          sentOn: input.sent_on,
          sentBy: input.sent_by as TrackedRequest["sentBy"],
          ...(input.received_on !== undefined ? { receivedOn: input.received_on } : {}),
          ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
          createdAt: stamp,
          updatedAt: stamp,
        };
        const saved = await store.add(request);
        const wire = requestWire(saved.request, today());
        return ok(`${saved.created ? "Saved" : "Already tracked, nothing changed"}: ${line(wire)}\n${wire.next}`, { created: saved.created, request: wire });
      } catch (error) {
        return failure(error);
      }
    },
  );

  // A tool that overwrites what was recorded. Saying so is what lets a host ask first.
  server.registerTool(
    "update_request",
    {
      title: "Update a tracked request",
      description: [
        "Record what happened to a tracked request: the day it was received, an extension, a response, a follow-up sent, or that it went to the regulator.",
        "Use it when the person tells you one of those things. Get the id from list_requests first; do not guess one.",
        "It replaces the fields you pass and leaves the rest. Passing the same values again changes nothing.",
      ].join(" "),
      inputSchema: z.strictObject({
        id: requestIdIn,
        received_on: date("The day the organization received the request.").optional(),
        extension_claimed: z.boolean().optional().describe("True: the organization said it is extending and gave no date. False: clear a recorded extension."),
        extended_to: date("The new date the organization gave for its response.").optional(),
        response_on: date("The day a response arrived. Needs response_outcome.").optional(),
        response_outcome: z.enum(OUTCOMES as [string, ...string[]]).optional().describe('What the response was: "complete", "partial", "refused" or "nothing_held". Needs response_on.'),
        followed_up_on: date("The day the follow-up letter was sent.").optional(),
        escalated_on: date("The day the complaint or request for review went to the regulator.").optional(),
        notes: z.string().max(LIMITS.notes).optional().describe("Replaces the notes. Not secrets: the file is plain text."),
      }),
      outputSchema: z.object({ request: requestOut }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ id, received_on, extension_claimed, extended_to, response_on, response_outcome, followed_up_on, escalated_on, notes }) => {
      try {
        if ((response_on === undefined) !== (response_outcome === undefined)) return fail("response_on and response_outcome go together. Pass both, or neither.");
        if (extended_to !== undefined && extension_claimed === false) return fail("extended_to gives a new date and extension_claimed false clears the extension. Pass one or the other.");
        const patch: RequestPatch = {
          ...(received_on !== undefined ? { receivedOn: received_on } : {}),
          ...(extended_to !== undefined ? { extension: extended_to } : extension_claimed === true ? { extension: true as const } : extension_claimed === false ? { extension: null } : {}),
          ...(response_on !== undefined && response_outcome !== undefined ? { response: { on: response_on, outcome: response_outcome as (typeof OUTCOMES)[number] } } : {}),
          ...(followed_up_on !== undefined ? { followedUpOn: followed_up_on } : {}),
          ...(escalated_on !== undefined ? { escalatedOn: escalated_on } : {}),
          ...(notes !== undefined ? { notes } : {}),
        };
        if (Object.keys(patch).length === 0) return fail("Nothing to change. Pass at least one field besides id.");
        const updated = await store.update(id, patch, now());
        if (!updated) return fail(`There is no request "${id}". Call list_requests to see the ids that exist.`);
        const wire = requestWire(updated, today());
        return ok(`Updated: ${line(wire)}\n${wire.next}`, { request: wire });
      } catch (error) {
        return failure(error);
      }
    },
  );

  // A resource is data the user or host attaches, not something the model calls.
  server.registerResource(
    "sources",
    SOURCES_URI,
    {
      title: "Sources for every legal statement",
      description: "Each statute and regulator page this server relies on, with the passages quoted, the link and the date it was read. JSON.",
      mimeType: "application/json",
    },
    (uri) => {
      const body = {
        readOn: LAW.readOn,
        notice: NOTICE,
        sources: Object.entries(LAW.sources).map(([id, source]) => ({
          id,
          title: source.title,
          publisher: source.publisher,
          url: source.url,
          currentTo: source.currentTo,
          readOn: source.readOn,
          passages: Object.entries(LAW.statements)
            .filter(([, statement]) => statement.source === id)
            .map(([statementId, statement]) => ({ id: statementId, cite: statement.cite, quote: statement.quote })),
        })),
      };
      return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(body, null, 2) }] };
    },
  );

  // A prompt is a message the user picks from a menu. It takes no arguments,
  // so a host can offer it as is.
  server.registerPrompt(
    "check-my-requests",
    {
      title: "Check my data requests",
      description: "Go through the tracked requests, say what is overdue or due soon, and offer the next letter for each.",
    },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Call list_requests and tell me, most urgent first, which of my data requests are overdue and which are due in the next two weeks.",
              "For each overdue one, offer to draft the follow-up with draft_follow_up, and wait for me to say yes.",
              "Repeat any 'unclear' notes as they are. Do not send anything and do not record anything unless I ask.",
            ].join(" "),
          },
        },
      ],
    }),
  );

  return server;
}
