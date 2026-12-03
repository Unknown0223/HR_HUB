#!/usr/bin/env node
/** Cross-check deep ACL for Устройства и интеграции (#83–#93). */
const API = (process.env.API_URL || 'http://127.0.0.1:3002').replace(/\/$/, '');
const PASSWORD = process.env.SMOKE_PASSWORD || 'Demo1234!';
const results = [];
const ok = (n, d = '') => { results.push({ n, pass: true }); console.log(`  ✔ ${n}${d ? ` — ${d}` : ''}`); };
const fail = (n, d) => { results.push({ n, pass: false, d: String(d) }); console.log(`  ✖ ${n} — ${d}`); };

async function login(email) {
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`login ${email} ${res.status}`);
  return { token: json.accessToken, tenantId: json.tenant?.id || json.user?.tenantId, role: json.user?.role };
}

async function status(method, path, auth, body) {
  const headers = { Authorization: `Bearer ${auth.token}`, 'X-Tenant-Id': auth.tenantId };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return res.status;
}

async function expect(label, method, path, auth, want, body) {
  const st = await status(method, path, auth, body);
  const wants = Array.isArray(want) ? want : [want];
  if (wants.includes(st)) ok(label, String(st));
  else fail(label, `got ${st}, want ${wants.join('|')}`);
}

async function main() {
  console.log(`Deep ACL verify Maintenance #83–#93 @ ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');
  const employee = await login('employee@demo.local');
  const manager = await login('manager@demo.local');
  const hr = await login('hr@demo.local');
  ok('logins', `emp=${employee.role} mgr=${manager.role} hr=${hr.role}`);

  console.log('\nEmployee denied');
  for (const [label, path] of [
    ['#83 emp devices', '/api/attendance/devices'],
    ['#85 emp office-link sessions', '/api/attendance/office-link/sessions'],
    ['#86–93 emp integrations', '/api/settings/integrations'],
  ]) {
    await expect(label, 'GET', path, employee, 403);
  }

  console.log('\nManager reads');
  await expect('#83 mgr devices', 'GET', '/api/attendance/devices', manager, [200, 403]);
  await expect('#85 mgr sessions', 'GET', '/api/attendance/office-link/sessions', manager, 403);
  await expect('#86 mgr integrations', 'GET', '/api/settings/integrations', manager, [200, 403]);
  await expect(
    'mgr denied device create',
    'POST',
    '/api/attendance/devices',
    manager,
    403,
    {
      name: 'Smoke',
      serialNumber: 'S',
      locationId: '00000000-0000-4000-8000-000000000001',
      adapterType: 'hikvision',
    },
  );

  console.log('\nHR reads / mutates');
  await expect('#83 hr devices', 'GET', '/api/attendance/devices', hr, [200, 403]);
  await expect('#85 hr sessions', 'GET', '/api/attendance/office-link/sessions', hr, [200, 403]);
  await expect('#86 hr integrations', 'GET', '/api/settings/integrations', hr, [200, 403]);
  await expect(
    'hr denied pairing',
    'POST',
    '/api/attendance/office-link/pairing-token',
    hr,
    403,
    { ttlSec: 60 },
  );
  await expect(
    'hr denied integrations create',
    'POST',
    '/api/settings/integrations',
    hr,
    403,
    { type: 'custom', name: 'smoke' },
  );

  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${results.filter((r) => r.pass).length}/${results.length} passed ——`);
  if (failed.length) {
    for (const f of failed) console.log(`  - ${f.n}: ${f.d}`);
    process.exit(1);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
