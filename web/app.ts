import {
  LAW, REGIME_IDS, byUrgency, cite, computeDeadline, decide, draftComplaint, draftFollowUp, draftRequest, formatLong, holidaysIn, link, localToday,
  mailto, parseFile, parseRequest, parts, plural as corePlural, regime, regulatorOf, requestId, serializeFile, statusOf, t as coreT, toIcs, FileError, OUTCOMES, SENT_BY, LETTER_LIMITS, LIMITS,
  type DeadlineResult, type Decision, type FederallyRegulated, type IsoDate, type OrgType, type Outcome, type Params, type Place, type RegimeId, type Relationship, type RequestKind,
  type SentBy, type Situation, type TrackedRequest, type Want,
} from "../src/core/index.js";
import { en } from "../src/core/locales/en.js";
import { deleteEverything, openDb, type Db } from "./db.js";
import { download, h, uid } from "./dom.js";
import { ui } from "./strings.en.js";

declare const __BUILD__: { version: string; commit: string };

const REPO = "https://github.com/ACHultman/right-of-access";
const strings = { ...en, ...ui };
const t = (key: string, params: Params = {}): string => coreT(key, params, strings);
const plural = (count: number, one: string, many: string): string => corePlural(count, one, many, strings);
const today = (): IsoDate => localToday();

// ---- state -------------------------------------------------------------------

interface Draft {
  step: number;
  situation: Partial<Situation>;
  kind: RequestKind;
  wants: Want[];
  details: string;
  identifiers: string;
  wrong: string;
  right: string;
  name: string;
  address: string;
  email: string;
  phone: string;
  organization: string;
  orgAddress: string;
  orgEmail: string;
  replyBy: "email" | "mail" | "";
  sentOn: IsoDate;
  sentBy: SentBy;
  receivedOn: string;
  keepLetter: boolean;
  tried: boolean;
}
const freshDraft = (): Draft => ({
  step: 0, situation: {}, kind: "access", wants: ["copy"], details: "", identifiers: "", wrong: "", right: "", name: "", address: "", email: "", phone: "",
  organization: "", orgAddress: "", orgEmail: "", replyBy: "", sentOn: today(), sentBy: "email", receivedOn: "", keepLetter: true, tried: false,
});
let draft = freshDraft();
let db: Db;
let signerName = "";

const main = document.querySelector<HTMLElement>("#main") ?? document.body;
const status = document.querySelector<HTMLElement>("#status") ?? document.body;
const sheet = document.querySelector<HTMLElement>("#print-sheet") ?? document.body;

let announceTimer: ReturnType<typeof setTimeout> | undefined;
/** A message to announce once the next screen has been drawn. */
let flash = "";
function announce(message: string): void {
  clearTimeout(announceTimer);
  status.textContent = "";
  // A fresh text node after a tick, so a repeated message is read again.
  announceTimer = setTimeout(() => { status.textContent = message; }, 30);
}

// ---- small pieces -------------------------------------------------------------

function sources(ids: readonly string[]): HTMLElement | null {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return null;
  return h("details", { class: "sources" },
    h("summary", {}, t("sources.show")),
    h("ul", {}, unique.map((id) => {
      const found = cite(id);
      return h("li", {}, h("a", { href: found.url, rel: "noopener noreferrer", target: "_blank" }, found.label), ": ", h("q", {}, found.quote), " ", h("span", { class: "muted" }, `(${t("sources.read", { date: found.readOn })})`));
    })),
  );
}

function external(id: string): HTMLElement {
  const found = link(id);
  return h("a", { href: found.url, rel: "noopener noreferrer", target: "_blank" }, found.label);
}

function unclearList(ids: readonly string[]): HTMLElement | null {
  if (ids.length === 0) return null;
  return h("ul", { class: "unclear" }, ids.map((id) => h("li", {}, t(`unclear.${id}`))));
}

interface FieldOptions { hint?: string; optional?: boolean; error?: string | false; rows?: number; type?: string; max?: number; autocomplete?: string; min?: string; maxDate?: string }

function field(label: string, value: string, onInput: (value: string) => void, options: FieldOptions = {}): HTMLElement {
  const id = uid("f");
  const hintId = options.hint ? `${id}-hint` : undefined;
  const errorId = options.error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || null;
  const common = {
    id, value, "aria-describedby": describedBy, "aria-invalid": options.error ? "true" : null, maxlength: options.max ?? null,
    autocomplete: options.autocomplete ?? "off",
    oninput: ((event: Event) => { onInput((event.target as HTMLInputElement).value); }) as EventListener,
  };
  const control = options.rows
    ? h("textarea", { ...common, rows: options.rows })
    : h("input", { ...common, type: options.type ?? "text", min: options.min ?? null, max: options.maxDate ?? null, onchange: common.oninput });
  return h("div", { class: "field" },
    h("label", { for: id }, label, options.optional ? h("span", { class: "muted" }, ` (${t("details.optional")})`) : null),
    options.hint ? h("p", { class: "hint", id: hintId ?? "" }, options.hint) : null,
    control,
    options.error ? h("p", { class: "error", id: errorId ?? "" }, options.error) : null,
  );
}

const dateField = (label: string, value: string, onInput: (value: string) => void, options: FieldOptions = {}) =>
  field(label, value, onInput, { ...options, type: "date", min: LAW.supportedDates.from, maxDate: LAW.supportedDates.to });

function choices<T extends string>(legend: string, name: string, options: readonly { value: T; label: string; hint?: string }[], value: T | undefined, onChange: (value: T) => void, hint?: string, error?: string | false): HTMLElement {
  const hintId = hint ? uid("h") : null;
  return h("fieldset", { class: "choices", "aria-describedby": hintId },
    h("legend", {}, legend),
    hint ? h("p", { class: "hint", id: hintId ?? "" }, hint) : null,
    options.map((option) => {
      const id = uid("c");
      return h("div", { class: "choice" },
        h("input", { type: "radio", name, id, value: option.value, checked: option.value === value, onchange: () => { onChange(option.value); } }),
        h("label", { for: id }, option.label, option.hint ? h("span", { class: "hint" }, option.hint) : null),
      );
    }),
    error ? h("p", { class: "error" }, error) : null,
  );
}

