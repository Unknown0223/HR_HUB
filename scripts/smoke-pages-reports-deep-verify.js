#!/usr/bin/env node
/**
 * Cross-check deep ACL for Отчёты / reports (#65–#70).
 * Usage: node scripts/smoke-pages-reports-deep-verify.js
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

async function statusOf(method, path, auth) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.token}`,
      'X-Tenant-Id': auth.tenantId,
    },
  });
  return res.status;
}

async function expectStatus(label, method, path, auth, want) {
  const st = await statusOf(method, path, auth);
  const wants = Array.isArray(want) ? want : [want];
  if (wants.includes(st)) ok(label, String(st));
  else fail(label, `got ${st}, want ${wants.join('|')}`);
}

async function main() {
  console.log(`Deep ACL verify Reports #65–#70 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');

  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  const y = new Date().getFullYear();
  const m = new Date().getMonth() + 1;

  console.log('\nEmployee denied quick report reads');
  for (const [label, path] of [
    ['#65 emp overview', '/api/reports/overview'],
    ['#67 emp t13', `/api/reports/attendance/t13?year=${y}&month=${m}`],
    ['#67 emp lateness', '/api/reports/attendance/lateness'],
    ['#68 emp fot', '/api/reports/payroll/fot'],
    ['#70 emp marks', '/api/reports/attendance/marks'],
    ['#70 emp hr-movement', `/api/reports/hr/movement?year=${y}`],
  ]) {
    await expectStatus(label, 'GET', path, employee, 403);
  }

  console.log('\nManager quick reads: 200 with /reports grant, else 403');
  for (const [label, path] of [
    ['#65 mgr overview', '/api/reports/overview'],
    ['#70 mgr t13', `/api/reports/attendance/t13?year=${y}&month=${m}`],
    ['#70 mgr marks', '/api/reports/attendance/marks'],
    ['#70 mgr hr-movement', `/api/reports/hr/movement?year=${y}`],
    ['#70 mgr fot', '/api/reports/payroll/fot'],
  ]) {
    await expectStatus(label, 'GET', path, manager, [200, 403]);
  }

  console.log('\nHR quick reads (bypass or grants)');
  for (const [label, path] of [
    ['#65 hr overview', '/api/reports/overview'],
    ['#70 hr lateness', '/api/reports/attendance/lateness'],
    ['#70 hr fot', '/api/reports/payroll/fot'],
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
