# Handoff: Mitti onboarding wizard, scripted upload from a cloud Claude Code session

Written 2026-11-30. Owner of the work: the person who ran the original session. Everything below was verified in that session unless it is listed under "Not verified".

## 1. Goal

Customers send badly shaped user, site and group lists. The **onboarding wizard** (a Claude artifact) cleans the data, proposes a Mitti structure (sites, groups, roles, users), reviews it with the customer, and hands it off to the Mitti account.

Why this handoff exists: the artifact cannot call `api.mitti.com` (section 3). The goal of this rebuild is a **runner in a cloud Claude Code session that has network access to the Mitti API**. It takes the plan the wizard produces and applies it to the customer account, with a confirmation gate before any write.

Out of scope for the first version: rebuilding the wizard UI, the Claude-powered inference, or the Salesforce / Gong / Confluence context gathering. Those stay in the artifact.

## 2. What exists today

| Item | Location |
|---|---|
| Wizard (published artifact, private to its owner) | https://claude.ai/artifact/TU9BJ1f3GX71jacr6zCfRo (version 8) |
| Wizard source, one self-contained HTML file (about 120 KB) | `mitti-onboarding-wizard.html` in the session folder next to this file |
| This handoff | `handoff.md` in the same folder |

**The session folder is temporary.** It is deleted with the session. Copy both files somewhere durable before you start (a git repo is best), or move the session to a folder you choose.

Wizard steps: Context, Account, File, Clean, Structure, Review and demo, Hand-off.

What the wizard already does (all in the browser, no network needed):
- Reads CSV or Excel, one sheet or many (per user, group, role or site, definition lists, matrices of x marks). Headers and sheet names are recognised in English, French, Spanish, German and Portuguese. It always looks for sites, groups, roles and job titles. Timezone columns are never sites.
- Cleans names with code: quotes, pipes, `||location_<id>`, ID-like strings, country prefixes like `FR - `, `(2)` counters, typos, case. Near-duplicates at 85% match or more are merged automatically. Below 85% the user decides by category. Names differing only by a number or a one-letter token (Depot 10 / Depot 11, Zone A / Zone B) are never merged.
- Proposes a site tree (5 levels max, drag and drop editing), groups with descriptions (never site-based), roles with permissions (created by hand in Mitti), and users with their groups, sites and roles.
- People without email use their matricule or employee ID as username.
- Flags seats: a new user on a full seat (`SUBSCRIPTION_SEAT_TYPE_PREMIUM`) is billable.
- Migration mode: if the account already has structure, the file is treated as a migration table. Existing items are matched, only missing items are created, memberships are added never removed.
- Produces upload files for the Mitti web app: `sites.csv`, `groups.csv`, `users.csv`, `roles.csv`, and **`mitti-plan.json`** (the input for this rebuild).

## 3. Why the artifact cannot reach the API (do not re-investigate)

All of these were tested or documented:
- `api.mitti.com` returns no `Access-Control-Allow-Origin` header, so a browser blocks cross-origin calls from any page. A server-side call is required.
- Artifact pages also run under a CSP that blocks `fetch` to any host except the page's own files.
- The artifact's desktop capability can run `curl` locally, but this organisation blocks it: `ENOSYS: your org doesn't allow full access for apps`.
- Claude inside an artifact (`sample`) can only call functions the page defines. It has no web access and no shell.
- The Mitti MCP server (`https://mcp.mitti.com/mcp`, 100+ tools) is tied to the signed-in user's own organisation. It cannot be used while SUPA'd into a customer account. Write access also needs the role's External AI tools (MCP) permission set to Write, off by default.
- Periscope (the internal admin MCP) was ruled out: personal data is masked and it has no site tree.

## 4. Target design

```
 wizard (artifact)                         cloud Claude Code session
 -----------------                         --------------------------
 download mitti-plan.json  ───────────▶    runner (Node 18+, one file)
 (optional) account exports                 1. read account  (read-only)
                                            2. diff plan vs account
                                            3. validate users (validate_only, no writes)
                                            4. show counts + seat usage, wait for "yes"
 import report.json        ◀───────────    5. write: sites, groups, users, roles
 (Verify step, or manual)                   6. write report.json
```

