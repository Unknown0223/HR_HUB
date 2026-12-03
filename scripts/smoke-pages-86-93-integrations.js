#!/usr/bin/env node
/**
 * Deep smoke #86–#93: ARTIX/IIKO/Billz/stub integrations share GET /api/settings/integrations.
 */
const API = (process.env.API_URL || 'http://127.0.0.1:3002').replace(/\/$/, '');
const PASSWORD = process.env.SMOKE_PASSWORD || 'Demo1234!';
const PATH = '/api/settings/integrations';
const results = [];
const ok = (n, d = '') => { results.push({ n, pass: true }); console.log(`  ✔ ${n}${d ? ` — ${d}` : ''}`); };
const fail = (n, d) => { results.push({ n, pass: false, d: String(d) }); console.log(`  ✖ ${n} — ${d}`); };

async function login(email) {
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`login ${email} ${res.status}`);
  return { token: json.accessToken, tenantId: json.tenant?.id || json.user?.tenantId, user: json.user };
}

async function status(method, path, auth, body) {
  const headers = { Authorization: `Bearer ${auth.token}`, 'X-Tenant-Id': auth.tenantId };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return res.status;
}

async function main() {
  console.log(`API ${API} (#86–#93 integrations)`);
  await fetch(`${API}/api/health`);
  ok('health');
  const admin = await login('admin@demo.local');
  ok('login admin', admin.user?.role);
  if ((await status('GET', PATH, admin)) === 200) ok('admin list');
  else fail('admin list', 'not 200');

  const emp = await login('employee@demo.local');
  if ((await status('GET', PATH, emp)) === 403) ok('employee denied');
  else fail('employee denied', 'not 403');

  const mgr = await login('manager@demo.local');
  const m = await status('GET', PATH, mgr);
  if (m === 200 || m === 403) ok('manager list', String(m));
  else fail('manager list', `got ${m}`);
  if ((await status('POST', PATH, mgr, { type: 'custom', name: 'smoke' })) === 403) {
    ok('manager denied create');
  } else fail('manager denied create', 'not 403');

  const hr = await login('hr@demo.local');
  const h = await status('GET', PATH, hr);
  if (h === 200 || h === 403) ok('hr list', String(h));
  else fail('hr list', `got ${h}`);
  if ((await status('POST', PATH, hr, { type: 'custom', name: 'smoke' })) === 403) {
    ok('hr denied create');
  } else fail('hr denied create', 'not 403');

  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${results.filter((r) => r.pass).length}/${results.length} passed ——`);
  if (failed.length) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