function button(label: string, onClick: () => void, kind: "primary" | "plain" | "danger" = "plain", attrs: Record<string, string | boolean | null> = {}): HTMLButtonElement {
  return h("button", { type: "button", class: `button ${kind}`, onclick: onClick, ...attrs }, label);
}

function documentBox(level: "h2" | "h4", title: string, text: string, fileName: string, email?: { to: string; subject: string; body: string }): HTMLElement {
  return h("div", { class: "document" },
    h(level, {}, title),
    h("pre", { class: "letter", tabindex: "0", role: "group", "aria-label": title }, text),
    h("div", { class: "actions" },
      button(t("letter.copy"), () => {
        navigator.clipboard.writeText(text).then(() => { announce(t("letter.copied")); }, () => { announce(t("letter.copy_failed")); });
      }),
      button(t("letter.download"), () => { download(fileName, "text/plain;charset=utf-8", text); }),
      button(t("letter.print"), () => {
        sheet.textContent = text;
        window.print();
      }),
      email?.to ? h("a", { class: "button plain", href: mailto(email.to, email.subject, email.body) }, t("letter.email")) : null,
    ),
    email?.to ? h("p", { class: "hint" }, t("letter.email.hint")) : null,
  );
}

function deadlineBox(result: DeadlineResult): HTMLElement {
  const law = regime(result.regime);
  const rows: [string, string][] = [];
  if (result.dueOn === null) rows.push([t("letter.deadline.due"), t("letter.deadline.none")]);
  else rows.push([result.receiptAssumed ? t("letter.deadline.estimate") : t("letter.deadline.due"), formatLong(result.dueOn)]);
  if (!result.extended && result.longestExtensionDueOn) rows.push([t("letter.deadline.extension"), formatLong(result.longestExtensionDueOn)]);
  if (result.extensionNoticeBy) rows.push([t("letter.deadline.notice"), formatLong(result.extensionNoticeBy)]);
  const recourse = result.steps.filter((step) => step.key.startsWith("recourse"));
  const counting = result.steps.filter((step) => !step.key.startsWith("recourse"));
  return h("div", { class: "deadline" },
    h("dl", { class: "facts" }, rows.map(([term, value]) => [h("dt", {}, term), h("dd", {}, value)])),
    h("h4", {}, t("letter.deadline.how")),
    h("ol", { class: "steps" }, counting.map((step) => h("li", {}, t(`step.${step.key}`, step.params), sources(step.basis)))),
    h("h4", {}, t("letter.after")),
    recourse.map((step) => h("p", {}, t(`step.${step.key}`, step.params), sources(step.basis))),
    h("p", {}, external(LAW.regulators[law.regulator].form), " · ", external(LAW.regulators[law.regulator].guide)),
    result.unclear.length > 0 ? [h("h4", {}, t("letter.deadline.unclear")), unclearList(result.unclear)] : null,
  );
}

function confirmDialog(title: string, body: string, confirm: string, onConfirm: () => void): void {
  const dialog = h("dialog", { class: "dialog", "aria-labelledby": "dialog-title" },
    h("h2", { id: "dialog-title" }, title),
    h("p", {}, body),
    h("div", { class: "actions" },
      button(t("tracker.cancel"), () => { dialog.close(); }, "plain", { autofocus: true }),
      button(confirm, () => { dialog.close(); onConfirm(); }, "danger"),
    ),
  );
  dialog.addEventListener("close", () => { dialog.remove(); });
  document.body.append(dialog);
  dialog.showModal();
}

// ---- routing ------------------------------------------------------------------

const ROUTES = ["", "new", "tracker", "sources", "about"] as const;
function go(hash: string): void {
  if (location.hash === hash) void render(true);
  else location.hash = hash;
}

