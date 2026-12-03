#!/usr/bin/env node
/**
 * Cross-check deep ACL for Зарплата / payroll (#48–#56).
 * Usage: node scripts/smoke-pages-payroll-deep-verify.js
 */
const API = (process.env.API_URL || 'http://127.0.0.1:3002').replace(/\/$/, '');
const PASSWORD = process.env.SMOKE_PASSWORD || 'Demo1234!';

const results = [];
function ok(name, detail = '') {
  results.push({ name, pass: true, detail });
  console.log(`  ✔ ${name}${detail ? ` — ${detail}` : ''}`);
}
function fail(name, detail) {
  results.push({ name, pass: false, detail: String(detail) });
  console.log(`  ✖ ${name} — ${detail}`);
}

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

async function statusOf(method, path, auth, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.token}`,
      'X-Tenant-Id': auth.tenantId,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return res.status;
}

async function expectStatus(label, method, path, auth, want, body) {
  const st = await statusOf(method, path, auth, body);
  const wants = Array.isArray(want) ? want : [want];
  if (wants.includes(st)) ok(label, String(st));
  else fail(label, `got ${st}, want ${wants.join('|')}`);
}

async function main() {
  console.log(`Deep ACL verify Payroll #48–#56 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');

  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  const fakeId = '00000000-0000-0000-0000-000000000001';

  console.log('\nEmployee denied staff payroll reads');
  for (const [label, path] of [
    ['#48 emp periods', '/api/payroll/periods'],
    ['#49 emp advance-requests', '/api/advance-requests'],
    ['#50 emp timesheets', '/api/payroll/timesheets'],
    ['#51 emp accruals', '/api/payroll/accruals'],
    ['#52 emp sheets', '/api/payroll/sheets'],
    ['#53 emp manual-ops', '/api/payroll/manual-ops'],
    ['#54 emp fine-policies', '/api/payroll/fine-policies'],
    ['#55 emp allowance-policies', '/api/payroll/allowance-policies'],
    ['#56 emp sales-policies', '/api/catalog/sales-policies'],
  ]) {
    await expectStatus(label, 'GET', path, employee, 403);
  }

  console.log('\nManager mutate must fail (403); read may be 200|403 by page grant');
  await expectStatus('#48 mgr create period', 'POST', '/api/payroll/periods', manager, 403, {
    year: 2099,
    month: 1,
  });
  await expectStatus(
    '#49 mgr review advance',
    'PATCH',
    `/api/advance-requests/${fakeId}/review`,
    manager,
    403,
    { status: 'rejected' },
  );
  await expectStatus('#50 mgr create timesheet', 'POST', '/api/payroll/timesheets', manager, 403, {
    docDate: '2099-01-01',
    month: '2099-01',
  });
  await expectStatus('#51 mgr create accrual', 'POST', '/api/payroll/accruals', manager, 403, {
    kind: 'salary_contributions',
    month: '2099-01',
    docDate: '2099-01-01',
  });
  await expectStatus('#52 mgr create sheet', 'POST', '/api/payroll/sheets', manager, 403, {
    kind: 'vedomost',
    month: '2099-01-01',
    issueDate: '2099-01-15',
    payType: 'cash',
  });
  await expectStatus('#53 mgr create manual', 'POST', '/api/payroll/manual-ops', manager, 403, {
    docDate: '2099-01-01',
  });
  await expectStatus('#54 mgr create fine', 'POST', '/api/payroll/fine-policies', manager, 403, {
    scope: 'company',
    month: '2099-01',
  });
  await expectStatus(
    '#55 mgr create allowance',
    'POST',
    '/api/payroll/allowance-policies',
    manager,
    403,
    { scope: 'company', month: '2099-01' },
  );
  await expectStatus('#56 mgr create sales', 'POST', '/api/catalog/sales-policies', manager, 403, {
    personalPercent: 1,
    isActive: true,
  });

  console.log('\nHR read should succeed when page grants allow (bypass for seeded HR)');
  for (const [label, path] of [
    ['#48 hr periods', '/api/payroll/periods'],
    ['#49 hr advance-requests', '/api/advance-requests'],
    ['#50 hr timesheets', '/api/payroll/timesheets'],
    ['#51 hr accruals', '/api/payroll/accruals'],
    ['#52 hr sheets', '/api/payroll/sheets'],
    ['#53 hr manual-ops', '/api/payroll/manual-ops'],
    ['#54 hr fine-policies', '/api/payroll/fine-policies'],
    ['#55 hr allowance-policies', '/api/payroll/allowance-policies'],
    ['#56 hr sales-policies', '/api/catalog/sales-policies'],
  ]) {
    await expectStatus(label, 'GET', path, hr, [200, 403]);
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${passed}/${results.length} passed ——`);
  if (failed.length) {
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
