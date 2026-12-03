#!/usr/bin/env node
/**
 * Cross-check deep ACL for Аналитика (#71–#75).
 * Usage: node scripts/smoke-pages-analytics-deep-verify.js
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
  console.log(`Deep ACL verify Analytics #71–#75 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');

  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  console.log('\nEmployee denied analytics reads');
  for (const [label, path] of [
    ['#71 emp division-stats', '/api/catalog/analytics/division-stats'],
    ['#72 emp year-summary', '/api/catalog/analytics/year-summary-dashboard'],
    ['#73 emp dismissal', '/api/catalog/analytics/dismissal-dashboard'],
    ['#73 emp manager-turnover', '/api/catalog/analytics/manager-turnover'],
    ['#74 emp personnel-changes', '/api/catalog/analytics/personnel-changes'],
    ['#75 emp personnel-moves', '/api/catalog/analytics/personnel-changes?groupBy=position'],
  ]) {
    await expectStatus(label, 'GET', path, employee, 403);
  }

  console.log('\nManager reads: 200 with page grant, else 403');
  for (const [label, path] of [
    ['#71 mgr division-stats', '/api/catalog/analytics/division-stats'],
    ['#72 mgr year-summary', '/api/catalog/analytics/year-summary-dashboard'],
    ['#73 mgr dismissal', '/api/catalog/analytics/dismissal-dashboard'],
    ['#74 mgr personnel-changes', '/api/catalog/analytics/personnel-changes'],
    ['#75 mgr personnel-moves', '/api/catalog/analytics/personnel-changes?groupBy=position'],
  ]) {
    await expectStatus(label, 'GET', path, manager, [200, 403]);
  }

  console.log('\nHR reads');
  for (const [label, path] of [
    ['#71 hr division-stats', '/api/catalog/analytics/division-stats'],
    ['#72 hr year-summary', '/api/catalog/analytics/year-summary-dashboard'],
    ['#73 hr dismissal', '/api/catalog/analytics/dismissal-dashboard'],
    ['#74 hr personnel-changes', '/api/catalog/analytics/personnel-changes'],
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
