# Improvements log

Private to Clément. Claude adds a line when a trigger happens. Clément reviews once a week; nothing here is changed or built without his approval. Lines are never deleted: they move from **Open** to **Done**.

**Last review:** 2026-12-03 (ranking below). Approved that day: B11, doc fixes, the e2e runner, a read-only code review, then fixes for D1, S1, P7, P8, and later D2, D3, D5 and the P-series (see Done), and logging the other findings (see Open).

## Next steps, ranked (review of 2026-12-03)

| # | What | Who decides | Cost for the user |
|---|---|---|---|
| 1 | All logged code-review findings are done. Next: the real-API test below, or new triggers from real files | | |
| 2 | Real test of bulk jobs in the Mitti test organisation (token via the bridge, validate-only first). Unverified: validate-then-execute, user IDs in results, seat usage, page limits | Needs you and a free test-org window | Your time |
| 3 | B4: require a clean dry run before the in-page Write (less urgent: Write is blocked on an incomplete read) | Your call | One click (Check) |
| 4 | Untested functions (see Open) | Code plus tests | None |

Suggested order: 1, 4; 2 when a test-org window is free; 3 is your call.

## Open

Ordered by area. "Needs OK" means it changes what you see or click, so it waits for you.

### Plan building and file reading

| Date | Trigger | What the user had to do | Proposed fix | Needs OK |
|---|---|---|---|---|
| 2026-12-03 | Real customer files | 86 departments, 79 appear under one site only, header says "Site (Level 1)": nothing is offered | Offer department as sub-site when 80%+ of values sit under one site (a choice, never default). Test. *Marked "not built, by decision" in `docs/inference-rules.md`* | Yes |
| 2026-12-03 | Real customer files | 2 in 3 emails are personal (gmail, hotmail...) and nothing tells the COM | One scan line with the count, no change to the plan. Test. *Marked "not built, by decision" in `docs/inference-rules.md`* | No |
| 2026-12-03 | Real customer file (remap export) | Region and Country are filled on different rows, and two site columns hold the old and the new name of the same site, so both are stacked as levels | Detect columns never filled on the same row, and columns that share most of their values, and ask whether they are alternatives | Yes |
| 2026-12-03 | Guide check | A role mailbox used by one person only (info@, admin@, hse@, team@) is treated as a person | One file-check line listing such addresses, nothing changed. Test | No |
| 2026-12-04 | Clément, screenshot of the site tree | Several short siblings under one parent each got a same-name child to reach level 5 | One mid parent named like the parent, siblings moved under it, people's paths follow. Built, tested (Test page) | Done |
| 2026-12-04 | Clément | Groups that repeat a site (name of a site, members already on it) were still made | Left out by default with one optional "Make them groups anyway" button. Built, tested. Open: groups that combine a place and a function ("NSW Warehouse") need example names to split safely | Partly |

### Runner, bulk jobs and the page database

| Date | Trigger | What the user had to do | Proposed fix | Needs OK |
|---|---|---|---|---|
| 2026-12-02 | Scale test, 15000 users | The plan is 6 MB (about 70 documents of 90000 characters). The total size cap of the page database is not documented | Find the cap with a real run; if it is hit, the page already says "use the terminal route" | No |
| 2026-12-02 | Code review (B4, not built) | The in-page Write button needs no fresh dry run first (the bridge route does) | Require a clean dry run for the current plan before Write is enabled. Costs one click (Check) on the in-page route only | Yes |
| 2026-12-04 | Sync request (Test artifact) | Claude listed the `handoff` collection and `handoff/secret` came back inline, token included; rotation requested | Never `list`/`query` `handoff` inline: read only `handoff/request` by `get`, and `handoff/secret` only with `out_dir`. Add this line to the runbook step 1 | No |
| 2026-12-04 | Sync review (comments on the live page) | The Trainee/Apprenant role got VIEW_USERS and VIEW_DOCUMENTS; the user said it should be "Training - Access". `PERMS` holds only 8 permission types, none for training, and the user also said "a lot of missing permissions" | Find the real API names (Periscope permission model or the API docs), add them to `PERMS`, give the learner role Training access only, then check every role against the full list. Test. Unverified until the API names are confirmed | Yes |
| 2026-12-04 | Batch review | Training permissions: found as web-app entries ("Training: Access"...), global role entries tied to the seat, not scoped-role permissions. API names unknown (Periscope read denied). See README | Decision for Clément: give the learner role no scoped permissions and rely on the lite seat's permission set, or wait for the API names | Yes |
| 2026-12-04 | Comment on the Test page | Group descriptions all ended with the same "Used for shared access, assignments and reporting" sentence; the user said that is the purpose of groups in general, not of each one | Done: default is now "People in the X function." (see Done) | No |
| 2026-12-02 | Code review (untested) | No test covers `parseExports`, `verifyExports`, `importAccountFiles`, `uploadPlan` key collisions ("A B" vs "A > B"), `planSiteRestructure` with duplicate target paths | Add offline tests, then fix what they show | No |

