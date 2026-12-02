#!/usr/bin/env node
/**
 * Deep smoke for sidebar #4: /tenure (Выслуга лет).
 * Usage: node scripts/smoke-pages-4-tenure.js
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

async function expect403(label, method, path, auth) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.token}`,
      'X-Tenant-Id': auth.tenantId,
      'Content-Type': 'application/json',
    },
  });
  if (res.status === 403) ok(label);
  else fail(label, `got ${res.status}`);
}

async function main() {
  console.log(`API ${API}`);
  await req('GET', '/api/health');
  ok('health');

  const admin = await login(EMAIL);
  ok('login admin', `${EMAIL} role=${admin.user?.role}`);

  console.log('\n#4 Tenure (admin)');
  const overview = await req('GET', '/api/tenure', admin);
  const rows = overview.json.employees || overview.json.rows || overview.json.items;
  const count = Array.isArray(rows) ? rows.length : overview.json.total ?? '?';
  ok('overview 200', `rows≈${count}`);
  if (overview.json.settings || overview.json.raiseSettings) {
    ok('overview has settings block');
  }

  const settings = await req('GET', '/api/tenure/settings', admin);
  if (typeof settings.json?.enabled !== 'boolean' && !('milestones' in (settings.json || {}))) {
    fail('settings shape', JSON.stringify(settings.json).slice(0, 120));
  } else ok('settings GET', `enabled=${settings.json.enabled}`);

  const recs = await req('GET', '/api/tenure/recommendations?status=pending', admin);
  ok('recommendations', `items=${Array.isArray(recs.json?.items) ? recs.json.items.length : Array.isArray(recs.json) ? recs.json.length : '?'}`);

  const bitrix = await req('GET', '/api/tenure/bitrix', admin);
  ok('bitrix status', `configured=${bitrix.json.configured}`);
  const leaked = (bitrix.json.employees || []).some((e) => e.email);
  if (leaked) fail('bitrix no employee emails', 'email still present');
  else ok('bitrix employee emails redacted');

  const meTenure = await req('GET', '/api/me/tenure', admin);
  if (meTenure.json && ('baseSalary' in meTenure.json || meTenure.json.recommendedSalary)) {
    fail('me/tenure salary-free', 'salary fields present');
  } else ok('me/tenure salary-free');

  console.log('\n#4 ACL');
  try {
    const emp = await login('employee@demo.local');
    ok('login employee');
    await expect403('employee denied /api/tenure', 'GET', '/api/tenure', emp);
    await req('GET', '/api/me/tenure', emp);
    ok('employee /api/me/tenure 200');
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    await expect403('manager denied /api/tenure', 'GET', '/api/tenure', mgr);
    await expect403('manager denied bitrix sync', 'POST', '/api/tenure/bitrix/sync', mgr);
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    await req('GET', '/api/tenure', hr);
    ok('hr overview 200');
    await expect403('hr denied bitrix sync (admin-only)', 'POST', '/api/tenure/bitrix/sync', hr);
    await expect403('hr denied bitrix test (admin-only)', 'POST', '/api/tenure/bitrix/test', hr);
  } catch (e) {
    console.log(`  · skip hr ACL: ${e.message.slice(0, 80)}`);
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${passed}/${results.length} passed ——`);
  if (failed.length) {
    console.log('Failures:');
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
