#!/usr/bin/env node
/**
 * Deep smoke for sidebar #5: /catalog/persons.
 * Usage: node scripts/smoke-pages-5-persons.js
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

  console.log('\n#5 Persons (admin)');
  const list = await req('GET', '/api/persons?page=1&limit=20', admin);
  const items = list.json.items || (Array.isArray(list.json) ? list.json : []);
  ok('list paginated', `total=${list.json.total ?? items.length} items=${items.length}`);
  if (!items.length) {
    fail('need seed persons', 'empty');
  } else {
    const id = items[0].id;
    const one = await req('GET', `/api/persons/${id}`, admin);
    ok('detail', id);
    if (one.json.pinfl === undefined && one.json.firstName === undefined) {
      fail('detail shape', JSON.stringify(one.json).slice(0, 100));
    } else ok('detail has name', one.json.firstName || one.json.lastName);

    const q = await req('GET', `/api/persons?page=1&limit=10&q=${encodeURIComponent((items[0].lastName || 'a').slice(0, 3))}`, admin);
    ok('search q', `items=${(q.json.items || q.json || []).length}`);

    const un = await req('GET', '/api/persons?page=1&limit=10&unattached=1', admin);
    ok('unattached filter', `items=${(un.json.items || un.json || []).length}`);
  }

  // create → patch → delete smoke person
  const created = await req('POST', '/api/persons', {
    ...admin,
    body: {
      firstName: 'Smoke',
      lastName: `Person${Date.now().toString().slice(-6)}`,
      gender: 'M',
      pinfl: `3${Date.now().toString().slice(-13)}`,
    },
  });
  const cid = created.json.id;
  ok('create person', cid);
  await req('PATCH', `/api/persons/${cid}`, {
    ...admin,
    body: { phone: '+998901112233' },
  });
  ok('patch person');
  await req('DELETE', `/api/persons/${cid}`, admin);
  ok('delete person');

  console.log('\n#5 ACL');
  try {
    const emp = await login('employee@demo.local');
    await expect403('employee denied list', 'GET', '/api/persons?page=1&limit=5', emp);
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mlist = await req('GET', '/api/persons?page=1&limit=5', mgr);
    const mitems = mlist.json.items || [];
    ok('manager list 200', `items=${mitems.length}`);
    if (mitems.some((p) => p.pinfl || p.passport || p.inn)) {
      fail('manager PII redacted', 'pinfl/passport/inn present');
    } else ok('manager PII redacted');
    await expect403('manager denied create', 'POST', '/api/persons', mgr, {
      firstName: 'X',
      lastName: 'Y',
    });
    await expect403('manager denied bulk delete', 'POST', '/api/persons/bulk/delete', mgr, {
      ids: ['00000000-0000-4000-8000-000000000001'],
    });
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    await req('GET', '/api/persons?page=1&limit=5', hr);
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
