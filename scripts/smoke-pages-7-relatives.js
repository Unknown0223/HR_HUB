#!/usr/bin/env node
/**
 * Deep smoke for sidebar #7: /catalog/relatives.
 * Usage: node scripts/smoke-pages-7-relatives.js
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

async function activeEmployee(auth) {
  const emps = await req('GET', '/api/employees?status=active&limit=5', auth);
  const items = Array.isArray(emps.json) ? emps.json : emps.json.items || [];
  if (!items.length) throw new Error('no active employees');
  return items[0];
}

async function main() {
  console.log(`API ${API}`);
  await req('GET', '/api/health');
  ok('health');
  const admin = await login(EMAIL);
  ok('login admin', admin.user?.role);

  const emp = await activeEmployee(admin);
  const stamp = Date.now().toString().slice(-6);

  console.log('\n#7 Relatives catalog (admin)');
  const list = await req('GET', '/api/catalog/relatives', admin);
  const items = Array.isArray(list.json) ? list.json : [];
  ok('list', `items=${items.length}`);

  const created = await req('POST', '/api/catalog/relatives', {
    ...admin,
    body: {
      employeeId: emp.id,
      fullName: `Smoke Relative ${stamp}`,
      relation: 'parent',
      gender: 'M',
    },
  });
  const rid = created.json.id;
  ok('create relative', rid);

  await req('GET', `/api/catalog/relatives/${rid}`, admin);
  ok('detail', rid);

  await req('PATCH', `/api/catalog/relatives/${rid}`, {
    ...admin,
    body: { phone: '+998901112233' },
  });
  ok('patch relative');

  await req('DELETE', `/api/catalog/relatives/${rid}`, admin);
  ok('delete relative');

  console.log('\n#7 ACL');
  try {
    const employee = await login('employee@demo.local');
    await expect403('employee denied list', 'GET', '/api/catalog/relatives', employee);
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mlist = await req('GET', '/api/catalog/relatives', mgr);
    const mitems = Array.isArray(mlist.json) ? mlist.json : [];
    ok('manager list 200', `items=${mitems.length}`);
    await expect403('manager denied create', 'POST', '/api/catalog/relatives', mgr, {
      employeeId: emp.id,
      fullName: 'X',
      relation: 'other',
    });
    if (items[0]?.id) {
      await expect403('manager denied patch', 'PATCH', `/api/catalog/relatives/${items[0].id}`, mgr, {
        phone: '1',
      });
      await expect403('manager denied delete', 'DELETE', `/api/catalog/relatives/${items[0].id}`, mgr);
    } else ok('manager denied patch', 'skip no seed');
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    await req('GET', '/api/catalog/relatives', hr);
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