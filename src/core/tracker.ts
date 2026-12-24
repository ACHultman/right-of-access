import { isIsoDate, type IsoDate } from "./dates.js";
import { computeDeadline, standing, type DeadlineResult, type Standing } from "./deadline.js";
import { LAW, REGIME_IDS, WANTS, type RegimeId, type RequestKind, type Want } from "./law.js";

/**
 * The tracker's record of one request, and the one file format both the web
 * app and the MCP server read and write. The browser exports this file; the
 * server reads the same file; either can import what the other wrote.
 */

export const FILE_FORMAT = "right-of-access";
export const FILE_VERSION = 1;
export const MAX_REQUESTS = 500;
export const LIMITS = { organization: 200, contact: 300, notes: 4000, letter: 20_000, id: 64 } as const;

export type SentBy = "email" | "mail" | "in_person" | "web_form";
export const SENT_BY: readonly SentBy[] = ["email", "mail", "in_person", "web_form"];
export type Outcome = "complete" | "partial" | "refused" | "nothing_held";
export const OUTCOMES: readonly Outcome[] = ["complete", "partial", "refused", "nothing_held"];

export interface TrackedRequest {
  id: string;
  regime: RegimeId;
  kind: RequestKind;
  /** For an access request: what was asked for. Empty for a correction. */
  wants: Want[];
  organization: string;
  /** Where it was sent: an address or an email. Optional. */
  contact?: string;
  sentOn: IsoDate;
  sentBy: SentBy;
  /** The day the organization received it, if known. */
  receivedOn?: IsoDate;
  /** `true`: they claimed an extension and gave no date. A date: the new date they gave. */
  extension?: true | IsoDate;
  response?: { on: IsoDate; outcome: Outcome };
  /** The day a follow-up letter was sent. */
  followedUpOn?: IsoDate;
  /** The day a complaint or request for review went to the regulator. */
  escalatedOn?: IsoDate;
  notes?: string;
  /** The letter as sent, if the user chose to keep it. */
  letter?: string;
  /** ISO 8601 UTC. */
  createdAt: string;
  updatedAt: string;
}

export interface TrackerFile {
  format: typeof FILE_FORMAT;
  version: typeof FILE_VERSION;
  exportedAt: string;
  requests: TrackedRequest[];
}

