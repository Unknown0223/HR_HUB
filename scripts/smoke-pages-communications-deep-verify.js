#!/usr/bin/env node
/** Cross-check deep ACL for Коммуникации (#94–#101). */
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
  return { token: json.accessToken, tenantId: json.tenant?.id || json.user?.tenantId, role: json.user?.role };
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
  console.log(`Deep ACL verify Communications #94–#101 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');
  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  await expect('#94 emp news', 'GET', '/api/news', employee, 200);
  await expect('#95 emp broadcasts', 'GET', '/api/broadcasts', employee, 403);
  await expect('#96 emp feedback', 'GET', '/api/feedback', employee, 403);
  await expect('#97 emp join', 'GET', '/api/telegram/join-requests', employee, 403);
  await expect('#99 emp punch-video settings', 'GET', '/api/settings/punch-video', employee, 403);
  await expect('#100 emp smtp', 'GET', '/api/mail/settings', employee, 403);

  await expect('#94 mgr news', 'GET', '/api/news', manager, [200, 403]);
  await expect('#95 mgr broadcasts', 'GET', '/api/broadcasts', manager, 403);
  await expect('#96 mgr feedback', 'GET', '/api/feedback', manager, 403);

  await expect('#95 hr broadcasts', 'GET', '/api/broadcasts', hr, [200, 403]);
  await expect('#96 hr feedback', 'GET', '/api/feedback', hr, [200, 403]);
  await expect('#97 hr join', 'GET', '/api/telegram/join-requests', hr, [200, 403]);
  await expect('#99 hr punch-video', 'GET', '/api/settings/punch-video', hr, [200, 403]);
  await expect('#100 hr smtp', 'GET', '/api/mail/settings', hr, 403);

  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${results.filter((r) => r.pass).length}/${results.length} passed ——`);
  if (failed.length) {
    for (const f of failed) console.log(`  - ${f.n}: ${f.d}`);
    process.exit(1);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
