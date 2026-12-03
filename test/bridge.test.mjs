import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const BRIDGE = resolve('bridge.mjs');
const run = (args, opts = {}) => spawnSync('node', [BRIDGE, ...args], { encoding: 'utf8', ...opts });
const tmp = () => mkdtempSync(join(tmpdir(), 'bridge-'));
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

test('snapshot-docs chunks by size and writes snap-meta', () => {
  const d = tmp(); const snap = join(d, 'snap.json');
  const users = Array.from({ length: 3000 }, (_, i) => ({ id: 'u' + i, email: `user${i}@example.com`, username: `user${i}@example.com`, first: 'A', last: 'B', seat: 'S', status: 'x' }));
  writeFileSync(snap, JSON.stringify({ orgId: 'o', host: 'h', typeIds: { site: 't' }, rootLabels: ['country'], sites: [{ id: 's', name: 'S', path: ['S'] }], groups: [{ id: 'g', name: 'G' }], users, permissionSets: [{ id: 'p', name: 'Guest' }] }));
  const out = join(d, 'docs'); const r = run(['snapshot-docs', '--snapshot', snap, '--out-dir', out, '--req-id', 'r1']);
  assert.equal(r.status, 0, r.stderr);
  const meta = JSON.parse(readFileSync(join(out, 'snap-meta.json'), 'utf8'));
  assert.equal(meta.reqId, 'r1'); assert.equal(meta.counts.users, 3000); assert.ok(meta.userChunks > 1);
  let total = 0;
  for (let i = 0; i < meta.userChunks; i++) { const t = readFileSync(join(out, `snap-users-${i}.json`), 'utf8'); assert.ok(t.length < 200000); total += JSON.parse(t).users.length; }
  assert.equal(total, 3000);
});

test('assemble-plan rebuilds the exact text and rejects a tampered chunk', () => {
  const d = tmp(); const text = JSON.stringify({ schema: 'mitti-onboarding-plan/1', users: Array.from({ length: 50 }, (_, i) => ({ username: 'é' + i })) }, null, 1);
  const chunks = text.match(/[\s\S]{1,500}/g);
  const dir = join(d, 'handoff'); mkdirSync(dir);
  writeFileSync(join(dir, 'plan-meta.json'), JSON.stringify({ data: { sha256: sha(text), chunks: chunks.length } })); // wrapped, as ArtifactData out_dir may write it
  chunks.forEach((t, i) => writeFileSync(join(dir, `plan-${i}.json`), JSON.stringify({ i, text: t })));
  const out = join(d, 'plan.json'); const ok = run(['assemble-plan', '--in-dir', d, '--out', out]);
  assert.equal(ok.status, 0, ok.stderr); assert.equal(readFileSync(out, 'utf8'), text);
  writeFileSync(join(dir, 'plan-1.json'), JSON.stringify({ i: 1, text: 'tampered' }));
  const bad = run(['assemble-plan', '--in-dir', d, '--out', join(d, 'x.json')]);
  assert.equal(bad.status, 3); assert.match(bad.stderr, /does not match/);
});

test('result-doc and apply-doc summarise a runner report', () => {
  const d = tmp(); const rep = join(d, 'report.json');
  writeFileSync(rep, JSON.stringify({ problems: [], errors: [], warnings: ['w'], seat: { flags: [{}, {}] }, created: { sites: 2, groups: 1, users: 1 }, updated: { users: 0 }, roleAssignments: 0, skipped: [], summary: { host: 'https://api.mitti.com', org: 'o', stages: ['sites'], counts: { sites: { plan: 2, exists: 0, create: 2 } }, fullSeatNew: 1, extraSeats: 2 } }));
  const r = run(['result-doc', '--report', rep, '--req-id', 'r1', '--plan-sha', 'abc', '--out', join(d, 'res.json')]);
  assert.equal(r.status, 0, r.stderr);
  const res = JSON.parse(readFileSync(join(d, 'res.json'), 'utf8'));
  assert.equal(res.ok, true); assert.equal(res.extraSeats, 2); assert.equal(res.seatFlags, 2); assert.equal(res.planSha, 'abc'); assert.match(res.resultId, /^[0-9a-f]{12}$/);
  const a = run(['apply-doc', '--report', rep, '--result-id', res.resultId, '--out', join(d, 'ap.json')]);
  assert.equal(a.status, 0, a.stderr); assert.deepEqual(JSON.parse(readFileSync(join(d, 'ap.json'), 'utf8')).created, { sites: 2, groups: 1, users: 1 });
  writeFileSync(rep, JSON.stringify({ problems: ['a group is named after a site'], errors: [], summary: {} }));
  run(['result-doc', '--report', rep, '--req-id', 'r1', '--plan-sha', 'abc', '--out', join(d, 'res2.json')]);
  assert.equal(JSON.parse(readFileSync(join(d, 'res2.json'), 'utf8')).ok, false, 'problems make the result not ok');
});