Runner rules:
1. **Default is read-only.** Without `--confirm` it only reads the account and calls `validate_only`. It prints what it would create and how many extra seats are required.
2. **A write needs `--confirm` and an explicit "yes" from the human** after the counts and seat usage are shown. Approval for one run does not carry to the next.
3. **Idempotent.** Running twice must not duplicate anything. Match by name path for sites, by name for groups, by username for users.
4. **Add-only.** Never remove a site, group or membership. Never rename existing items.
5. **Resumable.** Write a state file after each stage so a rate-limit stop can resume.
6. **No token in logs, files, chat or the report.** The token comes from the environment variable `MITTI_TOKEN`.

Suggested model use: the runner itself is deterministic code. Use Claude in the session for orchestration, reading error reports, and explaining failures to the human. Do not let a model decide what to write.

## 5. Cloud session prerequisites

- Network egress to `api.mitti.com` (and `api.safetyculture.io` if you need the legacy host). Check the environment's allowlist first.
- Node 18 or newer (uses global `fetch`).
- `MITTI_TOKEN` set as a secret, not pasted in chat. A service-user token is better than a personal token for shared work.
- Token permissions: Platform management for Users, Groups, Permissions and Sites, plus a full seat (user listing needs one). The token only sees what its owner can see.
- Open question you must answer first: **can you obtain a token for the customer's organisation while SUPA'd in?** If not, this whole route is blocked and the CSV hand-off (already built into the wizard) stays the only route. Get the customer's agreement for any token created in their account and revoke it afterwards.
- Plan and settings needed on the account: Premium or Enterprise plan. For email-less users, "username login" must be turned on for the organisation.

## 6. Mitti API reference (from developer.mitti.com, fetched 2026-11-30)

Source of truth: https://developer.mitti.com/llms.txt, with a Markdown page per endpoint at `https://developer.mitti.com/reference/<operationId lowercased>.md`, each containing the OpenAPI definition. Read the page for any endpoint before relying on a field.

**Base and auth**
- Base URL `https://api.mitti.com` (long-term). `https://api.safetyculture.io` still works.
- Header `Authorization: Bearer <token>` on every request. JSON bodies.
- Rate limits are per 60 seconds. Default 800. `POST /users/search` 200. `POST /users/v1/users/upsert` **5**. Upsert job endpoints 5 to 200. On HTTP 429 read `x-ratelimit-reset` (seconds) and wait.

**Structures (the model for sites and groups)** — page `structures.md`
- A site is a structure of type `SYSTEM_STRUCTURE_TYPE_SITE`. A group is `SYSTEM_STRUCTURE_TYPE_GROUP`. Custom types are referenced by UUID.
- `POST /structures/v1/structures/search`
  body `{ "structure_type": "SYSTEM_STRUCTURE_TYPE_SITE", "params": { "query": "", "page": { "page_size": 200, "page_token": "..." } } }`
  response `{ results: [{ structure_uuid, name, structure_type, direct_member_count, parent, ancestors, description }], next_page_token, total_count }`. Empty `query` lists the type.
- `POST /structures/v1/structures` (create)
  body `{ name, structure_type_id: "SYSTEM_STRUCTURE_TYPE_SITE" | "..._GROUP", parent_structure_id?, description?, fields?, meta_label? }`
  response `{ structure: { id, name, structure_type_id, parent_structure_id, ... } }`. Only hierarchical types accept a parent. Required custom fields must be supplied.
- `POST /structures/v1/structures/{structure_id}/members` body `{ user_ids: [...] }` (max 100). New members get the type's default role. Partial success: always read `errors`.
- `POST /structures/v1/roles/{role_id}/members` body `{ user_structure_pairs: [{ user_id, structure_ids: [up to 10] }] }` (max 100 pairs). Partial success.
- Replace (`PUT`) and move endpoints exist. Replace is a full replacement and clears omitted fields.

**Roles** — page `roles.md`
- `POST /permissions/v1/roles` body `{ name (1-36 chars), description (1-200), structure_type_ids: [...], permissions: [...] }`.
- Permissions: `PERMISSION_TYPE_CREATE_USERS, MANAGE_USER_MEMBERSHIP, EDIT_USERS, VIEW_USERS, CHANGE_USER_STATUS, VIEW_DOCUMENTS, LINK_DOCUMENTS, MANAGE_DOCUMENTS, CREATE_SITES, EDIT_SITES` (all prefixed `PERMISSION_TYPE_`).
- **There is no endpoint to list roles**, and roles created in the web app cannot be managed through the API. The role ID must be copied from the web app (or kept from creation). The wizard's `roleId` field in the plan carries it.

