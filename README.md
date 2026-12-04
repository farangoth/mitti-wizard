# Mitti onboarding wizard and plan runner

Turns a customer's user file (Excel or CSV) into a clean structure of **sites, groups, roles and users** for a Mitti account, then applies it through the Mitti API, with a human confirmation before anything is written.

| Part | What it is |
|---|---|
| `docs/mitti-onboarding-wizard.html` | The wizard: a single-page app published as a Claude artifact. Reads the file, cleans it, proposes the structure, explains the plan. It never calls Mitti itself. |
| `runner.mjs` | Applies a `mitti-plan.json` to an account. One file, Node 18+, no dependencies. Read-only unless `--confirm`. |
| `bridge.mjs` | Glue between the wizard page and the runner (documents saved in the page database, approval check, token injection). |
| `build-test.mjs`, `feedback-report.mjs` | The TEST page (same file, Feedback mode on, published as a separate private artifact) and the script that counts the verdicts it saves. |
| `docs/runbook.md` | The procedure Claude follows when the page asks it to read the account, check a plan or apply it. |
| `docs/archive/handoff-2026-11-30.md` | Original design brief for the runner (archived; this README and the runbook are current). |
| `test/` | Offline tests (mock Mitti server) and browser tests (Playwright). |
| `samples/` | A small sample plan. |

## Quick start

```bash
npm test                 # offline: runner, wizard engine, bridge, headers, matcher, cleaning rules (mock server, no network)
npm run test:e2e         # browser suites (Playwright, one runner: all suites, or a name filter)
npm run test:e2e -- inference   # only suites whose file name contains "inference"

# terminal route: read-only dry run, then the real run
MITTI_TOKEN=... node runner.mjs --plan mitti-plan.json
MITTI_TOKEN=... node runner.mjs --plan mitti-plan.json --confirm [--ack-seats N]
```

`MITTI_TOKEN` comes only from the environment. It is scrubbed from every output, report and state file.

## How the wizard works

1. **Context**: pick the active Salesforce onboarding request (list after 3 characters); Gong, Confluence and Glean are searched for context.
2. **Account**: read the existing account (organisation name, sites, groups, users, permission sets) through the token bridge.
3. **File**: upload. Headers are read in English, French, Spanish, German and Portuguese (plurals, combined names). Sheets with identical headers share one column map.
4. **Clean**: a file check lists what the file contains with a one-line resolution each (all-sites markers, more than 30 groups with a repeated pattern, one top site named after the organisation, shared sheet maps). Similar names are decided here; each decision collapses and shows what was chosen.
5. **Structure**: sites in five level bands named as in the account, groups, roles, people. A details pane shows source, similar sites and actions; migrations start with a matching card.
6. **Review**: executive summary (from/to for a migration, what each level is for on a new account), checks, seats.
7. **Upload**: dry run, then the page's **Apply** button is the confirmation.

Claude's side chat proposes changes in a pane with Apply and Reject buttons; nothing changes before Apply.

## Test artifact and Feedback mode

A second, private artifact (`https://claude.ai/artifact/VgM9GF8esuEmeaNY6aoLee`) holds the same page with `FEEDBACK_MODE` on. Changes go there first; the live artifact is republished with the mode off only after you approve.

- `node build-test.mjs <out.html>` makes the test page from `docs/mitti-onboarding-wizard.html` (flag on, title "Onboarding Wizard TEST"). The live file is never edited for this.
- The test page shows a red disclaimer bar at the top. Hand-off is locked to the organisation name typed in that bar: a token for any other organisation fails, and the "this is the right account" override does not apply.
- Every finding of the file check gets a ✓ / ✗ and an optional note. Pressing an override button of the file check is recorded as "changed" with no extra click; leaving a step records the untouched findings as "kept". Documents go to the page database, collection `feedback`, one per label and rule (`feedback/<label>__<rule>`), plus `feedback/meta`. No customer text is stored unless "include values" is ticked.
- Claude reads them: `ArtifactData` list/get with `out_dir` into a scratch folder, then `node feedback-report.mjs --dir <folder> --out docs/inference-feedback.md`. Rule changes are proposed from that table and built only after approval, with a test.
- Not recorded yet: the individual "merge" tick boxes of the possible matches, and edits on the Structure tabs.

## Token bridge (default route)

