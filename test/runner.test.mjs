import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startMock } from './mock-mitti.mjs';

const RUNNER = resolve('runner.mjs');
const TOKEN = 'tok-' + 'SECRET-DO-NOT-LEAK-' + Math.random().toString(36).slice(2);

const basePlan = (over = {}) => ({
  schema: 'mitti-onboarding-plan/1', mode: 'new', customer: 'Test Co', apiBase: 'https://api.mitti.com',
  sites: [{ path: ['France'] }, { path: ['France', 'Dagneux'] }, { path: ['Depot 10'] }, { path: ['Depot 11'] }, { path: ['Zone A'] }, { path: ['Zone B'] }],
  groups: [{ name: 'Maintenance', description: 'Maintenance team' }, { name: 'Quality Assurance', description: 'QA' }],
  roles: [{ name: 'Site Supervisor', description: 'x', permissions: ['PERMISSION_TYPE_VIEW_USERS'], roleId: '' }],
  seats: { permissionSetByseat: { PREMIUM: 'Standard', LITE: 'Basic', COLLABORATOR: 'Guest', EMAILLESS: 'Guest' } },
  users: [
    { username: 'ann@example.com', first: 'Ann', last: 'A', seat: 'SUBSCRIPTION_SEAT_TYPE_PREMIUM', timezone: 'Europe/Paris', groups: ['Maintenance'], sites: ['France > Dagneux'], roles: [] },
    { username: 'bob@example.com', first: 'Bob', last: 'B', seat: 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', groups: ['Quality Assurance'], sites: ['Depot 10', 'Depot 11'], roles: [] },
  ],
  options: { sendEmail: false }, ...over,
});

async function run(mock, plan, flags = [], dir = mkdtempSync(join(tmpdir(), 'runner-')), token = TOKEN, extraEnv = {}) {
  const planPath = join(dir, 'plan.json');
  writeFileSync(planPath, JSON.stringify(plan));
  const argv = [RUNNER, ...(flags.includes('--no-plan') ? [] : ['--plan', planPath]), '--host', mock.url, '--state', join(dir, 'state.json'), '--out', join(dir, 'report.json'), '--manual-csv', join(dir, 'manual.csv'), ...(flags.includes('--no-root-label') ? [] : ['--root-label', 'country']), ...(flags.includes('--no-type-flags') ? [] : ['--site-type-id', 'uuid-site', '--group-type-id', 'uuid-group']), ...flags.filter((f) => !['--no-type-flags', '--no-root-label', '--no-plan'].includes(f))];
  const p = spawn('node', argv, { env: { ...process.env, MITTI_TOKEN: token, ...extraEnv } });
  let out = '', err = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
  const code = await new Promise((r) => p.on('close', r));
  const report = existsSync(join(dir, 'report.json')) ? JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) : null;
  return { code, out, err, report, dir };
}
const fresh = (opts = {}) => startMock({ token: TOKEN, ...opts });

test('dry run prints counts, validates, and writes nothing', async () => {
  const m = await fresh();
  const r = await run(m, basePlan());
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /sites\s+6\s+0\s+6/);
  assert.match(r.out, /to create:\s+6 sites, 2 groups, 2 users/);
  assert.equal(m.db.log.length, 0, 'no write calls');
  assert.equal(m.db.sites.length + m.db.groups.length + m.db.users.length, 0);
  assert.equal(r.report.mode, 'validate');
  assert.equal(r.report.validated, 2);
  await m.close();
});

test('search uses the verified request shape (page_size <= 100, structure_type object)', async () => {
  const m = await fresh();
  await run(m, basePlan());
  const s = m.db.hits.filter((h) => h.path.endsWith('/structures/search'));
  assert.ok(s.length >= 2);
  for (const h of s) { assert.ok(h.body.structure_type.system_structure_type); assert.ok(h.body.params.page.page_size <= 100); }
  await m.close();
});

test('confirmed run creates the exact tree, groups and users; rerun changes nothing', async () => {
  const m = await fresh();
  const dir = mkdtempSync(join(tmpdir(), 'runner-'));
  const r1 = await run(m, basePlan(), ['--confirm'], dir);
  assert.equal(r1.code, 0, r1.out + r1.err);
  assert.deepEqual(r1.report.created, { sites: 6, groups: 2, users: 2 });
  const dag = m.db.sites.find((s) => s.name === 'Dagneux');
  assert.equal(m.db.sites.find((s) => s.id === dag.parent).name, 'France');
  assert.equal(m.db.sites.length, 6);
  const ann = m.db.users.find((u) => u.username === 'ann@example.com');
  assert.deepEqual(ann.sites, [dag.id]);
  assert.equal(ann.groups.length, 1);
  assert.equal(m.db.users.find((u) => u.username === 'bob@example.com').sites.length, 2);
  const writes = m.db.log.length;
  // second run, fresh state file: relies purely on live-account recomputation
  const r2 = await run(m, basePlan(), ['--confirm']);
  assert.equal(r2.code, 0, r2.out + r2.err);
  assert.deepEqual(r2.report.created, { sites: 0, groups: 0, users: 0 });
  assert.equal(m.db.sites.length, 6); assert.equal(m.db.groups.length, 2); assert.equal(m.db.users.length, 2);
  assert.ok(m.db.log.filter((l) => l.path.endsWith('/structures')).length === 8, 'no structure created twice');
  assert.ok(writes >= 8);
  await m.close();
});