**Users** — page `bulk-user-operations.md`
- `POST /users/v1/users/upsert` creates or updates up to **10 users** per call, synchronously, and returns the user IDs.
  body `{ users: [{ user: { id?, username, first_name, last_name, seat_type, timezone, status, language, permission_set: {id|name}, groups: { add_references: [{id|name}], remove_references: [...] }, sites: { add_references: [...] }, attributes: [...], email_settings: { send_email: false } } }], validate_only: bool, email_settings: { send_email: bool } }`
  response `{ users: [{ operation, user: { id, username, ... }, errors: [{ level, reason, ... }] }], seat_usage: { used: [...], required: [...] } }`.
- `validate_only: true` validates without writing and returns `seat_usage.required`, which is the number of extra seats the request needs. **Use this to flag billing before any write.**
- Seat types: `SUBSCRIPTION_SEAT_TYPE_PREMIUM` (full seat, billable), `..._LITE`, `..._COLLABORATOR`, `..._SERVICE_USER`, `..._SUPPORT`. Early Access: if the organisation is enrolled, missing paid seats are bought automatically and the billing admin is emailed. Otherwise the user is blocked.
- `permission_set` is required in practice for creation. Invalid seat and permission-set combinations return `REASON_INVALID_SEAT_PERMISSION_SET_COMBINATION`.
- `username` may be an email or, for email-less users, an ID (needs username login on, and a permission set with `supports_email_less`).
- Use `groups.add_references` and `sites.add_references` with **IDs** (names can be ambiguous). Never send `remove_references`. Existing users: omit `seat_type`, `permission_set` and `status` so nothing is overridden.
- `POST /users/v1/users/list` body `{ list_all: true, page_size: 200, page_token }`, response `{ users: [{ user_id, email, username, seat_type, status, first_name, last_name }], next_page_token }`. Needs a full seat.
- `POST /permissions/v1/permission_sets` body `{ limit: 100, offset: 0 }`, response `{ permission_sets: [{ permission_set: { identifier: { id, name, allowed_seat_types, supports_email_less }, default_for_seat_types } }] }`.
- Job endpoints (`.../upsert/jobs`) exist for large loads. Their request shapes were not read.

**Legacy endpoints that still work:** `POST /groups`, `POST /groups/{id}/users/v2`, `POST /directory/v1/folder` (sites, with `meta_label`), `GET /directory/v1/folders`. Prefer the Structures API.

## 7. Contracts

### 7.1 Input: `mitti-plan.json` (produced by the wizard, schema `mitti-onboarding-plan/1`)

```json
{
  "schema": "mitti-onboarding-plan/1",
  "generatedAt": "2026-11-30T12:00:00.000Z",
  "mode": "new | migration",
  "customer": "string",
  "apiBase": "https://api.mitti.com",
  "decisions": { "sites": "...", "groups": "...", "roles": "...", "users": "..." },
  "sites":  [ { "path": ["France", "Dagneux"], "description": "", "status": "new | exists | similar" } ],
  "groups": [ { "name": "Maintenance", "description": "...", "status": "new | exists" } ],
  "roles":  [ { "name": "Site Supervisor", "description": "...", "permissions": ["PERMISSION_TYPE_VIEW_USERS"], "roleId": "" } ],
  "seats":  { "names": { "PREMIUM": "Full", "LITE": "Lite", "COLLABORATOR": "Collaborator" },
              "permissionSetByseat": { "PREMIUM": "", "LITE": "", "COLLABORATOR": "", "EMAILLESS": "" } },
  "users":  [ { "username": "m001", "emailless": true, "first": "", "last": "", "seat": "SUBSCRIPTION_SEAT_TYPE_COLLABORATOR",
                "timezone": "Europe/Paris", "existing": false,
                "groups": ["Maintenance"], "sites": ["France > Dagneux"], "roles": ["Site Supervisor"],
                "existingGroups": [], "existingSites": [] } ],
  "options": { "sendEmail": false }
}
```
Notes: `sites[].path` is root to leaf, at most 5 entries, parents are also listed as their own rows. `status` is the wizard's guess from web-app exports and **must be recomputed by the runner against the live account**. `permissionSetByseat` holds permission set names, resolve them to IDs through the permission sets endpoint. The key spelling `permissionSetByseat` is as emitted.