The page saves the token and plan in the artifact's private database and sends a comment to Claude, who runs `runner.mjs` in the session through `bridge.mjs` (see `docs/runbook.md`). Claude first writes a dry-run result; the Apply button is enabled only while that result matches the current plan; `bridge.mjs check-approval` re-checks the approval before any write. The token is forgotten once the account is loaded.

In the wizard, the COM types the default password for people without email in the Hand-off step. It is saved in `handoff/secret-emailless` (30 minutes, never in the plan or report) and `bridge.mjs with-token --emailless` passes it to the runner as `MITTI_EMAILLESS_PASSWORD`. The page requires only the verified rule: 3 of 4 character classes.

Commands: `snapshot-docs`, `assemble-plan`, `result-doc`, `apply-doc`, `check-approval`, `with-token`.

## Decision ledger (Context step)

Gather context reads up to four Gong calls in full (Glean `read_document`), then Claude extracts rows: area, what was said, a short quote, its source, and a `kind` code can check (`siteCount`, `groupCount`, `userCount`, `emailless`, `groupsFrom`, `migration`, or `none`). Code (`ledgerChecks`) compares each row with the built plan and lists disagreements ("the call says 3 sites, the file gives 12"). Rows are used unless you remove them (open questions are not used) and go to Claude and into `plan.ledger`. A disagreement is a warning in Review, never a block. Migration defaults to add only; a choice appears only when the calls point to renaming, moving or moving people, and the optional runner stages stay off unless turned on in the Hand-off step.

## Restructure helper (migration)

`planSiteRestructure(existing, target)` compares the account with the new structure. A site keeps its level; every site above the bottom can be renamed or moved under another site on the level above. It returns what to keep, rename, move, create (padding sites with the same name as their parent are flagged) and what to retire. Sites that cannot reach their new level are retired and a new site is created. Old sites are never deleted: they are listed to empty and archive by hand. The Sites tab shows it in migration mode; accepting it adds the renames and moves to the plan's `changes`, which the optional `restructure` stage applies after its own dry run.

## Runner

- Add-only and idempotent by default: sites are matched by name path, groups by name, users by username. Nothing is removed or renamed.
- `--stages sites,groups,users,roles` (default). Optional stages, off unless named:
  - `restructure`: rename or move existing sites (plan field `changes`). Refused for a site with custom field values; a moved site is matched, not created twice.
  - `removeold`: people the file puts on other sites lose their old **direct** site memberships. A parent or child of a planned site, inherited access and people not in the plan are never touched. The dry run lists who loses what.
  - `fields`: user custom fields for the file columns that have no home. The dry run lists the fields it would create (text, number, list of choices) and what goes on the manual list (site and group fields, dates). With `--confirm` it creates the missing user fields and sets each person's value. Added only when the plan has such fields. Written from the developer docs and the mock; not yet run against the real API.
- `--whoami file.json` reads only the organisation the token reaches (used by the Hand-off token check).
- `--bulk-threshold N` (default 300), `--job-poll-ms`, `--job-timeout-min`: see "Long lists".
- Host safety: the token is only sent to `https://api.mitti.com`. A plan whose `apiBase` is anything else is refused (exit 2, nothing sent). `--host` must be `https://`, except `http://127.0.0.1` or `http://localhost` (the test mock).
- `--ack-seats N` is required when validation flags paid seats; N must be at least the number shown.
- `--state state.json` makes a run resumable (refused for another plan or host).
- Roles are assigned only when the plan carries a `roleId`; otherwise `role-assignments-manual.csv` is written.

## Long lists

The synchronous upsert takes 10 users per call and 5 calls per minute: 50 users a minute, so 15,000 users is about 5 hours, and the dry run costs the same again. Above `--bulk-threshold` users (default 300) the runner uses the asynchronous job flow instead; `--bulk-threshold 0` always uses jobs, a very large value never.

