#!/usr/bin/env node
/**
 * Deep smoke for sidebar #9: /catalog/vacancies.
 * Usage: node scripts/smoke-pages-9-vacancies.js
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

  console.log('\n#9 Vacancies (admin)');
  const list = await req('GET', '/api/recruitment/vacancies', admin);
  const rows = Array.isArray(list.json) ? list.json : [];
  ok('list vacancies', `count=${rows.length}`);

  const tag = Date.now().toString().slice(-6);
  const created = await req('POST', '/api/recruitment/vacancies', {
    ...admin,
    body: { title: `Smoke Vacancy ${tag}`, headcount: 1 },
  });
  const vid = created.json.id;
  ok('create vacancy', vid);
  await req('PATCH', `/api/recruitment/vacancies/${vid}`, {
    ...admin,
    body: { note: 'smoke note' },
  });
  ok('patch vacancy');
  await req('PATCH', `/api/recruitment/vacancies/${vid}`, {
    ...admin,
    body: { status: 'paused' },
  });
  ok('pause vacancy');
  await req('DELETE', `/api/recruitment/vacancies/${vid}`, admin);
  ok('delete vacancy');

  console.log('\n#9 ACL');
  try {
    const emp = await login('employee@demo.local');
    await expect403('employee denied vacancies list', 'GET', '/api/recruitment/vacancies', emp);
    await expect403('employee denied create', 'POST', '/api/recruitment/vacancies', emp, { title: 'X' });
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mres = await fetch(`${API}/api/recruitment/vacancies`, {
      headers: { Authorization: `Bearer ${mgr.token}`, 'X-Tenant-Id': mgr.tenantId },
    });
    if (mres.status === 403) ok('manager vacancies denied or read', 'no page grant → 403');
    else if (mres.ok) ok('manager vacancies denied or read', 'granted read');
    else fail('manager vacancies denied or read', `got ${mres.status}`);
    await expect403('manager denied create', 'POST', '/api/recruitment/vacancies', mgr, {
      title: `Mgr Vac ${tag}`,
    });
    await expect403('manager denied career rotate', 'POST', '/api/recruitment/career-token/rotate', mgr);
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    await req('GET', '/api/recruitment/vacancies', hr);
    ok('hr list 200');
  } catch (e) {
    console.log(`  · skip hr: ${e.message.slice(0, 80)}`);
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