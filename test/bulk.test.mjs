// Host safety and bulk user jobs (async flow), against the mock server. Fictional data only (Acme).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startMock } from './mock-mitti.mjs';

const RUNNER = resolve('runner.mjs');
const TOKEN = 'tok-' + 'SECRET-DO-NOT-LEAK-' + Math.random().toString(36).slice(2);
const SEATC = 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR';
const mkUsers = (n, prefix = 'u', over = {}) => Array.from({ length: n }, (_, i) => ({ username: `${prefix}${String(i).padStart(5, '0')}@acme.example`, first: 'A', last: 'B' + i, seat: SEATC, groups: [], sites: [], roles: [], ...over }));
const plan = (over = {}) => ({
  schema: 'mitti-onboarding-plan/1', mode: 'new', customer: 'Acme', apiBase: 'https://api.mitti.com',
  sites: [], groups: [], roles: [], seats: { permissionSetByseat: { PREMIUM: 'Standard', LITE: 'Basic', COLLABORATOR: 'Guest', EMAILLESS: 'Guest' } },
  users: mkUsers(5), options: { sendEmail: false }, ...over,
});

async function run(host, p, flags = [], dir = mkdtempSync(join(tmpdir(), 'bulk-')), extraEnv = {}) {
  const planPath = join(dir, 'plan.json');
  writeFileSync(planPath, JSON.stringify(p));
  const argv = [RUNNER, '--plan', planPath, '--host', host, '--state', join(dir, 'state.json'), '--out', join(dir, 'report.json'), '--manual-csv', join(dir, 'manual.csv'), '--site-type-id', 'uuid-site', '--group-type-id', 'uuid-group', '--job-poll-ms', '5', ...flags];
  const proc = spawn('node', argv, { env: { ...process.env, MITTI_TOKEN: TOKEN, ...extraEnv } });
  let out = '', err = '';
  proc.stdout.on('data', (d) => (out += d)); proc.stderr.on('data', (d) => (err += d));
  const code = await new Promise((r) => proc.on('close', r));
  const report = existsSync(join(dir, 'report.json')) ? JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) : null;
  const state = existsSync(join(dir, 'state.json')) ? JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')) : null;
  return { code, out, err, report, state, dir };
}
const fresh = (opts = {}) => startMock({ token: TOKEN, ...opts });
const noLeak = (r) => { for (const t of [r.out, r.err, r.report ? JSON.stringify(r.report) : '', r.state ? JSON.stringify(r.state) : '']) assert.ok(!t.includes(TOKEN), 'token leaked'); };
const jobCalls = (m, what) => m.db.jobCalls.filter((c) => c.what === what);
const syncHits = (m) => m.db.hits.filter((h) => h.path === '/users/v1/users/upsert');

/* ----------------------------------------------------------- host safety (B1) */
test('host: a foreign apiBase in the plan is refused with exit 2, before any request, and the token is not printed', async () => {
  const m = await fresh();
  for (const apiBase of ['https://evil.example.org', 'https://api.mitti.com@evil.example.org', 'https://api.mitti.com/other', 'http://api.mitti.com']) {
    const r = await run(m.url, plan({ apiBase }));
    assert.equal(r.code, 2, apiBase + '\n' + r.out + r.err);
    assert.match(r.err, /Refusing to run: the plan's apiBase/);
    noLeak(r);
  }
  assert.equal(m.db.hits.length, 0, 'nothing was sent to anyone');
  await m.close();
});

test('host: --host must be https, except http on 127.0.0.1 or localhost', async () => {
  const m = await fresh();
  for (const host of ['http://api.mitti.com', 'http://192.168.1.20', 'http://evil.example.org:8080', 'ftp://127.0.0.1', 'not a url']) {
    const r = await run(host, plan());
    assert.equal(r.code, 2, host + '\n' + r.out + r.err);
    assert.match(r.err, /Refusing --host/);
    noLeak(r);
  }
  // local http passes the guard: localhost on a closed port fails later, as a network error (exit 1), not as a refusal
  const l = await run('http://localhost:1', plan());
  assert.equal(l.code, 1, l.out + l.err);
  assert.ok(!/Refusing/.test(l.err));
  noLeak(l);
  assert.equal(m.db.hits.length, 0);
  await m.close();
});

test('host: the default apiBase (also with a trailing slash) and a local mock are accepted, and the token stays out of every output', async () => {
  const m = await fresh();
  const r = await run(m.url, plan({ apiBase: 'https://api.mitti.com/' }));
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, new RegExp('Host: ' + m.url.replace(/[.:/]/g, '\\$&')));
  assert.ok(m.db.hits.length > 0 && m.db.hits.every((h) => h.auth === 'Bearer ' + TOKEN));
  noLeak(r);
  await m.close();
});

