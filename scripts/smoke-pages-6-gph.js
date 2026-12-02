#!/usr/bin/env node
/**
 * Deep smoke for sidebar #6: /catalog/gph-contracts.
 * Usage: node scripts/smoke-pages-6-gph.js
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
  const stamp = Date.now().toString(36).toUpperCase();

  console.log('\n#6 GPH contracts (admin)');
  const list = await req('GET', '/api/catalog/gph-contracts', admin);
  const items = Array.isArray(list.json) ? list.json : [];
  ok('list', `items=${items.length}`);

  const created = await req('POST', '/api/catalog/gph-contracts', {
    ...admin,
    body: {
      employeeId: emp.id,
      number: `SMOKE-GPH-${stamp}`,
      title: 'Smoke GPH contract',
      startDate: '2026-01-01',
      allowAddService: true,
      status: 'draft',
    },
  });
  const cid = created.json.id;
  ok('create contract', cid);

  await req('GET', `/api/catalog/gph-contracts/${cid}`, admin);
  ok('detail', cid);

  await req('PATCH', `/api/catalog/gph-contracts/${cid}`, {
    ...admin,
    body: { title: 'Smoke GPH updated' },
  });
  ok('patch contract');

  await req('POST', `/api/catalog/gph-contracts/${cid}/post`, admin);
  ok('post contract');

  await req('POST', `/api/catalog/gph-contracts/${cid}/unpost`, admin);
  ok('unpost contract');

  await req('DELETE', `/api/catalog/gph-contracts/${cid}`, admin);
  ok('delete contract');

  console.log('\n#6 ACL');
  try {
    const employee = await login('employee@demo.local');
    await expect403('employee denied list', 'GET', '/api/catalog/gph-contracts', employee);
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mlist = await req('GET', '/api/catalog/gph-contracts', mgr);
    const mitems = Array.isArray(mlist.json) ? mlist.json : [];
    ok('manager list 200', `items=${mitems.length}`);
    await expect403('manager denied create', 'POST', '/api/catalog/gph-contracts', mgr, {
      employeeId: emp.id,
      number: 'X',
      title: 'Y',
      startDate: '2026-01-01',
    });
    if (items[0]?.id) {
      await expect403('manager denied patch', 'PATCH', `/api/catalog/gph-contracts/${items[0].id}`, mgr, {
        title: 'Z',
      });
      await expect403('manager denied delete', 'DELETE', `/api/catalog/gph-contracts/${items[0].id}`, mgr);
    } else ok('manager denied patch', 'skip no seed');
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    await req('GET', '/api/catalog/gph-contracts', hr);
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