#!/usr/bin/env node
/** Cross-check deep ACL for Справочники (#102+). */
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
  console.log(`Deep ACL verify Dictionaries #102+ @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');
  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  await expect('emp dismissal-reasons', 'GET', '/api/catalog/dismissal-reasons', employee, 403);
  await expect('emp time-types', 'GET', '/api/catalog/time-types', employee, 403);
  await expect('emp hire-exceptions', 'GET', '/api/hire-document-exceptions', employee, 403);
  await expect('emp absence-types lookup', 'GET', '/api/hr/absence-types', employee, 200);
  await expect('emp dictionaries', 'GET', '/api/settings/dictionaries?kind=core', employee, 403);

  await expect(
    'mgr dismissal-reasons',
    'GET',
    '/api/catalog/dismissal-reasons',
    manager,
    [200, 403],
  );
  await expect('mgr time-types', 'GET', '/api/catalog/time-types', manager, [200, 403]);
  await expect(
    'mgr hire-exceptions',
    'GET',
    '/api/hire-document-exceptions',
    manager,
    [200, 403],
  );
  await expect('mgr absence-types', 'GET', '/api/hr/absence-types', manager, [200, 403]);
  await expect(
    'mgr dictionaries list',
    'GET',
    '/api/settings/dictionaries?kind=core',
    manager,
    200,
  );

  await expect('hr dismissal-reasons', 'GET', '/api/catalog/dismissal-reasons', hr, [200, 403]);
  await expect('hr time-types', 'GET', '/api/catalog/time-types', hr, [200, 403]);
  await expect('hr hire-exceptions', 'GET', '/api/hire-document-exceptions', hr, [200, 403]);
  await expect('hr absence-types', 'GET', '/api/hr/absence-types', hr, [200, 403]);
  await expect('hr dictionaries list', 'GET', '/api/settings/dictionaries?kind=core', hr, 200);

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