/* ------------------------------------------------------------ bulk threshold */
test('threshold: at or below it the sync upsert is used, above it (or 0) the job flow', async () => {
  const m = await fresh();
  const sync = await run(m.url, plan(), ['--confirm']); // 5 users, default threshold 300
  assert.equal(sync.code, 0, sync.out + sync.err);
  assert.ok(syncHits(m).length >= 2 && m.db.jobCalls.length === 0, 'sync only');
  assert.equal(sync.report.summary.estimate.mode, 'sync');
  await m.close();

  for (const [flags, expectJobs] of [[['--bulk-threshold', '0'], true], [['--bulk-threshold', '4'], true], [['--bulk-threshold', '5'], false], [['--bulk-threshold', '1000000'], false]]) {
    const m2 = await fresh();
    const r = await run(m2.url, plan(), ['--confirm', ...flags]);
    assert.equal(r.code, 0, flags.join(' ') + '\n' + r.out + r.err);
    assert.equal(m2.db.users.length, 5);
    if (expectJobs) { assert.equal(syncHits(m2).length, 0, flags.join(' ')); assert.equal(jobCalls(m2, 'init').length, 2, 'one validate job + one write job'); }
    else { assert.equal(m2.db.jobCalls.length, 0, flags.join(' ')); assert.ok(syncHits(m2).length >= 2); }
    noLeak(r);
    await m2.close();
  }
});

/* ----------------------------------------------------- chunking, two jobs, email */
test('4500 users: three init calls of 2000, 2000 and 500, the same job_id after the first; dry run writes nothing', async () => {
  const m = await fresh();
  const r = await run(m.url, plan({ users: mkUsers(4500) }));
  assert.equal(r.code, 0, r.out + r.err);
  const inits = m.db.hits.filter((h) => h.path === '/users/v1/users/upsert/jobs' && h.method === 'POST');
  assert.deepEqual(inits.map((h) => h.body.users.length), [2000, 2000, 500]);
  assert.equal(inits[0].body.job_id, undefined);
  assert.equal(inits[1].body.job_id, inits[2].body.job_id);
  assert.ok(inits[1].body.job_id);
  assert.ok(inits.every((h) => h.body.users.every((x) => x.user && x.user.username && Object.keys(x).length === 1)), 'users wrapper');
  assert.equal(m.db.log.length, 0, 'dry run: no write logged');
  assert.equal(m.db.users.length, 0);
  assert.equal(r.report.validated, 4500);
  assert.equal(m.db.jobStarts.length, 1);
  assert.equal(m.db.jobStarts[0].validate_only, true);
  assert.match(r.out, /time to write:\s+runs in the background at Mitti, about 3 uploads of up to 2000 users/);
  assert.deepEqual({ mode: r.report.summary.estimate.mode, users: r.report.summary.estimate.users, uploads: r.report.summary.estimate.uploads }, { mode: 'jobs', users: 4500, uploads: 3 });
  noLeak(r);
  await m.close();
});

test('sync dry run states the time to apply (users / (10 x calls per minute); 50 per minute by default)', async () => {
  const m = await fresh();
  const r = await run(m.url, plan({ users: mkUsers(100) }), ['--bulk-threshold', '1000', '--upsert-limit', '2', '--rate-window-ms', '50']); // 2 calls x 10 users = 20 users per "minute"
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /time to write:\s+about 5 minutes to apply/);
  assert.equal(r.report.summary.estimate.minutes, 5);
  await m.close();
});

