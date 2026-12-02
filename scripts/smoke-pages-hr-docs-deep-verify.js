#!/usr/bin/env node
/**
 * Cross-check deep ACL for Kadrlar hujjatlari / Кадровые документы (#11–#20).
 * Usage: node scripts/smoke-pages-hr-docs-deep-verify.js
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
  console.log(`Deep ACL verify HR docs #11–#20 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');

  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  console.log('\nEmployee must be denied staff APIs');
  const empDenied = [
    ['#11 hr docs', 'GET', '/api/hr/documents?page=1&limit=1'],
    ['#12 transfers', 'GET', '/api/hr/documents?type=transfer&page=1&limit=1'],
    ['#13 name-changes', 'GET', '/api/catalog/name-changes'],
    ['#14 wage-changes', 'GET', '/api/catalog/wage-changes'],
    ['#15 hr-requests', 'GET', '/api/hr/change-requests'],
    ['#16 absences', 'GET', '/api/hr/absences'],
    ['#17 clearance-sheets', 'GET', '/api/catalog/clearance-sheets'],
    ['#18 clearance-templates', 'GET', '/api/catalog/clearance-templates'],
    ['#19 incidents', 'GET', '/api/catalog/incidents'],
    ['#20 incident-types', 'GET', '/api/catalog/incident-types'],
  ];
  for (const [label, method, path] of empDenied) {
    await expectStatus(label, method, path, employee, 403);
  }

  console.log('\nManager mutate must fail (403); read may be 200|403 by page grant');
  await expectStatus('#11 mgr create doc', 'POST', '/api/hr/documents', manager, 403, {
    employeeId: '00000000-0000-0000-0000-000000000001',
    type: 'other',
    title: 'X',
    documentDate: '2026-01-01',
  });
  await expectStatus('#13 mgr create name-change', 'POST', '/api/catalog/name-changes', manager, 403, {
    employeeId: '00000000-0000-0000-0000-000000000001',
    newLastName: 'X',
    effectiveAt: '2026-01-01',
  });
  await expectStatus('#14 mgr create wage-change', 'POST', '/api/catalog/wage-changes', manager, 403, {
    employeeId: '00000000-0000-0000-0000-000000000001',
    newAmount: 1,
    effectiveAt: '2026-01-01',
  });
  await expectStatus('#15 mgr create hr-request', 'POST', '/api/hr/change-requests', manager, 403, {
    kind: 'dismiss',
    employeeId: '00000000-0000-0000-0000-000000000001',
    effectiveDate: '2026-01-01',
  });
  await expectStatus('#16 mgr create absence', 'POST', '/api/hr/absences', manager, 403, {
    employeeId: '00000000-0000-0000-0000-000000000001',
    absenceTypeId: '00000000-0000-0000-0000-000000000001',
    startDate: '2026-01-01',
    endDate: '2026-01-01',
  });
  await expectStatus('#17 mgr create clearance', 'POST', '/api/catalog/clearance-sheets', manager, 403, {
    employeeId: '00000000-0000-0000-0000-000000000001',
    title: 'X',
    documentDate: '2026-01-01',
    skipItems: true,
  });
  await expectStatus(
    '#18 mgr create clearance-template',
    'POST',
    '/api/catalog/clearance-templates',
    manager,
    403,
    { name: 'X', code: 'MGR-X' },
  );
  await expectStatus('#19 mgr create incident', 'POST', '/api/catalog/incidents', manager, 403, {
    employeeId: '00000000-0000-0000-0000-000000000001',
    incidentTypeId: '00000000-0000-0000-0000-000000000001',
    title: 'X',
    occurredAt: '2026-01-01T00:00:00.000Z',
    action: 'verbal_warning',
  });
  await expectStatus(
    '#20 mgr create incident-type',
    'POST',
    '/api/catalog/incident-types',
    manager,
    403,
    { name: 'X', accrualName: 'Y', code: 'MGR-IT' },
  );

  const mgrReads = [
    ['#11 mgr docs read', 'GET', '/api/hr/documents?page=1&limit=1'],
    ['#13 mgr name-changes read', 'GET', '/api/catalog/name-changes'],
    ['#15 mgr hr-requests read', 'GET', '/api/hr/change-requests'],
    ['#16 mgr absences read', 'GET', '/api/hr/absences'],
    ['#17 mgr clearance read', 'GET', '/api/catalog/clearance-sheets'],
    ['#19 mgr incidents read', 'GET', '/api/catalog/incidents'],
  ];
  for (const [label, method, path] of mgrReads) {
    await expectStatus(label, method, path, manager, [200, 403]);
  }

  console.log('\nHR read must succeed on hardened HR-docs pages');
  const hrReads = [
    ['#11 hr docs', 'GET', '/api/hr/documents?page=1&limit=1'],
    ['#13 name-changes', 'GET', '/api/catalog/name-changes'],
    ['#14 wage-changes', 'GET', '/api/catalog/wage-changes'],
    ['#15 hr-requests', 'GET', '/api/hr/change-requests'],
    ['#16 absences', 'GET', '/api/hr/absences'],
    ['#17 clearance-sheets', 'GET', '/api/catalog/clearance-sheets'],
    ['#18 clearance-templates', 'GET', '/api/catalog/clearance-templates'],
    ['#19 incidents', 'GET', '/api/catalog/incidents'],
    ['#20 incident-types', 'GET', '/api/catalog/incident-types'],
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
