#!/usr/bin/env node
/* Mitti plan runner. Node 18+, standard library only.
 *
 * Applies a mitti-plan.json (schema mitti-onboarding-plan/1, produced by the onboarding wizard)
 * to a Mitti account.
 *
 *   MITTI_TOKEN=... node runner.mjs --snapshot mitti-account.json          read-only: write the account snapshot the wizard imports
 *   MITTI_TOKEN=... node runner.mjs --plan mitti-plan.json                 read-only: diff + validate_only
 *   MITTI_TOKEN=... node runner.mjs --plan mitti-plan.json --confirm [--ack-seats N]   writes
 *
 * Rules (docs/archive/handoff-2026-11-30.md section 4): read-only by default, add-only, idempotent, resumable,
 * the token comes only from MITTI_TOKEN and is scrubbed from everything this script prints or writes.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';

const SEAT = 'SUBSCRIPTION_SEAT_TYPE_';
const SITE_TYPE = 'SYSTEM_STRUCTURE_TYPE_SITE';
const GROUP_TYPE = 'SYSTEM_STRUCTURE_TYPE_GROUP';
const MAX_SITE_DEPTH = 5;
// Site levels, top to bottom (API meta_label). Level 5, 'location' (shown as Site), is where work happens. A site's label cannot be changed once created.
const LADDER = ['country', 'state', 'region', 'area', 'location'];
const DEFAULT_HOST = 'https://api.mitti.com';

const { values: args } = parseArgs({
  options: {
    plan: { type: 'string' },
    confirm: { type: 'boolean', default: false },
    state: { type: 'string', default: 'state.json' },
    out: { type: 'string', default: 'report.json' },
    host: { type: 'string' },
    'ack-seats': { type: 'string' },
    stages: { type: 'string', default: 'sites,groups,users,roles' },
    'root-label': { type: 'string' },
    snapshot: { type: 'string' },
    whoami: { type: 'string' },
    'ignore-required-fields': { type: 'boolean', default: false },
    'site-type-id': { type: 'string' },
    'group-type-id': { type: 'string' },
    'manual-csv': { type: 'string', default: 'role-assignments-manual.csv' },
    'upsert-limit': { type: 'string', default: '5' },
    'rate-window-ms': { type: 'string', default: '60000' },
    'bulk-threshold': { type: 'string', default: '300' }, // users to write above which the async bulk job flow is used (0 = always jobs, huge = never)
    'job-poll-ms': { type: 'string', default: '5000' }, // first poll interval for a bulk job; backs off to twice this
    'job-timeout-min': { type: 'string', default: '240' }, // give up polling after this long (the job keeps running; a rerun resumes it)
    help: { type: 'boolean', default: false },
  },
});

const TOKEN = process.env.MITTI_TOKEN || '';
const EMAILLESS_PW = process.env.MITTI_EMAILLESS_PASSWORD || '';
const redact = (s) => [[TOKEN, '[token]'], [EMAILLESS_PW, '[password]']].reduce((t, [v, m]) => (v ? t.split(v).join(m) : t), String(s));
const log = (...a) => console.log(redact(a.join(' ')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const normKey = (s) =>
  String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const pathKey = (p) => p.map(normKey).join(' > ');
const short = (s) => String(s).replace(SEAT, '');

if (args.help || (!args.plan && !args.snapshot && !args.whoami)) {
  log('Usage: MITTI_TOKEN=... node runner.mjs --snapshot mitti-account.json   (read-only, for the wizard)\n       MITTI_TOKEN=... node runner.mjs --plan mitti-plan.json [--confirm] [--ack-seats N] [--state state.json] [--out report.json] [--host https://api.mitti.com]');
  process.exit(args.help ? 0 : 2);
}
if (!TOKEN) { console.error('MITTI_TOKEN is not set. Set it as an environment secret; never paste it in chat.'); process.exit(2); }

const plan = args.plan ? JSON.parse(readFileSync(args.plan, 'utf8')) : null;
if (plan && plan.schema !== 'mitti-onboarding-plan/1') { console.error('Unsupported plan schema: ' + plan.schema); process.exit(2); }
// Host safety: every request carries the Bearer token, so it may only go to Mitti's API (or a local mock server for tests).
// A plan comes from the page and is not trusted: its apiBase is honoured only when it is the default. --host is the operator's own flag.
const hostFail = (m) => { console.error(m); process.exit(2); };
const isLocalHttp = (u) => u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname);
if (plan?.apiBase && String(plan.apiBase).replace(/\/+$/, '').toLowerCase() !== DEFAULT_HOST) hostFail(`Refusing to run: the plan's apiBase "${redact(String(plan.apiBase)).slice(0, 80)}" is not ${DEFAULT_HOST}. The token is only sent to ${DEFAULT_HOST}. Nothing was sent.`);
if (args.host) {
  let u = null;
  try { u = new URL(args.host); } catch { /* not a URL */ }
  if (!u || !(u.protocol === 'https:' || isLocalHttp(u))) hostFail('Refusing --host: it must be an https:// address (plain http is only accepted for 127.0.0.1 or localhost). Nothing was sent.');
}
const HOST = (args.host || DEFAULT_HOST).replace(/\/+$/, '');
const STAGES = new Set(args.stages.split(',').map((x) => x.trim()).filter(Boolean));
for (const x of STAGES) if (!['sites', 'groups', 'users', 'roles', 'restructure', 'removeold', 'fields'].includes(x)) { console.error('Unknown stage: ' + x); process.exit(2); }
const planHash = createHash('sha256').update(JSON.stringify(plan || {})).digest('hex').slice(0, 16);
const ROOT_LABEL = args['root-label'] || plan?.rootLabel || '';
const UPSERT_LIMIT = Number(args['upsert-limit']);
const WINDOW = Number(args['rate-window-ms']);
const BULK_THRESHOLD = Math.max(0, Number(args['bulk-threshold']));
const JOB_POLL_MS = Number(args['job-poll-ms']), JOB_TIMEOUT_MS = Number(args['job-timeout-min']) * 60000;
if (![BULK_THRESHOLD, JOB_POLL_MS, JOB_TIMEOUT_MS, UPSERT_LIMIT, WINDOW].every(Number.isFinite)) { console.error('--bulk-threshold, --job-poll-ms, --job-timeout-min, --upsert-limit and --rate-window-ms must be numbers.'); process.exit(2); }
const useJobs = (n) => n > 0 && n > BULK_THRESHOLD; // jobs when more than the threshold users are to be written