test('a confirmed jobs run is a validate-only job and then a separate real job; welcome emails stay off (send_email:false on every start)', async () => {
  const m = await fresh();
  const r = await run(m.url, plan({ users: mkUsers(10) }), ['--confirm', '--bulk-threshold', '0']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(m.db.jobStarts.length, 2);
  assert.deepEqual(m.db.jobStarts.map((s) => s.validate_only), [true, false]);
  assert.notEqual(m.db.jobStarts[0].id, m.db.jobStarts[1].id);
  for (const s of m.db.jobStarts) { assert.deepEqual(s.email_settings, { send_email: false }); assert.equal(s.sendEmail, false); }
  assert.equal(m.db.users.length, 10);
  assert.deepEqual(r.report.created, { sites: 0, groups: 0, users: 10 });
  assert.match(r.out, /job job-[0-9a-f]+: VALIDATING/);
  assert.match(r.out, /job job-[0-9a-f]+: EXECUTING/);
  assert.match(r.out, /job job-[0-9a-f]+: COMPLETED 10\/10/);
  assert.deepEqual(r.state.jobs, {}, 'finished jobs are not kept in the state');
  noLeak(r);
  await m.close();
});

test('welcome emails ON in the plan: send_email:true is sent explicitly', async () => {
  const m = await fresh();
  const r = await run(m.url, plan({ options: { sendEmail: true }, users: mkUsers(3) }), ['--confirm', '--bulk-threshold', '0']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.ok(m.db.jobStarts.every((s) => s.email_settings?.send_email === true));
  await m.close();
});

/* ---------------------------------------------------------------- statuses */
test('COMPLETED_WITH_ERRORS: the failed user is an error, not marked done; the others are done; exit 1', async () => {
  const m = await fresh({ jobExecFail: (u) => u === 'u00002@acme.example' });
  const r = await run(m.url, plan(), ['--confirm', '--bulk-threshold', '0']);
  assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.out, /COMPLETED_WITH_ERRORS/);
  assert.ok(r.report.errors.some((e) => e.where === 'user u00002@acme.example' && e.reason === 'REASON_INTERNAL'));
  assert.equal(r.report.created.users, 4);
  assert.equal(m.db.users.length, 4);
  assert.ok(!r.state.usersDone['u00002@acme.example']);
  assert.equal(Object.keys(r.state.usersDone).length, 4);
  await m.close();
});

test('ERRORED job: reported as an error, nothing marked done, job removed from the state', async () => {
  const m = await fresh({ jobFinal: 'ERRORED' });
  const r = await run(m.url, plan(), ['--confirm', '--bulk-threshold', '0']);
  assert.equal(r.code, 1, r.out + r.err);
  assert.ok(r.report.errors.some((e) => /ended ERRORED/.test(e.message)));
  assert.equal(m.db.users.length, 0);
  assert.deepEqual(r.state.usersDone, {});
  assert.deepEqual(r.state.jobs, {});
  await m.close();
});

test('CANCELLED job: reported as an error, nothing marked done', async () => {
  const m = await fresh({ jobFinal: 'CANCELLED' });
  const r = await run(m.url, plan(), ['--confirm', '--bulk-threshold', '0']);
  assert.equal(r.code, 1, r.out + r.err);
  assert.ok(r.report.errors.some((e) => /ended CANCELLED/.test(e.message)));
  assert.equal(m.db.users.length, 0);
  assert.deepEqual(r.state.usersDone, {});
  await m.close();
});

test('dry run: VALIDATED_WITH_ERRORS surfaces the per-user rejection and exits 1; nothing written', async () => {
  const m = await fresh({ strictUsername: true });
  const p = plan({ users: [{ username: 'm001', emailless: true, seat: SEATC, groups: [], sites: [], roles: [] }, ...mkUsers(2)] });
  const r = await run(m.url, p, ['--bulk-threshold', '0'], undefined, { MITTI_EMAILLESS_PASSWORD: 'Some-Default-Pw-1!' });
  assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.out, /VALIDATED_WITH_ERRORS/);
  assert.match(r.out, /REASON_INVALID_USERNAME_FORMAT/);
  assert.equal(m.db.log.length, 0);
  assert.equal(m.db.users.length, 0);
  noLeak(r);
  await m.close();
});

