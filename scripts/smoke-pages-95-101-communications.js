#!/usr/bin/env node
/**
 * Deep smoke #95–#101 communications (broadcasts, feedback, channels).
 * Google Form schema stays public — covered by nav grant only.
 */
const API = (process.env.API_URL || 'http://127.0.0.1:3002').replace(/\/$/, '');
const PASSWORD = process.env.SMOKE_PASSWORD || 'Demo1234!';
const results = [];
const ok = (n, d = '') => { results.push({ n, pass: true }); console.log(`  ✔ ${n}${d ? ` — ${d}` : ''}`); };
const fail = (n, d) => { results.push({ n, pass: false, d: String(d) }); console.log(`  ✖ ${n} — ${d}`); };

async function login(email) {
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`login ${email} ${res.status}`);
  return { token: json.accessToken, tenantId: json.tenant?.id || json.user?.tenantId, user: json.user };
}

async function status(method, path, auth, body) {
  const headers = { Authorization: `Bearer ${auth.token}`, 'X-Tenant-Id': auth.tenantId };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  return res.status;
}

async function expect(label, method, path, auth, want, body) {
  const st = await status(method, path, auth, body);
  const wants = Array.isArray(want) ? want : [want];
  if (wants.includes(st)) ok(label, String(st));
  else fail(label, `got ${st}, want ${wants.join('|')}`);
}

async function main() {
  console.log(`API ${API} (#95–#101)`);
  await fetch(`${API}/api/health`);
  ok('health');
  const admin = await login('admin@demo.local');
  ok('login admin', admin.user?.role);
  await expect('#95 broadcasts', 'GET', '/api/broadcasts', admin, 200);
  await expect('#96 feedback', 'GET', '/api/feedback', admin, 200);
  await expect('#97 join-requests', 'GET', '/api/telegram/join-requests', admin, 200);
  await expect('#98 telegram status', 'GET', '/api/telegram/status', admin, 200);
  await expect('#99 punch-video', 'GET', '/api/settings/punch-video', admin, 200);
  await expect('#100 smtp', 'GET', '/api/mail/settings', admin, 200);

  const emp = await login('employee@demo.local');
  await expect('emp denied broadcasts', 'GET', '/api/broadcasts', emp, 403);
  await expect('emp denied feedback', 'GET', '/api/feedback', emp, 403);
  await expect('emp denied join-requests', 'GET', '/api/telegram/join-requests', emp, 403);
  await expect('emp denied smtp', 'GET', '/api/mail/settings', emp, 403);

  const mgr = await login('manager@demo.local');
  await expect('mgr denied broadcasts', 'GET', '/api/broadcasts', mgr, 403);
  await expect('mgr denied feedback', 'GET', '/api/feedback', mgr, 403);
  await expect('mgr denied smtp', 'GET', '/api/mail/settings', mgr, 403);

  const hr = await login('hr@demo.local');
  await expect('hr broadcasts', 'GET', '/api/broadcasts', hr, [200, 403]);
  await expect('hr feedback', 'GET', '/api/feedback', hr, [200, 403]);
  await expect('hr denied smtp', 'GET', '/api/mail/settings', hr, 403);
  await expect('hr denied webhook', 'POST', '/api/telegram/setup-webhook', hr, 403, {});

  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${results.filter((r) => r.pass).length}/${results.length} passed ——`);
  if (failed.length) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