async function render(focus = true): Promise<void> {
  const [, route = "", id = ""] = /^#\/?([a-z]*)\/?(.*)$/.exec(location.hash) ?? [];
  let view: HTMLElement;
  let name: string = route;
  if (route === "new") view = wizard();
  else if (route === "tracker") view = await tracker();
  else if (route === "request") { view = await requestView(decodeURIComponent(id)); name = "tracker"; }
  else if (route === "sources") view = sourcesView();
  else if (route === "about") view = about();
  else { view = await home(); name = ""; }
  // Each boxed section is a named region, named by its own first heading.
  for (const section of view.querySelectorAll("section.panel")) {
    const heading = section.querySelector(":scope > h2, :scope > h3");
    if (!heading) continue;
    heading.id ||= uid("region");
    section.setAttribute("aria-labelledby", heading.id);
  }
  main.replaceChildren(view);
  for (const item of document.querySelectorAll<HTMLAnchorElement>("nav a")) {
    const target = item.getAttribute("href")?.replace(/^#\/?/, "") ?? "";
    if (target === name) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  const heading = main.querySelector<HTMLElement>("h1");
  document.title = heading ? `${heading.textContent} · ${t("app.name")}` : t("app.name");
  if (focus && heading) {
    heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  if (flash) {
    announce(flash);
    flash = "";
  }
}

// ---- home ---------------------------------------------------------------------

async function home(): Promise<HTMLElement> {
  const requests = await db.all();
  const overdue = byUrgency(requests, today()).filter(({ status }) => status.stage === "overdue" || status.stage === "followed_up").length;
  return h("div", {},
    h("h1", {}, t("home.title")),
    h("p", { class: "lead" }, t("home.lead")),
    h("p", { class: "actions" },
      h("a", { class: "button primary", href: "#/new" }, t("home.start")),
      h("a", { class: "button plain", href: "#/tracker" }, t("home.track")),
    ),
    h("p", { class: "summary" },
      requests.length === 0 ? t("home.summary.none") : [
        t("home.summary.some", { count: plural(requests.length, "home.summary.request", "home.summary.requests") }),
        overdue > 0 ? [" ", h("strong", {}, t("home.summary.overdue", { count: overdue }))] : null,
        " ", h("a", { href: "#/tracker" }, t("nav.tracker")),
      ],
    ),
    h("h2", {}, t("home.how")),
    h("ol", {}, ["one", "two", "three", "four"].map((n) => h("li", {}, t(`home.how.${n}`)))),
    h("h2", {}, t("home.covers")),
    h("ul", {}, REGIME_IDS.map((id) => h("li", {}, t(`home.covers.${id}`)))),
    h("p", {}, t("home.not")),
    h("p", { class: "privacy" }, t("privacy.sentence")),
  );
}

// ---- wizard -------------------------------------------------------------------

const STEPS = ["who", "what", "details", "letter"] as const;

function currentDecision(): Decision | null {
  return draft.situation.orgType ? decide(draft.situation as Situation) : null;
}

function wizard(): HTMLElement {
  const decision = currentDecision();
  const regimeId = decision?.regime ?? null;
  // A later step cannot be shown without the answers the earlier ones give.
  if (draft.step > 0 && !regimeId) draft.step = 0;
  const body = [stepWho, stepWhat, stepDetails, stepLetter][draft.step] ?? stepWho;
  return h("div", { class: "wizard" },
    h("h1", {}, `${t("wizard.title")}: ${t(`${STEPS[draft.step] ?? "who"}.title`)}`),
    h("ol", { class: "progress", "aria-label": t("wizard.steps") }, STEPS.map((step, index) =>
      h("li", { "aria-current": index === draft.step ? "step" : null, class: index < draft.step ? "done" : "" }, t(`wizard.step.${step}`)))),
    body(decision),
    draft.step < 3 ? h("p", { class: "hint" }, t("wizard.unsaved")) : null,
  );
}

function rerender(): void {
  // Keep the keyboard where it was: a re-render after a radio change must not throw focus to the top.
  const active = document.activeElement as HTMLInputElement | null;
  const key = active?.getAttribute("name") && active.value ? `input[name="${active.getAttribute("name") ?? ""}"][value="${active.value}"]` : null;
  const scroll = window.scrollY;
  void render(false).then(() => {
    if (key) main.querySelector<HTMLElement>(key)?.focus({ preventScroll: true });
    window.scrollTo(0, scroll);
  });
}

function stepNav(canGo: () => string | null, last = false): HTMLElement {
  return h("div", { class: "actions step-nav" },
    draft.step > 0 ? button(t("wizard.back"), () => { draft.step--; draft.tried = false; go("#/new"); }) : null,
    !last ? button(t("wizard.next"), () => {
      const problem = canGo();
      if (problem) {
        draft.tried = true;
        void render(false).then(() => {
          announce(problem);
          main.querySelector<HTMLElement>('[aria-invalid="true"], .choices .error')?.closest<HTMLElement>(".field, .choices")?.querySelector<HTMLElement>("input, textarea")?.focus();
        });
        return;
      }
      draft.step++;
      draft.tried = false;
      go("#/new");
    }, "primary") : null,
    button(t("wizard.restart"), () => { draft = freshDraft(); go("#/new"); }),
  );
}

function stepWho(decision: Decision | null): HTMLElement {
  const s = draft.situation;
  const set = (change: Partial<Situation>) => { draft.situation = { ...s, ...change }; rerender(); };
  const isPrivate = s.orgType === "private";
  const needPlace = isPrivate && s.federallyRegulated !== undefined && s.federallyRegulated !== "yes";
  const missing = draft.tried && (!s.orgType || (decision?.missing.length ?? 0) > 0);

  let answer: HTMLElement;
  if (!decision || decision.missing.length > 0) {
    answer = h("p", { class: "muted" }, t("who.answer.pending"));
  } else {
    const law = decision.regime ? regime(decision.regime) : null;
    answer = h("div", {},
      h("p", { class: "answer" }, law ? h("strong", {}, `${law.name} (${law.short})`) : h("strong", {}, t("who.answer.none"))),
      law ? h("p", {}, t(`confidence.${decision.confidence}`)) : null,
      h("h3", {}, t("who.why")),
      h("ul", { class: "reasons" }, decision.reasons.map((reason) => h("li", {}, t(`reason.${reason.key}`), sources(reason.basis)))),
      unclearList(decision.unclear),
      !law ? h("p", {}, t("who.answer.elsewhere"), " ", external("opc_find_regulator")) : null,
    );
  }

  return h("form", { onsubmit: (event: Event) => { event.preventDefault(); } },
    choices<OrgType>(t("who.org"), "orgType", [
      { value: "private", label: t("who.org.private") },
      { value: "federal_public", label: t("who.org.federal_public"), hint: t("who.org.federal_public.hint") },
      { value: "bc_public", label: t("who.org.bc_public"), hint: t("who.org.bc_public.hint") },
      { value: "other_public", label: t("who.org.other_public") },
    ], s.orgType, (orgType) => { set({ orgType }); }, undefined, missing && !s.orgType && t("who.need")),
    isPrivate ? choices<FederallyRegulated>(t("who.fwub"), "fwub", [
      { value: "yes", label: t("who.fwub.yes") }, { value: "no", label: t("who.fwub.no") }, { value: "unsure", label: t("who.fwub.unsure") },
    ], s.federallyRegulated, (federallyRegulated) => { set({ federallyRegulated }); }, t("who.fwub.hint"), missing && s.federallyRegulated === undefined && t("who.need")) : null,
    needPlace ? choices<Place>(t("who.place"), "place", (["bc", "alberta", "quebec", "territory", "other_province", "outside_canada"] as const).map((value) => ({ value, label: t(`who.place.${value}`) })),
      s.place, (place) => { set({ place }); }, t("who.place.hint"), missing && s.place === undefined && t("who.need")) : null,
    isPrivate ? choices<Relationship>(t("who.relationship"), "relationship", [
      { value: "customer", label: t("who.relationship.customer") }, { value: "employee", label: t("who.relationship.employee") },
    ], s.relationship ?? "customer", (relationship) => { set({ relationship }); }) : null,
    h("section", { class: "panel", "aria-live": "polite" }, h("h2", {}, t("who.answer")), answer),
    stepNav(() => (decision?.regime ? null : t("who.need")), !!decision && decision.missing.length === 0 && !decision.regime),
  );
}

function stepWhat(decision: Decision | null): HTMLElement {
  const regimeId = decision?.regime ?? "pipeda";
  const law = regime(regimeId);
  const needsDetails = regimeId === "privacy_act" || regimeId === "bc_fippa";
  const badWants = draft.tried && draft.kind === "access" && draft.wants.length === 0;
  const badCorrection = draft.tried && draft.kind === "correction" && (draft.wrong.trim() === "" || draft.right.trim() === "");
  const wantsId = uid("w");
  return h("form", { onsubmit: (event: Event) => { event.preventDefault(); } },
    choices<RequestKind>(t("what.kind"), "kind", [
      { value: "access", label: t("what.kind.access"), hint: t("what.kind.access.hint") },
      { value: "correction", label: t("what.kind.correction"), hint: t("what.kind.correction.hint") },
    ], draft.kind, (kind) => { draft.kind = kind; rerender(); }),
    draft.kind === "access"
      ? h("fieldset", { class: "choices" },
          h("legend", {}, t("what.wants")),
          (["copy", "use", "disclosure"] as const).map((want) => {
            const id = `${wantsId}-${want}`;
            return h("div", { class: "choice" },
              h("input", { type: "checkbox", id, name: "wants", value: want, checked: draft.wants.includes(want), onchange: (event: Event) => {
                draft.wants = (event.target as HTMLInputElement).checked ? [...draft.wants, want] : draft.wants.filter((w) => w !== want);
              } }),
              h("label", { for: id }, t(`what.wants.${want}`), law.wants[want] === "records" ? h("span", { class: "hint" }, t("what.wants.records")) : null),
            );
          }),
          badWants ? h("p", { class: "error" }, t("what.wants.need")) : null,
          sources(law.wantsBasis),
        )
      : [
          regimeId === "privacy_act" ? h("p", { class: "note" }, t("what.correction.access_first"), sources(["pa.correction_after_access"])) : null,
          field(t("what.wrong"), draft.wrong, (value) => { draft.wrong = value; }, { rows: 3, max: LETTER_LIMITS.details, error: badCorrection && draft.wrong.trim() === "" && t("what.correction.need") }),
          field(t("what.right"), draft.right, (value) => { draft.right = value; }, { rows: 3, max: LETTER_LIMITS.details, error: badCorrection && draft.right.trim() === "" && t("what.correction.need") }),
        ],
    field(t("what.details"), draft.details, (value) => { draft.details = value; }, { rows: 4, max: LETTER_LIMITS.details, hint: needsDetails ? `${t("what.details.required")} ${t("what.details.hint")}` : t("what.details.hint"), optional: !needsDetails }),
    field(t("what.identifiers"), draft.identifiers, (value) => { draft.identifiers = value; }, { hint: t("what.identifiers.hint"), max: LETTER_LIMITS.short }),
    stepNav(() => (draft.kind === "access" && draft.wants.length === 0 ? t("what.wants.need") : draft.kind === "correction" && (draft.wrong.trim() === "" || draft.right.trim() === "") ? t("what.correction.need") : null)),
  );
}

function guideLinks(regimeId: RegimeId): HTMLElement | null {
  const ids = regimeId === "privacy_act" ? ["atip_online", "tbs_form"] : regimeId === "bc_fippa" ? ["bc_foi_personal"] : [];
  return ids.length === 0 ? null : h("ul", {}, ids.map((id) => h("li", {}, external(id))));
}

function stepDetails(decision: Decision | null): HTMLElement {
  const regimeId = decision?.regime ?? "pipeda";
  const law = regime(regimeId);
  return h("form", { onsubmit: (event: Event) => { event.preventDefault(); } },
    h("h2", {}, t("details.you")),
    h("p", { class: "hint" }, t("details.you.hint")),
    field(t("details.name"), draft.name, (value) => { draft.name = value; }, { max: LETTER_LIMITS.name, autocomplete: "name", error: draft.tried && draft.name.trim() === "" && t("details.name.need") }),
    field(t("details.address"), draft.address, (value) => { draft.address = value; }, { rows: 3, max: LETTER_LIMITS.line, optional: true, autocomplete: "street-address" }),
    field(t("details.email"), draft.email, (value) => { draft.email = value; }, { type: "email", max: LETTER_LIMITS.line, optional: true, autocomplete: "email" }),
    field(t("details.phone"), draft.phone, (value) => { draft.phone = value; }, { type: "tel", max: LETTER_LIMITS.line, optional: true, autocomplete: "tel" }),
    choices<"email" | "mail">(t("details.reply"), "replyBy", [{ value: "email", label: t("details.reply.email") }, { value: "mail", label: t("details.reply.mail") }],
      draft.replyBy === "" ? (draft.email.trim() !== "" ? "email" : "mail") : draft.replyBy, (value) => { draft.replyBy = value; }),
    h("h2", {}, t("details.them")),
    field(t("details.org"), draft.organization, (value) => { draft.organization = value; }, { max: LIMITS.organization, autocomplete: "organization", error: draft.tried && draft.organization.trim() === "" && t("details.org.need") }),
    h("section", { class: "panel" },
      h("h3", {}, t("details.find")),
      h("p", {}, t(`guide.send_to.${regimeId}`)),
      guideLinks(regimeId),
      h("p", {}, t("guide.no_directory")),
      sources(law.officer),
    ),
    field(t("details.org_address"), draft.orgAddress, (value) => { draft.orgAddress = value; }, { rows: 3, max: LETTER_LIMITS.line, optional: true }),
    field(t("details.org_email"), draft.orgEmail, (value) => { draft.orgEmail = value; }, { type: "email", max: LETTER_LIMITS.line, hint: t("details.org_email.hint") }),
    stepNav(() => (draft.name.trim() === "" ? t("details.name.need") : draft.organization.trim() === "" ? t("details.org.need") : null)),
  );
}

function stepLetter(decision: Decision | null): HTMLElement {
  const regimeId = decision?.regime ?? "pipeda";
  const law = regime(regimeId);
  const rule = law[draft.kind];
  const replyBy = draft.replyBy === "" ? undefined : draft.replyBy;
  const letter = draftRequest({
    regime: regimeId, kind: draft.kind, wants: draft.wants, date: draft.sentOn || today(),
    requester: { name: draft.name, address: draft.address, email: draft.email, phone: draft.phone },
    organization: { name: draft.organization, address: draft.orgAddress }, details: draft.details, identifiers: draft.identifiers,
    correction: draft.kind === "correction" ? { wrong: draft.wrong, right: draft.right } : undefined, replyBy,
  });
  const notes = ["statute_naming", ...(rule.unclear ? [rule.unclear] : []), ...(regimeId === "privacy_act" ? ["privacy_act_form"] : [])];
  const deadlineHost = h("div", { "aria-live": "polite" });
  const showDeadline = () => {
    try {
      deadlineHost.replaceChildren(deadlineBox(computeDeadline({ regime: regimeId, kind: draft.kind, sentOn: draft.sentOn, receivedOn: draft.receivedOn || undefined })));
    } catch (error) {
      deadlineHost.replaceChildren(h("p", { class: "error" }, error instanceof Error ? error.message : String(error)));
    }
  };
  showDeadline();
  const slug = draft.organization.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "request";

  return h("div", {},
    h("p", { class: "lead" }, t("letter.lead")),
    documentBox("h2", t("letter.label"), letter.text, `request-${slug}.txt`, { to: draft.orgEmail.trim(), subject: letter.subject, body: letter.body }),
    draft.orgEmail.trim() === "" ? h("p", { class: "hint" }, t("letter.email.none")) : null,
    h("section", { class: "panel" },
      h("h2", {}, t("letter.notes")),
      h("p", {}, t(`guide.send_to.${regimeId}`)),
      guideLinks(regimeId),
      h("p", {}, t("guide.keep_proof")),
      unclearList(notes),
      sources(letter.basis),
    ),
    h("section", { class: "panel" },
      h("h2", {}, t("letter.sent.title")),
      h("p", {}, t("letter.sent.lead")),
      dateField(t("letter.sent.on"), draft.sentOn, (value) => { draft.sentOn = value; showDeadline(); }),
      choices<SentBy>(t("letter.sent.by"), "sentBy", SENT_BY.map((value) => ({ value, label: t(`sentby.${value}`) })), draft.sentBy, (value) => { draft.sentBy = value; }),
      dateField(t("letter.sent.received"), draft.receivedOn, (value) => { draft.receivedOn = value; showDeadline(); }, { hint: t("letter.sent.received.hint"), optional: true }),
      h("div", { class: "choice" },
        h("input", { type: "checkbox", id: "keep-letter", checked: draft.keepLetter, onchange: (event: Event) => { draft.keepLetter = (event.target as HTMLInputElement).checked; } }),
        h("label", { for: "keep-letter" }, t("letter.sent.keep")),
      ),
      h("p", { class: "actions" }, button(t("letter.sent.add"), () => {
        const stamp = new Date().toISOString();
        const organization = draft.organization.trim().replace(/\s+/g, " ");
        const contact = [draft.orgEmail.trim(), draft.orgAddress.trim()].filter(Boolean).join("\n");
        try {
          const request = parseRequest({
            id: requestId({ regime: regimeId, kind: draft.kind, organization, sentOn: draft.sentOn }),
            regime: regimeId, kind: draft.kind, wants: draft.kind === "access" ? draft.wants : [], organization,
            ...(contact ? { contact } : {}), sentOn: draft.sentOn, sentBy: draft.sentBy,
            ...(draft.receivedOn ? { receivedOn: draft.receivedOn } : {}),
            ...(draft.keepLetter ? { letter: letter.text } : {}), createdAt: stamp, updatedAt: stamp,
          });
          signerName = draft.name.trim();
          void db.put(request).then(() => {
            draft = freshDraft();
            flash = t("letter.sent.added");
            location.hash = `#/request/${encodeURIComponent(request.id)}`;
          });
        } catch (error) {
          announce(t("request.invalid", { reason: error instanceof Error ? error.message : String(error) }));
        }
      }, "primary")),
      h("h3", {}, t("letter.deadline")),
      deadlineHost,
    ),
    stepNav(() => null, true),
  );
}

// ---- tracker --------------------------------------------------------------------

function countdown(request: TrackedRequest): string {
  const status = statusOf(request, today());
  if (request.response) return t("tracker.answered", { date: request.response.on });
  if (status.daysOverdue !== null) return t("tracker.overdue", { count: plural(status.daysOverdue, "unit.day", "unit.days") });
  if (status.daysLeft === 0) return t("tracker.today");
  if (status.daysLeft !== null) return t("tracker.left", { count: plural(status.daysLeft, "unit.day", "unit.days") });
  return t("stage.no_deadline");
}

async function tracker(): Promise<HTMLElement> {
  const requests = await db.all();
  const sorted = byUrgency(requests, today());
  const fileInput = h("input", { type: "file", id: "import-file", accept: "application/json,.json", class: "visually-hidden", onchange: (event: Event) => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    void file.text().then(async (text) => {
      try {
        const parsed = parseFile(text);
        for (const request of parsed.requests) await db.put(request);
        await render(false);
        announce(t("tracker.imported", { count: plural(parsed.requests.length, "home.summary.request", "home.summary.requests") }));
      } catch (error) {
        announce(error instanceof FileError ? error.message : String(error));
        main.querySelector(".import-error")?.replaceChildren(error instanceof Error ? error.message : String(error));
      }
      input.value = "";
    });
  } });

  const add = { regime: "pipeda" as RegimeId, kind: "access" as RequestKind, organization: "", sentOn: today(), sentBy: "email" as SentBy, receivedOn: "" };
  const addError = h("p", { class: "error", role: "alert" });
  const addForm = h("details", { class: "panel" },
    h("summary", {}, t("tracker.add")),
    h("form", { onsubmit: (event: Event) => {
      event.preventDefault();
      const stamp = new Date().toISOString();
      try {
        const organization = add.organization.trim().replace(/\s+/g, " ");
        const request = parseRequest({
          id: requestId({ regime: add.regime, kind: add.kind, organization, sentOn: add.sentOn }), regime: add.regime, kind: add.kind,
          wants: add.kind === "access" ? ["copy"] : [], organization, sentOn: add.sentOn, sentBy: add.sentBy,
          ...(add.receivedOn ? { receivedOn: add.receivedOn } : {}), createdAt: stamp, updatedAt: stamp,
        });
        void db.put(request).then(() => { location.hash = `#/request/${encodeURIComponent(request.id)}`; });
      } catch (error) {
        addError.textContent = t("request.invalid", { reason: error instanceof Error ? error.message : String(error) });
      }
    } },
      h("div", { class: "field" },
        h("label", { for: "add-law" }, t("tracker.add.law")),
        h("p", { class: "hint", id: "add-law-hint" }, t("tracker.add.law.hint")),
        h("select", { id: "add-law", "aria-describedby": "add-law-hint", onchange: (event: Event) => { add.regime = (event.target as HTMLSelectElement).value as RegimeId; } },
          REGIME_IDS.map((id) => h("option", { value: id }, `${regime(id).short}: ${t(`regime.${id}.plain`)}`))),
      ),
      choices<RequestKind>(t("what.kind"), "add-kind", [{ value: "access", label: t("what.kind.access") }, { value: "correction", label: t("what.kind.correction") }], add.kind, (value) => { add.kind = value; }),
      field(t("details.org"), "", (value) => { add.organization = value; }, { max: LIMITS.organization }),
      dateField(t("letter.sent.on"), add.sentOn, (value) => { add.sentOn = value; }),
      choices<SentBy>(t("letter.sent.by"), "add-by", SENT_BY.map((value) => ({ value, label: t(`sentby.${value}`) })), add.sentBy, (value) => { add.sentBy = value; }),
      dateField(t("letter.sent.received"), "", (value) => { add.receivedOn = value; }, { optional: true, hint: t("letter.sent.received.hint") }),
      addError,
      h("p", { class: "actions" }, h("button", { type: "submit", class: "button primary" }, t("tracker.add.save"))),
    ),
  );

  return h("div", {},
    h("h1", {}, t("tracker.title")),
    h("p", { class: "lead" }, t("tracker.lead")),
    db.persistent ? null : h("p", { class: "note", role: "alert" }, t("tracker.memory")),
    sorted.length === 0
      ? h("p", { class: "muted" }, t("tracker.empty"))
      : h("ul", { class: "cards" }, sorted.map(({ request, status }) =>
          h("li", { class: `card stage-${status.stage}` },
            h("h2", {}, h("a", { href: `#/request/${encodeURIComponent(request.id)}` }, request.organization)),
            h("p", { class: "badge-line" }, h("span", { class: "badge" }, t(`stage.${status.stage}`)), " ", h("span", { class: "countdown" }, countdown(request))),
            h("p", { class: "muted" }, `${regime(request.regime).short} · ${t("tracker.sent", { date: request.sentOn })}${status.deadline.dueOn ? ` · ${t("tracker.due", { date: status.deadline.dueOn })}` : ""}`),
            h("p", {}, t(`next.${status.next}`)),
          ))),
    h("p", { class: "actions" }, h("a", { class: "button primary", href: "#/new" }, t("home.start"))),
    addForm,
    h("section", { class: "panel" },
      h("h2", {}, t("tracker.manage")),
      h("div", { class: "actions" },
        button(t("tracker.export"), () => {
          download(`right-of-access-${today()}.json`, "application/json", serializeFile(requests, new Date()));
          announce(t("tracker.exported", { count: plural(requests.length, "home.summary.request", "home.summary.requests") }));
        }),
        fileInput, h("label", { for: "import-file", class: "button plain" }, t("tracker.import")),
        button(t("tracker.ics"), () => {
          const open = sorted.filter(({ status }) => status.deadline.dueOn !== null && status.stage !== "answered" && status.stage !== "escalated");
          if (open.length === 0) { announce(t("tracker.ics.none")); return; }
          download(`right-of-access-${today()}.ics`, "text/calendar;charset=utf-8", toIcs(requests, today(), new Date(), strings));
          announce(t("tracker.ics.done"));
        }),
        button(t("tracker.delete_all"), () => {
          confirmDialog(t("tracker.delete_all.title"), t("tracker.delete_all.body"), t("tracker.delete_all.confirm"), () => {
            void db.clear().then(() => { db.close(); }).then(deleteEverything).then(openDb).then((fresh) => { db = fresh; return render(true); }).then(() => { announce(t("tracker.delete_all.done")); });
          });
        }, "danger"),
      ),
      h("p", { class: "error import-error", role: "alert" }),
    ),
  );
}

// ---- one request ------------------------------------------------------------------

async function requestView(id: string): Promise<HTMLElement> {
  const request = await db.get(id);
  if (!request) return h("div", {}, h("h1", {}, t("tracker.title")), h("p", {}, t("request.missing")), h("p", {}, h("a", { href: "#/tracker" }, t("request.back"))));
  const day = today();
  const status = statusOf(request, day);
  const law = regime(request.regime);
  const regulator = regulatorOf(request.regime);
  const late = status.stage === "overdue" || status.stage === "followed_up";

  const edit = {
    receivedOn: request.receivedOn ?? "",
    extension: request.extension === undefined ? "none" : request.extension === true ? "claimed" : "dated",
    extensionDate: typeof request.extension === "string" ? request.extension : "",
    responded: request.response ? "yes" : "none",
    responseOn: request.response?.on ?? "",
    outcome: request.response?.outcome ?? ("complete"),
    followedUpOn: request.followedUpOn ?? "",
    escalatedOn: request.escalatedOn ?? "",
    notes: request.notes ?? "",
  };
  const saveError = h("p", { class: "error", role: "alert" });
  const extensionDate = dateField(t("request.extension.date"), edit.extensionDate, (value) => { edit.extensionDate = value; });
  const responseFields = h("div", {},
    dateField(t("request.response.on"), edit.responseOn, (value) => { edit.responseOn = value; }),
    choices<Outcome>(t("request.response.outcome"), "outcome", OUTCOMES.map((value) => ({ value, label: t(`outcome.${value}`) })), edit.outcome, (value) => { edit.outcome = value; }),
  );
  const sync = () => {
    extensionDate.hidden = edit.extension !== "dated";
    responseFields.hidden = edit.responded !== "yes";
  };
  sync();

  const followHost = h("div", {});
  const regulatorHost = h("div", {});
  const slug = request.organization.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "request";
  const contactEmail = /[^\s@]+@[^\s@]+\.[^\s@]+/.exec(request.contact ?? "")?.[0] ?? "";

  return h("div", {},
    h("p", {}, h("a", { href: "#/tracker" }, `\u2190 ${t("request.back")}`)),
    h("h1", {}, t("request.title", { organization: request.organization })),
    h("section", { class: `panel stage-${status.stage}` },
      h("h2", {}, t("request.summary")),
      h("p", { class: "badge-line" }, h("span", { class: "badge" }, t(`stage.${status.stage}`)), " ", h("span", { class: "countdown" }, countdown(request))),
      h("dl", { class: "facts" },
        h("dt", {}, t("request.law")), h("dd", {}, `${law.name} (${law.short})`),
        h("dt", {}, t("request.asked")), h("dd", {}, t(`request.asked.${request.kind}`)),
        h("dt", {}, t("request.sent")), h("dd", {}, t("request.sent.value", { date: request.sentOn, by: t(`sentby.${request.sentBy}`) })),
      ),
      h("h3", {}, t("request.next")),
      h("p", {}, t(`next.${status.next}`)),
      deadlineBox(status.deadline),
    ),
    h("section", { class: "panel" },
      h("h2", {}, t("request.update")),
      h("form", { onsubmit: (event: Event) => {
        event.preventDefault();
        const next: Record<string, unknown> = { ...request, updatedAt: new Date().toISOString() };
        const setOrDrop = (key: string, value: unknown) => { if (value === undefined || value === "") Reflect.deleteProperty(next, key); else next[key] = value; };
        setOrDrop("receivedOn", edit.receivedOn);
        setOrDrop("extension", edit.extension === "claimed" ? true : edit.extension === "dated" ? edit.extensionDate || true : undefined);
        setOrDrop("response", edit.responded === "yes" ? { on: edit.responseOn, outcome: edit.outcome } : undefined);
        setOrDrop("followedUpOn", edit.followedUpOn);
        setOrDrop("escalatedOn", edit.escalatedOn);
        setOrDrop("notes", edit.notes);
        try {
          const checked = parseRequest(next);
          void db.put(checked).then(() => render(false)).then(() => { announce(t("request.saved")); });
        } catch (error) {
          saveError.textContent = t("request.invalid", { reason: error instanceof Error ? error.message : String(error) });
        }
      } },
        dateField(t("request.received"), edit.receivedOn, (value) => { edit.receivedOn = value; }, { optional: true, hint: t("letter.sent.received.hint") }),
        choices(t("request.extension"), "extension", [
          { value: "none", label: t("request.extension.none") }, { value: "claimed", label: t("request.extension.claimed") }, { value: "dated", label: t("request.extension.dated") },
        ], edit.extension, (value) => { edit.extension = value; sync(); }),
        extensionDate,
        choices(t("request.response"), "responded", [{ value: "none", label: t("request.response.none") }, { value: "yes", label: t("request.response.yes") }], edit.responded, (value) => { edit.responded = value; sync(); }),
        responseFields,
        dateField(t("request.followed"), edit.followedUpOn, (value) => { edit.followedUpOn = value; }, { optional: true }),
        dateField(t("request.escalated"), edit.escalatedOn, (value) => { edit.escalatedOn = value; }, { optional: true }),
        field(t("request.notes"), edit.notes, (value) => { edit.notes = value; }, { rows: 3, max: LIMITS.notes, optional: true }),
        saveError,
        h("p", { class: "actions" }, h("button", { type: "submit", class: "button primary" }, t("request.save"))),
      ),
    ),
    h("section", { class: "panel" },
      h("h2", {}, t("request.docs")),
      h("h3", {}, t("request.followup")),
      request.response
        ? h("p", { class: "muted" }, t("request.followup.answered"))
        : !late
          ? h("p", { class: "muted" }, t("request.followup.early"))
          : [
              field(t("request.name"), signerName, (value) => { signerName = value; }, { max: LETTER_LIMITS.name, autocomplete: "name", optional: true }),
              h("p", { class: "actions" }, button(t("request.followup.make"), () => {
                const letter = draftFollowUp(request, day, signerName);
                followHost.replaceChildren(documentBox("h4", t("request.followup"), letter.text, `follow-up-${slug}.txt`, { to: contactEmail, subject: letter.subject, body: letter.body }), sources(letter.basis) ?? "");
                followHost.querySelector<HTMLElement>("pre")?.focus();
              }, "primary")),
              followHost,
            ],
      h("h3", {}, t("request.regulator")),
      !late && !request.response
        ? h("p", { class: "muted" }, t("request.regulator.early"))
        : [
            h("p", { class: "actions" }, button(t("request.regulator.make"), () => {
              const made = draftComplaint(request, day);
              regulatorHost.replaceChildren(
                documentBox("h4", made.title, made.text, `regulator-${slug}.txt`),
                h("ul", {}, made.notes.map((note) => h("li", {}, note))),
                made.fileBy ? h("p", {}, h("strong", {}, t("request.regulator.by", { date: made.fileBy }))) : "",
                sources(made.basis) ?? "",
              );
              regulatorHost.querySelector<HTMLElement>("pre")?.focus();
            })),
            regulatorHost,
          ],
      h("p", {}, `${t("request.regulator.form")}: `, h("a", { href: regulator.form.url, rel: "noopener noreferrer", target: "_blank" }, regulator.form.label), " · ", h("a", { href: regulator.guide.url, rel: "noopener noreferrer", target: "_blank" }, regulator.guide.label)),
    ),
    request.letter ? h("details", { class: "panel" }, h("summary", {}, t("request.letter")), h("pre", { class: "letter", tabindex: "0", role: "group", "aria-label": t("request.letter") }, request.letter)) : null,
    h("p", { class: "actions" }, button(t("request.delete"), () => {
      confirmDialog(t("request.delete.title"), t("request.delete.body"), t("request.delete.confirm"), () => {
        void db.remove(request.id).then(() => { flash = t("request.deleted"); location.hash = "#/tracker"; });
      });
    }, "danger")),
  );
}

// ---- sources and about ---------------------------------------------------------------

function sourcesView(): HTMLElement {
  const year = parts(today()).year;
  const holidayList = (calendar: "bc" | "federal") =>
    h("ul", {}, [...holidaysIn(calendar, year).values(), ...holidaysIn(calendar, year + 1).values()].filter((holiday) => holiday.date >= today()).slice(0, 13)
      .map((holiday) => h("li", {}, `${formatLong(holiday.date)}: ${holiday.name}`)));
  return h("div", {},
    h("h1", {}, t("sources.title")),
    h("p", { class: "lead" }, t("sources.lead")),
    Object.entries(LAW.sources).map(([id, source]) => {
      const passages = Object.entries(LAW.statements).filter(([, statement]) => statement.source === id);
      return h("section", { class: "panel source" },
        h("h2", {}, source.title),
        h("p", { class: "muted" }, `${source.publisher}. ${source.currentTo ? `${t("sources.current", { date: source.currentTo })} ` : ""}${t("sources.read", { date: source.readOn })}.`),
        h("p", {}, h("a", { href: source.url, rel: "noopener noreferrer", target: "_blank" }, source.url)),
        h("details", {}, h("summary", {}, `${t("sources.passages")} (${passages.length})`),
          h("dl", { class: "passages" }, passages.map(([, statement]) => [h("dt", {}, statement.cite), h("dd", {}, h("q", {}, statement.quote))]))),
      );
    }),
    h("h2", {}, t("sources.unclear.title")),
    h("p", {}, t("sources.unclear.lead")),
    unclearList(LAW.unclear),
    h("h2", {}, t("sources.holidays.title")),
    h("p", {}, t("sources.range", { from: LAW.supportedDates.from, to: LAW.supportedDates.to })),
    h("h3", {}, t("sources.holidays.bc")), holidayList("bc"), sources(LAW.calendars.bc.basis),
    h("h3", {}, t("sources.holidays.federal")), holidayList("federal"), sources(LAW.calendars.federal.basis),
  );
}

function about(): HTMLElement {
  return h("div", {},
    h("h1", {}, t("about.title")),
    h("h2", {}, t("about.what")), h("p", {}, t("about.what.body")),
    h("h2", {}, t("about.not")), h("ul", {}, ["one", "two", "three", "four", "five"].map((n) => h("li", {}, t(`about.not.${n}`)))),
    h("h2", {}, t("about.privacy")), h("p", {}, t("privacy.sentence")), h("p", {}, t("about.privacy.storage")), h("p", {}, t("about.privacy.links")),
    h("h2", {}, t("about.others")), h("p", {}, t("about.others.body")),
    h("h2", {}, t("about.agent")), h("p", {}, t("about.agent.body"), " ", h("a", { href: `${REPO}#the-mcp-server`, rel: "noopener noreferrer" }, t("about.code"))),
    h("h2", {}, t("about.error")), h("p", {}, t("about.error.body"), " ", h("a", { href: `${REPO}/issues/new?template=error.yml`, rel: "noopener noreferrer" }, t("legal.report"))),
    h("p", { class: "muted" }, t("about.version", { version: `${__BUILD__.version} (${__BUILD__.commit})`, date: LAW.readOn }), " ", h("a", { href: REPO, rel: "noopener noreferrer" }, t("about.code"))),
  );
}

// ---- start ---------------------------------------------------------------------------

function chrome(): void {
  const set = (selector: string, text: string) => { const element = document.querySelector(selector); if (element) element.textContent = text; };
  set("#skip", t("app.skip"));
  set("#brand", t("app.name"));
  set("#legal-notice", t("legal.notice"));
  const report = document.querySelector<HTMLAnchorElement>("#report-error");
  if (report) { report.textContent = t("legal.report"); report.href = `${REPO}/issues/new?template=error.yml`; }
  const nav = document.querySelector("#nav-list");
  document.querySelector("nav")?.setAttribute("aria-label", t("nav.label"));
  nav?.replaceChildren(...ROUTES.map((route) => h("li", {}, h("a", { href: `#/${route}` }, t(`nav.${route === "" ? "home" : route}`)))));
}

void (async () => {
  db = await openDb();
  chrome();
  window.addEventListener("hashchange", () => { void render(true); });
  window.addEventListener("afterprint", () => { sheet.textContent = ""; });
  await render(false);
  document.documentElement.dataset.ready = "true";
})();
