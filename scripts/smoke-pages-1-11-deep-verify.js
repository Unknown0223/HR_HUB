#!/usr/bin/env node
/**
 * Cross-check deep ACL for sidebar #1–#11 (employee 403 + manager mutate deny).
 * Usage: node scripts/smoke-pages-1-11-deep-verify.js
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
  console.log(`Deep ACL verify #1–#11 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');

  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  console.log('\nEmployee must be denied staff APIs');
  const empDenied = [
    ['#1 dashboard', 'GET', '/api/dashboard/overview'],
    ['#3 employees list', 'GET', '/api/employees?page=1&limit=1'],
    ['#4 tenure', 'GET', '/api/tenure'],
    ['#5 persons', 'GET', '/api/persons?page=1&limit=1'],
    ['#6 gph', 'GET', '/api/catalog/gph-contracts'],
    ['#7 relatives', 'GET', '/api/catalog/relatives'],
    ['#8 candidates', 'GET', '/api/recruitment/candidates'],
    ['#9 vacancies', 'GET', '/api/recruitment/vacancies'],
    ['#10 analytics', 'GET', '/api/recruitment/analytics'],
    ['#11 hr docs', 'GET', '/api/hr/documents?page=1&limit=1'],
  ];
  for (const [label, method, path] of empDenied) {
    await expectStatus(label, method, path, employee, 403);
  }

  console.log('\nManager mutate must fail (403); read may be 200|403 by page grant');
  await expectStatus('#3 mgr report settings', 'PATCH', '/api/employees/report-settings', manager, 403, {});
  await expectStatus('#5 mgr create person', 'POST', '/api/persons', manager, 403, {
    firstName: 'X',
    lastName: 'Y',
    gender: 'M',
  });
  await expectStatus('#6 mgr create gph', 'POST', '/api/catalog/gph-contracts', manager, 403, {
    employeeId: '00000000-0000-0000-0000-000000000001',
    number: 'X',
    title: 'Y',
    startDate: '2026-01-01',
  });
  await expectStatus('#7 mgr create relative', 'POST', '/api/catalog/relatives', manager, 403, {
    employeeId: '00000000-0000-0000-0000-000000000001',
    firstName: 'X',
    lastName: 'Y',
    relation: 'spouse',
  });
  await expectStatus('#8 mgr create candidate', 'POST', '/api/recruitment/candidates', manager, 403, {
    firstName: 'X',
    lastName: 'Y',
  });
  await expectStatus('#9 mgr create vacancy', 'POST', '/api/recruitment/vacancies', manager, 403, {
    title: 'X',
  });
  await expectStatus('#11 mgr create doc', 'POST', '/api/hr/documents', manager, 403, {
    employeeId: '00000000-0000-0000-0000-000000000001',
    type: 'other',
    title: 'X',
    documentDate: '2026-01-01',
  });

  const mgrReads = [
    ['#5 mgr persons read', 'GET', '/api/persons?page=1&limit=1'],
    ['#6 mgr gph read', 'GET', '/api/catalog/gph-contracts'],
    ['#11 mgr docs read', 'GET', '/api/hr/documents?page=1&limit=1'],
  ];
  for (const [label, method, path] of mgrReads) {
    await expectStatus(label, method, path, manager, [200, 403]);
  }

  console.log('\nHR read must succeed on hardened pages');
  const hrReads = [
    ['#3 employees', 'GET', '/api/employees?page=1&limit=1'],
    ['#4 tenure', 'GET', '/api/tenure'],
    ['#5 persons', 'GET', '/api/persons?page=1&limit=1'],
    ['#6 gph', 'GET', '/api/catalog/gph-contracts'],
    ['#7 relatives', 'GET', '/api/catalog/relatives'],
    ['#8 candidates', 'GET', '/api/recruitment/candidates'],
    ['#9 vacancies', 'GET', '/api/recruitment/vacancies'],
    ['#10 analytics', 'GET', '/api/recruitment/analytics'],
    ['#11 hr docs', 'GET', '/api/hr/documents?page=1&limit=1'],
  ];
  for (const [label, method, path] of hrReads) {
    await expectStatus(label, method, path, hr, 200);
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
