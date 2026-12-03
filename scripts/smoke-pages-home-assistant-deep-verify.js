#!/usr/bin/env node
/** Cross-check deep ACL for Главная + AI (#150–#151). */
const API = (process.env.API_URL || 'http://127.0.0.1:3002').replace(/\/$/, '');
const PASSWORD = process.env.SMOKE_PASSWORD || 'Demo1234!';
const results = [];
const ok = (n, d = '') => {
  results.push({ n, pass: true });
  console.log(`  ✔ ${n}${d ? ` — ${d}` : ''}`);
};
const fail = (n, d) => {
  results.push({ n, pass: false, d: String(d) });
  console.log(`  ✖ ${n} — ${d}`);
};

async function login(email) {
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`login ${email} ${res.status}`);
  return {
    token: json.accessToken,
    tenantId: json.tenant?.id || json.user?.tenantId,
    role: json.user?.role,
  };
}

async function status(method, path, auth) {
  const headers = {
    Authorization: `Bearer ${auth.token}`,
    'X-Tenant-Id': auth.tenantId,
  };
  const res = await fetch(`${API}${path}`, { method, headers });
  return res.status;
}

async function expect(label, method, path, auth, want) {
  const st = await status(method, path, auth);
  const wants = Array.isArray(want) ? want : [want];
  if (wants.includes(st)) ok(label, String(st));
  else fail(label, `got ${st}, want ${wants.join('|')}`);
}

async function main() {
  console.log(`Deep ACL verify Home + Assistant #150–#151 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');
  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  await expect('emp overview', 'GET', '/api/dashboard/overview', employee, 403);
  await expect('emp stats', 'GET', '/api/dashboard/stats', employee, 403);
  await expect('emp ai', 'GET', '/api/ai/status', employee, [200, 403]);
  await expect('emp providers', 'GET', '/api/ai/providers', employee, 403);

  await expect('mgr overview', 'GET', '/api/dashboard/overview', manager, [200, 403]);
  await expect('mgr ai', 'GET', '/api/ai/status', manager, [200, 403]);
  await expect('mgr providers', 'GET', '/api/ai/providers', manager, 403);

  await expect('hr overview', 'GET', '/api/dashboard/overview', hr, [200, 403]);
  await expect('hr ai', 'GET', '/api/ai/status', hr, [200, 403]);
  await expect('hr providers', 'GET', '/api/ai/providers', hr, 403);

  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${results.filter((r) => r.pass).length}/${results.length} passed ——`);
  if (failed.length) {
    for (const f of failed) console.log(`  - ${f.n}: ${f.d}`);
    process.exit(1);
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