/** FNV-1a, 64 bit. Not for security: it only has to give the same id for the same request everywhere. */
function fnv1a(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * A request's id is made from what identifies it: the law, the kind, the
 * organization and the day it was sent. Saving the same request twice, from
 * the browser or from an agent, updates one record instead of making two.
 */
export function requestId(fields: Pick<TrackedRequest, "regime" | "kind" | "organization" | "sentOn">): string {
  const organization = fields.organization.trim().toLowerCase().replace(/\s+/g, " ");
  return `r-${fnv1a([fields.regime, fields.kind, organization, fields.sentOn].join("|"))}`;
}

export class FileError extends Error {
  override name = "FileError";
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isInstant = (value: unknown): value is string => typeof value === "string" && value.length <= 40 && !Number.isNaN(Date.parse(value));
const inRange = (date: IsoDate) => date >= LAW.supportedDates.from && date <= LAW.supportedDates.to;

const KNOWN = new Set(["id", "regime", "kind", "wants", "organization", "contact", "sentOn", "sentBy", "receivedOn", "extension", "response", "followedUpOn", "escalatedOn", "notes", "letter", "createdAt", "updatedAt"]);

/** Checks one record field by field and says, in a sentence, what is wrong with it. */
export function parseRequest(value: unknown, where = "The request"): TrackedRequest {
  const bad = (what: string): never => {
    throw new FileError(`${where}: ${what}`);
  };
  if (!isRecord(value)) return bad("is not an object.");
  for (const key of Object.keys(value)) if (!KNOWN.has(key)) bad(`has a field this version does not know, "${key}".`);
  const text = (key: string, max: number, required: boolean): string | undefined => {
    const found = value[key];
    if (found === undefined) return required ? bad(`"${key}" is missing.`) : undefined;
    if (typeof found !== "string" || found.length > max || (required && found.trim().length === 0)) return bad(`"${key}" has to be text of at most ${max} characters${required ? ", and not empty" : ""}.`);
    return found;
  };
  const date = (key: string, required: boolean): IsoDate | undefined => {
    const found = value[key];
    if (found === undefined) return required ? bad(`"${key}" is missing.`) : undefined;
    if (!isIsoDate(found) || !inRange(found)) return bad(`"${key}" has to be a date as YYYY-MM-DD between ${LAW.supportedDates.from} and ${LAW.supportedDates.to}.`);
    return found;
  };

  const id = text("id", LIMITS.id, true) ?? "";
  if (!/^[A-Za-z0-9_-]+$/.test(id)) bad('"id" may only hold letters, digits, "-" and "_".');
  const regime = value.regime;
  if (!REGIME_IDS.includes(regime as RegimeId)) bad(`"regime" has to be one of ${REGIME_IDS.join(", ")}.`);
  const kind = value.kind;
  if (kind !== "access" && kind !== "correction") bad('"kind" has to be "access" or "correction".');
  const wants = value.wants;
  if (!Array.isArray(wants) || wants.some((want) => !WANTS.includes(want as Want)) || new Set(wants).size !== wants.length) bad(`"wants" has to be a list drawn from ${WANTS.join(", ")}, each at most once.`);
  const sentBy = value.sentBy;
  if (!SENT_BY.includes(sentBy as SentBy)) bad(`"sentBy" has to be one of ${SENT_BY.join(", ")}.`);
  const sentOn = date("sentOn", true) ?? "";
  const receivedOn = date("receivedOn", false);
  if (receivedOn !== undefined && receivedOn < sentOn) bad('"receivedOn" is before "sentOn".');

  let extension: true | IsoDate | undefined;
  if (value.extension !== undefined) {
    if (value.extension === true) extension = true;
    else if (isIsoDate(value.extension) && inRange(value.extension)) extension = value.extension;
    else bad('"extension" has to be true or a date as YYYY-MM-DD.');
  }
  let response: TrackedRequest["response"];
  if (value.response !== undefined) {
    const r = value.response;
    if (!isRecord(r) || Object.keys(r).some((key) => key !== "on" && key !== "outcome") || !isIsoDate(r.on) || !inRange(r.on) || !OUTCOMES.includes(r.outcome as Outcome)) {
      bad(`"response" has to be { "on": a date, "outcome": one of ${OUTCOMES.join(", ")} }.`);
    } else {
      if (r.on < sentOn) bad('"response.on" is before "sentOn".');
      response = { on: r.on, outcome: r.outcome as Outcome };
    }
  }
  const followedUpOn = date("followedUpOn", false);
  const escalatedOn = date("escalatedOn", false);
  const contact = text("contact", LIMITS.contact, false);
  const notes = text("notes", LIMITS.notes, false);
  const letter = text("letter", LIMITS.letter, false);
  if (!isInstant(value.createdAt) || !isInstant(value.updatedAt)) bad('"createdAt" and "updatedAt" have to be ISO 8601 times.');

  return {
    id,
    regime: regime as RegimeId,
    kind: kind as RequestKind,
    wants: [...(wants as Want[])],
    organization: text("organization", LIMITS.organization, true) ?? "",
    ...(contact !== undefined ? { contact } : {}),
    sentOn,
    sentBy: sentBy as SentBy,
    ...(receivedOn !== undefined ? { receivedOn } : {}),
    ...(extension !== undefined ? { extension } : {}),
    ...(response !== undefined ? { response } : {}),
    ...(followedUpOn !== undefined ? { followedUpOn } : {}),
    ...(escalatedOn !== undefined ? { escalatedOn } : {}),
    ...(notes !== undefined ? { notes } : {}),
    ...(letter !== undefined ? { letter } : {}),
    createdAt: value.createdAt as string,
    updatedAt: value.updatedAt as string,
  };
}

/** Reads a tracker file. Throws FileError with a sentence a person can act on. */
export function parseFile(text: string): TrackerFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new FileError("This is not a JSON file, so it is not a file this tool wrote.");
  }
  if (!isRecord(parsed) || parsed.format !== FILE_FORMAT) throw new FileError(`This file does not say "format": "${FILE_FORMAT}", so it is not a file this tool wrote.`);
  if (parsed.version !== FILE_VERSION) throw new FileError(`This file is version ${JSON.stringify(parsed.version)}. This version of the tool reads version ${FILE_VERSION}.`);
  if (!Array.isArray(parsed.requests)) throw new FileError('The file has no "requests" list.');
  if (parsed.requests.length > MAX_REQUESTS) throw new FileError(`The file holds ${parsed.requests.length} requests. The limit is ${MAX_REQUESTS}.`);
  const requests = parsed.requests.map((request, index) => parseRequest(request, `Request ${index + 1}`));
  const ids = new Set(requests.map((request) => request.id));
  if (ids.size !== requests.length) throw new FileError("Two requests in the file have the same id.");
  return { format: FILE_FORMAT, version: FILE_VERSION, exportedAt: isInstant(parsed.exportedAt) ? parsed.exportedAt : new Date(0).toISOString(), requests };
}

