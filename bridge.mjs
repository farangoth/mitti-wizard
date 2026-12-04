#!/usr/bin/env node
/* Bridge between the wizard page (shared page database) and runner.mjs. Node 18+, standard library only.
 * Claude runs these in the chat session; see docs/runbook.md. Nothing here talks to Mitti.
 *
 *   snapshot-docs  --snapshot mitti-account.json --out-dir D --req-id R   page documents from a runner snapshot
 *   assemble-plan  --in-dir D --out mitti-plan.json                       rebuild the plan the page saved (sha256 verified)
 *   result-doc     --report report.json --req-id R --plan-sha S --out F   the dry-run result the page shows
 *   apply-doc      --report report.json --result-id ID --out F            the apply result the page shows
 *   check-approval --approve A.json --result R.json --plan-meta M.json --plan mitti-plan.json
 *                                                       [--max-age-min 60]   exit 0 only if the button approved THIS result and THIS plan file, recently
 *   whoami-doc     --report who.json --req-id R --out F                    the token check the page shows (organisation the token reaches)
 *   with-token     --secret S.json [--emailless P.json] -- <command...>   run a command with MITTI_TOKEN (and MITTI_EMAILLESS_PASSWORD) set, never printed
 */
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';

const [cmd, ...rest] = process.argv.slice(2);
const dd = rest.indexOf('--');
const { values: a } = parseArgs({
  args: dd >= 0 ? rest.slice(0, dd) : rest,
  options: { snapshot: { type: 'string' }, 'out-dir': { type: 'string' }, 'req-id': { type: 'string' }, 'in-dir': { type: 'string' }, out: { type: 'string' }, report: { type: 'string' }, 'plan-sha': { type: 'string' }, 'result-id': { type: 'string' }, approve: { type: 'string' }, result: { type: 'string' }, 'plan-meta': { type: 'string' }, plan: { type: 'string' }, secret: { type: 'string' }, 'max-age-min': { type: 'string' }, emailless: { type: 'string' } },
});
const MAX_DOC = 180000; // characters of JSON per document (the store allows 256 KiB)
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const body = (j) => (j && j.data && typeof j.data === 'object' && !Array.isArray(j.data) ? j.data : j); // ArtifactData out_dir may wrap the body
const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const fail = (m, code = 1) => { console.error(m); process.exit(code); };
const trimList = (l, n = 30) => (l || []).slice(0, n).map((x) => (typeof x === 'string' ? x.slice(0, 300) : { ...x, message: String(x.message || '').slice(0, 300) }));

function chunkBySize(items) {
  const out = []; let cur = [], size = 2;
  for (const it of items) {
    const n = JSON.stringify(it).length + 1;
    if (cur.length && size + n > MAX_DOC) { out.push(cur); cur = []; size = 2; }
    cur.push(it); size += n;
  }
  if (cur.length || !out.length) out.push(cur);
  return out;
}
function findFiles(dir, re, acc = []) {
  for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) findFiles(p, re, acc); else if (re.test(f)) acc.push(p); }
  return acc;
}

