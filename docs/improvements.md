# Improvements log

Private to Clément. Claude adds a line when a trigger happens. Clément reviews once a week; nothing here is changed or built without his approval. Lines are never deleted: they move from **Open** to **Done**.

**Last review:** 2026-12-03 (ranking below). Approved that day: B11, doc fixes, the e2e runner, a read-only code review, then fixes for D1, S1, P7, P8 (see Done) and logging the other findings (see Open).

## Next steps, ranked (review of 2026-12-03)

| # | What | Who decides | Cost for the user |
|---|---|---|---|
| 1 | Medium findings D2, D3, D5 (silent wrong writes in the runner), then S2-S4, D6-D10 | Code plus tests | None |
| 2 | P1 (range "2-3" read as 23), P2 (CSV separator guess), P6 (CSV formula guard), P3, P4, P5 | Code plus tests | None |
| 3 | Real test of bulk jobs in the Mitti test organisation (token via the bridge, validate-only first). Unverified: validate-then-execute, user IDs in results, seat usage, page limits | Needs you and a free test-org window | Your time |
| 4 | B4: require a clean dry run before the in-page Write (now less urgent: Write is blocked on an incomplete read) | Your call | One click (Check) |
| 5 | Untested functions (see Open) | Code plus tests | None |

Suggested order: 1, 2, 5; 3 when a test-org window is free; 4 is your call.

## Open

Ordered by area. "Needs OK" means it changes what you see or click, so it waits for you.

### Plan building and file reading

| Date | Trigger | What the user had to do | Proposed fix | Needs OK |
|---|---|---|---|---|
| 2026-12-02 | Code review (B10, P1) | A range such as "2-3" in a call is read as 23 sites, so the ledger raises a false conflict | Read "a-b" as a range in `lgNum`, then test it | No |
| 2026-12-02 | Code review (B12-B17, P2, P5, P6) | CSV edge cases (title row before the header, BOM, `;` separator), empty level array, paths deeper than 5 levels, formula characters in exported CSV, 8000-structure read cap without a message | One test per case in `readFile`, `levelKinds`, `csv()` and the account read; log a message at the cap | No |
| 2026-12-03 | Real customer files | 86 departments, 79 appear under one site only, header says "Site (Level 1)": nothing is offered | Offer department as sub-site when 80%+ of values sit under one site (a choice, never default). Test. *Marked "not built, by decision" in `docs/inference-rules.md`* | Yes |
| 2026-12-03 | Real customer files | 2 in 3 emails are personal (gmail, hotmail...) and nothing tells the COM | One scan line with the count, no change to the plan. Test. *Marked "not built, by decision" in `docs/inference-rules.md`* | No |
| 2026-12-03 | Real customer file (remap export) | Region and Country are filled on different rows, and two site columns hold the old and the new name of the same site, so both are stacked as levels | Detect columns never filled on the same row, and columns that share most of their values, and ask whether they are alternatives | Yes |
| 2026-12-03 | Guide check | A role mailbox used by one person only (info@, admin@, hse@, team@) is treated as a person | One file-check line listing such addresses, nothing changed. Test | No |

### Runner, bulk jobs and the page database

| Date | Trigger | What the user had to do | Proposed fix | Needs OK |
|---|---|---|---|---|
| 2026-12-02 | Scale test, 15000 users | The plan is 6 MB (about 70 documents of 90000 characters). The total size cap of the page database is not documented | Find the cap with a real run; if it is hit, the page already says "use the terminal route" | No |
| 2026-12-02 | Code review (B4, not built) | The in-page Write button needs no fresh dry run first (the bridge route does) | Require a clean dry run for the current plan before Write is enabled. Costs one click (Check) on the in-page route only | Yes |
| 2026-12-02 | Code review (untested) | No test covers `parseExports`, `verifyExports`, `importAccountFiles`, `uploadPlan` key collisions ("A B" vs "A > B"), `planSiteRestructure` with duplicate target paths | Add offline tests, then fix what they show | No |

### Code review of 2026-12-03 (a read-only agent; findings not all re-checked by hand)

