#!/usr/bin/env node
/**
 * Cross-check deep ACL for Заявки / requests (#42–#47).
 * Usage: node scripts/smoke-pages-requests-deep-verify.js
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
  console.log(`Deep ACL verify Requests #42–#47 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');

  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  const fakeId = '00000000-0000-0000-0000-000000000001';

  console.log('\nEmployee staff absences denied; self-service requests allowed');
  await expectStatus('#42 emp absences', 'GET', '/api/hr/absences', employee, 403);
  await expectStatus(
    '#43 emp schedule_change mine',
    'GET',
    '/api/hr/requests?type=schedule_change&scope=mine',
    employee,
    200,
  );
  await expectStatus(
    '#47 emp internal-trips',
    'GET',
    '/api/hr/internal-trips?scope=mine',
    employee,
    [200, 403],
  );

  console.log('\nManager mutate must fail (403); read may be 200|403 by page grant');
  await expectStatus('#42 mgr create absence', 'POST', '/api/hr/absences', manager, 403, {
    employeeId: fakeId,
    absenceTypeId: fakeId,
    startDate: '2026-01-01',
    endDate: '2026-01-01',
  });
  await expectStatus(
    '#43 mgr review schedule_change',
    'PATCH',
    `/api/hr/requests/${fakeId}/review`,
    manager,
    403,
    { status: 'approved' },
  );
  await expectStatus(
    '#44 mgr review roster_change',
    'PATCH',
    `/api/hr/requests/${fakeId}/review`,
    manager,
    403,
    { status: 'approved' },
  );
  await expectStatus(
    '#45 mgr review overtime',
    'PATCH',
    `/api/hr/requests/${fakeId}/review`,
    manager,
    403,
    { status: 'approved' },
  );
  await expectStatus(
    '#46 mgr review location',
    'PATCH',
    `/api/hr/requests/${fakeId}/review`,
    manager,
    403,
    { status: 'approved' },
  );
  await expectStatus(
    '#47 mgr review internal-trip',
    'POST',
    `/api/hr/internal-trips/${fakeId}/review`,
    manager,
    403,
    { status: 'approved' },
  );

  console.log('\nHR read should succeed when page grants allow (bypass for seeded HR)');
  for (const [label, path] of [
    ['#42 hr absences', '/api/hr/absences?scope=available'],
    ['#43 hr schedule_change', '/api/hr/requests?type=schedule_change&scope=available'],
    ['#44 hr roster_change', '/api/hr/requests?type=roster_change&scope=available'],
    ['#45 hr overtime', '/api/hr/requests?type=overtime&scope=available'],
    ['#46 hr location', '/api/hr/requests?type=location&scope=available'],
    ['#47 hr internal-trips', '/api/hr/internal-trips?scope=to_me'],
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