if (cmd === 'snapshot-docs') {
  if (!a.snapshot || !a['out-dir'] || !a['req-id']) fail('Need --snapshot, --out-dir, --req-id');
  const snap = read(a.snapshot); mkdirSync(a['out-dir'], { recursive: true });
  const sites = chunkBySize(snap.sites || []), users = chunkBySize(snap.users || []);
  sites.forEach((c, i) => writeFileSync(join(a['out-dir'], `snap-sites-${i}.json`), JSON.stringify({ i, sites: c })));
  users.forEach((c, i) => writeFileSync(join(a['out-dir'], `snap-users-${i}.json`), JSON.stringify({ i, users: c })));
  const meta = { reqId: a['req-id'], at: new Date().toISOString(), orgId: snap.orgId || '', orgName: snap.orgName || '', host: snap.host || '', typeIds: snap.typeIds || {}, rootLabels: snap.rootLabels || [], levelNames: snap.levelNames || {}, groups: snap.groups || [], permissionSets: snap.permissionSets || [], counts: { sites: (snap.sites || []).length, groups: (snap.groups || []).length, users: (snap.users || []).length, permissionSets: (snap.permissionSets || []).length }, siteChunks: sites.length, userChunks: users.length };
  if (JSON.stringify(meta).length > 240000) fail('Groups and permission sets are too large for one document.');
  writeFileSync(join(a['out-dir'], 'snap-meta.json'), JSON.stringify(meta));
  console.log(`Wrote snap-sites-0..${sites.length - 1}, snap-users-0..${users.length - 1}, snap-meta. Upload the chunks first and snap-meta LAST: the page loads on snap-meta.`);
} else if (cmd === 'assemble-plan') {
  if (!a['in-dir'] || !a.out) fail('Need --in-dir and --out');
  const mf = findFiles(a['in-dir'], /^plan-meta\.json$/)[0]; if (!mf) fail('plan-meta.json not found');
  const meta = body(read(mf));
  const parts = findFiles(a['in-dir'], /^plan-\d+\.json$/).map((f) => body(read(f))).sort((x, y) => x.i - y.i);
  if (parts.length !== meta.chunks || parts.some((p, i) => p.i !== i)) fail(`Expected ${meta.chunks} plan chunks, found ${parts.length}`);
  const text = parts.map((p) => p.text).join('');
  if (meta.sha256 && sha256(text) !== meta.sha256) fail('The assembled plan does not match its sha256: do not use it.', 3);
  JSON.parse(text); writeFileSync(a.out, text);
  console.log(`Plan written to ${a.out} (sha256 ${sha256(text).slice(0, 16)}...)`);
} else if (cmd === 'result-doc') {
  if (!a.report || !a['req-id'] || !a['plan-sha'] || !a.out) fail('Need --report, --req-id, --plan-sha, --out');
  const r = read(a.report), sm = r.summary || {};
  const doc = { reqId: a['req-id'], resultId: randomBytes(6).toString('hex'), planSha: a['plan-sha'], at: new Date().toISOString(), ok: !(r.problems || []).length && !(r.errors || []).length && !!r.summary, problems: trimList(r.problems), warnings: trimList(r.warnings), errors: trimList(r.errors), counts: sm.counts || null, fullSeatNew: sm.fullSeatNew || 0, fields: sm.fields ? { create: (sm.fields.create || []).length, exists: (sm.fields.exists || []).length, values: sm.fields.values || 0, manual: trimList(sm.fields.manual || []) } : null, newRoots: sm.newRoots || [], extraSeats: sm.extraSeats || 0, seatFlags: (r.seat?.flags || []).length, host: sm.host || '', org: sm.org || '', stages: sm.stages || [], emailSends: !!sm.emailSends };
  writeFileSync(a.out, JSON.stringify(doc)); console.log(`resultId ${doc.resultId} ok=${doc.ok} extraSeats=${doc.extraSeats}`);
} else if (cmd === 'whoami-doc') {
  if (!a.report || !a['req-id'] || !a.out) fail('Need --report, --req-id, --out');
  const r = read(a.report); const doc = { reqId: a['req-id'], at: new Date().toISOString(), ok: !!r.ok && !!r.orgName, orgName: String(r.orgName || '').slice(0, 200), host: r.host || '' };
  writeFileSync(a.out, JSON.stringify(doc)); console.log(`whoami written: ok=${doc.ok}${doc.ok ? ' org="' + doc.orgName + '"' : ''}`);
} else if (cmd === 'apply-doc') {
  if (!a.report || !a['result-id'] || !a.out) fail('Need --report, --result-id, --out');
  const r = read(a.report);
  const doc = { resultId: a['result-id'], at: new Date().toISOString(), ok: !(r.errors || []).length, created: r.created || {}, updated: r.updated || {}, roleAssignments: r.roleAssignments || 0, fields: r.fields || null, errors: trimList(r.errors, 50), skipped: trimList(r.skipped, 50), warnings: trimList(r.warnings, 20) };
  writeFileSync(a.out, JSON.stringify(doc)); console.log(`apply result written: ok=${doc.ok}`);
} else if (cmd === 'check-approval') {
  if (!a.approve || !a.result || !a['plan-meta'] || !a.plan) fail('Need --approve, --result, --plan-meta, --plan');
  const ap = body(read(a.approve)), rs = body(read(a.result)), pm = body(read(a['plan-meta']));
  const norm = (x) => String(Array.isArray(x) ? x.join(',') : x || '').split(',').filter(Boolean).sort().join(',');
  const why = [];
  // A missing field must never match another missing field (undefined === undefined).
  for (const [label, v] of [['approval resultId', ap.resultId], ['approval pageSha', ap.pageSha], ['result resultId', rs.resultId], ['result planSha', rs.planSha], ['plan-meta sha256', pm.sha256]]) if (!v) why.push(`${label} is missing`);
  // The file the runner will be given must be the plan the human approved, byte for byte.
  const fileSha = sha256(readFileSync(a.plan, 'utf8'));
  if (fileSha !== pm.sha256) why.push('the plan file given to the runner is not the plan that was saved and approved');
  // An approval and its dry run are only good for a short time: the account can change in between (default 60 minutes, --max-age-min to change it).
  const maxAge = Number(a['max-age-min'] || 60) * 60000;
  for (const [label, at] of [['approval', ap.at], ['dry-run result', rs.at]]) {
    const t = Date.parse(at || '');
    if (!t) why.push(`the ${label} has no time`); else if (Date.now() - t > maxAge) why.push(`the ${label} is older than ${maxAge / 60000} minutes: run the dry run again`);
  }
  if (!rs.ok) why.push('the dry-run result is not ok');
  if (ap.resultId !== rs.resultId) why.push('the approval is for a different result');
  if (ap.pageSha !== rs.planSha) why.push('the approval is for a different plan');
  if (rs.planSha !== pm.sha256) why.push('the saved plan changed after the dry run');
  if (!norm(ap.stages) || norm(ap.stages) !== norm(rs.stages) || norm(rs.stages) !== norm(pm.stages)) why.push(`the scope differs (approved ${norm(ap.stages) || 'none'}, dry run ${norm(rs.stages) || 'none'}, saved plan ${norm(pm.stages) || 'none'})`);
  if (Number(ap.ackSeats) !== Number(rs.extraSeats)) why.push(`the approved seats (${ap.ackSeats}) differ from the extra seats found (${rs.extraSeats})`);
  if (why.length) fail('NOT APPROVED: ' + why.join('; '), 3);
  console.log(`APPROVED ACK_SEATS=${Number(rs.extraSeats)}`);
} else if (cmd === 'with-token') {
  if (!a.secret || dd < 0 || dd === rest.length - 1) fail('Usage: with-token --secret S.json [--emailless P.json] -- <command...>');
  const sec = body(read(a.secret)); const token = String(sec.token || '');
  if (token.length < 20) fail('The secret file has no usable token.');
  const [exe, ...argv] = rest.slice(dd + 1);
  const env = { ...process.env, MITTI_TOKEN: token };
  if (a.emailless) { const pw = String(body(read(a.emailless)).password || ''); if (!pw) fail('The email-less password file has no password.'); env.MITTI_EMAILLESS_PASSWORD = pw; }
  const child = spawn(exe, argv, { stdio: 'inherit', env });
  child.on('close', (c) => process.exit(c ?? 1));
} else fail('Commands: snapshot-docs, assemble-plan, result-doc, whoami-doc, apply-doc, check-approval, with-token');