| Id | File | Finding | Proposed fix | Severity |
|---|---|---|---|---|
| D2 | `runner.mjs` (sync upsert) | A response shorter than the batch makes the missing users `ok`, so they are saved as done and skipped on resume | A missing item gives `ok:false`, as the jobs path does | Medium |
| D3 | `runner.mjs` (job resume) | After a timeout, a rerun re-reads the account, the batch fingerprint changes, a second job is submitted and the first job's id is lost | Resume any unfinished job id whatever the fingerprint; never overwrite it | Medium |
| D5 | `runner.mjs`, page `userBody` | An existing user is matched by username or email, but the upsert sends the plan's username. If they differ: a duplicate or a failed upsert | Send the account's username | Medium |
| S2 | `bridge.mjs` | (Fixed with S1, see Done) | | |
| S3 | `bridge.mjs` | An approval never expires, and the account is re-read at write time, so the write can differ from the dry run the human saw | Compare dry-run counts with the write-time diff, or add a maximum age | Low |
| S4 | `runner.mjs` role assignment | The plan's `roleId` goes into a URL without a check (`../`). Host stays api.mitti.com | Check it against a UUID pattern | Low (plausible) |
| D4 | `runner.mjs` jobs | Crash after job-init but before the state save: the rerun re-sends the chunk with the same `job_id`. Timed-out jobs are never cancelled | Save the state before sending, or cancel on timeout | Low (plausible) |
| D6 | `runner.mjs` | Duplicate site ids in one user's `sites.add` | `new Set` | Low |
| D7 | `runner.mjs` | `status` is read but unused: a plan user matching an INACTIVE account user gets additions silently | Flag it in the dry run | Low |
| D8 | `runner.mjs` | State is saved only after a whole site or group loop | Save after each created site or group | Low (plausible) |
| D9 | `runner.mjs` | A thrown error (network) writes no report, so `apply-doc` has nothing to read | Write a partial report in a `finally` | Low |
| D10 | page `mittiUpload` | The in-page upload keeps no state and does not re-read the account: sites created since the read get duplicated | Re-read before Write, or point to the terminal route | Low |
| P2 | page `readFile` | The CSV separator is guessed from the first physical line: a title row without a separator, or a quoted first cell, picks the wrong one. A title row with a date in a second cell may be taken as the header | Count separators outside quotes on the first 10 non-empty lines | Medium |
| P3 | page `readFile` | `XLSX.read` of a CSV without `raw:true` may turn "007" into 7 and "1E5" into 100000 | Read CSV cells as text. Check with SheetJS | Low (plausible) |
| P5 | page `levelKinds` | An empty level array throws; no caller can produce one today | Guard against it | Low |
| P6 | page `csv()`, `runner.mjs` `csvc` | No formula guard: a cell starting with `= + - @` is exported as is | Prefix with `'` and quote `\r` | Medium |
| P4 | page `seatFromText` | "Full-time" still matches `full` in a column mapped as seat | Reject `full-?time` and `part-?time` | Low |

## Done

| Date | Trigger | Problem | Result |
|---|---|---|---|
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
| 2026-12-03 | Your correction (3 screenshots) | New sites were created at the top level although the account has one org-wide parent | DONE 2026-12-03: new top-level sites go under the parent that holds 80%+ of the account's sites (toggle in the file check); a new site that looks like an existing parent with sites below it is flagged, nothing changed |
| 2026-12-03 | Your correction | "N groups look site-based" was red, blocked the tab, and flagged plain teams (Sales, Inspection, Hex Graphics) | DONE 2026-12-03: a choice, never a blocker; company words ignored; per-group "Make it a site" and two bulk buttons |
| 2026-12-03 | Your correction | The Check again / Check the token buttons stayed active while Claude was working | DONE 2026-12-03: greyed out while Claude works (Check again stays usable while a request is only queued) |
| 2026-12-03 | Your correction | Tab chips had no counts; Groups tab listed everything; Why this structure showed a raw ID quote | DONE 2026-12-03: existing / new / modified on each chip, Groups tab shows only new by default with filter and sort, plain-language explanation without IDs |
| 2026-12-03 | Your correction | Colours and labels not checked against the brand | DONE 2026-12-03: teal "needs input" colour now Horizon, tree lines Prism tint, timer Daybreak/Spark with Baseline text; no off-palette hex left; buttons already sentence case |
| 2026-12-03 | Gates review against the AI guide | Four tab ticks, a blocking clean tick, optional 72-85% matches blocking, cosmetic names blocking, automatic description calls, a generic-description nag | DONE 2026-12-03: a step or tab with no alert and no warning is accepted by itself; possible matches are optional; cosmetic names are a warning; descriptions are written on a button; the nag is removed; the sensitive chip says hidden or shown on the profile |
| 2026-12-03 | Review of 2026-12-03 | Docs and test runner problems: split README table, duplicated "Not verified" text, duplicate runbook numbering and bullets, `test:e2e` stopped at the first failure and needed a manual list | DONE 2026-12-03: docs fixed; `npm run test:e2e` runs every `test/*.e2e.cjs` by itself, continues after a failure, takes a name filter |
