# Improvements log

Private to Clément. Claude adds a line when a trigger happens. Clément reviews once a week; nothing here is changed or built without his approval.

Last review: 2026-12-03 (ranking below; nothing approved yet)

## Next steps, ranked (review of 2026-12-03)

1. Real test of bulk jobs in the Mitti test organisation (token via the bridge, validate-only first). Unverified: validate-then-execute, user IDs in results, seat usage, page limits. Needs the user.
2. Runner risks with bulk jobs: duplicate users after a crash between init and saving state; timed-out jobs never cancelled; dry run and real run choose sync/jobs separately. Code plus tests.
3. B4 decision: require a clean dry run before the in-page Write (costs one click). Needs the user's OK.
4. B11 seat words ("Unpaid", "Not full" map to Full): whole words only. Recommended first.
5. B10, B12-B17 (see lines below), one test per case.
6. Untested functions (see line below).

Suggested order: 4, 2, 5, 6; 1 when a test-org window is free; 3 is the user's call.

## Open

<!-- One line each: date | trigger | what the user had to do | proposed fix (instruction or code + test) -->
2026-12-02 | Scale test, 15000 users | The plan is 6 MB (about 70 documents of 90000 characters). The total size cap of the page database is not documented | find the cap with a real run; if it is hit, the page already says "use the terminal route"
2026-12-02 | Code review (B10) | A range such as "2-3" in a call is read as 23 sites, so the ledger raises a false conflict | read "a-b" as a range in `lgNum`, then test it
2026-12-02 | Code review (B11) | "Unpaid" and "Not full" map to the Full (paid) seat | match whole words only in `seatFromText`
2026-12-02 | Code review (B12-B17) | CSV edge cases (title row before the header, BOM, `;` separator), empty level array, paths deeper than 5 levels, formula characters in exported CSV, 8000-structure read cap without a message | one test per case in `readFile`, `levelKinds`, `csv()` and the account read; log a message at the cap
2026-12-02 | Code review (B4, not built) | The in-page Write button needs no fresh dry run first (the bridge route does) | require a clean dry run for the current plan before Write is enabled. Costs one click (Check) on the in-page route only: needs your OK
2026-12-02 | Code review (untested) | No test covers `parseExports`, `verifyExports`, `importAccountFiles`, `uploadPlan` key collisions ("A B" vs "A > B"), `planSiteRestructure` with duplicate target paths | add offline tests, then fix what they show
2026-12-03 | Real customer files | 86 departments, 79 appear under one site only, header says "Site (Level 1)": nothing is offered | offer department as sub-site when 80%+ of values sit under one site (a choice, never default). Test
2026-12-03 | Real customer files | 2 in 3 emails are personal (gmail, hotmail...) and nothing tells the COM | one scan line with the count, no change to the plan. Test

2026-12-03 | Real customer file (remap export) | Region and Country are filled on different rows, and two site columns hold the old and the new name of the same site, so both are stacked as levels | detect columns never filled on the same row, and columns that share most of their values, and ask whether they are alternatives. Needs your OK

2026-12-03 | Guide check | A role mailbox used by one person only (info@, admin@, hse@, team@) is treated as a person | one file-check line listing such addresses, nothing changed. Test

## Done