- Dry run: one validate-only job for the new users. Real run: a second, separate job. The real run does not execute the validated job, because that is not verified (see below).
- Each job: `POST /users/v1/users/upsert/jobs` with 2000 users per call (same `job_id` for the next calls), `POST .../jobs/{id}` to start with `validate_only` and `email_settings.send_email` always sent (the API sends welcome emails when `email_settings` is left out), then polling `GET .../jobs/{id}` every 5 to 10 seconds and paging the results with `page_token`.
- Results go through the same handling as the synchronous ones (errors, seat flags, `--ack-seats`, the already-assigned-to-ancestor skip, state). They are matched to people by username, not by position. A person with no result is an error.
- Progress is logged (`job abc: EXECUTING 3200/15000`). After `--job-timeout-min` (default 240) the runner stops with an error but the job keeps running at Mitti; its id stays in the state file and running the same command again resumes polling instead of submitting again. `ERRORED` and `CANCELLED` jobs mark nobody as done.
- The dry run prints `time to write` (sync: users divided by 50 per minute; jobs: the number of 2000-user uploads, the work runs at Mitti) and keeps it in `report.summary.estimate`.
- The mode is chosen separately for the dry run (new users) and the write (new users plus existing users with additions).

Other 15,000-user limits: role assignments go 100 pairs per call (about 150 calls, paced under 800 per minute); the fields stage makes one call per user (15,000 calls, paced at 700 per minute, about 21 minutes; setting field values inside the upsert could remove this, not verified); reading the account stops with an error instead of working from a partial list above 100,000 users or 20,000 sites or groups; the state file holds one entry per person (about 1.5 MB at 15,000) and is written compact once large.

## Matching rules

One name matcher serves sites, groups and roles. A typo, accent, plural, translation (EN FR ES PT DE) or abbreviation of the same word matches; a different whole word never does ("Sales Ops" = "Sales Operations", not "Sales Managers"; "Depot 1" is not "Depot 2"). Typos are merged for you; translations and abbreviations are proposed. Roles matching an existing permission set are merged.

## Cleaning rules (code, no Claude)

`auto` = fixed by itself and listed. `proposed` = shown with a button, never applied alone. `review` = a flag, nothing changes.

| Rule | Level |
|---|---|
| Emails: a rare typo of the company domain (`acme.cmo`, fewer than 2% of addresses) is corrected; a bigger near-copy or a free-provider typo (`gmial.com`) is shown | auto / review |
| Invalid email with an employee ID becomes a username login and is said; without an ID the row is left out. More than 10 left-out rows become one message with the percentage | review |
| One email, two different employee IDs: the first keeps the email, the next one gets a username login from the ID | auto, listed |
| Same employee ID, names less than 60% alike; same site, names 90% alike: flagged, never merged | review |
| A generic ending (`Office`, `Store`, `Depot`...) on a site name: "Leeds Office" is proposed as "Leeds". "Leeds Depot" and "Leeds Office" stay apart | proposed |
| Initials (`HSE` = Health Safety Environment, `HR` = Human Resources) and job-title translations (EN FR ES PT DE) | proposed |
| A seat name (Basic, Full, Lite, Guest...) in a job-title or group column is never a group; it is a hint on the person | auto |
| A site without its upper levels takes them from the other rows when every other row with that site agrees | auto, listed |
| A row with no site while others have one goes to `Site to confirm`; Review blocks the upload until it is gone | review |
| No site column at all: one site named after the customer (low confidence). Optional: one site per team under it | review / proposed |
| `PL - Ruda`: the code is removed; the sites of each code can be put under one country site | proposed |
| Groups come from team columns, job titles, both (default) or none. The file check asks when both exist | proposed |
| A new branch that ends above level 5 gets a site with the same name below it (one click, Undo). People stay where they are | proposed |
| One type of site per level (country, continent, team, place) is checked by code. Claude is only asked on request (a region next to a city) | review |
| A group that is a place (country, continent, or the name of a site) becomes a site; `Leeds - Cooks` becomes the team `Cooks`. A person already on or below the site is not given it | proposed |
| Job title hint on the People page (lead, guest, possible admin). Never applied, no seat changed. Full is the paid seat | hint |
| A new site whose people are at an account site is matched by people (60% or more, 2 or more people). Only when the account was imported with each person's sites; the API read gives counts only | proposed |

Claude does: the customer context summary, one-line descriptions, the side chat, and the optional "Infer structure with Claude" step. After that step the file check lists Claude's site tree, groups and roles, each with a button to ignore them: the file alone then builds the plan. "Use rules only" builds the whole structure without it. Claude cannot overwrite a column the code already read, and its `valueMaps` are no longer used.

## Levels

Mitti's ladder is country, state, region, area, location (level 1 to 5); an account can rename them. Work is recorded at level 5 only, levels cannot be skipped, and a site's level cannot change once it exists. New top-level sites get the level that puts their deepest site on level 5; the plan carries each site's `metaLabel`.

