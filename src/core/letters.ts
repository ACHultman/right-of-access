import { addDays, formatDate, type IsoDate } from "./dates.js";
import { computeDeadline, type DeadlineResult } from "./deadline.js";
import { has, t, type Locale } from "./i18n.js";
import { LAW, regime, regulatorOf, type RegimeId, type RequestKind, type Want } from "./law.js";
import { en } from "./locales/en.js";
import type { TrackedRequest } from "./tracker.js";

/**
 * The three documents: the request, the follow-up when the last day has
 * passed, and the draft for the regulator after that. Each is plain text.
 * The wording is in the locale file; this file only puts the parts in order.
 */

/** Days the follow-up letter gives the organization. My choice, not the law's, and the letter says so. */
export const FOLLOW_UP_GRACE_DAYS = 10;

export const LETTER_LIMITS = { name: 120, line: 300, details: 2000, short: 300 } as const;

export interface LetterInput {
  regime: RegimeId;
  kind: RequestKind;
  /** For an access request. An empty list means "copy". */
  wants?: readonly Want[] | undefined;
  /** The date on the letter. */
  date: IsoDate;
  requester: { name: string; address?: string | undefined; email?: string | undefined; phone?: string | undefined };
  organization: { name: string; address?: string | undefined };
  /** What to look for and where: a program, a branch, a time span. */
  details?: string | undefined;
  /** Account, file, member or employee numbers. */
  identifiers?: string | undefined;
  /** For a correction: what is wrong, and what it should say. */
  correction?: { wrong: string; right: string } | undefined;
  /** How the reply should come. Defaults to email when an email is given. */
  replyBy?: "email" | "mail" | undefined;
}

export interface Letter {
  subject: string;
  /** The whole letter, addresses and date included. */
  text: string;
  /** From the salutation down, for the body of an email. */
  body: string;
  /** Statement ids the letter cites. */
  basis: string[];
}

const clean = (value: string | undefined): string => (value ?? "").replace(/\r\n?/g, "\n").trim();
const block = (...lines: (string | undefined)[]): string => lines.map(clean).filter((line) => line !== "").join("\n");

