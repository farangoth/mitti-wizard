# Improvements log

Private to Clément. Claude adds a line when a trigger happens. Clément reviews once a week; nothing here is changed or built without his approval.

Last review: (none yet)

## Open

<!-- One line each: date | trigger | what the user had to do | proposed fix (instruction or code + test) -->
2026-12-02 | Code review (B10) | A range such as "2-3" in a call is read as 23 sites, so the ledger raises a false conflict | read "a-b" as a range in `lgNum`, then test it
2026-12-02 | Code review (B11) | "Unpaid" and "Not full" map to the Full (paid) seat | match whole words only in `seatFromText`
2026-12-02 | Code review (B12-B17) | CSV edge cases (title row before the header, BOM, `;` separator), empty level array, paths deeper than 5 levels, formula characters in exported CSV, 8000-structure read cap without a message | one test per case in `readFile`, `levelKinds`, `csv()` and the account read; log a message at the cap
2026-12-02 | Code review (B4, not built) | The in-page Write button needs no fresh dry run first (the bridge route does) | require a clean dry run for the current plan before Write is enabled. Costs one click (Check) on the in-page route only: needs your OK
2026-12-02 | Code review (untested) | No test covers `parseExports`, `verifyExports`, `importAccountFiles`, `uploadPlan` key collisions ("A B" vs "A > B"), `planSiteRestructure` with duplicate target paths | add offline tests, then fix what they show

## Done

<!-- Moved here after review, with the commit. Never deleted. -->
