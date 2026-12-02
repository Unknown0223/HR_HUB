#!/usr/bin/env node
/**
 * Deep smoke for sidebar #37: /catalog/production-calendars.
 * Usage: node scripts/smoke-pages-37-production-calendars.js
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

  console.log('\n#37 Production calendars (admin)');
  const list = await req('GET', '/api/attendance/production-calendars', admin);
  const items = Array.isArray(list.json) ? list.json : [];
  ok('list', `items=${items.length}`);

  const stamp = Date.now().toString().slice(-6);
  const year = new Date().getFullYear() + 2;
  const created = await req('POST', '/api/attendance/production-calendars', {
    ...admin,
    body: {
      name: `Smoke PC ${stamp}`,
      code: `SMK-PC-${stamp}`,
      year,
      isActive: true,
    },
  });
  const cid = created.json.id;
  ok('create', cid);

  await req('PATCH', `/api/attendance/production-calendars/${cid}`, {
    ...admin,
    body: { name: `Smoke PC patched ${stamp}`, isActive: false },
  });
  ok('patch');

  await req('DELETE', `/api/attendance/production-calendars/${cid}`, admin);
  ok('delete');

  console.log('\n#37 ACL');
  try {
    const employee = await login('employee@demo.local');
    await expect403(
      'employee denied list',
      'GET',
      '/api/attendance/production-calendars',
      employee,
    );
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mres = await fetch(`${API}/api/attendance/production-calendars`, {
      headers: { Authorization: `Bearer ${mgr.token}`, 'X-Tenant-Id': mgr.tenantId },
    });
    if (mres.status === 403) ok('manager list', 'no page grant → 403');
    else if (mres.ok) ok('manager list', 'granted read');
    else fail('manager list', `got ${mres.status}`);

    await expect403('manager denied create', 'POST', '/api/attendance/production-calendars', mgr, {
      name: 'X',
      code: `MGR-${stamp}`,
      year,
    });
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
