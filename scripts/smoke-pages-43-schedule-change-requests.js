#!/usr/bin/env node
/**
 * Deep smoke for sidebar #43: /catalog/schedule-change-requests.
 * Usage: node scripts/smoke-pages-43-schedule-change-requests.js
 */
const API = (process.env.API_URL || 'http://127.0.0.1:3002').replace(/\/$/, '');
const EMAIL = process.env.SMOKE_EMAIL || 'admin@demo.local';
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

async function req(method, path, { token, tenantId, body, expectStatus } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenantId) headers['X-Tenant-Id'] = tenantId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (expectStatus != null && res.status !== expectStatus) {
    throw new Error(`${method} ${path} → ${res.status} (want ${expectStatus}): ${text.slice(0, 300)}`);
  }
  if (expectStatus == null && !res.ok) {
    throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  }
  return { status: res.status, json };
}

async function login(email, password = PASSWORD) {
  const { json } = await req('POST', '/api/auth/login', { body: { email, password } });
  return {
    token: json.accessToken,
    tenantId: json.tenant?.id || json.user?.tenantId,
    user: json.user,
  };
}

async function expect403(label, method, path, auth, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.token}`,
      'X-Tenant-Id': auth.tenantId,
      'Content-Type': 'application/json',
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 403) ok(label);
  else fail(label, `got ${res.status}`);
}

async function main() {
  console.log(`API ${API}`);
  await req('GET', '/api/health');
  ok('health');
  const admin = await login(EMAIL);
  ok('login admin', admin.user?.role);

  console.log('\n#43 Schedule change requests (admin)');
  const list = await req(
    'GET',
    '/api/hr/requests?type=schedule_change&scope=available',
    admin,
  );
  const items = Array.isArray(list.json) ? list.json : list.json?.items || [];
  ok('list', `items=${items.length}`);

  console.log('\n#43 ACL');
  try {
    const employee = await login('employee@demo.local');
    // employee self-service list is allowed
    const eres = await fetch(
      `${API}/api/hr/requests?type=schedule_change&scope=mine`,
      {
        headers: {
          Authorization: `Bearer ${employee.token}`,
          'X-Tenant-Id': employee.tenantId,
        },
      },
    );
    if (eres.ok) ok('employee self-service list');
    else fail('employee self-service list', `got ${eres.status}`);
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mres = await fetch(
      `${API}/api/hr/requests?type=schedule_change&scope=available`,
      {
        headers: { Authorization: `Bearer ${mgr.token}`, 'X-Tenant-Id': mgr.tenantId },
      },
    );
    if (mres.status === 403) ok('manager list', 'no page grant → 403');
    else if (mres.ok) ok('manager list', 'granted read');
    else fail('manager list', `got ${mres.status}`);

    const fakeId = '00000000-0000-0000-0000-000000000001';
    await expect403(
      'manager denied review',
      'PATCH',
      `/api/hr/requests/${fakeId}/review`,
      mgr,
      { status: 'approved' },
    );
  } catch (e) {
    fail('manager ACL', e.message);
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