### 7.2 Account snapshot (what `mittiReadAccount` returns)

```json
{ "sites": [ { "id": "", "name": "", "description": "", "parentId": "", "ancestors": [""], "members": 0, "path": [""] } ],
  "groups": [ { "id": "", "name": "", "description": "" } ],
  "users": [ { "id": "", "email": "", "username": "", "first": "", "last": "", "seat": "", "status": "" } ],
  "permissionSets": [ { "id": "", "name": "", "type": "", "seats": [""], "defaultFor": [""], "emailless": false } ],
  "usersError": 403 }
```

### 7.3 Output: `report.json`

```json
{ "mode": "validate | write",
  "created": { "sites": 0, "groups": 0, "users": 0 }, "updated": { "users": 0 }, "roleAssignments": 0,
  "seat": { "required": [ { "key": "SUBSCRIPTION_SEAT_TYPE_PREMIUM", "value": 1 } ] },
  "validated": 0,
  "errors": [ { "where": "user m001", "status": 200, "message": "..." } ] }
```
The wizard's Verify step does not read this file. It compares fresh web-app exports against the plan. Keep the report human-readable.

## 8. Reusable code in the wizard source

Open `mitti-onboarding-wizard.html` and search for these names. They are plain functions, written to be stringified into a Node script:
- `mittiReadAccount(api, log)`: pages through sites, groups, users and permission sets.
- `mittiUpload(plan, api, log, opts)`: stages in order. `opts.mode = 'validate'` runs `validate_only` on users and writes nothing. Otherwise it creates sites parent-first, then groups, then upserts users in batches of 10 with IDs for groups and sites, then assigns roles by `roleId`. It retries on 429 using `x-ratelimit-reset`.
- `makeReadScript()` and `makeScript()`: build standalone Node scripts around them, with the `api(method, path, body)` wrapper (`NODE_API` constant).
- `uploadPlan()`: the internal plan shape `mittiUpload` expects (keys like `s:<normalised path>` and `g:<normalised name>`). **`mitti-plan.json` is not this shape.** The runner has to translate: resolve names to IDs from the account snapshot, build the keyed plan, then call the same stages.
- Cleaning and matching (only needed if you also want to re-clean data outside the wizard): `cleanName`, `normKey`, `lev`, `sim`, `confusable`, `cluster`, `guessCol`, `profileSheets`, `buildPlan`.

Known gaps in `mittiUpload` to fix in the runner:
- It sends `username`, `first_name`, `last_name`, `seat_type`, `permission_set: { id }` and `timezone`. The permission set must be resolved to an ID per seat type (and for email-less users) before calling it.
- It does not check which users already exist beyond the `existing` flag. The runner should re-read users and recompute.
- It passes site and group references by ID only when the structure was created or matched. Anything unmatched is silently dropped, so add an explicit error for that.
- Email-less behaviour is untested against the real API.
- It does not resume after a crash. Add the state file.

## 9. Business rules the runner must preserve

1. **Sites and groups are separate.** Sites are locations (max 5 levels). Groups are functions, trades, teams or shifts. Never create a group named after a site or location. If the plan contains one, stop and report it.
2. **Names** must never contain double quotes, `|`, a location after a pipe, or ID-like strings (UUIDs, codes such as `ST0045`, long digit strings, `location_<hex>`). Re-check every name before writing and refuse if one fails. Role names are at most 36 characters, role descriptions at most 200.
3. **Migration:** match existing items first. Create only what is missing. For existing users send only additions to groups and sites, never removals, and omit seat and permission set.
4. **Seats:** report, before writing, how many new users are on `SUBSCRIPTION_SEAT_TYPE_PREMIUM` and the `seat_usage.required` from the validate call. If extra seats are required, the human must acknowledge it explicitly.
5. **Welcome emails off by default** (`send_email: false`).
6. **Roles are created by hand in Mitti.** The runner only assigns users to a role whose ID is in the plan. Otherwise it writes the assignment list to a CSV for manual work.
7. **Nothing is written without confirmation** (section 4, rules 1 and 2).