test('migration: additions only, never removals, seat and permission set omitted for existing users', async () => {
  const m = await fresh();
  const fr = m.seed('site', 'France', '', 'country');
  const g = m.seed('group', 'Maintenance');
  const ann = m.seedUser('ann@example.com', { seat: 'SUBSCRIPTION_SEAT_TYPE_PREMIUM', groups: [g.id] });
  const r = await run(m, basePlan(), ['--confirm']);
  assert.equal(r.code, 0, r.out + r.err);
  const bodies = m.db.log.filter((l) => l.path.endsWith('/upsert')).flatMap((l) => l.body.users.map((u) => u.user));
  assert.ok(!JSON.stringify(m.db.log).includes('remove_references'), 'never sends remove_references');
  const annBody = bodies.find((b) => b.username === 'ann@example.com');
  assert.ok(annBody && !('seat_type' in annBody) && !('permission_set' in annBody) && !('status' in annBody));
  assert.equal(m.db.sites.filter((s) => s.name === 'France').length, 1, 'existing site matched, not recreated');
  assert.equal(r.report.created.users, 1, 'only bob created');
  assert.equal(r.report.updated.users, 1);
  assert.ok(ann.groups.length >= 1);
  assert.ok(fr);
  await m.close();
});

test('names that look like IDs or contain quotes/pipes are refused before any write', async () => {
  const m = await fresh();
  for (const bad of ['Dagneux||location_94ff093598a04f12', 'Site "A"', 'ST0045', 'Plant 1234567', 'Depot | Leeds']) {
    const r = await run(m, basePlan({ sites: [{ path: ['France', bad] }] }), ['--confirm']);
    assert.equal(r.code, 2, bad + '\n' + r.out);
    assert.match(r.out, /PLAN PROBLEMS/);
  }
  assert.equal(m.db.log.length, 0);
  await m.close();
});

test('a group named after a site stops the run', async () => {
  const m = await fresh();
  const r = await run(m, basePlan({ groups: [{ name: 'Dagneux', description: '' }] , users: []}), ['--confirm']);
  assert.equal(r.code, 2);
  assert.match(r.out, /named after a site/);
  assert.equal(m.db.log.length, 0);
  await m.close();
});

test('unmatched site or group reference is an explicit error, not silently dropped', async () => {
  const m = await fresh();
  const plan = basePlan();
  plan.users[0].sites = ['Nowhere > Land']; plan.users[1].groups = ['Ghost'];
  const r = await run(m, plan, ['--confirm']);
  assert.equal(r.code, 2);
  assert.match(r.out, /site "Nowhere > Land" is not in the plan/);
  assert.match(r.out, /group "Ghost" is not in the plan/);
  assert.equal(m.db.log.length, 0);
  await m.close();
});