## Verified against the real API (Mitti test organisation)

| Item | Result |
|---|---|
| Structures search | Body `{ structure_type: { system_structure_type: "SYSTEM_STRUCTURE_TYPE_SITE" }, params: { query, page: { page_size <= 100 } } }`. Plain string or page size 200 returns 400. Results carry `structure_uuid`, `parent`, `ancestors`, `is_dynamic`. |
| Create site / group | `structure_type_id` must be the type **UUID**; read it from an existing structure's `/metadata` (or `--site-type-id`, `--group-type-id`). |
| Site hierarchy | A root defaults to the lowest level and cannot have children: create roots with children using `meta_label`. Children get their level automatically. |
| Required custom fields | Block creation unless they have a default. The runner checks `fields/list` first. |
| **User references** | **`groups: { add: [{ id }] }` and `sites: { add: [{ id }] }`.** The documented `add_references` is silently ignored. |
| Upsert response | `operation` is an object (`{ action, status }`). |
| Seats | Billing shows as a per-user INFO `REASON_SEAT_LIMIT_REACHED`. The runner counts these and requires `--ack-seats`. |
| Email-less users | Need a password with 3 of 4 character classes (`MITTI_EMAILLESS_PASSWORD`). Validation accepted; the write was not run. |
| Organisation name | `GET /share/connections` returns the organisation (`type: organisation`). |
| Rename a site | `PUT /structures/v1/structures/{id}` with `name`, `description`, `fields` (full replacement). |
| Move a site | `POST /structures/v1/structures/{id}/move` with `new_parent_id`. Descendants move with it. |
| Direct members | `POST /structures/v1/structures/{id}/members/list` (`structure_membership.user_id`); remove with `.../members/remove` (`user_ids`, max 100). |
| Rule-based groups | Read-only: a structure reports `is_dynamic` and `membership_rule`; create has no rule fields. Rules are set in the web app. |
| Scoped roles | `POST /permissions/v1/roles` returns 403 where scoped roles are not enabled. |

## Read in the developer docs (2026-12-02), not yet run against the API

- User fields: `POST /users/v1/fields` (`data_type`, `name`, `description`, `settings`, `select_options`), values with `POST /users/v1/users/{id}/attributes` (`field_id`, `attribute_values`). Used for the file columns that have no home.
- Site and group fields: only `POST /structures/v1/fields/list` is documented, so those fields go on the hand-off list.
- Level names: `GET /directory/v1/organization/labels` reads them; no write endpoint is documented, so renames go on the hand-off list.
- Roles: `POST /permissions/v1/roles` (`name` 1-36, `description` 1-200, `permissions`, `structure_type_ids`); it returned 403 in the test organisation where scoped roles are off.
- Deleting sites: only the legacy `DELETE /directory/v1/folders`, which cascades and cannot be undone. The runner never calls it; old branches are emptied and listed for you to archive or delete in Mitti.
- Bulk user jobs: used for long lists, see "Long lists" (what is unverified is under "Not verified").
- Role permissions (developer docs, Roles, read 2026-12-03): a role grants only these 8 permissions: `PERMISSION_TYPE_CREATE_USERS`, `MANAGE_USER_MEMBERSHIP`, `EDIT_USERS`, `VIEW_USERS`, `CHANGE_USER_STATUS`, `VIEW_DOCUMENTS`, `LINK_DOCUMENTS`, `MANAGE_DOCUMENTS`. A role is scoped to structure types, applies on the structure and everything below it, and has no list endpoint, so roles made in the web app cannot be read back. Features such as training or template creation are not role permissions: they are permission sets, which the API lists (`POST /permissions/v1/permission_sets`) and assigns but does not create.
- Training permissions (Mitti help centre, "What are roles in Mitti?" and "From EdApp role-based access to Mitti seat types and permission sets", read 2026-12-04): the web app has the entries "Training: Access", "Training: Manage teams", "Training: Create courses (restricted)", "Training: Manage content (all)" and "Training: Administration". They are global role (permission set) entries that depend on the seat: a learner is a lite seat with "Training: Access" only. They are not among the 8 permissions the scoped-role API accepts, and their API names are not documented (see "Not verified").

## Role profiles

