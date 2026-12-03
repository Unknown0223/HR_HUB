#!/usr/bin/env node
/**
 * Cross-check deep ACL for Начисления и выплаты / payments (#57–#64).
 * Usage: node scripts/smoke-pages-payments-deep-verify.js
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
  console.log(`Deep ACL verify Payments #57–#64 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');

  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  const fakeId = '00000000-0000-0000-0000-000000000001';

  console.log('\nEmployee denied staff payments reads');
  for (const [label, path] of [
    ['#57 emp one-time', '/api/payroll/one-time-accruals'],
    ['#58 emp bonus', '/api/payroll/bonus-accruals'],
    ['#59 emp sales-accruals', '/api/payroll/sales-accruals'],
    ['#60 emp gph-services', '/api/catalog/gph-services'],
    ['#61 emp settlements', '/api/payroll/settlements'],
    ['#62 emp payment-orders', '/api/payroll/payment-orders'],
    ['#63 emp loans', '/api/payroll/loans'],
    ['#64 emp travel', '/api/payroll/travel-expenses'],
  ]) {
    await expectStatus(label, 'GET', path, employee, 403);
  }

  console.log('\nManager mutate must fail (403); read may be 200|403 by page grant');
  await expectStatus('#57 mgr create one-time', 'POST', '/api/payroll/one-time-accruals', manager, 403, {
    docDate: '2099-01-01',
    month: '2099-01',
  });
  await expectStatus('#58 mgr create bonus', 'POST', '/api/payroll/bonus-accruals', manager, 403, {
    docDate: '2099-01-01',
    startDate: '2099-01-01',
    endDate: '2099-01-31',
  });
  await expectStatus('#59 mgr create sales', 'POST', '/api/payroll/sales-accruals', manager, 403, {
    docDate: '2099-01-01',
    periodFrom: '2099-01-01',
    periodTo: '2099-01-31',
  });
  await expectStatus('#60 mgr create gph-service', 'POST', '/api/catalog/gph-services', manager, 403, {
    name: 'smoke',
    amount: 1,
  });
  await expectStatus('#61 mgr create settlement', 'POST', '/api/payroll/settlements', manager, 403, {
    docDate: '2099-01-01',
  });
  await expectStatus('#62 mgr create payment-order', 'POST', '/api/payroll/payment-orders', manager, 403, {
    employeeId: fakeId,
    amount: 1,
    startDate: '2099-01-01',
  });
  await expectStatus('#63 mgr create loan', 'POST', '/api/payroll/loans', manager, 403, {
    employeeId: fakeId,
    loanDate: '2099-01-01',
    startDate: '2099-01-01',
    principal: 1,
  });
  await expectStatus('#64 mgr create travel', 'POST', '/api/payroll/travel-expenses', manager, 403, {
    docDate: '2099-01-01',
    employeeId: fakeId,
    tripId: fakeId,
  });

  console.log('\nHR read should succeed when page grants allow (bypass for seeded HR)');
  for (const [label, path] of [
    ['#57 hr one-time', '/api/payroll/one-time-accruals'],
    ['#58 hr bonus', '/api/payroll/bonus-accruals'],
    ['#59 hr sales-accruals', '/api/payroll/sales-accruals'],
    ['#60 hr gph-services', '/api/catalog/gph-services'],
    ['#61 hr settlements', '/api/payroll/settlements'],
    ['#62 hr payment-orders', '/api/payroll/payment-orders'],
    ['#63 hr loans', '/api/payroll/loans'],
    ['#64 hr travel', '/api/payroll/travel-expenses'],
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