test('seat gate: extra seats needed blocks the write until acknowledged', async () => {
  const m = await fresh({ freeSeats: 0 });
  const blocked = await run(m, basePlan(), ['--confirm']);
  assert.equal(blocked.code, 2, blocked.out);
  assert.match(blocked.out, /--ack-seats 1/);
  assert.equal(m.db.log.length, 0);
  const ok = await run(m, basePlan(), ['--confirm', '--ack-seats', '1']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.equal(ok.report.created.users, 2);
  await m.close();
});

test('role assignment uses roleId; roles without roleId go to a CSV', async () => {
  const m = await fresh();
  const plan = basePlan();
  plan.roles = [{ name: 'Site Supervisor', description: 'x', permissions: [], roleId: 'role-123' }, { name: 'Auditor', description: 'y', permissions: [], roleId: '' }];
  plan.users[0].roles = ['Site Supervisor', 'Auditor'];
  const dir = mkdtempSync(join(tmpdir(), 'runner-'));
  const r = await run(m, plan, ['--confirm'], dir);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(m.db.roleMembers.length, 1);
  assert.equal(m.db.roleMembers[0].role, 'role-123');
  assert.equal(r.report.roleAssignments, 1);
  assert.match(readFileSync(join(dir, 'manual.csv'), 'utf8'), /Auditor,ann@example.com,France > Dagneux/);
  await m.close();
});

test('60 users: upsert rate limit is respected (proactive pacing)', async () => {
  const m = await fresh({ upsertLimit: 3, windowMs: 1000 });
  const users = Array.from({ length: 60 }, (_, i) => ({ username: `u${String(i).padStart(3, '0')}@example.com`, seat: 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', groups: [], sites: [], roles: [] }));
  const r = await run(m, basePlan({ users }), ['--confirm', '--upsert-limit', '3', '--rate-window-ms', '1000']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(m.db.users.length, 60);
  assert.ok(!/rate limited/.test(r.out), 'pacing avoided 429s');
  await m.close();
});

test('60 users: 429 responses are retried using x-ratelimit-reset', async () => {
  const m = await fresh({ upsertLimit: 3, windowMs: 1000 });
  const users = Array.from({ length: 60 }, (_, i) => ({ username: `v${String(i).padStart(3, '0')}@example.com`, seat: 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', groups: [], sites: [], roles: [] }));
  const r = await run(m, basePlan({ users }), ['--confirm', '--upsert-limit', '1000']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(m.db.users.length, 60);
  assert.match(r.out, /rate limited/);
  await m.close();
});

test('resume: a state file from the same plan is reused; a different plan is refused', async () => {
  const m = await fresh();
  const dir = mkdtempSync(join(tmpdir(), 'runner-'));
  const r1 = await run(m, basePlan(), ['--confirm'], dir);
  assert.equal(r1.code, 0);
  const st = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
  assert.equal(st.stages.users, 'done');
  assert.equal(Object.keys(st.usersDone).length, 2);
  const r2 = await run(m, basePlan({ customer: 'Other' }), ['--confirm'], dir);
  assert.equal(r2.code, 2);
  await m.close();
});

test('the token never appears in stdout, stderr, report or state', async () => {
  const m = await fresh();
  const dir = mkdtempSync(join(tmpdir(), 'runner-'));
  const r = await run(m, basePlan(), ['--confirm'], dir);
  assert.ok(![r.out, r.err].some((s) => s.includes(TOKEN)));
  for (const f of readdirSync(dir)) assert.ok(!readFileSync(join(dir, f), 'utf8').includes(TOKEN), f);
  // wrong token: error output must not echo it either
  const bad = await run(m, basePlan(), [], undefined, 'wrong-' + TOKEN);
  assert.notEqual(bad.code, 0);
  assert.ok(!(bad.out + bad.err).includes('wrong-' + TOKEN));
  await m.close();
});

test('email-less users: validate surfaces a username-format rejection instead of writing', async () => {
  const m = await fresh({ strictUsername: true });
  const plan = basePlan({ users: [{ username: 'm001', emailless: true, seat: 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', groups: [], sites: [], roles: [] }] });
  const r = await run(m, plan, ['--confirm'], undefined, TOKEN, { MITTI_EMAILLESS_PASSWORD: 'Some-Default-Pw-1!' });
  assert.equal(r.code, 2);
  assert.match(r.out, /REASON_INVALID_USERNAME_FORMAT/);
  assert.equal(m.db.log.length, 0);
  await m.close();
});

test('seat purchase signalled only as per-user INFO (no seat_usage) still blocks the write until acknowledged', async () => {
  const m = await fresh({ seatInfoMode: true, freeSeats: 0 });
  const blocked = await run(m, basePlan(), ['--confirm']);
  assert.equal(blocked.code, 2, blocked.out);
  assert.match(blocked.out, /SEAT WARNING: 2 user/);
  assert.match(blocked.out, /--ack-seats 2/);
  assert.equal(m.db.log.length, 0, 'nothing written');
  assert.equal(blocked.report.seat.flags.length, 2);
  const ok = await run(m, basePlan(), ['--confirm', '--ack-seats', '2']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.equal(ok.report.created.users, 2);
  await m.close();
});

test('--stages sites,groups writes only structures: no users, no validate, no seat gate', async () => {
  const m = await fresh({ freeSeats: 0, seatInfoMode: true });
  const r = await run(m, basePlan(), ['--confirm', '--stages', 'sites,groups']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(r.report.created, { sites: 6, groups: 2, users: 0 });
  assert.equal(m.db.users.length, 0);
  assert.ok(!m.db.hits.some((h) => h.path.endsWith('/upsert')), 'upsert never called');
  await m.close();
});

test('email-less users need MITTI_EMAILLESS_PASSWORD; it is sent but never leaked', async () => {
  const PW = 'Pw-' + Math.random().toString(36).slice(2) + '-Zz9!';
  const plan = basePlan({ users: [{ username: 'm001', emailless: true, seat: 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', groups: [], sites: [], roles: [] }] });
  const m = await fresh();
  const no = await run(m, plan, ['--confirm']);
  assert.equal(no.code, 2); assert.match(no.out, /needs a password/); assert.equal(m.db.log.length, 0);
  const dir = mkdtempSync(join(tmpdir(), 'runner-'));
  const ok = await run(m, plan, ['--confirm'], dir, TOKEN, { MITTI_EMAILLESS_PASSWORD: PW });
  assert.equal(ok.code, 0, ok.out + ok.err);
  const sent = m.db.log.filter((l) => l.path.endsWith('/upsert')).flatMap((l) => l.body.users.map((u) => u.user)).find((u) => u.username === 'm001');
  assert.equal(sent.password, PW);
  assert.ok(![ok.out, ok.err].some((s) => s.includes(PW)));
  for (const f of readdirSync(dir)) assert.ok(!readFileSync(join(dir, f), 'utf8').includes(PW), f);
  await m.close();
});

test('type UUIDs are discovered from existing structures; an empty org needs the flags', async () => {
  const m = await fresh();
  const empty = await run(m, basePlan(), ['--confirm', '--no-type-flags']);
  assert.equal(empty.code, 2); assert.match(empty.out, /--site-type-id/); assert.equal(m.db.log.length, 0);
  m.seed('site', 'Existing Site'); m.seed('group', 'Existing Group');
  const found = await run(m, basePlan(), ['--confirm', '--no-type-flags']);
  assert.equal(found.code, 0, found.out + found.err);
  assert.equal(found.report.created.sites, 6);
  await m.close();
});

test('a required custom field on the group type blocks group creation but not sites-only runs', async () => {
  const m = await fresh({ requiredGroupField: true });
  const blocked = await run(m, basePlan(), ['--confirm']);
  assert.equal(blocked.code, 2); assert.match(blocked.out, /required custom field\(s\): Region/); assert.equal(m.db.log.length, 0);
  const sitesOnly = await run(m, basePlan(), ['--confirm', '--stages', 'sites']);
  assert.equal(sitesOnly.code, 0, sitesOnly.out + sitesOnly.err);
  assert.equal(m.db.groups.length, 0); assert.equal(m.db.sites.length, 6);
  await m.close();
});

test('a new root site with children needs --root-label; the label is sent on the root only', async () => {
  const m = await fresh();
  const no = await run(m, basePlan(), ['--confirm', '--no-root-label']);
  assert.equal(no.code, 2); assert.match(no.out, /--root-label/); assert.equal(m.db.log.length, 0);
  const ok = await run(m, basePlan(), ['--confirm']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  const posts = m.db.log.filter((l) => l.path.endsWith('/structures') && l.body.structure_type_id === 'uuid-site').map((l) => l.body);
  assert.equal(posts.find((b) => b.name === 'France').meta_label, 'country');
  assert.ok(!('meta_label' in posts.find((b) => b.name === 'Dagneux')));
  assert.ok(!('meta_label' in posts.find((b) => b.name === 'Depot 10')), 'roots without children keep the default');
  await m.close();
});

test('--ignore-required-fields lets the create be attempted and surfaces the API error if it fails', async () => {
  const m = await fresh({ requiredGroupField: true });
  const r = await run(m, basePlan(), ['--confirm', '--stages', 'groups', '--ignore-required-fields']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /required field missing/);
  assert.equal(m.db.groups.length, 0);
  await m.close();
});

test('references use groups.add / sites.add (the real API ignores add_references)', async () => {
  const m = await fresh();
  const r = await run(m, basePlan(), ['--confirm']);
  assert.equal(r.code, 0, r.out + r.err);
  const bodies = m.db.log.filter((l) => l.path.endsWith('/upsert')).flatMap((l) => l.body.users.map((u) => u.user));
  assert.ok(bodies.some((b) => b.groups?.add?.length && b.sites?.add?.length));
  assert.ok(!JSON.stringify(bodies).includes('add_references'));
  assert.equal(r.report.warnings.filter((w) => /may not have been applied/.test(w)).length, 0);
  await m.close();
});

test('a weak email-less default password is refused before any call', async () => {
  const m = await fresh();
  const plan = basePlan({ users: [{ username: 'm001', emailless: true, seat: 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', groups: [], sites: [], roles: [] }] });
  const r = await run(m, plan, ['--confirm'], undefined, TOKEN, { MITTI_EMAILLESS_PASSWORD: 'password' });
  assert.equal(r.code, 2); assert.match(r.out, /too weak/); assert.equal(m.db.log.length, 0);
  await m.close();
});

test('--snapshot without a plan writes the account snapshot for the wizard and nothing else', async () => {
  const m = await fresh();
  const fr = m.seed('site', 'Region One', '', 'country'); m.seed('site', 'Town', fr.id, 'state'); m.seed('group', 'Maintenance'); m.seedUser('a@example.com');
  const dir = mkdtempSync(join(tmpdir(), 'runner-'));
  const snapPath = join(dir, 'mitti-account.json');
  const r = await run(m, basePlan(), ['--no-plan', '--snapshot', snapPath, '--no-type-flags'], dir);
  assert.equal(r.code, 0, r.out + r.err);
  const snap = JSON.parse(readFileSync(snapPath, 'utf8'));
  assert.equal(snap.sites.length, 2); assert.equal(snap.groups.length, 1); assert.equal(snap.users.length, 1);
  assert.deepEqual(snap.sites.find((x) => x.name === 'Town').path, ['Region One', 'Town']);
  assert.equal(snap.typeIds.site, 'uuid-site'); assert.equal(snap.orgId, 'org-test'); assert.equal(snap.orgName, 'Test Org Ltd'); assert.ok(snap.permissionSets.length);
  assert.equal(m.db.log.length, 0);
  assert.ok(!readFileSync(snapPath, 'utf8').includes(TOKEN));
  await m.close();
});

test('rootLabel in the plan is used when --root-label is not passed', async () => {
  const m = await fresh();
  const r = await run(m, basePlan({ rootLabel: 'region' }), ['--confirm', '--no-root-label']);
  assert.equal(r.code, 0, r.out + r.err);
  const fr = m.db.log.filter((l) => l.path.endsWith('/structures')).map((l) => l.body).find((b) => b.name === 'France');
  assert.equal(fr.meta_label, 'region');
  await m.close();
});

test('levels: a new top-level site takes the level from the plan, and the deepest site lands on level 5 (location)', async () => {
  const m = await fresh();
  const plan = basePlan({ sites: [{ path: ['Spain'], metaLabel: 'area' }, { path: ['Spain', 'Madrid'], metaLabel: 'location' }], groups: [], users: [], rootLabel: undefined });
  const r = await run(m, plan, ['--confirm', '--no-root-label']);
  assert.equal(r.code, 0, r.out + r.err);
  const spain = m.db.log.filter((l) => l.path.endsWith('/structures')).map((l) => l.body).find((b) => b.name === 'Spain');
  assert.equal(spain.meta_label, 'area');
  assert.equal(m.db.sites.find((s) => s.name === 'Spain').label, 'area');
  assert.equal(m.db.sites.find((s) => s.name === 'Madrid').label, 'location', 'the child lands on the Site level');
  assert.deepEqual(r.report.summary.newRoots, [{ name: 'Spain', label: 'area', levels: 2 }]);
  await m.close();
});

test('levels: a plan whose level and depth go below the Site level is refused before any write', async () => {
  const m = await fresh();
  const plan = basePlan({ sites: [{ path: ['A'], metaLabel: 'region' }, { path: ['A', 'B'] }, { path: ['A', 'B', 'C'] }, { path: ['A', 'B', 'C', 'D'] }], groups: [], users: [] });
  const r = await run(m, plan, ['--confirm']);
  assert.equal(r.code, 2); assert.match(r.out, /goes below the Site level/); assert.equal(m.db.log.length, 0);
  const bad = await run(m, basePlan({ sites: [{ path: ['Z'], metaLabel: 'planet' }], groups: [], users: [] }), ['--confirm']);
  assert.equal(bad.code, 2); assert.match(bad.out, /unknown level "planet"/);
  await m.close();
});

test('levels: a new site cannot be added under an existing site that is already at the Site level', async () => {
  const m = await fresh();
  m.seed('site', 'Depot', '', 'location');
  const r = await run(m, basePlan({ sites: [{ path: ['Depot'] }, { path: ['Depot', 'Bay 1'] }], groups: [], users: [] }), ['--confirm']);
  assert.equal(r.code, 2); assert.match(r.out, /would go below the Site level: its parent "Depot" is at level 5 \(location\)/);
  assert.equal(m.db.log.length, 0);
  // under an existing area (level 4) one more level is fine
  const m2 = await fresh(); m2.seed('site', 'Zone', '', 'area');
  const ok = await run(m2, basePlan({ sites: [{ path: ['Zone'] }, { path: ['Zone', 'Plant'] }], groups: [], users: [] }), ['--confirm']);
  assert.equal(ok.code, 0, ok.out + ok.err); assert.equal(m2.db.sites.find((s) => s.name === 'Plant').label, 'location');
  await m.close(); await m2.close();
});

test('snapshot includes this account\'s own level names', async () => {
  const m = await fresh(); m.seed('site', 'Top', '', 'country');
  const dir = mkdtempSync(join(tmpdir(), 'runner-')); const snapPath = join(dir, 'a.json');
  const r = await run(m, basePlan(), ['--no-plan', '--snapshot', snapPath, '--no-type-flags'], dir);
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(JSON.parse(readFileSync(snapPath, 'utf8')).levelNames, { country: 'Company', location: 'Dealer' });
  await m.close();
});

/* ---- optional stage: rename / move existing sites (verified on the test organisation: PUT replaces, POST .../move) ---- */
test('restructure: off by default, so changes in the plan are ignored', async () => {
  const m = await fresh(); const a = m.seed('site', 'Old Name', '', 'region');
  const r = await run(m, basePlan({ sites: [], groups: [], users: [], changes: [{ type: 'rename', id: a.id, name: 'New Name' }] }), ['--confirm']);
  assert.equal(r.code, 0, r.out + r.err); assert.equal(m.db.sites[0].name, 'Old Name'); assert.equal(m.db.log.length, 0);
  await m.close();
});
test('restructure: dry run lists the renames and moves and writes nothing', async () => {
  const m = await fresh(); const a = m.seed('site', 'Old Name', '', 'region'), p = m.seed('site', 'Parent', '', 'region'), c = m.seed('site', 'Child', a.id, 'region');
  const plan = basePlan({ sites: [], groups: [], users: [], changes: [{ type: 'rename', id: a.id, name: 'New Name' }, { type: 'move', id: c.id, newParentId: p.id }] });
  const r = await run(m, plan, ['--stages', 'sites,restructure']);
  assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /existing sites:\s+1 to rename, 1 to move/);
  assert.equal(m.db.log.length, 0); assert.equal(r.report.summary.restructure.rename, 1);
  await m.close();
});
test('restructure: --confirm renames and moves, and a second run changes nothing', async () => {
  const m = await fresh(); const a = m.seed('site', 'Old Name', '', 'region'), p = m.seed('site', 'Parent', '', 'region'), c = m.seed('site', 'Child', a.id, 'region');
  const plan = basePlan({ sites: [], groups: [], users: [], changes: [{ type: 'rename', id: a.id, name: 'New Name' }, { type: 'move', id: c.id, newParentId: p.id }] });
  const r = await run(m, plan, ['--stages', 'sites,restructure', '--confirm']);
  assert.equal(r.code, 0, r.out + r.err); assert.equal(m.db.sites.find((x) => x.id === a.id).name, 'New Name'); assert.equal(m.db.sites.find((x) => x.id === c.id).parent, p.id);
  assert.deepEqual(r.report.restructured, { renamed: 1, moved: 1 });
  const before = m.db.log.length; const r2 = await run(m, plan, ['--stages', 'sites,restructure', '--confirm']);
  assert.equal(r2.code, 0, r2.out + r2.err); assert.equal(m.db.log.length, before, 'second run writes nothing'); assert.match(r2.out, /2 already as planned/);
  await m.close();
});
test('restructure: a rename that would replace custom field values is refused, an unknown id too', async () => {
  const m = await fresh(); const a = m.seed('site', 'Has Fields', '', 'region'); a.fieldValue = true;
  const r = await run(m, basePlan({ sites: [], groups: [], users: [], changes: [{ type: 'rename', id: a.id, name: 'X' }] }), ['--stages', 'restructure', '--confirm']);
  assert.equal(r.code, 2); assert.match(r.out, /has custom field values/); assert.equal(m.db.sites[0].name, 'Has Fields');
  const r2 = await run(m, basePlan({ sites: [], groups: [], users: [], changes: [{ type: 'move', id: '00000000-0000-4000-8000-000000000000', newParentId: a.id }] }), ['--stages', 'restructure', '--confirm']);
  assert.equal(r2.code, 2); assert.match(r2.out, /was not found/);
  await m.close();
});
test('restructure: a moved site is matched, not created again (the diff sees the account after the moves)', async () => {
  const m = await fresh(); const p = m.seed('site', 'Iberia', '', 'region'), c = m.seed('site', 'Madrid', '', 'region');
  const plan = basePlan({ sites: [{ path: ['Iberia'], metaLabel: 'region' }, { path: ['Iberia', 'Madrid'] }], groups: [], users: [], changes: [{ type: 'move', id: c.id, newParentId: p.id }] });
  const dry = await run(m, plan, ['--stages', 'sites,restructure']);
  assert.equal(dry.code, 0, dry.out + dry.err); assert.match(dry.out, /to create:\s+0 sites/); assert.match(dry.out, /1 to move/);
  const w = await run(m, plan, ['--stages', 'sites,restructure', '--confirm']);
  assert.equal(w.code, 0, w.out + w.err); assert.equal(m.db.sites.length, 2, 'no duplicate Madrid'); assert.equal(m.db.sites.find((x) => x.id === c.id).parent, p.id);
  await m.close();
});
test('restructure: existing top-level sites move under a new top site created in the same run', async () => {
  const m = await fresh(); const a = m.seed('site', 'North', '', 'region'), b2 = m.seed('site', 'South', '', 'region');
  const plan = basePlan({ sites: [{ path: ['Acme'], metaLabel: 'country' }], groups: [], users: [], changes: [{ type: 'move', id: a.id, newParentPath: ['Acme'] }, { type: 'move', id: b2.id, newParentPath: ['Acme'] }] });
  const w = await run(m, plan, ['--stages', 'sites,restructure', '--confirm']);
  assert.equal(w.code, 0, w.out + w.err);
  const acme = m.db.sites.find((x) => x.name === 'Acme'); assert.ok(acme);
  assert.equal(m.db.sites.find((x) => x.id === a.id).parent, acme.id); assert.equal(m.db.sites.find((x) => x.id === b2.id).parent, acme.id);
  assert.deepEqual(w.report.restructured, { renamed: 0, moved: 2 });
  const m2 = await fresh(); const x2 = m2.seed('site', 'North', '', 'region');
  const bad = await run(m2, basePlan({ sites: [], groups: [], users: [], changes: [{ type: 'move', id: x2.id, newParentPath: ['Nowhere'] }] }), ['--stages', 'restructure']);
  assert.equal(bad.code, 2); assert.match(bad.out, /is not in the plan/); await m2.close();
  await m.close();
});

/* ---- optional stage "removeold": people the file puts elsewhere lose their old DIRECT memberships ---- */
const moveSetup = async () => {
  const m = await fresh(); const A = m.seed('site', 'Old Site', '', 'country'), B = m.seed('site', 'New Site', '', 'country'), P = m.seed('site', 'Parent', '', 'country'), C = m.seed('site', 'Child', P.id, 'country');
  const mover = m.seedUser('mover@example.com', { sites: [A.id] }), keeper = m.seedUser('keeper@example.com', { sites: [P.id] }), plain = m.seedUser('plain@example.com', { sites: [A.id] });
  const user = (username, sites) => ({ username, first: 'X', last: 'Y', seat: 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', groups: [], sites });
  const plan = basePlan({ sites: [{ path: ['New Site'] }, { path: ['Parent'] }, { path: ['Parent', 'Child'] }, { path: ['Old Site'] }], groups: [], users: [user('mover@example.com', ['New Site']), user('keeper@example.com', ['Parent > Child'])] });
  return { m, A, B, P, C, mover, keeper, plain, plan };
};
test('removeold: off by default (the new site is added, the old membership stays)', async () => {
  const { m, A, mover, plan } = await moveSetup();
  const r = await run(m, plan, ['--stages', 'users', '--confirm']);
  assert.equal(r.code, 0, r.out + r.err); assert.ok(mover.sites.includes(A.id), 'old membership kept'); await m.close();
});
test('removeold: dry run lists who loses what, and writes nothing', async () => {
  const { m, mover, plan } = await moveSetup();
  const r = await run(m, plan, ['--stages', 'users,removeold']);
  assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /old site memberships: 1 to remove for 1 people/); assert.match(r.out, /mover@example.com: Old Site/);
  assert.equal(m.db.log.length, 0); assert.equal(mover.sites.length, 1); await m.close();
});
test('removeold: --confirm removes the unrelated old membership only (a parent of a planned site stays, people not in the plan stay)', async () => {
  const { m, A, B, mover, keeper, plain, P, plan } = await moveSetup();
  const r = await run(m, plan, ['--stages', 'users,removeold', '--confirm']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.ok(!mover.sites.includes(A.id) && mover.sites.includes(B.id), 'mover: old removed, new added');
  assert.ok(keeper.sites.includes(P.id), 'keeper stays on the parent of the planned site'); assert.ok(plain.sites.includes(A.id), 'a person not in the plan is untouched');
  assert.equal(r.report.removed, 1); await m.close();
});

test('removeold: a person whose new write failed keeps the old site (nobody ends with no access)', async () => {
  const m = await fresh({ jobExecFail: (u) => u === 'bad@example.com' });
  const A = m.seed('site', 'Old Site', '', 'country'), B = m.seed('site', 'New Site', '', 'country');
  const good = m.seedUser('good@example.com', { sites: [A.id] }), bad = m.seedUser('bad@example.com', { sites: [A.id] });
  const user = (username) => ({ username, first: 'X', last: 'Y', seat: 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', groups: [], sites: ['New Site'] });
  const plan = basePlan({ sites: [{ path: ['New Site'] }, { path: ['Old Site'] }], groups: [], users: [user('good@example.com'), user('bad@example.com')] });
  const r = await run(m, plan, ['--stages', 'users,removeold', '--bulk-threshold', '0', '--confirm']);
  assert.ok(!good.sites.includes(A.id) && good.sites.includes(B.id), 'the person who was written loses the old site and gets the new one');
  assert.ok(bad.sites.includes(A.id), 'the person whose write failed keeps the old site');
  assert.equal(r.report.removed, 1); assert.match(r.out, /old memberships kept for 1/); await m.close();
});

test('D2: a response with fewer results than users sent is never a silent success (the missing user is not marked done)', async () => {
  const m = await fresh({ dropLastResult: true });
  const dir = mkdtempSync(join(tmpdir(), 'runner-'));
  const r = await run(m, basePlan(), ['--confirm'], dir);
  assert.equal(r.code, 1, r.out + r.err);
  const state = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
  assert.ok(state.usersDone['ann@example.com'], 'the user with a result is done');
  assert.ok(!state.usersDone['bob@example.com'], 'the user with no result is not done, so a rerun retries them');
  assert.ok(r.report.errors.some((e) => /no result returned/.test(e.message) && /bob@example.com/.test(e.where)));
  assert.equal(r.report.created.users + r.report.updated.users, 1);
  await m.close();
});

test('D5: an existing user is addressed by the account\'s own username, not the plan\'s email', async () => {
  const m = await fresh();
  const east = m.seed('site', 'Depot 10', '', 'country');
  const person = m.seedUser('jsmith', { email: 'j.smith@acme.example', first: 'J', last: 'Smith' });
  const plan = basePlan({ sites: [{ path: ['Depot 10'] }], groups: [], users: [{ username: 'j.smith@acme.example', first: 'J', last: 'Smith', seat: 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', groups: [], sites: ['Depot 10'], roles: [] }] });
  const r = await run(m, plan, ['--confirm']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(m.db.users.length, 1, 'no duplicate user was created');
  assert.ok(person.sites.includes(east.id), 'the existing user got the site');
  await m.close();
});

test('a role that comes with the seat (bySeat) needs no manual assignment', async () => {
  const m = await fresh();
  const plan = basePlan();
  plan.roles = [{ name: 'Standard', description: 'x', permissions: [], roleId: '', kind: 'standard', bySeat: true }, { name: 'Function leads', description: 'y', permissions: [], roleId: '', kind: 'lead', bySeat: false }];
  plan.users[0].roles = ['Standard', 'Function leads'];
  const dir = mkdtempSync(join(tmpdir(), 'runner-'));
  const r = await run(m, plan, ['--confirm'], dir);
  assert.equal(r.code, 0, r.out + r.err);
  const csv = readFileSync(join(dir, 'manual.csv'), 'utf8');
  assert.match(csv, /Function leads,ann@example.com/);
  assert.doesNotMatch(csv, /Standard,ann@example.com/);
  await m.close();
});

test('P6: a manual-list cell that starts with = + - @ cannot run as a formula', async () => {
  const m = await fresh();
  const plan = basePlan(); plan.roles = [{ name: '=SUM(1+1)', description: 'y', permissions: [], roleId: '' }]; plan.users[0].roles = ['=SUM(1+1)'];
  const dir = mkdtempSync(join(tmpdir(), 'runner-'));
  const r = await run(m, plan, ['--confirm'], dir);
  assert.equal(r.code, 0, r.out + r.err);
  const csvText = readFileSync(join(dir, 'manual.csv'), 'utf8');
  assert.ok(!/^=/m.test(csvText) && /^'=SUM\(1\+1\),ann@example.com/m.test(csvText), csvText);
  await m.close();
});

test('S4: a roleId with characters an ID never has (it goes into a URL) stops the plan', async () => {
  const m = await fresh();
  const plan = basePlan(); plan.roles = [{ name: 'Auditor', description: 'y', permissions: [], roleId: '../users/x?y' }]; plan.users[0].roles = ['Auditor'];
  const r = await run(m, plan, ['--confirm']);
  assert.equal(r.code, 2, r.out + r.err); assert.match(r.out + r.err, /roleId with characters an ID never has/); assert.equal(m.db.log.length, 0); await m.close();
});

test('D6: the same site listed twice for one person is sent once', async () => {
  const m = await fresh();
  const plan = basePlan({ sites: [{ path: ['Depot 10'] }], groups: [], users: [{ username: 'dup@example.com', first: 'D', last: 'U', seat: 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', groups: [], sites: ['Depot 10', 'Depot 10'], roles: [] }] });
  const r = await run(m, plan, ['--confirm']);
  assert.equal(r.code, 0, r.out + r.err);
  const call = m.db.hits.find((h) => /users\/upsert$/.test(h.path) && !h.body.validate_only);
  assert.equal(call.body.users[0].user.sites.add.length, 1); await m.close();
});

test('D7: a person who is inactive in the account is named in the dry run', async () => {
  const m = await fresh();
  m.seedUser('gone@example.com', { status: 'USER_ACTIVE_STATUS_INACTIVE' });
  const plan = basePlan({ sites: [{ path: ['Depot 10'] }], groups: [], users: [{ username: 'gone@example.com', first: 'G', last: 'O', seat: 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', groups: [], sites: ['Depot 10'], roles: [] }] });
  const r = await run(m, plan);
  assert.match(r.out, /gone@example.com" is inactive in the account/); assert.equal(m.db.log.length, 0); await m.close();
});

test('D9: a run that dies (network) still writes a partial report with the reason', async () => {
  const m = await fresh(); await m.close(); // nothing is listening any more
  const r = await run(m, basePlan(), ['--confirm']);
  assert.equal(r.code, 1); assert.ok(r.report, 'a report exists'); assert.ok(r.report.errors.some((e) => e.where === 'run'));
  assert.ok(!JSON.stringify(r.report).includes(TOKEN));
});

test('--whoami reads only the organisation name, writes nothing, and never prints the token', async () => {
  const m = await fresh();
  const dir = mkdtempSync(join(tmpdir(), 'who-'));
  const r = await run(m, basePlan(), ['--no-plan', '--whoami', join(dir, 'who.json')], dir);
  assert.equal(r.code, 0, r.out + r.err);
  const who = JSON.parse(readFileSync(join(dir, 'who.json'), 'utf8'));
  assert.equal(who.ok, true); assert.equal(who.orgName, 'Test Org Ltd'); assert.ok(who.host.includes('127.0.0.1'));
  assert.equal(m.db.log.length, 0, 'no write');
  assert.ok(m.db.hits.every((h) => h.method === 'GET' || /search|list/.test(h.path)) && m.db.hits.length <= 2, 'only the connections read: ' + JSON.stringify(m.db.hits.map((h) => h.path)));
  assert.ok(!(r.out + r.err + JSON.stringify(who)).includes(TOKEN));
  await m.close();
});

const fieldsPlan = () => basePlan({ fields: [
  { name: 'Contract type', place: 'user', type: 'FIELD_VALUE_TYPE_SELECT', options: ['Permanent', 'Temp'], values: { 'ann@example.com': 'Permanent', 'bob@example.com': 'Temp' } },
  { name: 'Badge', place: 'user', type: 'FIELD_VALUE_TYPE_STRING', options: [], values: { 'ann@example.com': 'B-1' } },
  { name: 'Start date', place: 'user', type: 'FIELD_VALUE_TYPE_TIMESTAMP', options: [], values: { 'ann@example.com': '2026-01-02' } },
  { name: 'Regional manager', place: 'site', type: 'FIELD_VALUE_TYPE_STRING', options: [], values: { France: 'Dana' } },
] });

test('fields stage, dry run: says what it would create and what goes on the manual list, writes nothing', async () => {
  const m = await fresh();
  const r = await run(m, fieldsPlan(), ['--stages', 'sites,groups,users,fields']);
  assert.equal(r.code, 0, r.out + r.err);
  const f = r.report.summary.fields;
  assert.deepEqual(f.create.sort(), ['Badge', 'Contract type']); assert.equal(f.values, 3);
  assert.deepEqual(f.manual.map((x) => x.name).sort(), ['Regional manager', 'Start date']);
  assert.match(f.manual.find((x) => x.name === 'Regional manager').why, /cannot be created through the API/);
  assert.equal(m.db.userFields.length, 0); assert.equal(m.db.log.length, 0);
  await m.close();
});

test('fields stage, confirmed: creates the user fields once, sets each value with the verified shapes, rerun creates nothing', async () => {
  const m = await fresh();
  const dir = mkdtempSync(join(tmpdir(), 'fld-'));
  const r = await run(m, fieldsPlan(), ['--confirm', '--stages', 'sites,groups,users,fields'], dir);
  assert.equal(r.code, 0, r.out + r.err); assert.deepEqual(r.report.errors, []);
  assert.equal(m.db.userFields.length, 2); assert.equal(r.report.fields.created, 2); assert.equal(r.report.fields.valuesSet, 3);
  const ct = m.db.userFields.find((x) => x.name === 'Contract type'); const ann = m.db.users.find((u) => u.username === 'ann@example.com');
  const a = m.db.attrs.find((x) => x.user === ann.id && x.field === ct.id);
  assert.equal(a.value.uuid_value, ct.select_options.find((o) => o.label === 'Permanent').id, 'a choice is sent as the option id');
  assert.equal(m.db.attrs.find((x) => x.field === m.db.userFields.find((f) => f.name === 'Badge').id).value.string_value, 'B-1');
  const again = await run(m, fieldsPlan(), ['--confirm', '--stages', 'sites,groups,users,fields']);
  assert.equal(again.report.fields.created, 0); assert.equal(m.db.userFields.length, 2, 'no duplicate field');
  await m.close();
});

test('a sensitive user field is created hidden on the profile, a normal one is shown', async () => {
  const m = await fresh(); const dir = mkdtempSync(join(tmpdir(), 'hid-'));
  const plan = basePlan({ fields: [
    { name: 'Date of birth', place: 'user', type: 'FIELD_VALUE_TYPE_STRING', options: [], hidden: true, values: { 'bob@example.com': '1990-01-01' } },
    { name: 'Badge', place: 'user', type: 'FIELD_VALUE_TYPE_STRING', options: [], values: { 'ann@example.com': 'B-1' } },
  ] });
  const r = await run(m, plan, ['--confirm', '--stages', 'sites,groups,users,fields'], dir);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(m.db.userFields.find((x) => x.name === 'Date of birth').settings.show_on_profile, false);
  assert.equal(m.db.userFields.find((x) => x.name === 'Badge').settings.show_on_profile, true);
});

test('without the fields stage in --stages, nothing about fields happens', async () => {
  const m = await fresh();
  const r = await run(m, fieldsPlan(), ['--confirm']);
  assert.equal(r.code, 0); assert.equal(m.db.userFields.length, 0); assert.ok(!m.db.hits.some((h) => /users\/v1\/fields/.test(h.path)));
  await m.close();
});
