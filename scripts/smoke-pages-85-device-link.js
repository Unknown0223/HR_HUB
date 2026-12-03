#!/usr/bin/env node
/** Deep smoke #85 device-link (office-link sessions + pairing ACL). */
const API = (process.env.API_URL || 'http://127.0.0.1:3002').replace(/\/$/, '');
const PASSWORD = process.env.SMOKE_PASSWORD || 'Demo1234!';
const SESSIONS = '/api/attendance/office-link/sessions';
const PAIR = '/api/attendance/office-link/pairing-token';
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
  console.log(`API ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');
  const admin = await login('admin@demo.local');
  ok('login admin', admin.user?.role);
  const st = await status('GET', SESSIONS, admin);
  if (st === 200) ok('sessions');
  else fail('sessions', `got ${st}`);

  const emp = await login('employee@demo.local');
  if ((await status('GET', SESSIONS, emp)) === 403) ok('employee denied sessions');
  else fail('employee denied sessions', 'not 403');

  const hr = await login('hr@demo.local');
  const hrSt = await status('GET', SESSIONS, hr);
  if (hrSt === 200 || hrSt === 403) ok('hr sessions', String(hrSt));
  else fail('hr sessions', `got ${hrSt}`);
  if ((await status('POST', PAIR, hr, { ttlSec: 60 })) === 403) ok('hr denied pairing');
  else fail('hr denied pairing', 'not 403');

  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${results.filter((r) => r.pass).length}/${results.length} passed ——`);
  if (failed.length) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