The wizard proposes up to six profiles, only when the calls, use cases, notes, job titles or the file's own seats justify them. Core features are Issue, Action, Asset, Inspection, Template and Schedule.

| Profile | What it gives | Seat | Boxes to tick on the web-app form (Create global role) | Applied |
|---|---|---|---|---|
| Admin | Full access | Full | All: the default Administrator set exists in every account | Proposed, never assigned for you |
| Function leads | Core features, management, plus analytics by site | Full | Templates > Create; Actions > Settings; Issues > Settings, Access; Assets > Manage, Maintenance, Access; Schedules > Manage; Heads Up > Create; Analytics > Create dashboards (site-based), View; Training > Manage teams | Role (manual assignment) |
| Standard | Core features access plus individual analytics | Full | Issues > Access; Assets > Access; Schedules > Create; Heads Up > Create; Analytics > Create dashboards (individual-based), View; Training > Access | With the seat |
| Course design | Training management plus custom analytics | Full | Training > Create courses (restricted), Manage content (all), Manage teams; Analytics > Create dashboards (individual-based), View | Role (manual assignment) |
| Trainee (customer's word, e.g. Apprentices) | Training access only | Lite | Training > Access | With the seat |
| Guest | Issue reporting | Basic (Collaborator in the API) | Issues > Access; Assets > Access | With the seat |

Roles are made by hand on the web-app form "Create global role": a title, a description of up to 1000 characters, a seat type (Full, Lite or Basic) and boxes by section. The wizard lists the boxes as `Section > Name`, shows the seat they need, and its Copy spec reads like the form. A box is kept only if the seat offers it, and Platform management and Data Management are never ticked outside the administrator role. The boxes above are a reading of the form to check against what the customer needs, not something the API confirms.

Names follow the language of the file and the customer's own job-title words. The role description carries the profile text so the web-app admin can build it; profiles that come with the seat set `bySeat` and never go on the manual list. Which profiles map to which permission sets is not verified against a live account.

## Not verified

- Role boxes: the catalogue comes from three captures of the form (Full, Lite and Basic seat). On the Lite capture a bar hides the rows between Lone Worker > Manage and Contractors, so the other Lone Worker boxes on a Lite seat are unknown. Actions has only a Settings box on the form, so how a Basic seat person is assigned actions is not shown. The Documents section was seen with one box (Administrator).

- API names of the Training permissions (the web-app labels are in the role permissions list above). The Periscope permission model could not be read (permission denied for this connector, 2026-12-04). Until they are known, the wizard cannot give a learner "Training: Access" through a scoped role; the learner role should come from the lite seat's permission set.

- `CREATE_SITES` and `EDIT_SITES`: an earlier hand-off listed them as role permissions; the current developer docs do not. The wizard no longer sends them. Check against the API if a site-manager role is wanted.

- User fields hidden on the profile: the runner sends `settings.show_on_profile: false` for a sensitive column (date of birth, ID, salary, ...). The mock accepts it; the real API has not been checked. Run one field in the test organisation and read it back before relying on it.
- Bulk jobs (`/users/v1/users/upsert/jobs`), everything except the shapes in the docs: executing a validated job (validate then execute on the same job) is not used; whether the job results carry the user ids (assumed from the shared response type with the synchronous upsert, needed for role assignment and fields); the largest `limit` accepted when paging results (500 is used, with a fallback to the default); how the job reports per-user seat purchases; how long a 15,000-user job takes at Mitti. Mock only.
- Role assignment (`/structures/v1/roles/{id}/members`), the email-less user write, and a live rejection of a move that breaks a level rule: tested on the mock only.
- Verified 2026-12-04 against the live connectors (one read each): Salesforce `soqlQuery` takes `{q}` and returns `{records:[...]}`; the onboarding request query on `CSM_Requests__c` runs with the fields the page reads (Name, Team__r.Name, Account_Name__c, Owner.Name, Owner_Name__c, Status__c). Glean `search` accepts `query`, `num_results`, `sort_by_recency`, `_user_goal` and `app` (gmail, gong, confluence are valid values) and returns markdown text, which the page keeps as text. Glean `read_document` takes `urls` and `_user_goal`. Not run: the Gmail and Gong searches with real customer terms, and `read_document` on a Gong call.
- Salesforce `OpportunityContactRole` read (Role, IsPrimary, Contact.Name) used for the admin hint in the context step: standard object, best effort, not run against a live org.
