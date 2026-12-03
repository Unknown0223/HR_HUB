#!/usr/bin/env node
/** Deep smoke #84 device-control (list + remote ACL). */
const API = (process.env.API_URL || 'http://127.0.0.1:3002').replace(/\/$/, '');
const PASSWORD = process.env.SMOKE_PASSWORD || 'Demo1234!';
const LIST = '/api/attendance/devices';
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
  return { token: json.accessToken, tenantId: json.tenant?.id || json.user?.tenantId, user: json.user };
}

async function main() {
  console.log(`API ${API}`);
  await fetch(`${API}/api/health`);
  ok('health');
  const admin = await login('admin@demo.local');
  ok('login admin', admin.user?.role);
  const list = await fetch(`${API}${LIST}`, {
    headers: { Authorization: `Bearer ${admin.token}`, 'X-Tenant-Id': admin.tenantId },
  });
  if (!list.ok) throw new Error(`list ${list.status}`);
  ok('list');
  const items = await list.json();
  const id = (Array.isArray(items) ? items : items.items || [])[0]?.id;

  const mgr = await login('manager@demo.local');
  ok('login manager');
  if (id) {
    const r = await fetch(`${API}${LIST}/${id}/remote`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mgr.token}`,
        'X-Tenant-Id': mgr.tenantId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'heartbeat' }),
    });
    if (r.status === 403) ok('manager denied remote');
    else fail('manager denied remote', `got ${r.status}`);
  } else {
    ok('manager denied remote', 'skipped — no devices');
  }

  const emp = await login('employee@demo.local');
  const er = await fetch(`${API}${LIST}`, {
    headers: { Authorization: `Bearer ${emp.token}`, 'X-Tenant-Id': emp.tenantId },
  });
  if (er.status === 403) ok('employee denied list');
  else fail('employee denied list', `got ${er.status}`);

  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${results.filter((r) => r.pass).length}/${results.length} passed ——`);
  if (failed.length) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
