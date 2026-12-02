#!/usr/bin/env node
/**
 * Cross-check deep ACL for Оргструктура / org (#21–#27).
 * Usage: node scripts/smoke-pages-org-deep-verify.js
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
  console.log(`Deep ACL verify Org #21–#27 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');

  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  console.log('\nEmployee must be denied staff APIs');
  const empDenied = [
    ['#21 divisions', 'GET', '/api/organization/divisions'],
    ['#21 division-groups', 'GET', '/api/catalog/division-groups'],
    ['#22 positions', 'GET', '/api/organization/positions'],
    ['#22 position-groups', 'GET', '/api/catalog/position-groups'],
    ['#23 grades', 'GET', '/api/catalog/grades'],
    ['#24 grade-history', 'GET', '/api/catalog/grade-history'],
    ['#25 tariff-groups', 'GET', '/api/catalog/tariff-groups'],
    ['#26 tariff-approvals', 'GET', '/api/catalog/tariff-approvals'],
    ['#27 career-paths', 'GET', '/api/catalog/career-paths'],
  ];
  for (const [label, method, path] of empDenied) {
    await expectStatus(label, method, path, employee, 403);
  }

  console.log('\nManager mutate must fail (403); read may be 200|403 by page grant');
  await expectStatus('#21 mgr create division', 'POST', '/api/organization/divisions', manager, 403, {
    code: 'X',
    name: 'X',
  });
  await expectStatus('#22 mgr create position', 'POST', '/api/organization/positions', manager, 403, {
    code: 'X',
    name: 'X',
  });
  await expectStatus('#23 mgr create grade', 'POST', '/api/catalog/grades', manager, 403, {
    code: 'X',
    name: 'X',
    level: 1,
  });
  await expectStatus('#24 mgr create grade-history', 'POST', '/api/catalog/grade-history', manager, 403, {
    documentDate: '2026-01-01',
    status: 'draft',
    lines: [{ employeeId: '00000000-0000-0000-0000-000000000001' }],
  });
  await expectStatus('#25 mgr create tariff-group', 'POST', '/api/catalog/tariff-groups', manager, 403, {
    code: 'X',
    name: 'X',
  });
  await expectStatus(
    '#26 mgr create tariff-approval',
    'POST',
    '/api/catalog/tariff-approvals',
    manager,
    403,
    {
      tariffGroupId: '00000000-0000-0000-0000-000000000001',
      documentDate: '2026-01-01',
      effectiveAt: '2026-01-01',
      baseRate: 1,
    },
  );
  await expectStatus('#27 mgr create career-path', 'POST', '/api/catalog/career-paths', manager, 403, {
    code: 'X',
    name: 'X',
  });

  console.log('\nHR read should succeed when page grants allow (bypass for seeded HR)');
  for (const [label, path] of [
    ['#21 hr divisions', '/api/organization/divisions'],
    ['#22 hr positions', '/api/organization/positions'],
    ['#23 hr grades', '/api/catalog/grades'],
    ['#24 hr grade-history', '/api/catalog/grade-history'],
    ['#25 hr tariff-groups', '/api/catalog/tariff-groups'],
    ['#26 hr tariff-approvals', '/api/catalog/tariff-approvals'],
    ['#27 hr career-paths', '/api/catalog/career-paths'],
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
