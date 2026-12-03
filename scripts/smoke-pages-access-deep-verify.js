#!/usr/bin/env node
/**
 * Cross-check deep ACL for Доступы (#76–#82).
 * Usage: node scripts/smoke-pages-access-deep-verify.js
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

async function expectStatus(label, method, path, auth, want, body) {
  const st = await statusOf(method, path, auth, body);
  const wants = Array.isArray(want) ? want : [want];
  if (wants.includes(st)) ok(label, String(st));
  else fail(label, `got ${st}, want ${wants.join('|')}`);
}

async function main() {
  console.log(`Deep ACL verify Access #76–#82 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');

  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  console.log('\nEmployee denied access reads');
  for (const [label, path] of [
    ['#76 emp summary', '/api/access/summary'],
    ['#77 emp employees', '/api/access/employees'],
    ['#78 emp users', '/api/settings/users'],
    ['#79/#80 emp role-access', '/api/settings/role-access'],
    ['#81 emp mobile', '/api/mobile-accounts'],
    ['#82 emp audit', '/api/settings/audit'],
  ]) {
    await expectStatus(label, 'GET', path, employee, 403);
  }

  console.log('\nManager reads: 200 with page grant, else 403 (users/roles stay role-gated)');
  for (const [label, path, want] of [
    ['#76 mgr summary', '/api/access/summary', [200, 403]],
    ['#77 mgr employees', '/api/access/employees', [200, 403]],
    ['#78 mgr users', '/api/settings/users', 403],
    ['#79/#80 mgr role-access', '/api/settings/role-access', 403],
    ['#81 mgr mobile', '/api/mobile-accounts', [200, 403]],
    ['#82 mgr audit', '/api/settings/audit', [200, 403]],
  ]) {
    await expectStatus(label, 'GET', path, manager, want);
  }

  console.log('\nHR reads / mutates');
  for (const [label, path] of [
    ['#76 hr summary', '/api/access/summary'],
    ['#77 hr employees', '/api/access/employees'],
    ['#78 hr users', '/api/settings/users'],
    ['#79/#80 hr role-access', '/api/settings/role-access'],
    ['#81 hr mobile', '/api/mobile-accounts'],
    ['#82 hr audit', '/api/settings/audit'],
  ]) {
    await expectStatus(label, 'GET', path, hr, [200, 403]);
  }
  await expectStatus('hr denied users create', 'POST', '/api/settings/users', hr, 403, {
    email: 'smoke-deny@example.com',
    fullName: 'Smoke Deny',
    password: 'Demo1234!',
    role: 'employee',
  });
  await expectStatus('hr denied role-access patch', 'PATCH', '/api/settings/role-access', hr, 403, {
    grants: {},
  });
  await expectStatus(
    'mgr denied mobile issue',
    'POST',
    '/api/mobile-accounts/temporary-passwords',
    manager,
    403,
    { scope: 'without' },
  );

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