test('confirmed run with a validation error is blocked before the write job (exit 2)', async () => {
  const m = await fresh({ strictUsername: true });
  const p = plan({ users: [{ username: 'm001', emailless: true, seat: SEATC, groups: [], sites: [], roles: [] }] });
  const r = await run(m.url, p, ['--confirm', '--bulk-threshold', '0'], undefined, { MITTI_EMAILLESS_PASSWORD: 'Some-Default-Pw-1!' });
  assert.equal(r.code, 2, r.out + r.err);
  assert.equal(m.db.jobStarts.filter((s) => !s.validate_only).length, 0);
  await m.close();
});

/* ------------------------------------------------------- resume and rate limit */
test('resume: after a polling timeout the job id is in the state and a rerun resumes polling instead of submitting again', async () => {
  const m = await fresh({ jobStall: true });
  const dir = mkdtempSync(join(tmpdir(), 'bulk-'));
  const r1 = await run(m.url, plan({ users: mkUsers(20) }), ['--confirm', '--bulk-threshold', '0', '--job-timeout-min', '0.004'], dir);
  assert.equal(r1.code, 1, r1.out + r1.err);
  assert.ok(r1.report.errors.some((e) => /still EXECUTING after 0.004 min/.test(e.message) && /Run the same command again/.test(e.message)));
  assert.ok(r1.state.jobs.write.id && r1.state.jobs.write.started);
  const jobId = r1.state.jobs.write.id;
  assert.equal(m.db.users.length, 0);
  assert.equal(m.db.jobStarts.filter((s) => !s.validate_only).length, 1);

  m.opts.jobStall = false; // the job is allowed to finish
  const r2 = await run(m.url, plan({ users: mkUsers(20) }), ['--confirm', '--bulk-threshold', '0'], dir);
  assert.equal(r2.code, 0, r2.out + r2.err);
  assert.match(r2.out, new RegExp('resuming bulk job ' + jobId));
  assert.equal(m.db.jobStarts.filter((s) => !s.validate_only).length, 1, 'the real job was not submitted twice');
  assert.equal(jobCalls(m, 'init').filter((c) => c.id === jobId).length, 1);
  assert.equal(m.db.users.length, 20);
  assert.deepEqual(r2.state.jobs, {});
  assert.equal(Object.keys(r2.state.usersDone).length, 20);
  await m.close();
});

test('D3: a started job is resumed even when the plan content changed since (never a second job, the first id is not lost)', async () => {
  const m = await fresh({ jobStall: true });
  const dir = mkdtempSync(join(tmpdir(), 'bulk-'));
  const r1 = await run(m.url, plan({ users: mkUsers(6) }), ['--confirm', '--bulk-threshold', '0', '--job-timeout-min', '0.004'], dir);
  const old = r1.state.jobs.write.id;
  m.opts.jobStall = false;
  // the rerun re-reads the account: one user now exists, so the batch content differs from the first run
  m.seedUser('u00000@acme.example');
  const r2 = await run(m.url, plan({ users: mkUsers(6) }), ['--confirm', '--bulk-threshold', '0'], dir);
  assert.match(r2.out, new RegExp('resuming bulk job ' + old), r2.out);
  assert.equal(m.db.jobStarts.filter((s) => !s.validate_only).length, 1, 'no second job was submitted while the first existed');
  assert.deepEqual(r2.state.jobs, {}, 'the finished job record is cleared');
  await m.close();
});

