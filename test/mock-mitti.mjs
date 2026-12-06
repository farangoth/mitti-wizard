// In-memory mock of the Mitti endpoints the runner uses. Strict about the request shapes verified
// against the real test organisation (structure_type object, page_size <= 100), so a regression fails loudly.
import http from 'node:http';
import { randomUUID } from 'node:crypto';

export function startMock(opts = {}) {
  const o = { upsertLimit: 1000, windowMs: 1000, freeSeats: 1000, strictUsername: false, token: 'test-token', ...opts };
  const db = { sites: [], groups: [], users: [], memberships: [], newSeen: 0, roleMembers: [], userFields: [], attrs: [], log: [], hits: [], upsertStamps: [], jobs: {}, jobCalls: [], jobStarts: [] };
  const permsets = [
    { id: 'ps-std', name: 'Standard', seats: ['SUBSCRIPTION_SEAT_TYPE_PREMIUM'], def: ['SUBSCRIPTION_SEAT_TYPE_PREMIUM'], emailless: true },
    { id: 'ps-basic', name: 'Basic', seats: ['SUBSCRIPTION_SEAT_TYPE_LITE', 'SUBSCRIPTION_SEAT_TYPE_PREMIUM'], def: ['SUBSCRIPTION_SEAT_TYPE_LITE'], emailless: true },
    { id: 'ps-guest', name: 'Guest', seats: ['SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', 'SUBSCRIPTION_SEAT_TYPE_LITE', 'SUBSCRIPTION_SEAT_TYPE_PREMIUM'], def: ['SUBSCRIPTION_SEAT_TYPE_COLLABORATOR'], emailless: true },
  ];
  const ancestors = (s) => { const a = []; for (let p = s.parent; p;) { const ps = db.sites.find((x) => x.id === p); if (!ps) break; a.unshift({ uuid: ps.id, name: ps.name }); p = ps.parent; } return a; };
  const hasAncestor = (siteId, ids) => { for (let p = db.sites.find((x) => x.id === siteId)?.parent; p;) { if (ids.includes(p)) return true; p = db.sites.find((x) => x.id === p)?.parent; } return false; };

  const idx = new Map(); let idxLen = 0; // lowercase username -> user, extended as users are added (db.users is append-only)
  const findUser = (name) => { for (; idxLen < db.users.length; idxLen++) idx.set(String(db.users[idxLen].username).toLowerCase(), db.users[idxLen]); return idx.get(String(name).toLowerCase()); };
  const seed = (type, name, parent = '', label = 'country') => { const s = { id: randomUUID(), name, parent, label }; (type === 'site' ? db.sites : db.groups).push(s); return s; };
  const seedUser = (username, extra = {}) => { const u = { id: randomUUID(), username, email: username.includes('@') ? username : '', seat: 'SUBSCRIPTION_SEAT_TYPE_COLLABORATOR', groups: [], sites: [], ...extra }; db.users.push(u); return u; };

  // Per-user processing shared by the sync upsert and the job flow (same results, same errors).
  const processUsers = (users, validateOnly, opts = {}) => {
    let premiumNew = 0;
    const items = users.map(({ user: u }) => {
      const errors = [];
      const err = (reason) => errors.push({ level: 'LEVEL_ERROR', reason, message: reason });
      const existing = findUser(u.username);
      if (o.strictUsername && !String(u.username).includes('@') && !existing) err('REASON_INVALID_USERNAME_FORMAT');
      for (const g of u.groups?.add || []) if (!db.groups.some((x) => x.id === g.id)) err('REASON_INVALID_VALUE_REFERENCE_ID_DOES_NOT_FOUND');
      const sids = (u.sites?.add || []).map((s) => s.id);
      for (const s of sids) { if (!db.sites.some((x) => x.id === s)) err('REASON_INVALID_VALUE_REFERENCE_ID_DOES_NOT_FOUND'); else if (hasAncestor(s, [...sids, ...(existing?.sites || [])])) err('REASON_USER_ALREADY_ASSIGNED_TO_ANCESTOR_SITE'); }
      if (!existing && !String(u.username).includes('@') && !u.password) errors.push({ level: 'LEVEL_FATAL', reason: 'REASON_FIELD_MANDATORY_FOR_CREATION', message: 'Password is required for users with non-email usernames' });
      if (!existing) {
        if (!u.seat_type || !u.permission_set?.id) err('REASON_FIELD_MANDATORY_FOR_CREATION');
        else if (!permsets.find((p) => p.id === u.permission_set.id)?.seats.includes(u.seat_type)) err('REASON_INVALID_SEAT_PERMISSION_SET_COMBINATION');
        if (u.seat_type === 'SUBSCRIPTION_SEAT_TYPE_PREMIUM') premiumNew++;
        if (o.seatInfoMode && !opts.noSeat && ++db.newSeen > o.freeSeats) errors.push({ level: 'LEVEL_INFO', reason: 'REASON_SEAT_LIMIT_REACHED', value_hint: u.seat_type, message: 'Additional seat purchase required - you will be charged for this seat' });
      }
      let op = { action: existing ? 'ACTION_UPDATE' : 'ACTION_CREATE', status: 'STATUS_VALIDATED', fields: [] }, id = existing?.id || '';
      if (!validateOnly && !errors.length) {
        const rec = existing || seedUser(u.username, { seat: u.seat_type });
        id = rec.id;
        rec.groups.push(...(u.groups?.add || []).map((g) => g.id));
        rec.sites.push(...sids);
      }
      if (validateOnly && !existing) id = '';
      return { operation: op, user: { id, username: u.username, groups: { add: (u.groups?.add || []).map((g) => ({ id: g.id, valid: true })), remove: [] }, sites: { add: (u.sites?.add || []).map((g) => ({ id: g.id, valid: true })), remove: [] } }, errors };
    });
    return { items, premiumNew };
  };

  // ---- bulk user jobs: strict about request shapes (docs: usersservice_init/start/get CreateOrUpdateUsersJob; limits 2000 users per init call)
  // Status progression is driven by polls: GET #1 VALIDATING, #2 VALIDATED(_WITH_ERRORS), then (not validate-only) EXECUTING x(1 + opts.jobExtraPolls), then the final status.
  // opts: job429 {init,start,get} = number of 429 answers to give first; jobStall = never leave EXECUTING; jobFinal = 'ERRORED' | 'CANCELLED'; jobShuffle = results in reverse order.
  // Writes are applied to the db only when the job completes. The job endpoints are not logged as "writes" for validate_only jobs (nothing changes), so a dry run keeps db.log empty.
  const fails = { init: 0, start: 0, get: 0 }; let failsInit = false;
  const jobRoute = (method, id, query, body, send, write) => {
    if (!failsInit) { Object.assign(fails, o.job429 || {}); failsInit = true; }
    const bad = (m) => send(400, { code: 3, message: m });
    const hit = (what, extra = {}) => { const h = { what, id, ...extra }; db.jobCalls.push(h); return h; };
    const lim = (what) => { if (fails[what] > 0) { fails[what]--; send(429, { message: 'Too Many Requests' }, { 'x-ratelimit-reset': '1' }); return true; } return false; };
    if (!id && method === 'POST') { // init
      const ih = hit('init'); if (lim('init')) return;
      const extra = Object.keys(body).filter((k) => !['job_id', 'users'].includes(k)); if (extra.length) return bad('unknown field ' + extra[0]);
      if (!Array.isArray(body.users) || !body.users.length) return bad('users is required');
      if (body.users.length > 2000) return bad('max 2000 users per request');
      if (body.users.some((x) => !x || typeof x.user !== 'object' || !x.user || !x.user.username || Object.keys(x).length !== 1)) return bad('each entry needs a user object: { user: {...} }');
      let job;
      if (body.job_id !== undefined) { job = db.jobs[body.job_id]; if (!job) return send(404, { message: 'job not found' }); if (job.started) return bad('job already started'); }
      else { job = { id: 'job-' + randomUUID().slice(0, 8), users: [], started: false, polls: 0, status: 'PENDING', calls: 0 }; db.jobs[job.id] = job; }
      job.users.push(...body.users); job.calls++; ih.id = job.id;
      return send(200, { job_id: job.id, users_count: job.users.length });
    }
    const job = db.jobs[id];
    if (method === 'POST') { // start
      hit('start'); if (lim('start')) return;
      if (!job) return send(404, { message: 'job not found' });
      if (job.started) return bad('job already started');
      if (!job.users.length) return bad('job has no users');
      if (typeof body.validate_only !== 'boolean') return bad('validate_only is required');
      job.started = true; job.validateOnly = body.validate_only; job.sendEmail = body.email_settings ? body.email_settings.send_email : true; // the real API sends emails when email_settings is omitted
      db.jobStarts.push({ id, validate_only: body.validate_only, email_settings: body.email_settings, sendEmail: job.sendEmail });
      if (!job.validateOnly) write();
      const v = processUsers(job.users.map((x) => x), true); job.val = v.items; job.premiumNew = v.premiumNew; // validation runs at start
      return send(200, { job_id: id });
    }
    if (method === 'DELETE') { hit('cancel'); if (!job) return send(404, { message: 'job not found' }); if (!['COMPLETED', 'COMPLETED_WITH_ERRORS', 'ERRORED'].includes(job.status)) job.status = 'CANCELLED'; return send(200, {}); }
    if (method === 'GET') { // poll / results
      hit('get', { query: Object.fromEntries(query) }); if (lim('get')) return;
      if (!job) return send(404, { message: 'job not found' });
      if (!job.started) return bad('job has not been started');
      const limit = query.has('limit') ? Number(query.get('limit')) : 50;
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) return bad('limit must be 1..1000');
      const terminal = ['VALIDATED', 'VALIDATED_WITH_ERRORS', 'COMPLETED', 'COMPLETED_WITH_ERRORS', 'ERRORED', 'CANCELLED'];
      const hasErr = (items) => items.some((it) => (it.errors || []).some((e) => /ERROR|FATAL/.test(e.level)));
      const stop = job.status === 'CANCELLED' || job.status === 'ERRORED' || job.status.startsWith('COMPLETED') || (job.validateOnly && job.status.startsWith('VALIDATED'));
      if (!stop && !query.has('next_page_token')) {
        job.polls++;
        const n = job.polls, valStatus = hasErr(job.val) ? 'VALIDATED_WITH_ERRORS' : 'VALIDATED';
        if (n === 1) job.status = 'VALIDATING';
        else if (n === 2) job.status = valStatus;
        else if (job.validateOnly) job.status = valStatus;
        else if (o.jobStall || n < 4 + (o.jobExtraPolls || 0)) job.status = 'EXECUTING';
        else if (o.jobFinal === 'CANCELLED') job.status = 'CANCELLED';
        else if (o.jobFinal === 'ERRORED') job.status = 'ERRORED';
        else {
          // opts.jobExecFail(username) => true makes that user fail at execution time (after a clean validation): not written, LEVEL_ERROR REASON_INTERNAL
          const failing = job.users.map((x) => !!o.jobExecFail?.(x.user.username));
          const ex = processUsers(job.users.filter((x, i) => !failing[i]), false, { noSeat: true }); // the real write
          let k = 0;
          job.final = job.users.map((x, i) => {
            const seatErrs = job.val[i].errors.filter((e) => e.reason === 'REASON_SEAT_LIMIT_REACHED');
            if (failing[i]) return { operation: { action: 'ACTION_CREATE', status: 'STATUS_ERRORED', fields: [] }, user: { id: '', username: x.user.username }, errors: [{ level: 'LEVEL_ERROR', reason: 'REASON_INTERNAL', message: 'internal error' }] };
            const it = ex.items[k++]; return { ...it, errors: [...it.errors, ...seatErrs] };
          });
          job.status = hasErr(job.final) ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
        }
      }
      const fin = job.status === 'CANCELLED' ? [] : job.final || job.val;
      const shown = ['VALIDATING', 'PENDING'].includes(job.status) ? [] : o.jobShuffle ? fin.slice().reverse() : fin;
      const off = Number(query.get('next_page_token') || 0);
      const page = shown.slice(off, off + limit);
      const done = job.status === 'EXECUTING' ? Math.floor(job.users.length / 2) : terminal.includes(job.status) ? job.users.length : 0;
      const required = Math.max(0, job.premiumNew - o.freeSeats);
      return send(200, {
        job: { id, status: 'STATUS_' + job.status, total_users: job.users.length, validate_only: job.validateOnly, user_status_counts: [{ key: job.status === 'EXECUTING' ? 'STATUS_COMPLETED' : 'STATUS_' + job.status, value: done }], ...(o.seatInfoMode ? {} : { seat_usage: { used: [], required: required ? [{ key: 'SUBSCRIPTION_SEAT_TYPE_PREMIUM', value: required }] : [] } }) },
        users: page.map((it) => ({ ...it, operation: { ...it.operation, status: 'STATUS_' + (job.status.startsWith('VALIDATED') ? 'VALIDATED' : job.status) } })),
        page_token: off + limit < shown.length ? String(off + limit) : '',
      });
    }
    return send(405, { message: 'method not allowed' });
  };

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
      const body = raw ? JSON.parse(raw) : {};
      db.hits.push({ method: req.method, path: req.url, auth: req.headers.authorization, body });
      if (req.headers.authorization !== 'Bearer ' + o.token) return send(401, { code: 16, message: 'unauthenticated' });
      const path = req.url;
      const write = () => db.log.push({ method: req.method, path, body });

      if (path === '/structures/v1/structures/search') {
        const t = body.structure_type?.system_structure_type;
        if (!t) return send(400, { code: 3, message: 'structure_type is required' });
        if ((body.params?.page?.page_size || 0) > 100) return send(400, { code: 3, message: 'page_size: value must be less than or equal to 100' });
        const list = t === 'SYSTEM_STRUCTURE_TYPE_SITE' ? db.sites : db.groups;
        const off = Number(body.params?.page?.page_token || 0), n = body.params?.page?.page_size || 25;
        const results = list.slice(off, off + n).map((s) => ({ legacy_fields: t.endsWith('SITE') ? { label: s.label || 'location' } : null, structure_uuid: s.id, name: s.name, structure_type: t.endsWith('SITE') ? 'site' : 'group', direct_member_count: t.endsWith('SITE') ? db.users.filter((u) => u.sites.includes(s.id)).length : 0, parent: s.parent ? { uuid: s.parent, name: db.sites.find((x) => x.id === s.parent)?.name } : null, ancestors: t.endsWith('SITE') ? ancestors(s) : [], description: s.description || '' }));
        return send(200, { results, next_page_token: off + n < list.length ? String(off + n) : '', total_count: list.length });
      }
      if (path === '/structures/v1/structures' && req.method === 'POST') {
        write();
        const { name, structure_type_id: t, parent_structure_id: p } = body;
        if (!['uuid-site', 'uuid-group'].includes(t)) return send(400, { code: 3, message: 'invalid field structure_type_id: value must be parsable as UUIDv4' });
        if (!name) return send(400, { code: 3, message: 'bad structure' });
        if (o.requiredGroupField && t === 'uuid-group' && !(body.fields || []).length) return send(400, { code: 3, message: 'required field missing' });
        if (p && !db.sites.some((s) => s.id === p)) return send(400, { code: 3, message: 'parent not found' });
        const par = p && db.sites.find((x) => x.id === p);
        if (par && par.label === 'location') return send(400, { code: 3, message: 'cannot create child structure: parent is already at the lowest level of the hierarchy' });
        const s = { id: randomUUID(), name, parent: p || '', description: body.description, label: par ? ['country', 'state', 'region', 'area', 'location'][['country', 'state', 'region', 'area', 'location'].indexOf(par.label) + 1] : (body.meta_label || 'location') };
        (t === 'uuid-site' ? db.sites : db.groups).push(s);
        return send(200, { structure: { id: s.id, name, structure_type_id: t, parent_structure_id: s.parent } });
      }
      const meta = path.match(/^\/structures\/v1\/structures\/([^/]+)\/metadata$/);
      if (meta) { const isSite = db.sites.some((x) => x.id === meta[1]); if (!isSite && !db.groups.some((x) => x.id === meta[1])) return send(404, {}); return send(200, { structure: { id: meta[1], structure_type_id: isSite ? 'uuid-site' : 'uuid-group' } }); }
      if (path === '/structures/v1/fields/list') return send(200, { fields: o.requiredGroupField ? [{ id: 'f0', name: 'WithDefault', structure_settings: [{ structure_type_id: 'uuid-group', field_required: true, select_options: { id: 'o1', label: 'x' } }] }, { id: 'f1', name: 'Region', structure_settings: [{ structure_type_id: 'uuid-group', field_required: true }] }, { id: 'f2', name: 'Opt', structure_settings: [{ structure_type_id: 'uuid-site', field_required: false }] }] : [] });
      const mm = path.match(/^\/structures\/v1\/structures\/([0-9a-f-]{36})\/members\/(list|remove)$/);
      if (mm) {
        const sid = mm[1];
        if (mm[2] === 'list') { const us = db.users.filter((u) => u.sites.includes(sid)); return send(200, { structure_memberships: us.map((u) => ({ structure_membership: { user_id: u.id, structure_id: sid } })), total_membership_count: us.length, offset: 0 }); }
        write(); for (const u of db.users) if (body.user_ids.includes(u.id)) u.sites = u.sites.filter((x) => x !== sid); return send(200, { errors: [] });
      }
      const sp = path.match(/^\/structures\/v1\/structures\/([0-9a-f-]{36})(\/move)?$/);
      if (sp) {
        const s0 = db.sites.find((x) => x.id === sp[1]) || db.groups.find((x) => x.id === sp[1]);
        if (!s0) return send(404, { message: 'not found' });
        if (req.method === 'GET') return send(200, { structure: { id: s0.id, name: s0.name, description: s0.description || '', parent_structure_id: s0.parent || '', can_move: true, fields: s0.fieldValue ? [{ field_id: 'f', value: 'x' }] : [{ field_id: 'f', is_default_value: true }] } });
        write();
        if (sp[2] && req.method === 'POST') { if (body.new_parent_id && !db.sites.some((x) => x.id === body.new_parent_id)) return send(400, { message: 'parent not found' }); s0.parent = body.new_parent_id || ''; return send(200, { structure: null }); }
        if (req.method === 'PUT') { if (!body.name) return send(400, { message: 'name required' }); s0.name = body.name; s0.description = body.description || ''; return send(200, {}); }
      }
      if (path === '/share/connections') return send(200, { groups: [{ id: 'role_abc', name: 'Test Org Ltd', type: 'organisation' }] });
      if (path === '/directory/v1/organization/labels') return send(200, { custom_labels: { country: 'Company', location: 'Dealer' } });
      if (path === '/users/v1/fields/list') return send(200, { fields: [{ id: 'sys-1', name: 'Job title', category: 'FIELD_CATEGORY_SYSTEM_FIELD', data_type: 'FIELD_VALUE_TYPE_STRING' }, ...db.userFields] });
      if (path === '/users/v1/fields' && req.method === 'POST') {
        const TYPES = ['FIELD_VALUE_TYPE_STRING', 'FIELD_VALUE_TYPE_INTEGER', 'FIELD_VALUE_TYPE_TIMESTAMP', 'FIELD_VALUE_TYPE_SELECT', 'FIELD_VALUE_TYPE_MULTI_SELECT'];
        if (!TYPES.includes(body.data_type)) return send(400, { message: 'data_type is required' });
        if (!body.name) return send(400, { message: 'name is required' });
        if (typeof body.settings?.show_on_profile !== 'boolean' || typeof body.settings?.allow_self_update !== 'boolean') return send(400, { message: 'settings.show_on_profile and settings.allow_self_update are required' });
        if (body.data_type === 'FIELD_VALUE_TYPE_SELECT' && !(body.select_options || []).length) return send(400, { message: 'select_options are required for a select field' });
        write(); const f = { id: randomUUID(), name: body.name, data_type: body.data_type, category: 'FIELD_CATEGORY_CUSTOM_FIELD', settings: body.settings, select_options: (body.select_options || []).map((x) => ({ id: randomUUID(), label: x.label, order: x.order })) };
        db.userFields.push(f); return send(200, { field: f });
      }
      const am = path.match(/^\/users\/v1\/users\/([^/]+)\/attributes$/);
      if (am && req.method === 'POST') {
        if (!db.users.some((x) => x.id === am[1])) return send(404, { message: 'user not found' });
        if (!Array.isArray(body.attributes) || !body.attributes.length) return send(400, { message: 'attributes is required' });
        for (const a of body.attributes) {
          const f = db.userFields.find((x) => x.id === a.field_id); if (!f) return send(400, { message: 'unknown field_id' });
          const v = a.attribute_values; if (!Array.isArray(v) || v.length !== 1 || Object.keys(v[0]).length !== 1 || !['string_value', 'uuid_value', 'timestamp_value'].includes(Object.keys(v[0])[0])) return send(400, { message: 'attribute_values needs exactly one value' });
          if (f.data_type === 'FIELD_VALUE_TYPE_SELECT' && !f.select_options.some((x) => x.id === v[0].uuid_value)) return send(400, { message: 'uuid_value must be one of the select options' });
        }
        write(); for (const a of body.attributes) db.attrs.push({ user: am[1], field: a.field_id, value: a.attribute_values[0] }); return send(200, {});
      }
      if (path === '/users/v1/users/list') {
        const off = Number(body.page_token || 0), n = body.page_size || 50;
        return send(200, { users: db.users.slice(off, off + n).map((u) => ({ user_id: u.id, org_id: 'org-test', username: u.username, email: u.email, seat_type: u.seat, status: u.status || 'USER_ACTIVE_STATUS_ACTIVE' })), next_page_token: off + n < db.users.length ? String(off + n) : '' });
      }
      if (path === '/permissions/v1/permission_sets') {
        return send(200, { permission_sets: permsets.map((p) => ({ permission_set: { identifier: { id: p.id, name: p.name, allowed_seat_types: p.seats, supports_email_less: p.emailless }, default_for_seat_types: p.def } })) });
      }
      const jm = path.match(/^\/users\/v1\/users\/upsert\/jobs(?:\/([^/?]+))?(?:\?(.*))?$/);
      if (jm) return jobRoute(req.method, jm[1], new URLSearchParams(jm[2] || ''), body, send, write);
      if (path === '/users/v1/users/upsert') {
        const now = Date.now();
        o.windowMs && db.upsertStamps.push(now);
        const recent = db.upsertStamps.filter((t) => now - t < o.windowMs);
        if (recent.length > o.upsertLimit) return send(429, { message: 'Too Many Requests' }, { 'x-ratelimit-reset': '1' });
        if (!body.validate_only) write();
        if (body.users.length > 10) return send(400, { message: 'max 10 users' });
        const { items, premiumNew } = processUsers(body.users, !!body.validate_only);
        if (o.dropLastResult && !body.validate_only) items.pop(); // opts.dropLastResult: a response with one result fewer than users sent
        const required = Math.max(0, premiumNew - o.freeSeats);
        if (o.seatInfoMode) return send(200, { users: items });
        return send(200, { users: items, seat_usage: { used: [], required: required ? [{ key: 'SUBSCRIPTION_SEAT_TYPE_PREMIUM', value: required }] : [] } });
      }
      const m = path.match(/^\/structures\/v1\/roles\/([^/]+)\/members$/);
      if (m) {
        write();
        const memberships = [];
        for (const p of body.user_structure_pairs) for (const s of p.structure_ids) { db.roleMembers.push({ role: m[1], user: p.user_id, site: s }); memberships.push({}); }
        return send(200, { structure_memberships: memberships, errors: [] });
      }
      send(404, { message: 'not found ' + path });
    });
  });
  server.unref();
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, db, opts: o, seed, seedUser, close: () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); }) })));
}