### Code review of 2026-12-03 (a read-only agent; findings not all re-checked by hand)

All findings from this review are fixed (see Done); the table stays for the next review.

| Id | File | Finding | Proposed fix | Severity |
|---|---|---|---|---|
| S2 | `bridge.mjs` | (Fixed with S1, see Done) | | |

## Done

| Date | Trigger | Problem | Result |
|---|---|---|---|
| 2026-12-04 | Comment on the Test page | Role names in French in an English account | CLOSED 2026-12-04: Clément said "Follow file!": role names follow the file's language, as built. No change |
| 2026-12-04 | Sync request (Test artifact) | `handoff` was listed inline and the token came back in the chat | DONE 2026-12-04: `docs/runbook.md`, "Read the account", step 0: never `list` or `query` `handoff`, read `handoff/secret` only with `out_dir` |
| 2026-12-03 | Guide check | A role mailbox used by one person (info@, hse@...) is treated as a person | DONE 2026-12-04: one File check line lists them, nothing changes. Test: `page-placefn.e2e.cjs` |
| 2026-12-02 | Code review (untested) | `parseExports`, `verifyExports`, `importAccountFiles`, `uploadPlan` key collisions and `planSiteRestructure` with duplicate target paths had no test | DONE 2026-12-04: `page-untested.e2e.cjs`. It found a real bug: a site "A B" and a site "B" under "A" had the same key (`s:a b`) in the upload plan, the account export read and the verify step. Fixed with `pathKey` |
| 2026-12-04 | Clément, group values like EUROPE[CTECH OPS} / LATAM[GT sales] | Only the part in brackets became a group, the place was lost | DONE 2026-12-04: when the place repeats, it becomes a site above the person's site and the function the group; a Region column in the file wins; `}` read as a closing bracket; a File check line with an undo button. Test: `page-placefn.e2e.cjs` |
| 2026-12-04 | Clément | Every group had the same generic description | DONE 2026-12-04: built from the file ("10 people, mostly at Depot 1 and Depot 2."). Test: `page-placefn.e2e.cjs` |
| 2026-12-04 | Clément | Job titles shared by too few people had no group at all | DONE 2026-12-04: one "Other roles" group, only next to classic groups, with a File check line and a button to turn it off. Test: `page-placefn.e2e.cjs` |
| 2026-12-03 | Code review (S3) | An approval never expired, so the account could change between the dry run the human saw and the write | DONE 2026-12-03: `check-approval` refuses an approval or a dry-run result older than 60 minutes (`--max-age-min` to change) or with no time. Costs nothing unless you wait more than an hour: then run the dry run again. Test: `bridge.test.mjs` |
| 2026-12-03 | Code review (S4) | The plan's `roleId` went into a URL without a check | DONE 2026-12-03: a roleId with characters an ID never has stops the plan, and the id is URL-encoded. Test: `runner.test.mjs` (S4) |
| 2026-12-03 | Code review (D4) | A run that dies during an upload to a bulk job could re-send the chunk into the same job | DONE 2026-12-03: the state records the upload before it starts; an interrupted, never-started job is left behind (harmless) and a fresh job is used. Timed-out jobs are still not cancelled: no cancel call is documented, and a started job is resumed. Test: `bulk.test.mjs` (D4) |
| 2026-12-03 | Code review (D6) | The same site twice for one person was sent twice | DONE 2026-12-03: de-duplicated in the runner and the in-page upload. Test: `runner.test.mjs` (D6) |
| 2026-12-03 | Code review (D7) | A plan person matching an inactive account user got additions silently | DONE 2026-12-03: named in the dry run warnings, nothing else changed. Test: `runner.test.mjs` (D7) |
| 2026-12-03 | Code review (D8) | State was saved only after a whole site or group loop | DONE 2026-12-03: saved every 25 created sites or groups. Not covered by a crash test (the code path is a periodic `saveState`) |
| 2026-12-03 | Code review (D9) | A run that threw (network) wrote no report | DONE 2026-12-03: a partial report with the reason is written, token redacted. Test: `runner.test.mjs` (D9) |
| 2026-12-03 | Code review (D10) | The in-page upload did not re-read the account, so sites created since the read were duplicated | DONE 2026-12-03: the account is re-read just before Write; if anything new exists, or the read is incomplete, nothing is written and a message says to read again. No click when nothing changed; costs one extra account read. Test: `page-inference.e2e.cjs` (9) |
| 2026-12-03 | Code review (D2) | A sync response shorter than the batch marked the missing users as done, so a rerun skipped them for good | DONE 2026-12-03: a user with no result is an error and is not marked done. Test: `runner.test.mjs` (D2) |
| 2026-12-03 | Code review (D3) | After a job timeout, a rerun whose batch had changed submitted a second job and lost the first job's id | DONE 2026-12-03: a started job is resumed whatever the batch; a job that was never started is replaced. Test: `bulk.test.mjs` (D3) replaces "a changed plan does not reuse an old job", which asserted the old behaviour |
| 2026-12-03 | Code review (D5) | An existing user matched by email was sent to the upsert under the plan's spelling, so the API could create a duplicate | DONE 2026-12-03: the account's own username is used, in the runner and the in-page upload. Tests: `runner.test.mjs` (D5), `wizard-engine.test.mjs` (D5) |
| 2026-12-03 | Code review (B10, P1) | A range such as "2-3" in a call was read as 23 sites, so the ledger raised a false conflict; "2.000.000" was ignored | DONE 2026-12-03: `lgNum` reads a range as its middle and thousand separators. Test: `page-inference.e2e.cjs` (8) |
| 2026-12-02 | Code review (B12-B17, P2, P5, P6) | CSV edge cases, empty level array, formula characters in exported CSV, 8000-structure read cap without a message | DONE 2026-12-03: separator guessed from the first 10 lines outside quotes (`guessSep`); empty level skipped; exported CSV and the runner's manual list neutralise a leading `= + - @`; the read cap is reported (P7). BOM was never a bug. Paths deeper than 5 levels: the runner handles them, the page was not checked. Tests: `page-inference.e2e.cjs` (8), `runner.test.mjs` (P6) |
| 2026-12-03 | Code review (P3) | CSV cells such as "007" or "1E5" might be turned into numbers | REFUTED 2026-12-03: with SheetJS 0.18.5 (the version the page loads) the page's formatted-text read keeps both. No change |
| 2026-12-03 | Code review (P4) | "Full-time" in a seat column gave the paid seat | DONE 2026-12-03: full-time and part-time are ignored by `seatFromText`. Test: `page-inference.e2e.cjs` (6) |
| 2026-12-03 | Code review (D1) | `removeold`: a person whose new write failed or was skipped still lost all their old site memberships, so they ended with no site access | DONE 2026-12-03: old memberships are removed only for people whose write succeeded; a line says how many were kept. Test: `runner.test.mjs` ("a person whose new write failed keeps the old site") |
| 2026-12-03 | Code review (S1, S2) | The bridge approval was not tied to the plan file given to the runner (approval for plan A, `--plan B --confirm`), and missing fields on all three documents compared equal | DONE 2026-12-03: `check-approval` now needs `--plan <file>` and compares its sha256 with the approved plan; empty ids or hashes are refused. Runbook updated. Tests: `bridge.test.mjs`, `page-bridge.e2e.cjs` |
| 2026-12-03 | Code review (P7, P8) | The in-page account read stopped silently at 8,000 sites or groups, 40,000 users, 100 permission sets, and a failed user list made everyone look new, so Write could duplicate items or change existing seats | DONE 2026-12-03: the read reports what it did not finish (`truncated`) and a failed user list; Write is off with a message pointing to the terminal route. Tests: `wizard-engine.test.mjs`, `page-inference.e2e.cjs` (7) |
| 2026-12-03 | Found while testing P7 | "Advanced: write through the API" showed the word "undefined": `apiRoute()` began with a bare `return` and a line break | DONE 2026-12-03: fixed; the test now checks the section renders |
| 2026-12-03 | Code review (B11) | "Unpaid" and "Not full" mapped to the Full (paid) seat | DONE 2026-12-03: `seatFromText` matches whole words; "Unpaid" is a free seat, a negated paid word ("Not full") gives no seat hint. Test: `page-inference.e2e.cjs` (6) |
| 2026-12-02 | Walk-through, fictional French retail file | "Responsable de magasin" (a job title) is flagged red as a site-based group because every site is named "Magasin ...". The generic-word list is English only | DONE 2026-12-03: FR/EN/ES/PT/DE place words in `GENERIC_SITE_TOKENS`. Tests: `matcher.test.mjs`, `page-fixes.e2e.cjs` |
| 2026-12-02 | Walk-through | "Vendeur" and "Vendeuse", "Directeur" and "Directrice" stay two groups | DONE 2026-12-03: common FR/ES/PT gender pairs added to `NM_LEX` as proposals (never automatic). Same tests |
| 2026-12-02 | Walk-through | "Store 1042 Marseille" keeps its number (B3) but the Sites tab check asks to fix "ID-like text", so you must rename by hand | DONE 2026-12-03: a store number that follows a site word passes the Sites check. Same tests |
| 2026-12-03 | Real customer files (3) + review guide | "TOUS SITES" as a cell value becomes a site called "Tous Sites" | DONE 2026-12-03: plural/short forms in `ALLSITE_VAL`. Test: `page-inference.e2e.cjs`; rules in `docs/inference-rules.md` |
| 2026-12-03 | Real customer files | A Mitti export (Groups cell `Name\|\|role_id`) loses all its groups: the suffix is not parsed and the 30-group cap counts all team columns together | DONE 2026-12-03: suffix stripped, cap applied per column. Same test |
| 2026-12-03 | Real customer files | Region/Country order comes from header words and the same site gets 6 different parents across rows | PARTLY DONE 2026-12-03: order from data when two columns share rows, and a warning when a name sits at two levels. The remap file fills Region and Country on different rows, so the order cannot be inferred there (see Open) |
| 2026-12-03 | Real customer files | Mailbox shared by several people: the first person keeps it | DONE 2026-12-03, as you decided: nobody keeps it, ID is the login, mailbox kept in the user field "Shared mailbox" |
| 2026-12-03 | Real customer files | Empty columns are mapped as sites; a column whose only value is ALL is ignored; "User ID" (user_...) is read as employee ID | DONE 2026-12-03. Test: `page-inference.e2e.cjs`; rules in `docs/inference-rules.md` |
| 2026-12-03 | Guide check | Columns that look sensitive (date of birth, national ID, salary, passport, health, background check) are offered as user fields like any other | DONE 2026-12-03: they become user fields hidden on the profile (`show_on_profile:false`, unverified on the real API); the COM can show one with the "On the profile" select |
| 2026-12-03 | Guide check | A Status column (inactive, left, suspended) is ignored, so inactive people are planned as active users | DONE 2026-12-03: inactive people are left out, one file-check line, a toggle brings them back |
| 2026-12-03 | Real run (Acme-style plan review) | Plan had 22 groups (one named "Count", taken from a column header, 384 members) and 38 roles that are mostly group names; all 525 users on Guest seats although 700 Lite seats were agreed on a call | Fix the "Count" group and group names used as roles; read the call decision (seats) into the default seat; roles = features, not job titles | Yes | DONE 2026-12-03 (published v14).
| 2026-12-03 | Real run | Many near-identical site names were flagged "similar" and not merged | Merge automatically above a confidence threshold, ask only below it | Yes | DONE 2026-12-03 (published v14).
| 2026-12-03 | Real run | File check is long and does not say which choices matter | Show only decisions the tool is unsure about, ranked Red > Amber > Green; hide the rest | Yes |
| 2026-12-03 | Real run | Flags in Clean cannot be fixed in place | Fix button on each flag; sort Red > Amber > Green | Yes | DONE 2026-12-03 (published v14).
| 2026-12-03 | Real run | Wording of "One mailbox, several people" and "95 people share a mailbox" is unclear | Rewrite in plain words with one example and what the tool does | No | DONE 2026-12-03 (published v14).
| 2026-12-03 | Real run | Structure shown before it was validated (one org-wide parent, hierarchy kept, existing groups/roles reused, roles limited by seat) | Validate in code first, show only what passes; chips New / Modified / In account | Yes | PARTLY DONE 2026-12-03: role must fit the seat, one org-wide parent verified. Open: feature roles, restructure proposal.
| 2026-12-03 | Real run | Sources order and "Ask customer" placement | Sources: Salesforce, mails, calls, Confluence, newest first until enough; move "Ask customer" to the demo, only when no decision was made | Yes |
| 2026-12-03 | Real run | Site pane: unused columns not greyed, collapse/expand not above the tree; demo "Why this structure" hard to read | Grey unused columns, move the control, three-column demo pane (groups, sites, roles) with one example under | Yes |
| 2026-12-03 | Your correction (3 screenshots) | New sites were created at the top level although the account has one org-wide parent | DONE 2026-12-03: new top-level sites go under the parent that holds 80%+ of the account's sites (toggle in the file check); a new site that looks like an existing parent with sites below it is flagged, nothing changed |
| 2026-12-03 | Your correction | "N groups look site-based" was red, blocked the tab, and flagged plain teams (Sales, Inspection, Hex Graphics) | DONE 2026-12-03: a choice, never a blocker; company words ignored; per-group "Make it a site" and two bulk buttons |
| 2026-12-03 | Your correction | The Check again / Check the token buttons stayed active while Claude was working | DONE 2026-12-03: greyed out while Claude works (Check again stays usable while a request is only queued) |
| 2026-12-03 | Your correction | Tab chips had no counts; Groups tab listed everything; Why this structure showed a raw ID quote | DONE 2026-12-03: existing / new / modified on each chip, Groups tab shows only new by default with filter and sort, plain-language explanation without IDs |
| 2026-12-03 | Your correction | Colours and labels not checked against the brand | DONE 2026-12-03: teal "needs input" colour now Horizon, tree lines Prism tint, timer Daybreak/Spark with Baseline text; no off-palette hex left; buttons already sentence case |
| 2026-12-03 | Gates review against the AI guide | Four tab ticks, a blocking clean tick, optional 72-85% matches blocking, cosmetic names blocking, automatic description calls, a generic-description nag | DONE 2026-12-03: a step or tab with no alert and no warning is accepted by itself; possible matches are optional; cosmetic names are a warning; descriptions are written on a button; the nag is removed; the sensitive chip says hidden or shown on the profile |
| 2026-12-03 | Review of 2026-12-03 | Docs and test runner problems: split README table, duplicated "Not verified" text, duplicate runbook numbering and bullets, `test:e2e` stopped at the first failure and needed a manual list | DONE 2026-12-03: docs fixed; `npm run test:e2e` runs every `test/*.e2e.cjs` by itself, continues after a failure, takes a name filter |
| 2026-12-03 | Your answers on the real HEX file | Operative / Group Leader not recognised; groups of 1-2 people; no limit on roles; account people on parent sites not mirrored; role permissions did not match the developer docs | DONE 2026-12-03: lexicon, candidates in the ledger, groups under 3 people left out above 30, warning above 15 roles, new people bound to the parent when the account does it, 8 documented permissions | Yes |
| 2026-12-04 | Your instruction (role profiles) | Roles were job titles or site names, not features | DONE 2026-12-04: six profiles (Admin, Function leads, Standard, Course design, Trainee, Guest) proposed from calls, file and seats, named in the customer's words and language; Admin never assigned; seat-default profiles need no manual assignment | Yes |