function citedIn(keys: string[], locale: Locale): string[] {
  const found = new Set<string>();
  for (const key of keys) {
    for (const match of (locale[key] ?? "").matchAll(/\{[#@]([A-Za-z0-9_.]+)\}/g)) if (match[1]) found.add(match[1]);
  }
  return [...found];
}

export function draftRequest(input: LetterInput, locale: Locale = en): Letter {
  const law = regime(input.regime);
  const rule = law[input.kind];
  const prefix = `letter.${input.regime}.${input.kind}`;
  const used: string[] = [];
  const say = (key: string, params: Record<string, string | number> = {}): string => {
    used.push(key);
    return t(key, params, locale);
  };
  const days = rule.days ?? 0;
  const noticeDays = rule.extension?.notice?.days ?? 0;
  const requester = input.requester;
  const email = clean(requester.email);
  const replyBy = input.replyBy ?? (email !== "" ? "email" : "mail");

  const paragraphs: string[] = [say(`${prefix}.basis`)];

  if (input.kind === "access") {
    const wants: Want[] = (["copy", "use", "disclosure"] as const).filter((want) => (input.wants ?? []).includes(want));
    if (wants.length === 0) wants.push("copy");
    paragraphs.push([say("letter.items_intro"), ...wants.map((want, index) => `${index + 1}. ${say(`${prefix}.${want}`)}`)].join("\n"));
    const form = locale[`${prefix}.form`] ?? "";
    const find = block(clean(input.details) !== "" ? say("letter.details", { details: clean(input.details) }) : undefined, clean(input.identifiers) !== "" ? say("letter.identifiers", { identifiers: clean(input.identifiers) }) : undefined);
    if (input.regime === "privacy_act" || input.regime === "bc_fippa") {
      // These two Acts ask the requester to say where the records are.
      if (form !== "") paragraphs.push(say(`${prefix}.form`));
      if (find !== "") paragraphs.push(`${say("letter.find_me")}\n${find}`);
    } else {
      if (find !== "") paragraphs.push(`${say("letter.find_me")}\n${find}`);
      if (form !== "") paragraphs.push(say(`${prefix}.form`));
    }
    paragraphs.push(say(`${prefix}.deadline`, { days, noticeDays }));
    if ((locale[`${prefix}.fee`] ?? "") !== "") paragraphs.push(say(`${prefix}.fee`));
    paragraphs.push(say(`${prefix}.identity`));
  } else {
    const correction = input.correction ?? { wrong: "", right: "" };
    paragraphs.push(block(say("letter.correction.wrong", { wrong: clean(correction.wrong) || "[describe it]" }), say("letter.correction.right", { right: clean(correction.right) || "[say what is correct]" }), say("letter.correction.evidence")));
    const find = block(clean(input.details) !== "" ? say("letter.details", { details: clean(input.details) }) : undefined, clean(input.identifiers) !== "" ? say("letter.identifiers", { identifiers: clean(input.identifiers) }) : undefined);
    if (find !== "") paragraphs.push(`${say("letter.find_me")}\n${find}`);
    paragraphs.push(say(`${prefix}.ask`));
    if ((locale[`${prefix}.deadline`] ?? "") !== "") paragraphs.push(say(`${prefix}.deadline`, { days }));
  }

  paragraphs.push(replyBy === "email" && email !== "" ? say("letter.reply_email", { email }) : say("letter.reply_mail"));
  const contact = [email, clean(requester.phone)].filter((value) => value !== "").join(" or ");
  if (contact !== "") paragraphs.push(say("letter.contact", { contact }));
  if (law.recipient === "Privacy Officer") paragraphs.push(say("letter.forward"));

  const subject = say(`${prefix}.subject`);
  const name = clean(requester.name) || "[your name]";
  const body = [say("letter.dear", { recipient: law.recipient }), ...paragraphs, `${say("letter.signoff")}\n\n${name}`].join("\n\n");
  const header = [
    block(name, requester.address, email, requester.phone),
    formatDate(input.date),
    block(law.recipient, clean(input.organization.name) || "[organization]", input.organization.address),
    `Re: ${subject}`,
  ].join("\n\n");

  return { subject, text: `${header}\n\n${body}\n`, body: `${body}\n`, basis: citedIn(used, locale) };
}

export interface FollowUp extends Letter {
  /** The date the letter asks for a reply by. */
  replyBy: IsoDate;
  deadline: DeadlineResult;
}

const deadlineOf = (request: TrackedRequest): DeadlineResult =>
  computeDeadline({ regime: request.regime, kind: request.kind, sentOn: request.sentOn, receivedOn: request.receivedOn, extension: request.extension });

/** The letter to send when the last day has passed with no answer. */
export function draftFollowUp(request: TrackedRequest, today: IsoDate, requesterName = "", locale: Locale = en): FollowUp {
  const law = regime(request.regime);
  const regulator = regulatorOf(request.regime);
  const deadline = deadlineOf(request);
  const replyBy = addDays(today, FOLLOW_UP_GRACE_DAYS);
  const used: string[] = [];
  const say = (key: string, params: Record<string, string | number> = {}): string => {
    used.push(key);
    return t(key, params, locale);
  };
  const first = [
    say(`followup.opening.${request.kind}`, { sentOn: request.sentOn, law: law.short }),
    request.receivedOn ? say("followup.received", { receivedOn: request.receivedOn }) : say("followup.sent_by", { sentBy: t(`sentby.${request.sentBy}`, {}, locale) }),
    deadline.dueOn === null ? say("followup.no_period") : say(deadline.extended ? "followup.due_extended" : "followup.due", { law: law.short, dueOn: deadline.dueOn }),
  ].join(" ");
  const paragraphs = [first];
  if (deadline.dueOn !== null && law[request.kind].deemedRefusal.length > 0) paragraphs.push(say(`followup.deemed.${request.regime}`));
  paragraphs.push(`${say("followup.ask", { replyBy })} ${say(`followup.next.${law.recourse.kind}`, { regulator: regulator.name })}`);
  paragraphs.push(say("followup.attached"));

  const subject = say("followup.subject", { sentOn: request.sentOn });
  const name = clean(requesterName) || "[your name]";
  const body = [say("letter.dear", { recipient: law.recipient }), ...paragraphs, `${say("letter.signoff")}\n\n${name}`].join("\n\n");
  const header = [name, formatDate(today), block(law.recipient, request.organization, request.contact), `Re: ${subject}`].join("\n\n");
  return { subject, text: `${header}\n\n${body}\n`, body: `${body}\n`, basis: citedIn(used, locale), replyBy, deadline };
}

export interface ComplaintDraft {
  title: string;
  /** Text to paste into the regulator's form, or to send as a letter. */
  text: string;
  regulator: ReturnType<typeof regulatorOf>;
  /** The last day to file, if the Act sets one. */
  fileBy: IsoDate | null;
  /** Things to know before filing. Locale keys already rendered. */
  notes: string[];
  basis: string[];
  deadline: DeadlineResult;
}

/** The draft for the regulator: a complaint (federal) or a request for review (BC). */
export function draftComplaint(request: TrackedRequest, today: IsoDate, locale: Locale = en): ComplaintDraft {
  const law = regime(request.regime);
  const regulator = regulatorOf(request.regime);
  const deadline = deadlineOf(request);
  const say = (key: string, params: Record<string, string | number> = {}): string => t(key, params, locale);
  const answered = request.response !== undefined;

  const lines: string[] = [
    say("complaint.org", { organization: request.organization }),
    ...(request.contact ? [say("complaint.contact", { contact: request.contact })] : []),
    say("complaint.law", { law: `${law.name} (${law.short})` }),
    say(`complaint.asked.${request.kind}`),
    say("complaint.sent", { sentOn: request.sentOn, sentBy: say(`sentby.${request.sentBy}`) }),
    request.receivedOn ? say("complaint.received", { receivedOn: request.receivedOn }) : say("complaint.received_unknown"),
  ];
  if (deadline.dueOn !== null) {
    lines.push(say("complaint.due", { dueOn: deadline.dueOn }), "", say("complaint.how"));
    for (const step of deadline.steps.filter((s) => !s.key.startsWith("recourse"))) {
      lines.push(`- ${t(`step.${step.key}`, step.params, locale)}${step.basis.length > 0 ? ` (${step.basis.map((id) => citeLabel(id)).join("; ")})` : ""}`);
    }
  }
  lines.push("");
  if (request.followedUpOn) lines.push(say("complaint.followed_up", { followedUpOn: request.followedUpOn }));
  if (request.response) {
    lines.push(say("complaint.response", { respondedOn: request.response.on, outcome: say(`outcome.${request.response.outcome}`).toLowerCase() }), say("complaint.response_problem"), say("complaint.want.response"));
  } else {
    lines.push(say("complaint.none", { today }), say("complaint.want.none"));
  }
  lines.push("", say("complaint.attach"), `- ${say("complaint.attach.request")}`, `- ${say("complaint.attach.proof")}`);
  if (request.followedUpOn) lines.push(`- ${say("complaint.attach.followup")}`);
  if (request.response) lines.push(`- ${say("complaint.attach.response")}`);
  lines.push("", say("complaint.own_words"));

  const window = answered ? law.recourse.afterResponse : law.recourse.afterNoResponse;
  const notes: string[] = [];
  if (law.regulator === "opc") notes.push(say("guide.first.opc"));
  else notes.push(say("guide.first.oipc_bc"));
  if (answered) {
    const limit = window.limit;
    notes.push(limit === null ? say("guide.after_response.none") : "months" in limit ? say("guide.after_response.complaint", { months: limit.months }) : say("guide.after_response.review", { days: limit.days }));
  }
  for (const id of deadline.unclear) if (id === "privacy_act_complaint_limit" && has(`unclear.${id}`, locale)) notes.push(say(`unclear.${id}`));

  const title = say(`complaint.title.${answered ? "response." : ""}${law.recourse.kind}`, { regulator: regulator.name });
  return {
    title,
    text: `${title}\n\n${lines.join("\n")}\n`,
    regulator,
    fileBy: answered ? null : deadline.recourse.until,
    notes,
    basis: [...new Set([...law.recourse.basis, ...window.basis, ...law.recourse.first])],
    deadline,
  };
}

function citeLabel(id: string): string {
  const statement = LAW.statements[id];
  if (!statement) throw new Error(`No statement "${id}" in src/data/law.json`);
  return `${LAW.sources[statement.source]?.short ?? ""}, ${statement.cite}`;
}

/** A mailto: link the person opens in their own mail program. Nothing is sent by this tool. */
export function mailto(to: string, subject: string, body: string): string {
  const query = `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\n/g, "\r\n"))}`;
  return `mailto:${encodeURIComponent(to.trim()).replace(/%40/g, "@")}?${query}`;
}
