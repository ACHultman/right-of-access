# right-of-access

[![CI](https://github.com/ACHultman/right-of-access/actions/workflows/ci.yml/badge.svg)](https://github.com/ACHultman/right-of-access/actions/workflows/ci.yml)
[![Sources](https://github.com/ACHultman/right-of-access/actions/workflows/sources.yml/badge.svg)](https://github.com/ACHultman/right-of-access/actions/workflows/sources.yml)

In Canada you can ask a company or a government office for the personal information it holds about you. This writes the letter, works out the last day the law gives them to answer, and keeps track of who is late.

**Use it: https://achultman.github.io/right-of-access/**

It runs in your browser. Everything you type stays in this browser, and nothing is sent to me or to anyone else. There is no account, no server and no analytics.

This is legal information, not legal advice, and I am an engineer, not a lawyer. If something here is wrong, [tell me](https://github.com/ACHultman/right-of-access/issues/new?template=error.yml).

## A letter it wrote

A made-up person asking a made-up gym in Vancouver, under BC's private-sector law:

```text
Maya Okafor
204-1180 Alder Lane
Vancouver BC  V6Z 0A0
maya@example.org

January 4, 2027

Privacy Officer
Northgate Fitness Ltd.
88 Quay Street
Vancouver BC  V6B 0B0

Re: Request for access to my personal information under the Personal Information Protection Act

Dear Privacy Officer,

I am asking for access to my personal information. I make this request under British Columbia's Personal Information Protection Act (PIPA), s. 23(1)(a) and s. 27.

Please give me:
1. My personal information under your organization's control (s. 23(1)(a)).
2. Information about the ways that personal information has been and is being used by your organization (s. 23(1)(b)).
3. The names of the individuals and organizations to whom it has been disclosed (s. 23(1)(c)).

To help you find my records:
What I am looking for: My membership file and door-access logs, 2024 to 2026.
Account, file or reference numbers: Member 48213

PIPA requires you to respond not later than 30 days after you receive this request (s. 29(1)(a)). In PIPA a day does not include a Saturday or a holiday (s. 1, "day"). If you extend that time, you must tell me the reason and when I can expect your response (s. 31(2)(a) and s. 31(2)(b)).

You may charge only a minimal fee, and no fee for employee personal information (s. 32(1) and s. 32(2)). If you intend to charge a fee, please send me a written estimate first (s. 32(3)(a)).

If you need more information to confirm who I am, tell me what you need.

Please send your response and the information by email to maya@example.org.

You can reach me at maya@example.org if you need anything from me to answer this request.

If you are not the right person to answer this, please pass it to the person responsible for privacy in your organization and tell me who that is.

Sincerely,

Maya Okafor
```

Sent and received on Monday, January 4, 2027, the last day for an answer is Tuesday, February 16, 2027. BC PIPA counts 30 days that are not Saturdays, Sundays or holidays, and Family Day falls inside the count. The app shows that working, step by step, with the section behind each step. On February 17 it offers a follow-up letter. After that it drafts the request for review to the commissioner.

![The letter step, with the deadline and how it was counted](docs/screenshots/letter-desktop.png)

## What it does

- Asks who you are writing to and tells you which law applies, with the reasons and the sources.
- Writes a request for your information, or for a correction, citing the sections of that law.
- Computes the last day for a response from the day the request was received, the longest extension the organization can take on its own, and the last day to complain where the law sets one.
- Tells you who to send it to and how to find them. It does not ship a list of companies or contacts. A list goes stale and I cannot check one.
- Keeps a list of your requests in the browser (IndexedDB), with a countdown.
- Writes a follow-up letter once the last day has passed, and then a draft for the right regulator, with a link to the regulator's own form.
- Exports the letter as text, prints it or saves it as a PDF through the browser, or opens it in your own email program. It cannot send anything itself.
- Exports and imports the whole list as one JSON file, and exports the deadlines as a calendar file (.ics).
- Has a button that deletes everything.

## The laws it covers

| Law | Who it is for | Time to respond, as implemented |
| --- | --- | --- |
| PIPEDA (federal) | Banks, airlines, telecoms and other federally regulated businesses. Most other businesses outside BC, Alberta and Quebec, for commercial activity. | 30 calendar days after receipt (s. 8(3)). A last day on a Sunday or a federal holiday moves to the next day that is neither. One extension of up to 30 more days (s. 8(4)). Complaint within 6 months after the refusal or the expiry (s. 11(3)). |
| Privacy Act (federal) | Federal departments and agencies. | 30 calendar days after receipt (s. 14). Same roll-forward. Extension of up to 30 more days (s. 15). Correction: 30 days (Privacy Regulations, s. 11). |
| BC PIPA | Businesses, non-profits, landlords and unions in British Columbia. | 30 days that are not Saturdays or holidays (s. 29, s. 1). Extension of up to 30 more such days (s. 31). Review: no limit for a failure to respond, 30 such days after a response (s. 47). |
| BC FIPPA | BC ministries, cities, schools, health authorities, police. | 30 days that are not Saturdays or holidays (s. 7, Schedule 1). Extension of up to 30 more such days (s. 10). Correction: the Act sets no period that I could find, so no deadline is computed. |

The exact numbers, sections and quotations are in [`src/data/law.json`](src/data/law.json). The app and the MCP server read them from that file and nowhere else.

### How the days are counted

- The clock starts when the organization receives the request. The day of receipt is not counted. If you have not entered that day, the app counts from the day you sent it and says the real date may be later.
- Federal Acts: calendar days. If the last day is a Sunday or a holiday in the federal Interpretation Act, it moves forward. Saturday is not a holiday in that Act, so a last day on a Saturday stays.
- BC Acts: both define "day" to leave out Saturdays and holidays, and the BC Interpretation Act makes Sunday a holiday. The count skips them all. The count starts the day after receipt.
- A last day is yours to use in full. "Overdue" starts the day after.
- Where two readings were possible, I took the one that gives the later date. A tool that says "overdue" a day early is worse than one that says it a day late.
- Dates from 2024 through 2035.

## What it does not cover

- Alberta and Quebec, which have their own private-sector laws. Health-information laws in any province. Public bodies outside BC and the federal government. Any law outside Canada, including the GDPR.
- Employees of businesses that are not federally regulated, outside BC. PIPEDA does not reach them.
- French. The text lives in one file per language so French can be added. It has not been.
- Your situation. It does not know whether an exemption applies to your records, and it cannot tell you whether a refusal was lawful.

## Where the law is unclear, and the app says so

These sentences are in the app, at the point where each one matters.

- Which law applies when information crosses a border is decided case by case. If the organization says a different law applies, ask it to treat your letter as a request under that law. Your right does not depend on naming the right Act.
- I could not find a simple rule, in a source I could read, for when PIPEDA applies to a company outside Canada. The regulator decides this case by case.
- The clock starts when the organization receives your request, not when you send it. You have not entered that day, so I counted from the day you sent it. If the request took longer to arrive, the real last day is later. For email, the same day is a fair guess. For mail, use tracking and enter the delivery day.
- The federal rule moves a last day that falls on a holiday to the next working day. Its list of holidays includes provincial and civic holidays, which differ from place to place and which I do not track. If the last day is a holiday where the organization is, add a day.
- A government can declare a one-time holiday, such as a day of mourning. That would add a day. This tool cannot know about those in advance.
- Neither Interpretation Act names Thanksgiving Day. I count it as a holiday because both Acts include days of thanksgiving set by proclamation, and Thanksgiving is observed on the second Monday of October. I did not read the proclamation itself. Counting it gives the later date.
- PIPEDA's time limit is written for a request under Schedule 1, clause 4.9, and correction is part of that clause. I read the limit as covering a correction request, but the Act does not say so in separate words.
- PIPEDA counts the response time from when the organization receives the request, but counts the time to send a notice of extension from the date of the request. I use the day you sent it for the notice. The Act does not define the date of the request.
- I could not find a time limit in BC FIPPA for answering a correction request. The time limit in the Act is for requests for access to records. So I do not compute a deadline for this.
- I could not find a time limit in the Privacy Act for complaining to the Privacy Commissioner. That is not the same as there being none in practice. Do not wait longer than you need to.
- The Privacy Regulations say a request is made on the government's Personal Information Request Form. The form's own page says you may also use the online service or write to the institution. The online service or the form is the safer route. Use this letter as the description you attach or paste in.
- The BC Acts stop the clock in a few cases, for example while the commissioner decides whether a request can be disregarded, or when a public body transfers your request to another one. If the organization tells you one of these applies, record the new date it gives you.
- The date shown for an extension is the longest the organization can take on its own. It can go longer to convert records to another format, with your consent, or with the commissioner's permission, depending on the Act. If you are given a later date, record it and ask which rule it relies on.
- None of these Acts says your request must name the Act. The letter names it so the reader knows what you are relying on. This is my reading of the request provisions, not something a regulator has told me.

## How accuracy is maintained

1. **One data file.** Every period, section number and quotation is in `src/data/law.json`, each tied to a source with a link and the date I read it (2026-12-24). The text a person reads may not contain a digit of its own. A test fails if it does.
2. **Quotations, not paraphrase.** Each of the 127 statements is a passage copied from the source. `npm run sources` fetches every source again and checks that each passage is still there.
3. **A scheduled check.** [A workflow](.github/workflows/sources.yml) runs that check every week and opens an issue if a passage has gone or a source cannot be reached.
4. **Tests on the arithmetic.** Worked examples for every rule, every holiday for twelve years, and property tests over random dates.
5. **A way to tell me.** Every page has a link to report an error.

One thing to know about the federal sources. The Justice Laws website refuses automated requests, so I read the federal Acts from [the XML that Justice Canada publishes on GitHub](https://github.com/justicecanada/laws-lois-xml), and the scheduled check fetches them from there. The links in the app go to the Justice Laws website. I did not read the proclamation that fixes Thanksgiving Day, and the app says so.

No lawyer has reviewed this.

### Sources

| Source | Publisher | Current to |
| --- | --- | --- |
| [Personal Information Protection and Electronic Documents Act, S.C. 2000, c. 5](https://laws-lois.justice.gc.ca/eng/acts/P-8.6/) | Justice Canada, Justice Laws Website | 2026-03-31 |
| [Organizations in the Province of British Columbia Exemption Order, SOR/2004-220](https://laws-lois.justice.gc.ca/eng/regulations/SOR-2004-220/) | Justice Canada, Justice Laws Website | 2025-07-24 |
| [Privacy Act, R.S.C. 1985, c. P-21](https://laws-lois.justice.gc.ca/eng/acts/P-21/) | Justice Canada, Justice Laws Website | 2026-11-29 |
| [Privacy Regulations, SOR/83-508](https://laws-lois.justice.gc.ca/eng/regulations/SOR-83-508/) | Justice Canada, Justice Laws Website | 2026-07-21 |
| [Privacy Act Extension Order, No. 2, SOR/89-206](https://laws-lois.justice.gc.ca/eng/regulations/SOR-89-206/) | Justice Canada, Justice Laws Website | 2025-07-25 |
| [Privacy Act Extension Order, No. 3, SOR/2021-174](https://laws-lois.justice.gc.ca/eng/regulations/SOR-2021-174/) | Justice Canada, Justice Laws Website | 2025-07-25 |
| [Interpretation Act, R.S.C. 1985, c. I-21](https://laws-lois.justice.gc.ca/eng/acts/I-21/) | Justice Canada, Justice Laws Website | 2025-07-24 |
| [Holidays Act, R.S.C. 1985, c. H-5](https://laws-lois.justice.gc.ca/eng/acts/H-5/) | Justice Canada, Justice Laws Website | 2025-07-25 |
| [Personal Information Protection Act, S.B.C. 2003, c. 63](https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/03063_01) | King's Printer for British Columbia, BC Laws | 2026-12-15 |
| [Freedom of Information and Protection of Privacy Act, R.S.B.C. 1996, c. 165](https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/96165_00_multi) | King's Printer for British Columbia, BC Laws | 2026-12-15 |
| [Interpretation Act, R.S.B.C. 1996, c. 238](https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/96238_01) | King's Printer for British Columbia, BC Laws | 2026-12-15 |
| [British Columbia Day Act, R.S.B.C. 1996, c. 34](https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/96034_01) | King's Printer for British Columbia, BC Laws | 2026-12-15 |
| [Family Day Regulation, B.C. Reg. 149/2012](https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/149_2012) | King's Printer for British Columbia, BC Laws |  |
| [Accessing your personal information: businesses](https://www.priv.gc.ca/en/privacy-topics/accessing-personal-information/api_bus/) | Office of the Privacy Commissioner of Canada | 2026-06-18 |
| [Accessing your personal information: federal government](https://www.priv.gc.ca/en/privacy-topics/accessing-personal-information/api_gov/) | Office of the Privacy Commissioner of Canada | 2026-06-18 |
| [Report a concern or file a privacy complaint](https://www.priv.gc.ca/en/report-a-concern/) | Office of the Privacy Commissioner of Canada | 2026-12-02 |
| [Provincial laws that may apply instead of PIPEDA](https://www.priv.gc.ca/en/privacy-topics/privacy-laws-in-canada/the-personal-information-protection-and-electronic-documents-act-pipeda/r_o_p/prov-pipeda/) | Office of the Privacy Commissioner of Canada | 2020-05-11 |
| [Personal Information Request Form (TBS/SCT 350-58)](https://www.canada.ca/en/treasury-board-secretariat/corporate/forms/350-58.html) | Treasury Board of Canada Secretariat | 2025-05-05 |
| [How do I request records?](https://www.oipc.bc.ca/for-the-public/how-do-i-request-records/) | Office of the Information and Privacy Commissioner for British Columbia |  |
| [How do I request a review?](https://www.oipc.bc.ca/for-the-public/how-do-i-request-a-review/) | Office of the Information and Privacy Commissioner for British Columbia |  |
| [How do I make a complaint?](https://www.oipc.bc.ca/for-the-public/how-do-i-make-a-complaint/) | Office of the Information and Privacy Commissioner for British Columbia |  |
| [Submit a Personal Freedom of Information Request](https://www2.gov.bc.ca/gov/content/governments/about-the-bc-government/open-government/open-information/freedom-of-information/personal-information-request) | Government of British Columbia | 2026-03-11 |

## How I know nothing leaves the page

- The page sets a Content Security Policy of `default-src 'none'` with `connect-src 'none'`. The browser itself refuses any request the script tries to make, including one to its own server.
- [A test](e2e/network.spec.ts) records every request the browser makes while a request is drafted, tracked, exported and followed up, in Chromium, Firefox and WebKit. The only requests are for the page's own four files. The same file tries to send data out several ways and expects each to be blocked.
- No cookies, no local storage, no service worker. The tracker uses IndexedDB, which stays on the device.
- The same tests run against the deployed site after every deploy.

Links to laws and regulators open their sites. Those sites see your visit like any other.

## The MCP server

The same letters and the same arithmetic, for an AI agent. It reads and writes the same file the web app exports. It drafts and counts. It never sends anything and it makes no network calls.

```sh
claude mcp add right-of-access -- npx -y --allow-git=root github:ACHultman/right-of-access#v0.1.0
```

Node 22 or later. `--allow-git=root` is what npm 12 requires for an install from git. npm 10 and 11 accept and ignore it. It is not published to npm.

For another client:

```json
{
  "mcpServers": {
    "right-of-access": {
      "command": "npx",
      "args": ["-y", "--allow-git=root", "github:ACHultman/right-of-access#v0.1.0"]
    }
  }
}
```

| | Name | What it does |
| --- | --- | --- |
| Tool | `which_law` | Says which of the four laws applies to an organization, with reasons and sources. Read-only. |
| Tool | `draft_request` | Drafts an access or correction letter under one law. Read-only. Saves nothing. |
| Tool | `compute_deadline` | Computes the last day for a response, the longest extension and the recourse dates, with each step and its source. Read-only. |
| Tool | `list_requests` | Lists tracked requests with their status, most urgent first. Can show only the overdue ones. Read-only. |
| Tool | `draft_follow_up` | Drafts the follow-up letter for an overdue request, or the draft for the regulator. Read-only. |
| Tool | `save_request` | Records a request as sent. Idempotent: the id comes from the law, the kind, the organization and the date, so saving the same request twice changes nothing. |
| Tool | `update_request` | Records what happened: receipt, extension, response, follow-up. Idempotent. Declared destructive because it overwrites fields. |
| Resource | `right-of-access://sources` | Every source and quoted passage, as JSON. |
| Prompt | `check-my-requests` | Asks the model to list what is overdue and offer the next letter. |

The file is `requests.json` in `RIGHT_OF_ACCESS_DATA_DIR`, or a per-user data directory if that is not set. To move between the browser and the agent, export from one and import into the other. `draft_request` takes your name and address as arguments, so they pass through whatever model you connect. [SECURITY.md](SECURITY.md) says what that means.

It scores 100 on [mcp-pedant](https://github.com/ACHultman/mcp-pedant) at `--fail-on low --probe-writes`, and CI keeps it there.

## What already existed

- [Access My Info](https://accessmyinfo.ca/) from Citizen Lab writes a PIPEDA letter for a fixed list of companies. It has not changed since 2020 and does not count days or keep track.
- The federal privacy commissioner publishes [a sample letter](https://www.priv.gc.ca/en/privacy-topics/accessing-personal-information/api_bus/) for businesses. BC's commissioner publishes [a PDF form](https://www.oipc.bc.ca/media/11769/form_access-request-private-organization.pdf) for private organizations. The federal and BC governments have online forms for their own bodies.
- There are good tools for the GDPR, such as datarequests.org, and paid letter services.

I did not find a current tool that covers these four laws, computes the deadline the way each law counts it, and tracks the request afterward. I did not find one that an agent can use on behalf of the person asking.

## Working on it

```sh
npm install        # also builds dist/
npm run check      # lint, typecheck, unit tests, packed-tarball smoke test
npm run site       # build the web app into site/
npm run e2e        # the browser tests, three engines, phone and desktop
npm run sources    # fetch every source and check each quoted passage
npm run pedant     # audit the MCP server
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the rest, including how to change a legal statement.

## License

MIT. Adam Hultman.