<!-- Moved here after review, with the commit. Never deleted. -->
2026-12-02 | Walk-through, fictional French retail file | "Responsable de magasin" (a job title) is flagged red as a site-based group because every site is named "Magasin ...". The generic-word list is English only | add FR/ES/PT/DE generic place words (magasin, tienda, almacen, entrepot, usine, agence, sucursal, loja, lager, werk, nord, norte, ...) to `GENERIC_SITE_TOKENS`, with a test. Needs your OK | DONE 2026-12-03 (FR/EN/ES/PT/DE place words, gender pairs, kept numbers pass the Sites check; tests in matcher.test.mjs and page-fixes.e2e.cjs)
2026-12-02 | Walk-through | "Vendeur" and "Vendeuse", "Directeur" and "Directrice" stay two groups (masculine and feminine forms are not matched) | add the common FR/ES/PT gender pairs to `NM_LEX` as proposals (never automatic), with a test | DONE 2026-12-03 (FR/EN/ES/PT/DE place words, gender pairs, kept numbers pass the Sites check; tests in matcher.test.mjs and page-fixes.e2e.cjs)
2026-12-02 | Walk-through | "Store 1042 Marseille" keeps its number (B3) but the Sites tab check then asks you to fix "ID-like text", so you must rename by hand | decide: let a store number of 4+ digits pass the tab check when it follows a site word, or keep asking | DONE 2026-12-03 (FR/EN/ES/PT/DE place words, gender pairs, kept numbers pass the Sites check; tests in matcher.test.mjs and page-fixes.e2e.cjs)
2026-12-03 | Real customer files (3) + review guide | "TOUS SITES" as a cell value becomes a site called "Tous Sites" (value list has "tous les sites" but not "tous sites") | add the plural/short forms to `ALLSITE_VAL`, test | DONE 2026-12-03 (test: page-inference.e2e.cjs; rules in docs/inference-rules.md)
2026-12-03 | Real customer files | A Mitti export (Groups cell `Name||role_id`) loses all its groups: the `||role_` suffix is not parsed and the 30-group cap counts all team columns together | strip the suffix, apply the cap per column, test | DONE 2026-12-03 (test: page-inference.e2e.cjs; rules in docs/inference-rules.md)
2026-12-03 | Real customer files | Region/Country order comes from header words (Country above Region) and the same site gets 6 different parents across rows | infer level order from the data (parent has fewer values, each child under one parent), fill the parent from other rows with the same site, flag a site with several parents. Test | PARTLY DONE 2026-12-03: order from data when two columns share rows, and a warning when a name sits at two levels. The remap file fills Region and Country on different rows, so the order cannot be inferred there
2026-12-03 | Real customer files | Mailbox shared by several people: the first person keeps it | nobody keeps a mailbox shared by 2+ people; all use the employee ID. Test | DONE 2026-12-03, as you decided: nobody keeps it, ID is the login, mailbox kept in the user field "Shared mailbox"
2026-12-03 | Real customer files | Empty columns are mapped as sites; a column whose only value is ALL is ignored; "User ID" (user_...) is read as employee ID | ignore columns with no value; value-based all-sites column; recognise Mitti export IDs. Test | DONE 2026-12-03 (test: page-inference.e2e.cjs; rules in docs/inference-rules.md)
2026-12-03 | Guide check | Columns that look sensitive (date of birth, national ID, salary, passport, health, background check) are offered as user fields like any other | skip them by default in `fieldCandidates` (the COM can switch one on). 0 clicks. Test | DONE 2026-12-03: sensitive columns become user fields hidden on the profile (`show_on_profile:false`, unverified on the real API); the COM can show one with the "On the profile" select
2026-12-03 | Guide check | A Status column (inactive, left, suspended) is ignored, so inactive people in a file are planned as active users | flag them in the file check and leave them out unless the COM keeps them. Needs your OK | DONE 2026-12-03: inactive people are left out, one file-check line, a toggle brings them back
2026-12-03 | Your correction (3 screenshots) | New sites were created at the top level although the account has one org-wide parent | DONE 2026-12-03: new top-level sites go under the parent that holds 80%+ of the account's sites (toggle in the file check); a new site that looks like an existing parent with sites below it is flagged, nothing changed
2026-12-03 | Your correction | "N groups look site-based" was red, blocked the tab, and flagged plain teams (Sales, Inspection, Hex Graphics) | DONE 2026-12-03: a choice, never a blocker; company words ignored; per-group "Make it a site" and two bulk buttons
2026-12-03 | Your correction | The Check again / Check the token buttons stayed active while Claude was working | DONE 2026-12-03: greyed out while Claude works (Check again stays usable while a request is only queued)
2026-12-03 | Your correction | Tab chips had no counts; Groups tab listed everything; Why this structure showed a raw ID quote | DONE 2026-12-03: existing / new / modified on each chip, Groups tab shows only new by default with filter and sort, plain-language explanation without IDs
2026-12-03 | Your correction | Colours and labels not checked against the brand | DONE 2026-12-03: teal "needs input" colour now Horizon, tree lines Prism tint, timer Daybreak/Spark with Baseline text; no off-palette hex left; buttons already sentence case
2026-12-03 | Gates review against the AI guide | Four tab ticks, a blocking clean tick, optional 72-85% matches blocking, cosmetic names blocking, automatic description calls, a generic-description nag | DONE 2026-12-03: a step or tab with no alert and no warning is accepted by itself; possible matches are optional; cosmetic names are a warning; descriptions are written on a button; the nag is removed; the sensitive chip says hidden or shown on the profile
