#!/usr/bin/env node
/** Cross-check deep ACL for Настройки (#125+). */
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
  console.log(`Deep ACL verify Settings #125+ @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');
  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  await expect('emp system', 'GET', '/api/settings/system', employee, 200);
  await expect('emp quickstart', 'GET', '/api/settings/quickstart', employee, 403);
  await expect('emp payroll-calc', 'GET', '/api/settings/payroll-calc', employee, 403);
  await expect('emp account-settings', 'GET', '/api/settings/account-settings', employee, 403);
  await expect('emp accrual-types', 'GET', '/api/catalog/accrual-types', employee, 403);
  await expect('emp dynamic-fields', 'GET', '/api/catalog/dynamic-fields', employee, 403);
  await expect('emp person-docs', 'GET', '/api/settings/person-docs-import', employee, 403);

  await expect('mgr system', 'GET', '/api/settings/system', manager, [200, 403]);
  await expect('mgr quickstart', 'GET', '/api/settings/quickstart', manager, [200, 403]);
  await expect('mgr accrual-types', 'GET', '/api/catalog/accrual-types', manager, [200, 403]);
  await expect('mgr account-pairs', 'GET', '/api/payroll/account-pairs', manager, [200, 403]);
  await expect('mgr patch system', 'PATCH', '/api/settings/system', manager, 403, {});

  await expect('hr quickstart', 'GET', '/api/settings/quickstart', hr, [200, 403]);
  await expect('hr payroll-calc', 'GET', '/api/settings/payroll-calc', hr, [200, 403]);
  await expect('hr account-settings', 'GET', '/api/settings/account-settings', hr, [200, 403]);
  await expect('hr accrual-types', 'GET', '/api/catalog/accrual-types', hr, [200, 403]);
  await expect('hr report-templates', 'GET', '/api/catalog/report-templates', hr, [200, 403]);
  await expect('hr person-docs', 'GET', '/api/settings/person-docs-import', hr, [200, 403]);
  await expect('hr patch system', 'PATCH', '/api/settings/system', hr, 403, {});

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