test('check-approval: only a matching approve for this exact result and this exact plan file passes', () => {
  const d = tmp();
  const w = (n, o) => { writeFileSync(join(d, n), JSON.stringify(o)); return join(d, n); };
  const planText = JSON.stringify({ customer: 'Acme', users: [] }), plan = join(d, 'plan.json'); writeFileSync(plan, planText);
  const S1 = sha(planText);
  const NOW = new Date().toISOString();
  const res = w('res.json', { ok: true, at: NOW, resultId: 'R1', planSha: S1, extraSeats: 2, stages: ['sites', 'groups', 'users', 'roles'] });
  const meta = w('meta.json', { sha256: S1, stages: 'sites,groups,users,roles' });
  const chk = (ap, extra = {}) => run(['check-approval', '--approve', w('a.json', ap), '--result', extra.res || res, '--plan-meta', extra.meta || meta, '--plan', extra.plan || plan]);
  const ok = { resultId: 'R1', pageSha: S1, ackSeats: 2, at: NOW, stages: 'sites,groups,users,roles' };
  const good = chk(ok);
  assert.equal(good.status, 0); assert.match(good.stdout, /APPROVED ACK_SEATS=2/);
  for (const [name, ap] of [['wrong result', { ...ok, resultId: 'R0' }], ['wrong plan', { ...ok, pageSha: 'S0' }], ['wrong seats', { ...ok, ackSeats: 0 }], ['wider scope than the dry run', { ...ok, stages: 'sites,groups,users,roles,removeold' }]]) {
    const r = chk(ap);
    assert.equal(r.status, 3, name); assert.match(r.stderr, /NOT APPROVED/, name);
  }
  const changed = chk(ok, { meta: w('m2.json', { sha256: 'S9', stages: 'sites,groups,users,roles' }) });
  assert.equal(changed.status, 3); assert.match(changed.stderr, /plan changed/);
  const notOk = chk(ok, { res: w('r2.json', { ok: false, at: NOW, resultId: 'R1', planSha: S1, extraSeats: 2, stages: ['sites'] }) });
  assert.equal(notOk.status, 3);
  // S3: an old approval or an old dry run is refused, and a missing time is refused
  const OLD = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
  const oldAp = chk({ ...ok, at: OLD }); assert.equal(oldAp.status, 3); assert.match(oldAp.stderr, /approval is older than 60 minutes/);
  const oldRes = chk(ok, { res: w('r3.json', { ok: true, at: OLD, resultId: 'R1', planSha: S1, extraSeats: 2, stages: ['sites', 'groups', 'users', 'roles'] }) });
  assert.equal(oldRes.status, 3); assert.match(oldRes.stderr, /dry-run result is older/);
  const noTime = chk({ resultId: 'R1', pageSha: S1, ackSeats: 2, stages: 'sites,groups,users,roles' }); assert.equal(noTime.status, 3); assert.match(noTime.stderr, /approval has no time/);
  assert.equal(run(['check-approval', '--approve', w('a9.json', { ...ok, at: OLD }), '--result', w('r9.json', { ok: true, at: OLD, resultId: 'R1', planSha: S1, extraSeats: 2, stages: ['sites', 'groups', 'users', 'roles'] }), '--plan-meta', meta, '--plan', plan, '--max-age-min', '600']).status, 0, '--max-age-min widens the limit');
  // S1: an approval for plan A cannot be used with another plan file B
  const other = join(d, 'other.json'); writeFileSync(other, JSON.stringify({ customer: 'Acme', users: [{ username: 'x@acme.example' }] }));
  const swapped = chk(ok, { plan: other });
  assert.equal(swapped.status, 3); assert.match(swapped.stderr, /not the plan that was saved and approved/);
  // S2: missing fields on all three documents (undefined === undefined) are refused
  const empty = run(['check-approval', '--approve', w('e1.json', {}), '--result', w('e2.json', { ok: true }), '--plan-meta', w('e3.json', {}), '--plan', plan]);
  assert.equal(empty.status, 3); assert.match(empty.stderr, /is missing/);
  // --plan is required
  assert.equal(run(['check-approval', '--approve', w('a.json', ok), '--result', res, '--plan-meta', meta]).status, 1);
});

