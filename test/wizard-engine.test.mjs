// Runs the wizard's own engine functions (the ones stringified into its downloadable Node scripts)
// against the strict mock, so the wizard cannot drift from the request shapes verified on the real API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startMock } from './mock-mitti.mjs';

const html = readFileSync('docs/mitti-onboarding-wizard.html', 'utf8');
const src = html.slice(html.indexOf('async function mittiReadAccount'), html.indexOf('/* ========================================================================\n   Constants & small utils'));
const { mittiReadAccount, mittiUpload } = new Function(src + '\nreturn { mittiReadAccount, mittiUpload };')();
const TOKEN = 'wizard-test-token';
const apiFor = (url) => async (method, path, body) => {
  const r = await fetch(url + path, { method, headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch { /* none */ }
  const headers = {}; r.headers.forEach((v, k) => (headers[k] = v));
  return { status: r.status, json, headers };
};
const log = () => {};

test('mittiReadAccount: verified search shape, labels, org id and type UUIDs', async () => {
  const m = await startMock({ token: TOKEN });
  const root = m.seed('site', 'Region'); m.seed('site', 'Town', root.id); m.seed('group', 'Ops'); m.seedUser('a@example.com');
  const a = await mittiReadAccount(apiFor(m.url), log);
  assert.deepEqual(a.sites.map((s) => s.path.join('>')).sort(), ['Region', 'Region>Town']);
  assert.equal(a.groups.length, 1); assert.equal(a.users.length, 1); assert.equal(a.orgId, 'org-test');
  assert.deepEqual(a.typeIds, { site: 'uuid-site', group: 'uuid-group' });
  assert.ok(m.db.hits.filter((h) => h.path.endsWith('/search')).every((h) => h.body.structure_type.system_structure_type && h.body.params.page.page_size <= 100));
  await m.close();
});

test('mittiReadAccount: a read that stops before the end says so (truncated), and a failed user list is flagged', async () => {
  const endless = (usersStatus = 200) => async (method, path) => {
    if (path.endsWith('/structures/search')) return { status: 200, json: { results: [{ structure_uuid: 's' + Math.random(), name: 'Site' }], next_page_token: 'more' }, headers: {} };
    if (path.endsWith('/users/list')) return usersStatus === 200 ? { status: 200, json: { users: [], next_page_token: 'more' }, headers: {} } : { status: usersStatus, json: {}, headers: {} };
    if (path.endsWith('/permission_sets')) return { status: 200, json: { permission_sets: Array.from({ length: 100 }, (_, i) => ({ permission_set: { identifier: { id: 'p' + i, name: 'P' + i } } })) }, headers: {} };
    return { status: 404, json: {}, headers: {} };
  };
  const a = await mittiReadAccount(endless(), log);
  assert.deepEqual(a.truncated.sort(), ['groups', 'permission sets', 'sites', 'users']);
  const b = await mittiReadAccount(endless(403), log);
  assert.equal(b.usersError, 403); assert.ok(!b.truncated.includes('users'));
  const m = await startMock({ token: TOKEN }); m.seed('site', 'Region');
  const ok = await mittiReadAccount(apiFor(m.url), log); assert.deepEqual(ok.truncated, []); await m.close();
});

const plan = (over = {}) => ({
  sites: [{ key: 's:fr', name: 'France', description: '', parentKey: '', existingId: '' }, { key: 's:fr > d', name: 'Dagneux', description: '', parentKey: 's:fr', existingId: '' }],
  groups: [{ key: 'g:maint', name: 'Maintenance', description: 'x', existingId: '' }],
  users: [{ email: 'u1@example.com', first: 'A', last: 'B', seat: 'SUBSCRIPTION_SEAT_TYPE_LITE', permissionSetId: 'ps-guest', timezone: 'Europe/Paris', emailless: false, existing: false, siteKeys: ['s:fr > d'], groupKeys: ['g:maint'], roles: [] }],
  typeIds: { site: 'uuid-site', group: 'uuid-group' }, rootLabel: 'country', options: { sendEmail: false }, ...over,
});

test('D5: the in-page upload addresses an existing user by the account\'s own username', async () => {
  const m = await startMock({ token: TOKEN });
  m.seedUser('jsmith', { email: 'j.smith@example.com' });
  const p = plan({ sites: [], groups: [], users: [{ email: 'j.smith@example.com', accountUsername: 'jsmith', first: 'J', last: 'S', seat: 'SUBSCRIPTION_SEAT_TYPE_LITE', permissionSetId: 'ps-guest', timezone: '', emailless: false, existing: true, siteKeys: [], groupKeys: [], roles: [] }] });
  const rep = await mittiUpload(p, apiFor(m.url), log, { mode: 'write' });
  assert.deepEqual(rep.errors, []); assert.equal(m.db.users.length, 1, 'no second user'); assert.equal(rep.updated.users, 1);
  await m.close();
});

test('mittiUpload: creates with type UUIDs and root label, references use add, operation object parsed', async () => {
  const m = await startMock({ token: TOKEN });
  const rep = await mittiUpload(plan(), apiFor(m.url), log, { mode: 'write' });
  assert.deepEqual(rep.errors, []);
  assert.deepEqual(rep.created, { sites: 2, groups: 1, users: 1 });
  const sitePosts = m.db.log.filter((l) => l.path.endsWith('/structures') && l.body.structure_type_id === 'uuid-site').map((l) => l.body);
  assert.equal(sitePosts.find((b) => b.name === 'France').meta_label, 'country');
  assert.ok(!('meta_label' in sitePosts.find((b) => b.name === 'Dagneux')));
  const u = m.db.log.find((l) => l.path.endsWith('/upsert')).body.users[0].user;
  assert.ok(u.groups.add[0].id && u.sites.add[0].id); assert.ok(!JSON.stringify(u).includes('add_references'));
  assert.equal(m.db.users[0].groups.length, 1);
  await m.close();
});

test('mittiUpload: validate mode writes nothing and surfaces seat flags; unknown type UUIDs fail early', async () => {
  const m = await startMock({ token: TOKEN, seatInfoMode: true, freeSeats: 0 });
  const v = await mittiUpload(plan({ users: [{ ...plan().users[0], seat: 'SUBSCRIPTION_SEAT_TYPE_PREMIUM', permissionSetId: 'ps-std' }] }), apiFor(m.url), log, { mode: 'validate' });
  assert.equal(v.validated, 1); assert.equal(v.seatFlags.length, 1); assert.equal(m.db.log.length, 0);
  const bad = await mittiUpload(plan({ typeIds: {} }), apiFor(m.url), log, { mode: 'write' });
  assert.match(bad.errors[0].message, /type UUIDs are unknown/); assert.equal(m.db.log.length, 0);
  await m.close();
});

test('mittiUpload: email-less users send the default password only when provided', async () => {
  const m = await startMock({ token: TOKEN });
  const p = plan({ users: [{ ...plan().users[0], email: 'm001', emailless: true, groupKeys: [], siteKeys: [] }] });
  const no = await mittiUpload(p, apiFor(m.url), log, { mode: 'write' });
  assert.ok(no.errors.length, 'rejected without a password');
  const m2 = await startMock({ token: TOKEN });
  const ok = await mittiUpload(p, apiFor(m2.url), log, { mode: 'write', emaillessPassword: 'Abc-123-def' });
  assert.deepEqual(ok.errors, []);
  await m.close(); await m2.close();
});

test('mittiUpload: a new top-level site is created at its planned level (the deepest site lands on level 5)', async () => {
  const m = await startMock({ token: TOKEN });
  const p = plan({ sites: [{ key: 's:es', name: 'Spain', description: '', parentKey: '', existingId: '', metaLabel: 'area' }, { key: 's:es > m', name: 'Madrid', description: '', parentKey: 's:es', existingId: '', metaLabel: 'location' }], groups: [], users: [], rootLabel: '' });
  const rep = await mittiUpload(p, apiFor(m.url), log, { mode: 'write' });
  assert.deepEqual(rep.errors, []);
  const spain = m.db.log.filter((l) => l.path.endsWith('/structures')).map((l) => l.body).find((b) => b.name === 'Spain');
  assert.equal(spain.meta_label, 'area');
  assert.equal(m.db.sites.find((s) => s.name === 'Madrid').label, 'location');
  await m.close();
});

test('B7: a role on more than 10 sites becomes several pairs of 10, and a user is never twice in one request', async () => {
  const m = await startMock({ token: TOKEN });
  const keys = Array.from({ length: 25 }, (_, i) => 's:r' + i);
  const sites = [{ key: 's:fr', name: 'France', description: '', parentKey: '', existingId: '' }, ...keys.map((k, i) => ({ key: k, name: 'Site ' + i, description: '', parentKey: 's:fr', existingId: '' }))];
  const u = { ...plan().users[0], siteKeys: keys, roles: [{ roleId: 'role-1', siteKeys: keys }] };
  const rep = await mittiUpload(plan({ sites, users: [u] }), apiFor(m.url), log, { mode: 'write' });
  assert.deepEqual(rep.errors, []);
  const reqs = m.db.hits.filter((h) => /\/roles\/role-1\/members$/.test(h.path));
  assert.ok(reqs.length >= 3, 'three rounds for one user on 25 sites');
  for (const r of reqs) { const ids = r.body.user_structure_pairs.map((p) => p.user_id); assert.equal(new Set(ids).size, ids.length); for (const p of r.body.user_structure_pairs) assert.ok(p.structure_ids.length <= 10); }
  assert.equal(m.db.roleMembers.length, 25, 'every site got the role, none dropped');
  assert.equal(rep.roleAssignments, 25);
  await m.close();
});
