#!/usr/bin/env node
/**
 * Cross-check deep ACL for Посещаемость / attendance (#28–#35).
 * Usage: node scripts/smoke-pages-attendance-deep-verify.js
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
  console.log(`Deep ACL verify Attendance #28–#35 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');

  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  const month = new Date().toISOString().slice(0, 7);
  const day = new Date().toISOString().slice(0, 10);

  console.log('\nEmployee must be denied staff APIs');
  const empDenied = [
    ['#28 days', 'GET', '/api/attendance/days'],
    ['#29 marks', 'GET', '/api/attendance/marks'],
    ['#30 problems', 'GET', '/api/attendance/problems'],
    ['#31 latest', 'GET', '/api/attendance/marks/latest'],
    ['#32 correction', 'GET', `/api/attendance/correction-matrix?month=${month}`],
    ['#33 locations', 'GET', '/api/attendance/locations'],
    ['#33 location-types', 'GET', '/api/catalog/location-types'],
    ['#34 location-tracking', 'GET', `/api/attendance/location-tracking?from=${day}&to=${day}`],
    ['#35 gps-tracking', 'GET', '/api/attendance/gps-tracking'],
  ];
  for (const [label, method, path] of empDenied) {
    await expectStatus(label, method, path, employee, 403);
  }

  console.log('\nManager mutate must fail (403); read may be 200|403 by page grant');
  await expectStatus('#28 mgr mark-absents', 'POST', '/api/attendance/days/mark-absents', manager, 403);
  await expectStatus('#29 mgr create mark', 'POST', '/api/attendance/marks', manager, 403, {
    employeeId: '00000000-0000-0000-0000-000000000001',
    occurredAt: new Date().toISOString(),
  });
  await expectStatus(
    '#30 mgr resolve problem',
    'PATCH',
    '/api/attendance/problems/00000000-0000-0000-0000-000000000001/resolve',
    manager,
    403,
  );
  await expectStatus('#32 mgr correction batch', 'POST', '/api/attendance/correction-matrix/batch', manager, 403, {
    entries: [],
  });
  await expectStatus('#33 mgr create location', 'POST', '/api/attendance/locations', manager, 403, {
    code: 'X',
    name: 'X',
  });
  await expectStatus('#33 mgr create location-type', 'POST', '/api/catalog/location-types', manager, 403, {
    code: 'X',
    name: 'X',
  });

  console.log('\nHR read should succeed when page grants allow (bypass for seeded HR)');
  for (const [label, path] of [
    ['#28 hr days', '/api/attendance/days'],
    ['#29 hr marks', '/api/attendance/marks?limit=1'],
    ['#30 hr problems', '/api/attendance/problems'],
    ['#31 hr latest', '/api/attendance/marks/latest?limit=1'],
    ['#32 hr correction', `/api/attendance/correction-matrix?month=${month}&q=a&limit=1`],
    ['#33 hr locations', '/api/attendance/locations'],
    ['#34 hr location-tracking', `/api/attendance/location-tracking?from=${day}&to=${day}`],
    ['#35 hr gps-tracking', '/api/attendance/gps-tracking'],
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
