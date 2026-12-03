#!/usr/bin/env node
/**
 * Smoke #125+ Настройки — settings pages + catalog builders ACL.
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
  console.log(`API ${API} (#125+ settings)`);
  await fetch(`${API}/api/health`);
  ok('health');

  const admin = await login('admin@demo.local');
  ok('login admin', admin.user?.role);

  await expect('#125 system', 'GET', '/api/settings/system', admin, 200);
  await expect('#126 quickstart', 'GET', '/api/settings/quickstart', admin, 200);
  await expect('#128 org read', 'GET', '/api/settings/org', admin, 200);
  await expect('#132 payroll-calc', 'GET', '/api/settings/payroll-calc', admin, 200);
  await expect('#133 accrual-types', 'GET', '/api/catalog/accrual-types', admin, 200);
  await expect('#134 deduction-types', 'GET', '/api/catalog/deduction-types', admin, 200);
  await expect('#135 account-settings', 'GET', '/api/settings/account-settings', admin, 200);
  await expect('#136 account-pairs', 'GET', '/api/payroll/account-pairs', admin, 200);
  await expect('#142 report-templates', 'GET', '/api/catalog/report-templates', admin, 200);
  await expect('#149 person-docs', 'GET', '/api/settings/person-docs-import', admin, 200);

  const emp = await login('employee@demo.local');
  await expect('emp system read', 'GET', '/api/settings/system', emp, 200);
  await expect('emp denied quickstart', 'GET', '/api/settings/quickstart', emp, 403);
  await expect('emp denied payroll-calc', 'GET', '/api/settings/payroll-calc', emp, 403);
  await expect('emp denied accrual-types', 'GET', '/api/catalog/accrual-types', emp, 403);
  await expect('emp denied account-pairs', 'GET', '/api/payroll/account-pairs', emp, 403);
  await expect('emp denied person-docs', 'GET', '/api/settings/person-docs-import', emp, 403);

  const mgr = await login('manager@demo.local');
  await expect('mgr system', 'GET', '/api/settings/system', mgr, [200, 403]);
  await expect('mgr quickstart', 'GET', '/api/settings/quickstart', mgr, [200, 403]);
  await expect('mgr payroll-calc', 'GET', '/api/settings/payroll-calc', mgr, [200, 403]);
  await expect('mgr accrual-types', 'GET', '/api/catalog/accrual-types', mgr, [200, 403]);
  await expect('mgr account-pairs', 'GET', '/api/payroll/account-pairs', mgr, [200, 403]);
  await expect(
    'mgr denied patch system',
    'PATCH',
    '/api/settings/system',
    mgr,
    403,
    {},
  );

  const hr = await login('hr@demo.local');
  await expect('hr quickstart', 'GET', '/api/settings/quickstart', hr, [200, 403]);
  await expect('hr payroll-calc', 'GET', '/api/settings/payroll-calc', hr, [200, 403]);
  await expect('hr accrual-types', 'GET', '/api/catalog/accrual-types', hr, [200, 403]);
  await expect('hr account-pairs', 'GET', '/api/payroll/account-pairs', hr, [200, 403]);
  await expect('hr person-docs', 'GET', '/api/settings/person-docs-import', hr, [200, 403]);
  await expect(
    'hr denied patch system',
    'PATCH',
    '/api/settings/system',
    hr,
    403,
    {},
  );

  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${results.filter((r) => r.pass).length}/${results.length} passed ——`);
  if (failed.length) process.exit(1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