test('D4: an upload to a job that was interrupted before the job started is not continued (a fresh job is used)', async () => {
  const m = await fresh({ jobStall: true });
  const dir = mkdtempSync(join(tmpdir(), 'bulk-'));
  const r1 = await run(m.url, plan({ users: mkUsers(6) }), ['--confirm', '--bulk-threshold', '0', '--job-timeout-min', '0.004'], dir);
  const stateFile = join(dir, 'state.json'); const st = JSON.parse(readFileSync(stateFile, 'utf8'));
  const old = st.jobs.write.id; st.jobs.write.started = false; st.jobs.write.added = 0; st.jobs.write.sending = 0; // as if the run died during the upload call
  writeFileSync(stateFile, JSON.stringify(st));
  m.opts.jobStall = false;
  const r2 = await run(m.url, plan({ users: mkUsers(6) }), ['--confirm', '--bulk-threshold', '0'], dir);
  assert.equal(r2.code, 0, r2.out + r2.err);
  assert.match(r2.out, /earlier upload to bulk job .* was interrupted/); assert.ok(!new RegExp('resuming bulk job ' + old).test(r2.out));
  assert.equal(Object.keys(r2.state.usersDone).length, 6); await m.close();
});

test('429 on a job start call: waited out with x-ratelimit-reset and retried; the job still completes', async () => {
  const m = await fresh({ job429: { start: 1 } });
  const r = await run(m.url, plan({ users: mkUsers(8) }), ['--confirm', '--bulk-threshold', '0']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /rate limited on \/users\/v1\/users\/upsert\/jobs\//);
  assert.equal(m.db.users.length, 8);
  assert.equal(jobCalls(m, 'start').length, 3, 'one retry + the write job start');
  await m.close();
});

/* ------------------------------------------------- mapping, seats, scale */
test('results are mapped to users by username when the job returns them in another order', async () => {
  const m = await fresh({ jobShuffle: true });
  const r = await run(m.url, plan({ users: mkUsers(1200) }), ['--confirm', '--bulk-threshold', '0']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(m.db.users.length, 1200);
  for (const u of m.db.users.slice(0, 1200)) assert.equal(r.state.usersDone[u.username], u.id, u.username);
  assert.ok(jobCalls(m, 'get').some((c) => c.query.next_page_token), 'results were paged');
  await m.close();
});

test('seat gate works as with the sync upsert: blocked without --ack-seats, nothing written; passes with it', async () => {
  const p = plan({ users: [{ username: 'ann@acme.example', first: 'Ann', last: 'A', seat: 'SUBSCRIPTION_SEAT_TYPE_PREMIUM', groups: [], sites: [], roles: [] }, ...mkUsers(2)] });
  const m = await fresh({ freeSeats: 0 });
  const blocked = await run(m.url, p, ['--confirm', '--bulk-threshold', '0']);
  assert.equal(blocked.code, 2, blocked.out);
  assert.match(blocked.out, /--ack-seats 1/);
  assert.equal(m.db.log.length, 0);
  assert.equal(m.db.users.length, 0);
  assert.equal(blocked.report.summary.extraSeats, 1);
  const ok = await run(m.url, p, ['--confirm', '--ack-seats', '1', '--bulk-threshold', '0']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.equal(m.db.users.length, 3);
  await m.close();
});

test('seat purchase signalled only as per-user INFO in job results still blocks the write until acknowledged', async () => {
  const p = plan({ users: [{ username: 'ann@acme.example', first: 'Ann', last: 'A', seat: 'SUBSCRIPTION_SEAT_TYPE_PREMIUM', groups: [], sites: [], roles: [] }, { username: 'bob@acme.example', first: 'Bob', last: 'B', seat: 'SUBSCRIPTION_SEAT_TYPE_PREMIUM', groups: [], sites: [], roles: [] }] });
  const m = await fresh({ freeSeats: 1, seatInfoMode: true });
  const blocked = await run(m.url, p, ['--confirm', '--bulk-threshold', '0']);
  assert.equal(blocked.code, 2, blocked.out);
  assert.match(blocked.out, /SEAT WARNING: 1 user/);
  assert.match(blocked.out, /--ack-seats 1/);
  assert.equal(m.db.users.length, 0);
  assert.equal(blocked.report.seat.flags.length, 1);
  await m.close();
});

test('sites, groups and roles are unchanged in the jobs flow: references are resolved and sent as groups.add / sites.add', async () => {
  const m = await fresh();
  const p = plan({
    sites: [{ path: ['France'] }, { path: ['France', 'Dagneux'] }], groups: [{ name: 'Maintenance' }],
    users: mkUsers(3, 'w', { groups: ['Maintenance'], sites: ['France > Dagneux'] }),
  });
  const r = await run(m.url, p, ['--confirm', '--bulk-threshold', '0', '--root-label', 'country']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(r.report.created, { sites: 2, groups: 1, users: 3 });
  const dag = m.db.sites.find((s) => s.name === 'Dagneux');
  assert.ok(m.db.users.every((u) => u.sites.length === 1 && u.sites[0] === dag.id && u.groups.length === 1));
  const writeInit = m.db.hits.filter((h) => h.path === '/users/v1/users/upsert/jobs' && h.method === 'POST').pop();
  assert.deepEqual(writeInit.body.users[0].user.sites, { add: [{ id: dag.id }] });
  assert.ok(!JSON.stringify(writeInit.body).includes('add_references'));
  await m.close();
});

test('mock strictness: job calls with a wrong shape or order are rejected', async () => {
  const m = await fresh();
  const call = (method, path, body) => fetch(m.url + path, { method, headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const u = (name) => ({ user: { username: name } });
  assert.equal((await call('POST', '/users/v1/users/upsert/jobs', { users: [{ username: 'x@acme.example' }] })).status, 400, 'missing user wrapper');
  assert.equal((await call('POST', '/users/v1/users/upsert/jobs', { users: Array.from({ length: 2001 }, (_, i) => u(`z${i}@acme.example`)) })).status, 400, 'over 2000');
  assert.equal((await call('POST', '/users/v1/users/upsert/jobs/job-nope', { validate_only: true })).status, 404, 'start before init');
  const init = await (await call('POST', '/users/v1/users/upsert/jobs', { users: [u('a@acme.example')] })).json();
  assert.ok(init.job_id); assert.equal(init.users_count, 1);
  assert.equal((await call('GET', '/users/v1/users/upsert/jobs/' + init.job_id)).status, 400, 'poll before start');
  const more = await (await call('POST', '/users/v1/users/upsert/jobs', { job_id: init.job_id, users: [u('b@acme.example')] })).json();
  assert.equal(more.job_id, init.job_id); assert.equal(more.users_count, 2);
  assert.equal((await call('POST', '/users/v1/users/upsert/jobs/' + init.job_id, {})).status, 400, 'validate_only is required');
  // email_settings omitted: the real API would send emails, and the mock records exactly that
  assert.equal((await call('POST', '/users/v1/users/upsert/jobs/' + init.job_id, { validate_only: true })).status, 200);
  assert.equal(m.db.jobStarts[0].sendEmail, true);
  assert.equal((await call('POST', '/users/v1/users/upsert/jobs/' + init.job_id, { validate_only: true })).status, 400, 'start twice');
  assert.equal((await call('POST', '/users/v1/users/upsert/jobs', { job_id: init.job_id, users: [u('c@acme.example')] })).status, 400, 'add after start');
  const g = await (await call('GET', '/users/v1/users/upsert/jobs/' + init.job_id + '?limit=10')).json();
  assert.equal(g.job.status, 'STATUS_VALIDATING');
  await m.close();
});

test('15000 users: dry run, validate job and write job complete in the mock in a few seconds', { timeout: 120000 }, async () => {
  const m = await fresh();
  const t0 = Date.now();
  const r = await run(m.url, plan({ users: mkUsers(15000) }), ['--confirm']); // default threshold: jobs automatically
  const secs = (Date.now() - t0) / 1000;
  assert.equal(r.code, 0, r.out.slice(-800) + r.err);
  assert.equal(m.db.users.length, 15000);
  assert.equal(r.report.created.users, 15000);
  assert.equal(r.report.validated, 15000);
  assert.equal(syncHits(m).length, 0, 'no sync upsert at all');
  assert.equal(jobCalls(m, 'init').length, 16, '8 uploads for the validate job + 8 for the write job');
  assert.equal(Object.keys(r.state.usersDone).length, 15000);
  assert.ok(secs < 60, `took ${secs}s`);
  noLeak(r);
  await m.close();
});
