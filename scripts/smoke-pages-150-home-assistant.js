#!/usr/bin/env node
/**
 * Smoke #150–#151 Главная + AI-ассистент.
 */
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
    user: json.user,
  };
}

async function status(method, path, auth, body) {
  const headers = {
    Authorization: `Bearer ${auth.token}`,
    'X-Tenant-Id': auth.tenantId,
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return res.status;
}

async function expect(label, method, path, auth, want, body) {
  const st = await status(method, path, auth, body);
  const wants = Array.isArray(want) ? want : [want];
  if (wants.includes(st)) ok(label, String(st));
  else fail(label, `got ${st}, want ${wants.join('|')}`);
}

async function main() {
  console.log(`API ${API} (#150–#151 home + assistant)`);
  await fetch(`${API}/api/health`);
  ok('health');

  const admin = await login('admin@demo.local');
  ok('login admin', admin.user?.role);
  await expect('#150 overview', 'GET', '/api/dashboard/overview', admin, 200);
  await expect('#150 stats', 'GET', '/api/dashboard/stats', admin, 200);
  await expect('#151 ai status', 'GET', '/api/ai/status', admin, 200);
  await expect('#151 ai conversations', 'GET', '/api/ai/conversations', admin, 200);
  await expect('#151 ai providers', 'GET', '/api/ai/providers', admin, 200);

  const emp = await login('employee@demo.local');
  await expect('emp denied overview', 'GET', '/api/dashboard/overview', emp, 403);
  await expect('emp denied stats', 'GET', '/api/dashboard/stats', emp, 403);
  await expect('emp ai status', 'GET', '/api/ai/status', emp, [200, 403]);
  await expect('emp denied providers', 'GET', '/api/ai/providers', emp, 403);

  const mgr = await login('manager@demo.local');
  await expect('mgr overview', 'GET', '/api/dashboard/overview', mgr, [200, 403]);
  await expect('mgr ai status', 'GET', '/api/ai/status', mgr, [200, 403]);
  await expect('mgr denied providers', 'GET', '/api/ai/providers', mgr, 403);

  const hr = await login('hr@demo.local');
  await expect('hr overview', 'GET', '/api/dashboard/overview', hr, [200, 403]);
  await expect('hr ai status', 'GET', '/api/ai/status', hr, [200, 403]);
  await expect('hr denied providers', 'GET', '/api/ai/providers', hr, 403);

  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${results.filter((r) => r.pass).length}/${results.length} passed ——`);
  if (failed.length) process.exit(1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