/* ------------------------------------------------------------------ http */
async function api(method, path, body) {
  for (let attempt = 0; attempt < 8; attempt++) {
    let r;
    try {
      r = await fetch(HOST + path, {
        method,
        headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) { throw new Error(`Network error on ${method} ${path}: ${redact(e.message)}`); }
    const text = await r.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON body */ }
    if (r.status === 429) {
      const wait = Math.min(65, Number(r.headers.get('x-ratelimit-reset')) || 20);
      log(`  rate limited on ${path}, waiting ${wait}s`);
      await sleep(wait * 1000 + 250);
      continue;
    }
    return { status: r.status, json };
  }
  throw new Error(`Rate limit retries exhausted for ${path}`);
}
const stampsBy = {};
async function pace(key, limit) { // proactive: at most `limit` calls per WINDOW for this endpoint family
  const stamps = (stampsBy[key] ||= []);
  for (;;) {
    while (stamps.length && Date.now() - stamps[0] >= WINDOW) stamps.shift();
    if (stamps.length < limit) break;
    await sleep(stamps[0] + WINDOW - Date.now() + 50);
  }
  stamps.push(Date.now());
}
const paceUpsert = () => pace('upsert', UPSERT_LIMIT);
// Documented limits (rate-limits page): sync upsert 5/min, job init 200/min, job start 5/min, job get 200/min, any other endpoint 800/min.
// Stay a little under them: 700 for "other", 180 for init/get.
const paceOther = () => pace('other', 700);
const apiMsg = (r) => redact((r.json && (r.json.message || JSON.stringify(r.json))) || 'error').slice(0, 300);

/* --------------------------------------------------------------- account */
async function readAccount() {
  const acct = { sites: [], groups: [], users: [], permissionSets: [], orgId: '' };
  const pull = async (type) => {
    let tok = '';
    const all = [];
    for (let i = 0; i < 200; i++) {
      const page = { page_size: 100 };
      if (tok) page.page_token = tok;
      const r = await api('POST', '/structures/v1/structures/search', { structure_type: { system_structure_type: type }, params: { query: '', page } });
      if (r.status !== 200) throw new Error(`Search ${type} failed (${r.status}) ${apiMsg(r)}`);
      all.push(...(r.json.results || []));
      tok = r.json.next_page_token;
      if (!tok) break;
      // Scale: 200 pages x 100 = 20,000 structures per type. Stop loudly rather than read a truncated account (a truncated read would make existing sites look new).
      if (i === 199) throw new Error(`Search ${type} has more than 20,000 results: the runner will not work from a partial account.`);
    }
    return all;
  };
  const norm = (s) => ({
    id: s.structure_uuid, name: s.name, description: s.description || '',
    parentId: s.parent?.uuid || '', members: s.direct_member_count || 0,
    path: [...(s.ancestors || []).map((a) => a.name), s.name],
    label: s.legacy_fields?.label || '',
  });
  acct.sites = (await pull(SITE_TYPE)).map(norm);
  acct.groups = (await pull(GROUP_TYPE)).map(norm);
  let tok = '';
  for (let i = 0; i < 500; i++) {
    const body = { list_all: true, page_size: 200 };
    if (tok) body.page_token = tok;
    const r = await api('POST', '/users/v1/users/list', body);
    if (r.status !== 200) throw new Error(`Users list failed (${r.status}): needs Platform management Users + a full seat. ${apiMsg(r)}`);
    for (const u of r.json.users || []) {
      acct.orgId ||= u.org_id || '';
      acct.users.push({ id: u.user_id, email: (u.email || '').toLowerCase(), username: (u.username || '').toLowerCase(), first: u.first_name || '', last: u.last_name || '', seat: u.seat_type, status: u.status });
    }
    tok = r.json.next_page_token;
    if (!tok) break;
    // Scale: 500 pages x 200 = 100,000 users. A silent cut-off would make existing users look new, so refuse instead.
    if (i === 499) throw new Error('The account has more than 100,000 users: the runner will not work from a partial list.');
  }
  const ps = await api('POST', '/permissions/v1/permission_sets', { limit: 100, offset: 0 });
  if (ps.status !== 200) throw new Error(`Permission sets failed (${ps.status}) ${apiMsg(ps)}`);
  acct.permissionSets = (ps.json.permission_sets || []).map((x) => {
    const p = x.permission_set || x, i = p.identifier || {};
    return { id: i.id, name: i.name, description: i.description || '', seats: i.allowed_seat_types || [], defaultFor: p.default_for_seat_types || [], emailless: !!(i.supports_email_less ?? p.supports_email_less) };
  });
  return acct;
}

/* --------------------------------------- structure types and required fields */
// Creating a structure needs the type UUID (the SYSTEM_STRUCTURE_TYPE_* string is rejected). Read it from an
// existing structure of that type, or take it from --site-type-id / --group-type-id (needed for an empty org).
async function resolveTypes(acct) {
  const types = { site: args['site-type-id'] || '', group: args['group-type-id'] || '' };
  for (const [k, list] of [['site', acct.sites], ['group', acct.groups]]) {
    if (types[k] || !list.length) continue;
    const r = await api('GET', `/structures/v1/structures/${list[0].id}/metadata`);
    types[k] = r.json?.structure?.structure_type_id || '';
  }
  return types;
}
async function requiredFieldsByType() {
  const out = [];
  let tok = '';
  for (let i = 0; i < 50; i++) {
    const r = await api('POST', '/structures/v1/fields/list', { page_size: 100, ...(tok ? { page_token: tok } : {}) });
    if (r.status !== 200) throw new Error(`List fields failed (${r.status}) ${apiMsg(r)}`);
    for (const f of r.json.fields || []) for (const st of f.structure_settings || []) if (st.field_required && !st.select_options) out.push({ name: f.name, typeId: st.structure_type_id }); // a select with a default option is filled in by the API (verified for groups)
    tok = r.json.next_page_token;
    if (!tok) break;
  }
  return out;
}

/* ------------------------------------------------------- plan -> internal */
const BAD_NAME = [
  [/["“”]/, 'contains a double quote'],
  [/\|/, 'contains a pipe'],
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, 'contains a UUID'],
  [/location_[0-9a-f]{6,}/i, 'contains location_<id>'],
  [/\b[A-Z]{1,4}\d{3,}\b/, 'looks like an ID code'],
  [/\d{6,}/, 'contains a long digit string'],
];
const badName = (n) => {
  if (!String(n ?? '').trim()) return 'is empty';
  for (const [re, why] of BAD_NAME) if (re.test(n)) return why;
  return null;
};
const sitePathOf = (s) => String(s).split('>').map((x) => x.trim()).filter(Boolean);

let pwWarned = 0;
function build(acct) {
  const problems = [];
  const warnings = [];
  const prob = (m) => problems.push(m);

  // sites: unique rows, implicit parents added, shallowest first
  const siteRows = new Map();
  const addSite = (path, description, metaLabel) => {
    for (let i = 1; i <= path.length; i++) {
      const p = path.slice(0, i), k = pathKey(p);
      if (!siteRows.has(k)) siteRows.set(k, { key: k, path: p, name: p[i - 1], parentKey: i > 1 ? pathKey(p.slice(0, -1)) : '', description: '' });
    }
    if (description) siteRows.get(pathKey(path)).description = description;
    if (metaLabel) siteRows.get(pathKey(path)).metaLabel = String(metaLabel).toLowerCase();
  };
  for (const s of plan.sites || []) {
    const path = (s.path || []).map((x) => String(x).trim()).filter(Boolean);
    if (!path.length) continue;
    if (path.length > MAX_SITE_DEPTH) prob(`Site "${path.join(' > ')}" is ${path.length} levels deep (max ${MAX_SITE_DEPTH}).`);
    path.forEach((seg) => { const b = badName(seg); if (b) prob(`Site name "${seg}" ${b}.`); });
    addSite(path, s.description, s.metaLabel);
  }
  const accountSites = new Map();
  for (const s of acct.sites) { const k = pathKey(s.path); (accountSites.get(k) || accountSites.set(k, []).get(k)).push(s); }
  const sites = [...siteRows.values()].sort((a, b) => a.path.length - b.path.length);
  for (const s of sites) {
    const m = accountSites.get(s.key) || [];
    if (m.length > 1) { s.state = 'ambiguous'; prob(`Site path "${s.path.join(' > ')}" matches ${m.length} sites in the account.`); }
    else if (m.length === 1) { s.state = 'exists'; s.id = m[0].id; }
    else s.state = 'new';
  }

  // levels: the deepest sites must land on level 5 (location), and a new site cannot go below it
  const kidsOf = new Map();
  for (const r of sites) if (r.parentKey) { if (!kidsOf.has(r.parentKey)) kidsOf.set(r.parentKey, []); kidsOf.get(r.parentKey).push(r); }
  const heightOf = (r) => 1 + Math.max(0, ...(kidsOf.get(r.key) || []).map(heightOf));
  for (const s of sites) {
    s.height = heightOf(s);
    if (s.metaLabel && !LADDER.includes(s.metaLabel)) prob(`Site "${s.path.join(' > ')}" has an unknown level "${s.metaLabel}". Levels are ${LADDER.join(', ')}.`);
    if (s.state !== 'new') continue;
    if (!s.parentKey) {
      const lvl = s.metaLabel ? LADDER.indexOf(s.metaLabel) + 1 : 0;
      if (lvl && lvl + s.height - 1 > LADDER.length) prob(`Top-level site "${s.name}" is set to level ${lvl} (${s.metaLabel}) but has ${s.height} level${s.height > 1 ? 's' : ''} under it, which goes below the Site level.`);
    } else {
      const par = siteRows.get(s.parentKey);
      if (par && par.state === 'exists') {
        const am = (accountSites.get(par.key) || [])[0]; const pl = am ? LADDER.indexOf(am.label) + 1 : 0;
        if (pl && pl + s.height > LADDER.length) prob(`"${s.path.join(' > ')}" would go below the Site level: its parent "${par.path.join(' > ')}" is at level ${pl} (${am.label}) and "${s.name}" has ${s.height} level${s.height > 1 ? 's' : ''} in the plan.`);
      }
    }
  }

  // groups
  const groupRows = new Map();
  for (const g of plan.groups || []) {
    const name = String(g.name || '').trim(), k = normKey(name);
    const b = badName(name);
    if (b) prob(`Group name "${name}" ${b}.`);
    if (name && !groupRows.has(k)) groupRows.set(k, { key: k, name, description: g.description || '' });
  }
  const accountGroups = new Map();
  for (const g of acct.groups) { const k = normKey(g.name); (accountGroups.get(k) || accountGroups.set(k, []).get(k)).push(g); }
  const groups = [...groupRows.values()];
  const siteWords = new Set([...siteRows.values()].map((s) => normKey(s.name)));
  const acctSiteWords = new Set(acct.sites.map((s) => normKey(s.name)));
  for (const g of groups) {
    const m = accountGroups.get(g.key) || [];
    if (m.length > 1) { g.state = 'ambiguous'; prob(`Group "${g.name}" matches ${m.length} groups in the account.`); }
    else if (m.length === 1) { g.state = 'exists'; g.id = m[0].id; }
    else {
      g.state = 'new';
      if (siteWords.has(g.key) || acctSiteWords.has(g.key)) prob(`Group "${g.name}" is named after a site. Sites and groups are separate: stop and fix the plan.`);
    }
  }

  // roles
  const roles = new Map();
  for (const r of plan.roles || []) {
    const b = badName(r.name);
    if (b) prob(`Role name "${r.name}" ${b}.`);
    if (String(r.name || '').length > 36) prob(`Role name "${r.name}" is over 36 characters.`);
    if (r.roleId && !/^[A-Za-z0-9_-]{1,100}$/.test(String(r.roleId))) prob(`Role "${r.name}" has a roleId with characters an ID never has (it goes into a URL).`);
    if (String(r.description || '').length > 200) prob(`Role "${r.name}" description is over 200 characters.`);
    roles.set(normKey(r.name), r);
  }

  // permission sets
  const psByName = new Map(acct.permissionSets.map((p) => [normKey(p.name), p]));
  const pm = plan.seats?.permissionSetByseat || {};
  const resolvePs = (u) => {
    const seatKey = short(u.seat);
    const want = u.emailless ? pm.EMAILLESS : pm[seatKey];
    let ps = want ? psByName.get(normKey(want)) : null;
    if (want && !ps) return { error: `permission set "${want}" not found in the account` };
    if (!ps) ps = acct.permissionSets.find((p) => p.defaultFor.includes(u.seat) && (!u.emailless || p.emailless));
    if (!ps && u.emailless) ps = acct.permissionSets.find((p) => p.emailless && p.seats.includes(u.seat));
    if (!ps) return { error: 'no permission set resolved' };
    if (!ps.seats.includes(u.seat)) return { error: `permission set "${ps.name}" does not allow seat ${short(u.seat)}` };
    if (u.emailless && !ps.emailless) return { error: `permission set "${ps.name}" does not support email-less users` };
    return { id: ps.id, name: ps.name };
  };

  // users
  const byName = new Map();
  for (const u of acct.users) { if (u.username) byName.set(u.username, u); if (u.email) byName.set(u.email, u); }
  const seen = new Set();
  const planSiteKeys = new Set(siteRows.keys());
  const users = [];
  for (const u of plan.users || []) {
    const username = String(u.username || '').trim();
    const uk = username.toLowerCase();
    if (!username) { prob('A user has no username.'); continue; }
    if (seen.has(uk)) { prob(`Duplicate username "${username}" in the plan.`); continue; }
    seen.add(uk);
    const row = { username, first: u.first || '', last: u.last || '', seat: u.seat, timezone: u.timezone || '', emailless: !!u.emailless, roles: u.roles || [], siteKeys: [], groupKeys: [] };
    const found = byName.get(uk);
    row.state = found ? 'exists' : 'new';
    row.id = found?.id || '';
    if (found && /INACTIVE|SUSPEND|DEACTIV|DISABLE/i.test(String(found.status || ''))) warnings.push(`User "${username}" is ${String(found.status).replace(/^USER_ACTIVE_STATUS_/, '').toLowerCase()} in the account: additions are applied but the person stays that way.`);
    row.apiUsername = found?.username || ''; // the account's own username: an existing user is addressed by it, never by the plan's spelling or email
    if (row.emailless || !username.includes('@')) { row.noEmail = true; warnings.push(`User "${username}" has no email: gets the default password from MITTI_EMAILLESS_PASSWORD (shared by all email-less users).`); }
    if (!found) {
      if ((row.emailless || !username.includes('@')) && STAGES.has('users') && EMAILLESS_PW && [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(EMAILLESS_PW)).length < 3 && !pwWarned++) prob('MITTI_EMAILLESS_PASSWORD is too weak: it needs at least 3 of uppercase, lowercase, number, symbol (the API rejects it otherwise).');
      if ((row.emailless || !username.includes('@')) && STAGES.has('users') && !EMAILLESS_PW) prob(`User "${username}" has no email and needs a password. In the wizard, type the default password in the Hand-off step; in the terminal, set MITTI_EMAILLESS_PASSWORD (a default for all email-less users).`);
      if (!/^SUBSCRIPTION_SEAT_TYPE_(PREMIUM|LITE|COLLABORATOR)$/.test(row.seat || '')) prob(`User "${username}" has unsupported seat "${row.seat}".`);
      else { const r = resolvePs(row); if (r.error) prob(`User "${username}": ${r.error}.`); else row.ps = r; }
    }
    for (const gn of u.groups || []) {
      const k = normKey(gn);
      if (groupRows.has(k)) row.groupKeys.push(k); else prob(`User "${username}": group "${gn}" is not in the plan or the account. Reference would be dropped.`);
    }
    for (const sp of u.sites || []) {
      const p = sitePathOf(sp), k = pathKey(p);
      if (planSiteKeys.has(k)) row.siteKeys.push(k); else prob(`User "${username}": site "${sp}" is not in the plan or the account. Reference would be dropped.`);
    }
    for (const rn of row.roles) if (!roles.has(normKey(rn))) prob(`User "${username}": role "${rn}" is not defined in the plan.`);
    users.push(row);
  }
  return { sites, groups, roles, users, problems, warnings };
}

/* ------------------------------------------------------------------ state */
// state.jobs keeps the id of an unfinished bulk job per kind ('validate' | 'write') so a rerun resumes polling instead of resubmitting.
let state = { planHash, host: HOST, siteIds: {}, groupIds: {}, usersDone: {}, rolesDone: [], stages: {}, jobs: {} };
if (plan && existsSync(args.state)) {
  const prev = JSON.parse(readFileSync(args.state, 'utf8'));
  if (prev.planHash !== planHash || prev.host !== HOST) {
    console.error(`State file ${args.state} belongs to a different plan or host. Use another --state path (nothing is deleted).`);
    process.exit(2);
  }
  state = prev;
  state.jobs ||= {};
}
// Scale: usersDone grows by one entry per user (about 100 bytes each, roughly 1.5 MB at 15,000 users). Compact JSON once it is big, so the
// sync flow, which saves after every batch, does not spend its time re-indenting it.
const saveState = () => writeFileSync(args.state, redact(JSON.stringify(state, null, Object.keys(state.usersDone).length > 500 ? 0 : 1)));

/* ------------------------------------------------------------ user upsert */
const report = { mode: args.confirm ? 'write' : 'validate', host: HOST, planHash, created: { sites: 0, groups: 0, users: 0 }, updated: { users: 0 }, roleAssignments: 0, skipped: [], seat: { required: [] }, validated: 0, errors: [], problems: [], warnings: [] };
const addErr = (where, status, message, reason) => report.errors.push({ where, status, message: redact(message), ...(reason ? { reason } : {}) });

async function upsert(batch, validateOnly) {
  await paceUpsert();
  const body = { users: batch.map((u) => ({ user: u.body })), validate_only: validateOnly, email_settings: { send_email: !!plan.options?.sendEmail } };
  const r = await api('POST', '/users/v1/users/upsert', body);
  if (r.status !== 200) { addErr(`users ${batch[0].label}..${batch[batch.length - 1].label}`, r.status, apiMsg(r)); return null; }
  return handleResults(batch, r.json?.users || [], validateOnly, r.json?.seat_usage, r.json?.users?.length);
}
// Result handling shared by the sync upsert and the bulk jobs (items are aligned with batch; same shape as the sync response).
function handleResults(batch, items, validateOnly, seat, received = items.length) {
  const first = batch[0].label, last = batch[batch.length - 1].label;
  if (received !== batch.length) addErr(`users ${first}..${last}`, 200, `response had ${received} results for ${batch.length} users`);
  const out = [];
  batch.forEach((u, i) => {
    const it = items[i] || {};
    const missing = !items[i]; // no result for this user: never a silent success (a rerun would skip them for good)
    if (missing) addErr(`user ${u.label}`, 200, 'no result returned for this user', 'REASON_NO_RESULT');
    const errs = (it.errors || []).filter((e) => /ERROR|FATAL/.test(e.level || ''));
    if (validateOnly) for (const e of it.errors || []) if (e.reason === 'REASON_SEAT_LIMIT_REACHED') seatFlags.push({ user: u.label, seat: e.value_hint || u.body.seat_type || '', level: e.level || '', message: e.message || '' });
    const real = [];
    for (const e of errs) {
      if (e.reason === 'REASON_USER_ALREADY_ASSIGNED_TO_ANCESTOR_SITE') report.skipped.push(`${u.label}: already covered by an ancestor site`);
      else real.push(e);
    }
    for (const e of real) addErr(`user ${u.label}`, 200, e.message || e.reason || JSON.stringify(e), e.reason);
    // safeguard: the API ignores unknown reference fields without an error, so check what it echoed back
    if (!validateOnly && u.expect && it.user) for (const k of ['groups', 'sites']) {
      const got = it.user[k]?.add?.length ?? 0;
      if (u.expect[k] && got < u.expect[k]) report.warnings.push(`user ${u.label}: sent ${u.expect[k]} ${k} but the response lists ${got}. They may not have been applied (or the user was already a member). Check in the web app.`);
    }
    out.push({ label: u.label, id: it.user?.id || '', op: typeof it.operation === 'object' ? it.operation?.action || '' : it.operation || '', ok: !real.length && !missing }); // real API: operation is { action: 'ACTION_...', status }
  });
  return { out, seat };
}

/* ------------------------------------------------------ bulk jobs (async) */
// Flow (docs: bulk-user-operations): POST /users/v1/users/upsert/jobs {job_id?, users:[{user}]} (<= 2000 per call, repeat with the job_id for more)
// -> POST .../jobs/{id} {validate_only, email_settings} (start) -> GET .../jobs/{id}?limit&next_page_token until a terminal status, then page the results.
// The dry run and the real run are two separate jobs (validate_only true / false): we do not rely on executing a validated job (not verified).
// Results have the shape of the sync response, so they go through handleResults() like a sync batch.
const BULK_CHUNK = 2000, RESULT_PAGE = 500;
const JOB_TERMINAL = { validate: ['VALIDATED', 'VALIDATED_WITH_ERRORS', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'ERRORED', 'CANCELLED'], write: ['COMPLETED', 'COMPLETED_WITH_ERRORS', 'ERRORED', 'CANCELLED'] };
const jobStatusOf = (j) => String(j?.status || '').replace(/^STATUS_/, '');
function jobProgress(j, status) { // processed users, from the per-status counts when the API sends them (array of { key, value })
  const done = status === 'EXECUTING' || status.startsWith('COMPLETED') ? /COMPLETED|ERRORED/ : /VALIDATED|ERRORED/;
  const n = (Array.isArray(j?.user_status_counts) ? j.user_status_counts : []).filter((c) => done.test(String(c.key || ''))).reduce((a, c) => a + Number(c.value || 0), 0);
  return `${n}/${j?.total_users ?? '?'}`;
}
async function upsertJob(batch, validateOnly) {
  const kind = validateOnly ? 'validate' : 'write';
  const where = `users ${batch[0].label}..${batch[batch.length - 1].label}`;
  const fp = createHash('sha256').update(JSON.stringify(batch.map((u) => u.body))).digest('hex').slice(0, 16); // same content => resume; changed content => new job
  let rec = state.jobs[kind];
  // A job that was started may still be running at Mitti: resume it whatever the batch looks like now (a rerun re-reads the account, so the content can differ),
  // never submit a second one and lose the first id. People missing from its results get "no result" and are picked up by the next run.
  // A job that was never started holds only uploaded users and is harmless: a changed batch starts a new one.
  if (rec && rec.id && !rec.started && rec.sending >= 0) { log(`  an earlier upload to bulk job ${rec.id} was interrupted and the job was never started: starting a fresh job (the old one is harmless)`); rec = state.jobs[kind] = { fp, id: '', added: 0, started: false, sending: -1 }; }
  else if (rec && rec.id && rec.started && rec.fp !== fp) log(`  resuming bulk job ${rec.id} (already started; the plan content changed since, people it did not cover are picked up by the next run)`);
  else if (!rec || rec.fp !== fp) rec = state.jobs[kind] = { fp, id: '', added: 0, started: false, sending: -1 };
  else if (rec.id) log(`  resuming bulk job ${rec.id} (${rec.started ? 'already started' : rec.added + ' users added so far'}) instead of submitting again`);
  // 1) add the users, 2000 per call; the job_id comes back from the first call
  for (let from = rec.started ? batch.length : rec.added; from < batch.length; from += BULK_CHUNK) {
    const part = batch.slice(from, from + BULK_CHUNK);
    await pace('jobinit', 180);
    rec.sending = from; saveState(); // if the run dies during this call, the rerun cannot tell whether the chunk arrived: it starts a fresh job (an unstarted job is harmless)
    const r = await api('POST', '/users/v1/users/upsert/jobs', { ...(rec.id ? { job_id: rec.id } : {}), users: part.map((u) => ({ user: u.body })) });
    if (r.status !== 200 || !r.json?.job_id) { addErr(where, r.status, 'bulk job: adding users failed: ' + apiMsg(r)); return null; }
    rec.id = r.json.job_id; rec.added = from + part.length; rec.sending = -1; saveState();
    log(`  job ${rec.id}: ${rec.added}/${batch.length} users added`);
  }
  // 2) start it. email_settings defaults to SENDING welcome emails when omitted, so it is always sent explicitly.
  if (!rec.started) {
    await pace('jobstart', 5);
    const r = await api('POST', `/users/v1/users/upsert/jobs/${rec.id}`, { validate_only: validateOnly, email_settings: { send_email: !!plan.options?.sendEmail } });
    if (r.status !== 200) { addErr(where, r.status, `bulk job ${rec.id}: start failed: ` + apiMsg(r)); return null; }
    rec.started = true; saveState();
  }
  // 3) poll with a gentle backoff (JOB_POLL_MS .. 2x), give up after JOB_TIMEOUT_MS but keep the job id so a rerun resumes
  const deadline = Date.now() + JOB_TIMEOUT_MS, cap = JOB_POLL_MS * 2;
  let delay = JOB_POLL_MS, status = '', job = null, lastLine = '';
  for (;;) {
    await pace('jobget', 180);
    const r = await api('GET', `/users/v1/users/upsert/jobs/${rec.id}?limit=1`);
    if (r.status === 404) { delete state.jobs[kind]; saveState(); addErr(where, 404, `bulk job ${rec.id} no longer exists at Mitti; run again to submit it afresh`); return null; }
    if (r.status !== 200 || !r.json?.job) { addErr(where, r.status, `bulk job ${rec.id}: status check failed: ` + apiMsg(r)); return null; }
    job = r.json.job; status = jobStatusOf(job);
    const line = `  job ${rec.id}: ${status} ${jobProgress(job, status)}`;
    if (line !== lastLine) { log(line); lastLine = line; }
    if (JOB_TERMINAL[kind].includes(status)) break;
    if (Date.now() >= deadline) {
      addErr(where, 0, `bulk job ${rec.id} is still ${status} after ${args['job-timeout-min']} min. It keeps running at Mitti. Run the same command again to resume polling it (the job id is in ${args.state}).`);
      return null;
    }
    await sleep(delay); delay = Math.min(cap, Math.ceil(delay * 1.3));
  }
  // 4) read every result page
  const results = [];
  let tok = '', withLimit = true;
  for (let pages = 0; pages < 10000; pages++) {
    await pace('jobget', 180);
    const q = [withLimit ? 'limit=' + RESULT_PAGE : '', tok ? 'next_page_token=' + encodeURIComponent(tok) : ''].filter(Boolean).join('&');
    const r = await api('GET', `/users/v1/users/upsert/jobs/${rec.id}${q ? '?' + q : ''}`);
    if (r.status === 400 && withLimit && !pages) { withLimit = false; continue; } // the page size is not verified against the real API: fall back to its default
    if (r.status !== 200) { addErr(where, r.status, `bulk job ${rec.id}: reading results failed: ` + apiMsg(r)); return null; }
    results.push(...(r.json?.users || []));
    job = r.json?.job || job;
    const next = r.json?.page_token || '';
    if (!next || next === tok) break;
    tok = next;
  }
  // map back to the batch by username (order is not trusted); a user with no result is an error, never a silent success
  const byName = new Map();
  for (const it of results) { const k = String(it.user?.username || '').toLowerCase(); if (k) byName.set(k, it); }
  const items = batch.map((u, i) => {
    const it = byName.get(String(u.body.username).toLowerCase()) || (results.length === batch.length && !results[i]?.user?.username ? results[i] : null);
    if (!it) return { errors: [{ level: 'LEVEL_ERROR', reason: 'REASON_NO_RESULT_IN_JOB', message: `bulk job ${rec.id} returned no result for this user` }] };
    const hasErr = (it.errors || []).some((e) => /ERROR|FATAL/.test(e.level || ''));
    if (/ERRORED/.test(it.operation?.status || '') && !hasErr) return { ...it, errors: [...(it.errors || []), { level: 'LEVEL_ERROR', reason: 'REASON_USER_ERRORED_IN_JOB', message: 'the job marked this user as errored without a reason' }] };
    return it;
  });
  const res = handleResults(batch, items, validateOnly, job?.seat_usage, results.length);
  if (status === 'ERRORED' || status === 'CANCELLED') { addErr(where, 0, `bulk job ${rec.id} ended ${status}${status === 'ERRORED' ? ' (blocking error; per-user reasons are listed when the API gave them)' : ''}`); delete state.jobs[kind]; saveState(); return null; }
  delete state.jobs[kind]; saveState(); // results consumed: a rerun starts clean
  return res;
}
const seatFlags = []; // per-user seat purchase / limit signals from validate_only (seat_usage is not always returned)
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/* ------------------------------------------------------------------- main */
async function main() {
  log(`Host: ${HOST}`);
  if (args.whoami) { // read-only: which organisation does this token belong to?
    const cn = await api('GET', '/share/connections');
    const orgName = (cn.status === 200 ? (cn.json?.groups || []).find((g) => g.type === 'organisation')?.name : '') || '';
    writeFileSync(args.whoami, redact(JSON.stringify({ ok: !!orgName, orgName, host: HOST, status: cn.status, generatedAt: new Date().toISOString() })));
    log(orgName ? `Token reaches organisation "${orgName}".` : `Could not read the organisation (${cn.status}).`);
    return orgName ? 0 : 1;
  }
  log(`Mode: ${args.confirm ? 'WRITE (--confirm)' : 'read-only (no --confirm)'} | plan hash ${planHash} | customer: ${plan?.customer || '-'}`);
  log('Reading account (read-only)...');
  const acct = await readAccount();
  log(`  org ${acct.orgId || '?'}: ${acct.sites.length} sites, ${acct.groups.length} groups, ${acct.users.length} users, ${acct.permissionSets.length} permission sets`);
  if (args.snapshot) {
    const types = await resolveTypes(acct);
    const lb = await api('GET', '/directory/v1/organization/labels');
    const cn = await api('GET', '/share/connections'); // the organisation's own name
    const orgName = (cn.status === 200 ? (cn.json?.groups || []).find((g) => g.type === 'organisation')?.name : '') || '';
    const snap = {
      levelNames: lb.status === 200 ? (lb.json?.custom_labels || {}) : {},
      source: 'runner', orgId: acct.orgId, orgName, host: HOST, generatedAt: new Date().toISOString(), typeIds: types,
      rootLabels: [...new Set(acct.sites.filter((x) => !x.parentId).map((x) => x.label).filter(Boolean))],
      sites: acct.sites.map((x) => ({ id: x.id, name: x.name, description: x.description, parentId: x.parentId, ancestors: x.path.slice(0, -1), members: x.members, path: x.path, label: x.label })),
      groups: acct.groups.map((x) => ({ id: x.id, name: x.name, description: x.description, members: x.members })),
      users: acct.users, permissionSets: acct.permissionSets,
    };
    writeFileSync(args.snapshot, redact(JSON.stringify(snap, null, 1)));
    log(`Snapshot written to ${args.snapshot}: import it in the wizard (Account step).`);
    if (!plan) return 0;
  }
  /* restructure: show the account as it will be after the renames and moves (by id), so the diff does not create a site twice */
  if (STAGES.has('restructure') && Array.isArray(plan?.changes)) {
    const rewrite = (old, np) => { for (const y of acct.sites) if (y.path.length >= old.length && old.every((v, i) => y.path[i] === v)) y.path = [...np, ...y.path.slice(old.length)]; };
    for (const c of plan.changes) {
      const x = acct.sites.find((y) => y.id === c?.id); if (!x) continue;
      const old = x.path.slice();
      if (c.type === 'rename' && c.name) { x.name = c.name; rewrite(old, [...old.slice(0, -1), c.name]); }
      else if (c.type === 'move' && c.newParentId) { const par = acct.sites.find((y) => y.id === c.newParentId); if (par) { rewrite(old, [...par.path, x.name]); x.parentId = par.id; } }
    }
  }
  const b = build(acct);
  report.problems = b.problems;
  report.warnings = b.warnings;
  const newSites = b.sites.filter((s) => s.state === 'new'), newGroups = b.groups.filter((g) => g.state === 'new');
  const newUsers = b.users.filter((u) => u.state === 'new'), oldUsers = b.users.filter((u) => u.state === 'exists');
  const types = await resolveTypes(acct);
  const needSites = STAGES.has('sites') && newSites.length, needGroups = STAGES.has('groups') && newGroups.length;
  if (needSites || needGroups) {
    const reqFields = await requiredFieldsByType();
    for (const [kind, need] of [['site', needSites], ['group', needGroups]]) {
      if (!need) continue;
      if (!types[kind]) { b.problems.push(`Cannot resolve the ${kind} structure type UUID (the org has no ${kind} to read it from). Pass --${kind}-type-id.`); continue; }
      const names = [...new Set(reqFields.filter((f) => f.typeId === types[kind]).map((f) => f.name))];
      if (names.length && args['ignore-required-fields']) b.warnings.push(`New ${kind}s have required custom field(s) ${names.join(', ')}; trying without a value (--ignore-required-fields).`);
      else if (names.length) b.problems.push(`New ${kind}s need a value for required custom field(s): ${names.join(', ')}. The runner cannot supply them. Run without the ${kind}s stage, or make the field optional in the web app.`);
    }
  }
  const parents = new Set(b.sites.map((x) => x.parentKey).filter(Boolean));
  const rootsWithKids = newSites.filter((x) => !x.parentKey && parents.has(x.key) && !x.metaLabel);
  if (needSites && rootsWithKids.length && !ROOT_LABEL)
    b.problems.push(`New root site(s) with children (${rootsWithKids.map((x) => x.name).join(', ')}) need a hierarchy level label, otherwise they default to the lowest level ("location") and cannot have children. Pass --root-label <label> or set rootLabel in the plan (an existing level of your org, for example country or region).`);
  /* optional stage: rename or move sites that already exist (off unless --stages has "restructure"; verified on the test organisation: PUT replaces name/description/fields, POST .../move sets a new parent) */
  const changes = STAGES.has('restructure') ? (Array.isArray(plan?.changes) ? plan.changes : []) : [];
  const hasValue = (f) => Object.keys(f || {}).some((k) => (k === 'value' || (/_value$/.test(k) && k !== 'is_default_value')) && f[k] !== '' && f[k] != null && f[k] !== false);
  const restr = { rename: 0, move: 0, skip: 0, items: [] };
  for (const c of changes) {
    if (!c || !/^[0-9a-f-]{36}$/i.test(String(c.id || '')) || !['rename', 'move'].includes(c.type)) { b.problems.push(`Restructure: invalid change ${JSON.stringify(c).slice(0, 120)}`); continue; }
    const g = await api('GET', '/structures/v1/structures/' + c.id);
    const cur = g.json?.structure;
    if (g.status !== 200 || !cur) { b.problems.push(`Restructure: site ${c.name || c.id} was not found in the account (${g.status}).`); continue; }
    if (c.type === 'rename') {
      if (!c.name) { b.problems.push(`Restructure: rename of "${cur.name}" has no new name.`); continue; }
      if (cur.name === c.name) { restr.skip++; continue; }
      if ((cur.fields || []).some(hasValue)) { b.problems.push(`Restructure: "${cur.name}" has custom field values; a rename replaces them. Rename it in the web app.`); continue; }
      restr.rename++; restr.items.push({ ...c, current: cur.name, description: cur.description || '' });
    } else {
      const viaPath = Array.isArray(c.newParentPath) && c.newParentPath.length;
      if (viaPath && !b.sites.some((x) => x.key === pathKey(c.newParentPath.map((v) => String(v).trim())))) { b.problems.push(`Restructure: the new parent "${c.newParentPath.join(' > ')}" of "${cur.name}" is not in the plan.`); continue; }
      if (!viaPath && !/^[0-9a-f-]{36}$/i.test(String(c.newParentId || ''))) { b.problems.push(`Restructure: move of "${cur.name}" has no valid new parent.`); continue; }
      if (cur.can_move === false) { b.problems.push(`Restructure: "${cur.name}" cannot be moved.`); continue; }
      if (!viaPath && cur.parent_structure_id === c.newParentId) { restr.skip++; continue; }
      restr.move++; restr.items.push({ ...c, current: cur.name });
    }
  }
  /* optional stage "removeold": people the file puts on other sites lose their old DIRECT site memberships (never ones related to a planned site; inherited access is untouched) */
  const removal = { bySite: new Map(), userOf: new Map(), people: 0, memberships: 0, examples: [] };
  if (STAGES.has('removeold')) {
    const members = new Map();
    for (const st of acct.sites.filter((x) => x.members > 0)) {
      for (let off = 0; ;) {
        const r = await api('POST', `/structures/v1/structures/${st.id}/members/list`, { page_size: 1000, offset: off });
        if (r.status !== 200) { b.warnings.push(`Could not list the members of "${st.path.join(' > ')}" (${r.status}); their old memberships are not checked.`); break; }
        const list = r.json?.structure_memberships || [];
        for (const m of list) { const uidx = m.structure_membership?.user_id; if (uidx) (members.get(uidx) || members.set(uidx, new Set()).get(uidx)).add(st.id); }
        off += list.length; if (!list.length || off >= (r.json?.total_membership_count || 0)) break;
      }
    }
    const idOf = new Map(); for (const u of acct.users) { if (u.username) idOf.set(u.username.toLowerCase(), u.id); if (u.email) idOf.set(u.email.toLowerCase(), u.id); }
    const parentOf = new Map(acct.sites.map((x) => [x.id, x.parentId])); const chain = (sid) => { const out = []; for (let p = parentOf.get(sid); p && out.length < 10; p = parentOf.get(p)) out.push(p); return out; };
    const keyId = new Map(b.sites.filter((x) => x.id).map((x) => [x.key, x.id])); const rowByKey = new Map(b.sites.map((x) => [x.key, x]));
    const keyChain = (k) => { const out = []; for (let p = rowByKey.get(k)?.parentKey; p && out.length < 10; p = rowByKey.get(p)?.parentKey) if (keyId.get(p)) out.push(keyId.get(p)); return out; };
    for (const u of b.users) {
      if (u.state !== 'exists' || !u.siteKeys.length) continue;
      const id = idOf.get(u.username.toLowerCase()); const cur = id && members.get(id); if (!cur) continue;
      const wantIds = new Set(u.siteKeys.map((k) => keyId.get(k)).filter(Boolean));
      const wantAnc = new Set(u.siteKeys.flatMap((k) => keyChain(k)));
      const related = (sid) => wantIds.has(sid) || wantAnc.has(sid) || chain(sid).some((a) => wantIds.has(a));
      const drop = [...cur].filter((sid) => !related(sid)); if (!drop.length) continue;
      removal.people++; removal.memberships += drop.length; removal.userOf.set(id, u.username.toLowerCase());
      for (const sid of drop) (removal.bySite.get(sid) || removal.bySite.set(sid, []).get(sid)).push(id);
      if (removal.examples.length < 5) removal.examples.push(`${u.username}: ${drop.map((sid) => acct.sites.find((x) => x.id === sid)?.path.join(' > ')).join('; ')}`);
    }
  }
  const premium = newUsers.filter((u) => u.seat === SEAT + 'PREMIUM').length;
  /* optional stage "fields": user custom fields from columns with no home. Site and group fields cannot be created through the API: they are reported for the hand-off list. */
  const fieldsInfo = { create: [], exists: [], values: 0, manual: [] }; const fieldDefs = [];
  if (STAGES.has('fields') && Array.isArray(plan?.fields) && plan.fields.length) {
    const lr = await api('POST', '/users/v1/fields/list', {});
    if (lr.status !== 200) b.warnings.push(`Could not list the user fields (${lr.status}); they are not checked.`);
    const have = new Map(((lr.json?.fields) || []).filter((f) => f.category !== 'FIELD_CATEGORY_SYSTEM_FIELD').map((f) => [normKey(f.name), f]));
    for (const f of plan.fields) {
      const why = f.place !== 'user' ? `${f.place} fields cannot be created through the API` : !['FIELD_VALUE_TYPE_STRING', 'FIELD_VALUE_TYPE_INTEGER', 'FIELD_VALUE_TYPE_SELECT'].includes(f.type) ? `type ${String(f.type).replace('FIELD_VALUE_TYPE_', '').toLowerCase()} is not supported by the runner yet` : '';
      if (why) { fieldsInfo.manual.push({ name: f.name, place: f.place, type: f.type, why }); continue; }
      const ex = have.get(normKey(f.name)); (ex ? fieldsInfo.exists : fieldsInfo.create).push(f.name);
      fieldsInfo.values += Object.keys(f.values || {}).length; fieldDefs.push({ ...f, existing: ex || null });
    }
  }
  report.summary = { removeOld: { people: removal.people, memberships: removal.memberships, examples: removal.examples }, restructure: { rename: restr.rename, move: restr.move, skip: restr.skip }, host: HOST, org: acct.orgId, stages: [...STAGES], counts: { sites: { plan: b.sites.length, exists: b.sites.length - newSites.length, create: newSites.length }, groups: { plan: b.groups.length, exists: b.groups.length - newGroups.length, create: newGroups.length }, users: { plan: b.users.length, exists: oldUsers.length, create: newUsers.length } }, fullSeatNew: premium, extraSeats: 0, emailSends: !!plan.options?.sendEmail, newRoots: newSites.filter((x) => !x.parentKey).map((x) => ({ name: x.name, label: x.metaLabel || (parents.has(x.key) ? ROOT_LABEL : '') || 'location', levels: x.height })) };
  report.summary.fields = fieldsInfo;
  // Time estimate for the write. Sync: 10 users per call at UPSERT_LIMIT calls per minute (50 users/min by default). Jobs: 2000 users per upload, the work runs at Mitti.
  const writeUsers = STAGES.has('users') ? b.users.filter((u) => !state.usersDone[u.username.toLowerCase()] && (u.state === 'new' || u.siteKeys.length || u.groupKeys.length)).length : 0;
  const estJobs = useJobs(writeUsers);
  const estimate = { mode: estJobs ? 'jobs' : 'sync', users: writeUsers, ...(estJobs ? { uploads: Math.ceil(writeUsers / BULK_CHUNK) } : { minutes: Math.max(writeUsers ? 1 : 0, Math.ceil(writeUsers / (10 * UPSERT_LIMIT))) }) };
  estimate.text = !writeUsers ? 'no users to write' : estJobs ? `runs in the background at Mitti, about ${estimate.uploads} upload${estimate.uploads > 1 ? 's' : ''} of up to ${BULK_CHUNK} users` : `about ${estimate.minutes} minute${estimate.minutes > 1 ? 's' : ''} to apply`;
  report.summary.estimate = estimate; // extra key: bridge.mjs result-doc picks the fields it needs by name, so this does not change the doc the page reads

  log('\nStage A: diff (plan vs live account)');
  log('  item      plan  exists  to create');
  log(`  sites     ${String(b.sites.length).padEnd(5)} ${String(b.sites.length - newSites.length).padEnd(7)} ${newSites.length}`);
  log(`  groups    ${String(b.groups.length).padEnd(5)} ${String(b.groups.length - newGroups.length).padEnd(7)} ${newGroups.length}`);
  log(`  users     ${String(b.users.length).padEnd(5)} ${String(oldUsers.length).padEnd(7)} ${newUsers.length}  (existing users only get additions)`);
  log(`  new users on a full (billable) seat: ${premium}`);
  for (const w of b.warnings) log('  note: ' + w);
  if (b.problems.length) {
    log('\nPLAN PROBLEMS. Stopping, nothing was written:');
    b.problems.forEach((p) => log('  - ' + p));
    writeFileSync(args.out, redact(JSON.stringify(report, null, 1)));
    return 2;
  }

  // manual role CSV (roles need a roleId; handoff rule 6)
  const manual = [];
  const roleDefs = b.roles;
  for (const u of b.users) for (const rn of u.roles) {
    const def = roleDefs.get(normKey(rn));
    if (!def?.roleId && !def?.bySeat) manual.push([rn, u.username, u.siteKeys.map((k) => b.sites.find((s) => s.key === k).path.join(' > ')).join('; ')]);
  }
  if (manual.length) {
    const csvc = (v) => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }; // a leading = + - @ would run as a formula in Excel
    writeFileSync(args['manual-csv'], ['role,username,sites', ...manual.map((r) => r.map(csvc).join(','))].join('\n') + '\n');
    log(`  ${manual.length} role assignment(s) have no roleId: written to ${args['manual-csv']} for manual work in the web app.`);
  }

  // Stage B: validate_only for new users (groups and sites omitted: they may not exist yet)
  log(STAGES.has('users') ? '\nStage B: validate_only for new users (writes nothing)' : '\nStage B: skipped (users are not in --stages)');
  const probes = !STAGES.has('users') ? [] : newUsers.map((u) => ({
    label: u.username,
    body: clean({ username: u.username, first_name: u.first, last_name: u.last, seat_type: u.seat, permission_set: { id: u.ps.id }, status: 'USER_ACTIVE_STATUS_ACTIVE', timezone: u.timezone, password: u.noEmail ? EMAILLESS_PW : '' }),
  }));
  const reqSum = {};
  let usageRaw = null;
  const probeJobs = useJobs(probes.length);
  if (probeJobs) log(`  ${probes.length} users to validate: using a validate-only bulk job (threshold ${BULK_THRESHOLD})`);
  for (const batch of probeJobs ? [probes] : chunk(probes, 10)) {
    const res = await (probeJobs ? upsertJob : upsert)(batch, true);
    if (!res) continue;
    report.validated += res.out.length;
    usageRaw ??= res.seat;
    for (const e of res.seat?.required || []) reqSum[e.key] = (reqSum[e.key] || 0) + Number(e.value || 0);
    log(`  validated ${report.validated}/${probes.length}`);
  }
  report.seat = { required: Object.entries(reqSum).map(([key, value]) => ({ key, value })), firstBatchSeatUsage: usageRaw };
  const usageTotal = Object.values(reqSum).reduce((a, n) => a + n, 0);
  const requiredTotal = Math.max(usageTotal, seatFlags.length);
  report.seat.flags = seatFlags;
  report.summary.extraSeats = requiredTotal;
  log(`  seat_usage.required (sum of per-batch results, may overcount): ${usageTotal ? JSON.stringify(report.seat.required) : 'none returned'}`);
  if (seatFlags.length) {
    const by = {};
    for (const f of seatFlags) by[short(f.seat)] = (by[short(f.seat)] || 0) + 1;
    log(`  SEAT WARNING: ${seatFlags.length} user(s) flagged REASON_SEAT_LIMIT_REACHED (${JSON.stringify(by)}). Example: "${seatFlags[0].message}"`);
  }
  if (report.errors.length) {
    log('  validation errors:');
    printErrors();
  }

  log('\n=== Summary for the human gate ===');
  log(`  host:              ${HOST}`);
  log(`  org:               ${acct.orgId || '?'}`);
  log(`  stages:            ${[...STAGES].join(', ')}`);
  log(`  to create:         ${newSites.length} sites, ${newGroups.length} groups, ${newUsers.length} users${STAGES.has('users') ? '' : ' (users not in this run)'}`);
  if (STAGES.has('removeold')) log(`  old site memberships: ${removal.memberships} to remove for ${removal.people} people${removal.examples.length ? ' (for example ' + removal.examples[0] + ')' : ''}`);
  if (STAGES.has('restructure')) log(`  existing sites:    ${restr.rename} to rename, ${restr.move} to move, ${restr.skip} already as planned`);
  log(`  existing users:    ${oldUsers.length} (additions only, no removals, seat and permission set untouched)`);
  log(`  full-seat users:   ${premium} new`);
  log(`  extra seats needed:${requiredTotal}`);
  log(`  welcome emails:    ${plan.options?.sendEmail ? 'ON' : 'off'}`);
  log(`  time to write:     ${estimate.text}`);

  if (!args.confirm) {
    log('\nRead-only run finished. Nothing was written. Re-run with --confirm after the human says yes.');
    writeFileSync(args.out, redact(JSON.stringify(report, null, 1)));
    return report.errors.length ? 1 : 0;
  }
  if (report.errors.length) { log('\nValidation errors block the write. Fix the plan and re-run.'); writeFileSync(args.out, redact(JSON.stringify(report, null, 1))); return 2; }
  if (requiredTotal > 0 && !(Number(args['ack-seats']) >= requiredTotal)) {
    log(`\nExtra seats are required (${requiredTotal}). Pass --ack-seats ${requiredTotal} once the human has acknowledged the billing impact.`);
    writeFileSync(args.out, redact(JSON.stringify(report, null, 1)));
    return 2;
  }

  /* Stage C: writes */
  log('\nStage C: writing');
  const siteId = { ...state.siteIds }, groupId = { ...state.groupIds };
  for (const s of b.sites) if (s.id) siteId[s.key] = s.id;
  for (const g of b.groups) if (g.id) groupId[g.key] = g.id;
  for (const s of STAGES.has('sites') ? b.sites.filter((x) => x.state === 'new') : []) {
    if (siteId[s.key]) continue;
    if (s.parentKey && !siteId[s.parentKey]) { addErr(`site ${s.path.join(' > ')}`, 0, 'parent was not created'); continue; }
    const r = await api('POST', '/structures/v1/structures', clean({ name: s.name, structure_type_id: types.site, parent_structure_id: s.parentKey ? siteId[s.parentKey] : '', description: s.description, meta_label: !s.parentKey ? (s.metaLabel || (parents.has(s.key) ? ROOT_LABEL : '')) : '' }));
    const id = r.json?.structure?.id;
    if (r.status !== 200 || !id) { addErr(`site ${s.path.join(' > ')}`, r.status, apiMsg(r)); continue; }
    siteId[s.key] = id; state.siteIds[s.key] = id; report.created.sites++;
    if (report.created.sites % 25 === 0) saveState(); // a crash keeps most of the ids, so a rerun does not create them again
  }
  state.stages.sites = 'done'; saveState();
  log(`  sites created: ${report.created.sites}`);
  for (const g of STAGES.has('groups') ? b.groups.filter((x) => x.state === 'new') : []) {
    if (groupId[g.key]) continue;
    const r = await api('POST', '/structures/v1/structures', clean({ name: g.name, structure_type_id: types.group, description: g.description }));
    const id = r.json?.structure?.id;
    if (r.status !== 200 || !id) { addErr(`group ${g.name}`, r.status, apiMsg(r)); continue; }
    groupId[g.key] = id; state.groupIds[g.key] = id; report.created.groups++;
    if (report.created.groups % 25 === 0) saveState();
  }
  state.stages.groups = 'done'; saveState();
  log(`  groups created: ${report.created.groups}`);
  report.restructured = { renamed: 0, moved: 0 };
  for (const c of restr.items) {
    if (c.type === 'rename') {
      const r = await api('PUT', '/structures/v1/structures/' + c.id, { name: c.name, description: c.description || '', fields: [] });
      if (r.status !== 200) { addErr(`rename ${c.current}`, r.status, apiMsg(r)); continue; }
      report.restructured.renamed++;
    } else {
      const pid = Array.isArray(c.newParentPath) && c.newParentPath.length ? siteId[pathKey(c.newParentPath.map((v) => String(v).trim()))] : c.newParentId;
      if (!pid) { addErr(`move ${c.current}`, 0, 'the new parent was not created'); continue; }
      const cur2 = await api('GET', '/structures/v1/structures/' + c.id); if (cur2.json?.structure?.parent_structure_id === pid) { report.restructured.skipped = (report.restructured.skipped || 0) + 1; continue; }
      const r = await api('POST', '/structures/v1/structures/' + c.id + '/move', { new_parent_id: pid });
      if (r.status !== 200) { addErr(`move ${c.current}`, r.status, apiMsg(r)); continue; }
      report.restructured.moved++;
    }
  }
  if (restr.items.length) log(`  existing sites renamed: ${report.restructured.renamed}, moved: ${report.restructured.moved}`);

  // users
  const siteByKey = new Map(b.sites.map((s) => [s.key, s]));
  const todo = [];
  for (const u of STAGES.has('users') ? b.users : []) {
    if (state.usersDone[u.username.toLowerCase()]) continue;
    // a site whose ancestor is also assigned is redundant (the API rejects it)
    const ks = new Set(u.siteKeys);
    const sIds = [...new Set(u.siteKeys)].filter((k) => { for (let p = siteByKey.get(k)?.parentKey; p; p = siteByKey.get(p)?.parentKey) if (ks.has(p)) return false; return true; }).map((k) => siteId[k]);
    const gIds = [...new Set(u.groupKeys)].map((k) => groupId[k]);
    if (sIds.some((x) => !x) || gIds.some((x) => !x)) { addErr(`user ${u.username}`, 0, 'a site or group reference could not be resolved to an ID (its creation failed). User skipped.'); continue; }
    let body;
    if (u.state === 'new') body = clean({ username: u.username, first_name: u.first, last_name: u.last, seat_type: u.seat, permission_set: { id: u.ps.id }, status: 'USER_ACTIVE_STATUS_ACTIVE', timezone: u.timezone, password: u.noEmail ? EMAILLESS_PW : '' });
    else { if (!sIds.length && !gIds.length) continue; body = { username: u.apiUsername || u.username }; }
    // Verified against the real API: the request field is `add` (NOT `add_references`, which is silently ignored).
    if (gIds.length) body.groups = { add: gIds.map((id) => ({ id })) };
    if (sIds.length) body.sites = { add: sIds.map((id) => ({ id })) };
    todo.push({ label: u.username, body, isNew: u.state === 'new', expect: { groups: gIds.length, sites: sIds.length } });
  }
  const uid = Object.fromEntries(b.users.filter((u) => u.id).map((u) => [u.username.toLowerCase(), u.id]));
  Object.assign(uid, state.usersDone);
  const applyJobs = useJobs(todo.length);
  if (applyJobs) log(`  ${todo.length} users to write: using a bulk job (threshold ${BULK_THRESHOLD})`);
  let processed = 0;
  for (const batch of applyJobs ? [todo] : chunk(todo, 10)) {
    const res = await (applyJobs ? upsertJob : upsert)(batch, false);
    if (!res) continue;
    processed += batch.length;
    for (const o of res.out) {
      if (o.id) { uid[o.label.toLowerCase()] = o.id; }
      if (!o.ok) continue;
      state.usersDone[o.label.toLowerCase()] = o.id || uid[o.label.toLowerCase()] || 'ok';
      if (/CREATE/.test(o.op)) report.created.users++; else report.updated.users++;
    }
    saveState();
    log(`  users processed ${processed}/${todo.length}`);
  }
  state.stages.users = 'done'; saveState();

  // user custom fields (stage "fields"): create the missing ones, then set each person's value
  if (fieldDefs.length) {
    report.fields = { created: 0, valuesSet: 0 };
    for (const f of fieldDefs) {
      if (f.existing) continue;
      const opts = f.type === 'FIELD_VALUE_TYPE_SELECT' ? (f.options || []).map((label, i) => ({ label, order: i })) : undefined;
      const r = await api('POST', '/users/v1/fields', clean({ data_type: f.type, name: f.name, description: '', settings: { show_on_profile: !f.hidden, allow_self_update: false }, select_options: opts }));
      if (r.status !== 200 || !r.json?.field?.id) { addErr(`user field ${f.name}`, r.status, apiMsg(r)); continue; }
      f.existing = r.json.field; report.fields.created++;
    }
    for (const u of STAGES.has('users') ? b.users : []) {
      const id = uid[u.username.toLowerCase()]; if (!id) continue; const attrs = [];
      for (const f of fieldDefs) {
        const val = (f.values || {})[u.username.toLowerCase()]; if (val == null || !f.existing?.id) continue;
        if (f.type === 'FIELD_VALUE_TYPE_SELECT') { const opt = (f.existing.select_options || []).find((x) => normKey(x.label) === normKey(val)); if (opt) attrs.push({ field_id: f.existing.id, attribute_values: [{ uuid_value: opt.id }] }); }
        else attrs.push({ field_id: f.existing.id, attribute_values: [{ string_value: String(val) }] });
      }
      if (!attrs.length) continue;
      // Scale: one call per user. At 15,000 users that is 15,000 calls; "other" endpoints allow 800/min, so paced to 700/min this is about 21 minutes.
      await paceOther();
      const r = await api('POST', `/users/v1/users/${id}/attributes`, { attributes: attrs });
      if (r.status !== 200) { addErr(`user fields for ${u.username}`, r.status, apiMsg(r)); continue; }
      report.fields.valuesSet += attrs.length;
      if (report.fields.valuesSet % 1000 === 0) log(`  user field values set: ${report.fields.valuesSet}`);
    }
    log(`  user fields created: ${report.fields.created}, values set: ${report.fields.valuesSet}`);
  }

  // role assignments (only roles with a roleId)
  const byRole = {};
  const rolesDoneSet = new Set(state.rolesDone); // a Set: includes() on the array was quadratic at 15,000 users
  for (const u of STAGES.has('roles') ? b.users : []) {
    const id = uid[u.username.toLowerCase()];
    if (!id) continue;
    for (const rn of u.roles) {
      const rid = roleDefs.get(normKey(rn))?.roleId;
      if (!rid) continue;
      const sids = u.siteKeys.map((k) => siteId[k]).filter(Boolean);
      for (let i = 0; i < sids.length; i += 10) {
        const tag = `${rid}|${id}|${sids.slice(i, i + 10).join(',')}`;
        if (rolesDoneSet.has(tag)) continue;
        (byRole[rid] ||= []).push({ tag, pair: { user_id: id, structure_ids: sids.slice(i, i + 10) } });
      }
    }
  }
  for (const [rid, items] of Object.entries(byRole)) {
    // one request per "round" so a user never appears twice in the same request
    // Scale: 100 pairs per call, so 15,000 users is about 150 calls per role (paced under the 800/min limit). Rounds use a Set per round: the old scan was quadratic.
    const rounds = [];
    for (const it of items) { const r = rounds.find((x) => !x.ids.has(it.pair.user_id)); if (r) { r.ids.add(it.pair.user_id); r.items.push(it); } else rounds.push({ ids: new Set([it.pair.user_id]), items: [it] }); }
    for (const rd of rounds) for (const part of chunk(rd.items, 100)) {
      await paceOther();
      const r = await api('POST', `/structures/v1/roles/${encodeURIComponent(rid)}/members`, { user_structure_pairs: part.map((p) => p.pair) });
      if (r.status !== 200) { addErr(`role ${rid}`, r.status, apiMsg(r)); continue; }
      const errs = r.json?.errors || [];
      for (const e of errs) addErr(`role assignment ${e.user_name || e.user_id}`, 200, e.reason || e.message || JSON.stringify(e));
      report.roleAssignments += (r.json?.structure_memberships || []).length;
      if (!errs.length) { state.rolesDone.push(...part.map((p) => p.tag)); saveState(); }
    }
  }
  state.stages.roles = 'done'; saveState();
  report.removed = 0;
  if (STAGES.has('removeold')) {
    // Only for people whose new write succeeded: a person whose write failed or was skipped keeps their old sites, so nobody ends up with no access.
    const written = (id) => !!state.usersDone[removal.userOf.get(id)];
    let kept = 0;
    for (const [sid, all] of removal.bySite) {
      const ids = all.filter(written); kept += all.length - ids.length;
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        const r = await api('POST', `/structures/v1/structures/${sid}/members/remove`, { user_ids: chunk });
        if (r.status !== 200) { addErr(`remove old memberships (${acct.sites.find((x) => x.id === sid)?.path.join(' > ')})`, r.status, apiMsg(r)); continue; }
        const bad = (r.json?.errors || []).length; report.removed += chunk.length - bad;
        if (bad) addErr(`remove old memberships (${acct.sites.find((x) => x.id === sid)?.path.join(' > ')})`, 0, JSON.stringify(r.json.errors).slice(0, 200));
      }
    }
    log(`  old site memberships removed: ${report.removed}`);
    if (kept) log(`  old memberships kept for ${kept} membership(s): the new write for that person did not succeed`);
  }

  log(`  users created: ${report.created.users}, updated: ${report.updated.users}, role assignments: ${report.roleAssignments}`);
  writeFileSync(args.out, redact(JSON.stringify(report, null, 1)));
  if (report.errors.length) { log('\nErrors:'); printErrors(); }
  log(`\nReport written to ${args.out}`);
  return report.errors.length ? 1 : 0;
}

function clean(o) { return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null)); }
function printErrors() {
  const g = {};
  for (const e of report.errors) (g[e.reason || e.message.slice(0, 80)] ||= []).push(e.where);
  for (const [k, w] of Object.entries(g)) log(`  ${k}: ${w.length} (${w.slice(0, 5).join(', ')}${w.length > 5 ? ', ...' : ''})`);
}

main().then((c) => process.exit(c), (e) => {
  console.error(redact(e.stack || e.message));
  try { report.errors.push({ where: 'run', status: 0, message: redact(String(e.message || e)).slice(0, 300) }); writeFileSync(args.out, redact(JSON.stringify(report, null, 1))); console.error(`Partial report written to ${args.out}`); } catch { /* the failure happened before the report existed */ }
  process.exit(1);
});
