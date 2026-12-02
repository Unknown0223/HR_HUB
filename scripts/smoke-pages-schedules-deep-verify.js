#!/usr/bin/env node
/**
 * Cross-check deep ACL for Графики работы / schedules (#36–#41).
 * Usage: node scripts/smoke-pages-schedules-deep-verify.js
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
  console.log(`Deep ACL verify Schedules #36–#41 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');

  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  const day = new Date().toISOString().slice(0, 10);
  const fakeId = '00000000-0000-0000-0000-000000000001';

  console.log('\nEmployee must be denied staff APIs');
  const empDenied = [
    ['#36 schedules', 'GET', '/api/attendance/schedules'],
    ['#37 production-calendars', 'GET', '/api/attendance/production-calendars'],
    ['#38 schedule-overrides', 'GET', '/api/catalog/schedule-overrides'],
    ['#39 position-schedules', 'GET', '/api/catalog/position-schedules'],
    ['#40 rosters', 'GET', '/api/catalog/rosters'],
    ['#41 shift-assignments', 'GET', `/api/catalog/shift-assignments?from=${day}&to=${day}`],
  ];
  for (const [label, method, path] of empDenied) {
    await expectStatus(label, method, path, employee, 403);
  }

  console.log('\nManager mutate must fail (403); read may be 200|403 by page grant');
  await expectStatus('#36 mgr create schedule', 'POST', '/api/attendance/schedules', manager, 403, {
    name: 'X',
    code: 'X',
    kind: 'ordinary',
  });
  await expectStatus(
    '#37 mgr create calendar',
    'POST',
    '/api/attendance/production-calendars',
    manager,
    403,
    { name: 'X', code: 'X', year: 2099 },
  );
  await expectStatus(
    '#38 mgr post override',
    'POST',
    `/api/catalog/schedule-overrides/${fakeId}/post`,
    manager,
    403,
  );
  await expectStatus(
    '#39 mgr post position-schedule',
    'POST',
    `/api/catalog/position-schedules/${fakeId}/post`,
    manager,
    403,
  );
  await expectStatus('#40 mgr post roster', 'POST', `/api/catalog/rosters/${fakeId}/post`, manager, 403);
  await expectStatus(
    '#41 mgr rebuild shifts',
    'POST',
    '/api/catalog/shift-assignments/rebuild',
    manager,
    403,
    { from: day, to: day },
  );

  console.log('\nHR read should succeed when page grants allow (bypass for seeded HR)');
  for (const [label, path] of [
    ['#36 hr schedules', '/api/attendance/schedules'],
    ['#37 hr production-calendars', '/api/attendance/production-calendars'],
    ['#38 hr schedule-overrides', '/api/catalog/schedule-overrides'],
    ['#39 hr position-schedules', '/api/catalog/position-schedules'],
    ['#40 hr rosters', '/api/catalog/rosters'],
    ['#41 hr shift-assignments', `/api/catalog/shift-assignments?from=${day}&to=${day}`],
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