test('with-token injects MITTI_TOKEN for the child and never prints it', () => {
  const d = tmp(); const TOKEN = 'scapi_' + 'x'.repeat(40) + '-SECRET';
  const sec = join(d, 'secret.json'); writeFileSync(sec, JSON.stringify({ data: { token: TOKEN, hint: 'CRET' } }));
  const r = run(['with-token', '--secret', sec, '--', 'node', '-e', 'console.log("len="+process.env.MITTI_TOKEN.length, "startsWith="+process.env.MITTI_TOKEN.startsWith("scapi_"))']);
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /len=53 startsWith=true/);
  assert.ok(!(r.stdout + r.stderr).includes(TOKEN));
  const none = run(['with-token', '--secret', sec]); assert.notEqual(none.status, 0);
});

test('with-token --emailless injects MITTI_EMAILLESS_PASSWORD and never prints it', () => {
  const d = tmp(); const TOKEN = 'scapi_' + 'x'.repeat(40) + '-SECRET'; const PW = 'Acme-Start-2026!';
  const sec = join(d, 'secret.json'); writeFileSync(sec, JSON.stringify({ data: { token: TOKEN, hint: 'CRET' } }));
  const pw = join(d, 'pw.json'); writeFileSync(pw, JSON.stringify({ data: { password: PW, length: PW.length } }));
  const r = run(['with-token', '--secret', sec, '--emailless', pw, '--', 'node', '-e', 'console.log("pwlen="+process.env.MITTI_EMAILLESS_PASSWORD.length)']);
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /pwlen=16/);
  assert.ok(!(r.stdout + r.stderr).includes(PW));
  const without = run(['with-token', '--secret', sec, '--', 'node', '-e', 'console.log("set="+("MITTI_EMAILLESS_PASSWORD" in process.env))'], { env: { ...process.env, MITTI_EMAILLESS_PASSWORD: undefined } });
  assert.match(without.stdout, /set=false/);
  const empty = join(d, 'empty.json'); writeFileSync(empty, JSON.stringify({ data: {} }));
  assert.notEqual(run(['with-token', '--secret', sec, '--emailless', empty, '--', 'node', '-e', '0']).status, 0);
});

test('whoami-doc turns the runner token check into the page document, and result-doc carries the fields summary', () => {
  const d = tmp(); const who = join(d, 'who.json'); writeFileSync(who, JSON.stringify({ ok: true, orgName: 'Acme Ltd', host: 'https://api.mitti.com' }));
  const out = join(d, 'w.json'); const r = run(['whoami-doc', '--report', who, '--req-id', 'r9', '--out', out]);
  assert.equal(r.status, 0, r.stderr); const doc = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(doc.reqId, 'r9'); assert.equal(doc.ok, true); assert.equal(doc.orgName, 'Acme Ltd');
  writeFileSync(who, JSON.stringify({ ok: false, orgName: '' })); run(['whoami-doc', '--report', who, '--req-id', 'r10', '--out', out]); assert.equal(JSON.parse(readFileSync(out, 'utf8')).ok, false);
  const rep = join(d, 'rep.json'); writeFileSync(rep, JSON.stringify({ summary: { counts: {}, stages: ['sites'], fields: { create: ['A', 'B'], exists: ['C'], values: 7, manual: [{ name: 'X', place: 'site', why: 'w' }] } }, problems: [], errors: [] }));
  run(['result-doc', '--report', rep, '--req-id', 'r1', '--plan-sha', 'S', '--out', out]); const rd = JSON.parse(readFileSync(out, 'utf8'));
  assert.deepEqual([rd.fields.create, rd.fields.exists, rd.fields.values, rd.fields.manual.length], [2, 1, 7, 1]);
});