export function serializeFile(requests: readonly TrackedRequest[], now: Date): string {
  const file: TrackerFile = { format: FILE_FORMAT, version: FILE_VERSION, exportedAt: now.toISOString(), requests: [...requests].sort((a, b) => a.sentOn.localeCompare(b.sentOn) || a.id.localeCompare(b.id)) };
  return `${JSON.stringify(file, null, 2)}\n`;
}

export type Stage = "answered" | "escalated" | "followed_up" | Standing;

export interface RequestStatus {
  stage: Stage;
  deadline: DeadlineResult;
  daysLeft: number | null;
  daysOverdue: number | null;
  /** What the person can usefully do now. A key in the locale file, under "next.". */
  next: "wait" | "confirm_receipt" | "follow_up" | "escalate" | "review_response" | "none";
}

/** Where one request stands on a given day. */
export function statusOf(request: TrackedRequest, today: IsoDate): RequestStatus {
  const deadline = computeDeadline({ regime: request.regime, kind: request.kind, sentOn: request.sentOn, receivedOn: request.receivedOn, extension: request.extension });
  const at = standing(deadline.dueOn, today);
  if (request.response) return { stage: "answered", deadline, daysLeft: null, daysOverdue: null, next: request.response.outcome === "complete" ? "none" : "review_response" };
  if (request.escalatedOn) return { stage: "escalated", deadline, ...pick(at), next: "none" };
  if (at.standing === "overdue") {
    return request.followedUpOn ? { stage: "followed_up", deadline, ...pick(at), next: "escalate" } : { stage: "overdue", deadline, ...pick(at), next: "follow_up" };
  }
  return { stage: at.standing, deadline, ...pick(at), next: deadline.receiptAssumed && request.sentBy === "mail" ? "confirm_receipt" : "wait" };
}

const pick = (at: { daysLeft: number | null; daysOverdue: number | null }) => ({ daysLeft: at.daysLeft, daysOverdue: at.daysOverdue });

/** Most urgent first: overdue by the most days, then soonest due, then the rest. */
export function byUrgency(requests: readonly TrackedRequest[], today: IsoDate): { request: TrackedRequest; status: RequestStatus }[] {
  const rank = (status: RequestStatus): number => {
    if (status.stage === "overdue" || status.stage === "followed_up") return -1_000_000 - (status.daysOverdue ?? 0);
    if (status.stage === "due_today") return -500_000;
    if (status.stage === "waiting") return status.daysLeft ?? 0;
    if (status.stage === "no_deadline") return 400_000;
    if (status.stage === "escalated") return 500_000;
    return 600_000;
  };
  return requests
    .map((request) => ({ request, status: statusOf(request, today) }))
    .sort((a, b) => rank(a.status) - rank(b.status) || a.request.sentOn.localeCompare(b.request.sentOn) || a.request.id.localeCompare(b.request.id));
}
