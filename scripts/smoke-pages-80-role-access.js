#!/usr/bin/env node
/**
 * Deep smoke for sidebar #80: Role access grants matrix.
 * Usage: node scripts/smoke-pages-80-role-access.js
 */
const API = (process.env.API_URL || 'http://127.0.0.1:3002').replace(/\/$/, '');
const EMAIL = process.env.SMOKE_EMAIL || 'admin@demo.local';
const PASSWORD = process.env.SMOKE_PASSWORD || 'Demo1234!';
const PATH = '/api/settings/role-access';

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
  const headers = { Authorization: `Bearer ${auth.token}`, 'X-Tenant-Id': auth.tenantId };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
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

  console.log('\n#80 Role access (admin)');
  await req('GET', PATH, admin);
  ok('get');

  console.log('\n#80 ACL');
  try {
    const employee = await login('employee@demo.local');
    await expect403('employee denied get', 'GET', PATH, employee);
    await expect403('employee denied patch', 'PATCH', PATH, employee, { grants: {} });
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    await expect403('manager denied get', 'GET', PATH, mgr);
    await expect403('manager denied patch', 'PATCH', PATH, mgr, { grants: {} });
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    const hres = await fetch(`${API}${PATH}`, {
      headers: { Authorization: `Bearer ${hr.token}`, 'X-Tenant-Id': hr.tenantId },
    });
    if (hres.status === 403) ok('hr get', 'no page grant → 403');
    else if (hres.ok) ok('hr get', 'granted read');
    else fail('hr get', `got ${hres.status}`);
    await expect403('hr denied patch', 'PATCH', PATH, hr, { grants: {} });
  } catch (e) {
    fail('hr ACL', e.message);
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