## 10. Work plan

1. Create the repo. Copy in the wizard HTML, this file, and one anonymised sample `mitti-plan.json` (export one from the wizard using any test file).
2. Check network egress and `MITTI_TOKEN` with a read-only call: `POST /structures/v1/structures/search` for sites. Confirm the response shape against section 6 and fix any field names that differ.
3. Write the runner as a single Node file that imports nothing outside the standard library. Input `--plan mitti-plan.json`. Flags `--confirm`, `--state state.json`, `--out report.json`.
4. Stage A, read-only: read the account, recompute `status` for every site, group and user, print a diff table.
5. Stage B, validate: call `POST /users/v1/users/upsert` with `validate_only: true` for new users only, with groups and sites omitted (they may not exist yet). Print `seat_usage.required` and any errors.
6. Stop and ask the human. Show: counts to create, the premium-seat count, the required extra seats, welcome emails off, and the account host. Proceed only on "yes".
7. Stage C, write in order with state saved after each stage: sites (parents first), groups, users in batches of 10 with ID references, role assignments. Respect the 5 requests per minute limit on upsert (about 50 users per minute).
8. Write `report.json`. Print errors grouped by reason.
9. Test on a **sandbox or trial organisation**, never first on a customer. Use the fixtures in section 11.
10. Only then try the SUPA question from section 5.

## 11. Test data and acceptance criteria

Fixtures that caught real bugs in the wizard (reuse them):
- A French export with `Matricule`, `Nom`, `Prénom`, `Fuseau horaire` (timezones such as `Etc/UTC`), a site column with `Dagneux||location_94ff093598a04f12`, a column with `FR - Dagneux` style prefixes, a column with `Australia (2)`, and a constant `Zone` column ("EU Fields") that adds a meaningless level.
- A semicolon-delimited, Latin-1 encoded CSV.
- Names that must NOT be merged: `Depot 10` and `Depot 11`, `Zone A` and `Zone B`.
- Names that must be merged: `Quality Assurance` and `Quality Assurence`, `Leeds Depot` and `Leeds Deport`.
- A migration case: users and sites already in the account, with extra groups in the plan, to confirm memberships are added and nothing is removed.

Acceptance criteria:
- A dry run prints the right counts and writes nothing (verify with a second read).
- A confirmed run on an empty sandbox creates the exact tree, groups and users in the plan.
- Running it again changes nothing.
- A migration run never removes a membership.
- Rate-limit handling works with at least 60 users (forces waits on the 5-per-minute upsert).
- No token appears in any file, log or message.

## 12. Not verified

None of these was run against a real Mitti account:
- Field names in responses: `structure.id` on create, `structure_uuid`, `parent` and `ancestors` on search results, `user_id` and `username` on user list, the permission set shape.
- Whether `groups.add_references` and `sites.add_references` accept IDs on creation exactly as documented, and what the upsert does when a reference does not exist.
- Email-less users: the required permission set, password handling, and username format rules.
- Whether the structure type ID for sites and groups in the roles endpoint is the string `SYSTEM_STRUCTURE_TYPE_SITE` or a UUID.
- The upsert job endpoints for large loads.
- The wizard's Claude-powered steps (context decisions, structure inference, side chat) were never run against the model. Only the code around them was tested.
- The CSV hand-off files against Mitti's real upload screens: headers, seat value names, multi-value separator, whether a users upload creates missing groups.

## 13. Kickoff prompt for the cloud session

Paste this into the new session after copying the files in:

```text
Read handoff.md in this repo fully before doing anything. Build the scripted-upload runner described in sections 4, 8 and 10: a single Node 18 file, read-only by default, idempotent, add-only, with a confirmation gate before any write.

Constraints:
- MITTI_TOKEN is in the environment. Never print it, write it to a file, or put it in a message.
- Do not write to any Mitti account until I confirm in this chat, after you have shown me the counts, the premium-seat count, the validate_only seat_usage, and the host.
- Start with the read-only check in step 2 of the work plan and tell me what you find before building more.
- Use a sandbox or trial organisation for every test. Ask me which one.
- Tell me which items in section 12 you verified and which you could not.
```
