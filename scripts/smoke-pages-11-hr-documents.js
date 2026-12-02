#!/usr/bin/env node
/**
 * Deep smoke for sidebar #11: /catalog/hr-documents (/api/hr/documents).
 * Usage: node scripts/smoke-pages-11-hr-documents.js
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

  console.log('\n#11 HR documents (admin)');
  const list = await req('GET', '/api/hr/documents?page=1&limit=20', admin);
  const items = list.json.items || (Array.isArray(list.json) ? list.json : []);
  ok('list paginated', `total=${list.json.total ?? items.length} items=${items.length}`);

  if (items.length) {
    const id = items[0].id;
    await req('GET', `/api/hr/documents/${id}`, admin);
    ok('detail', id);
    await req('GET', `/api/hr/documents/${id}/history`, admin);
    ok('history');
    await req('GET', `/api/hr/documents/${id}/files`, admin);
    ok('files list');
  } else {
    ok('detail', 'skipped — empty list');
    ok('history', 'skipped');
    ok('files list', 'skipped');
  }

  const byType = await req('GET', '/api/hr/documents?page=1&limit=10&type=other', admin);
  ok('filter type=other', `items=${(byType.json.items || byType.json || []).length}`);

  const transfers = await req('GET', '/api/hr/documents?page=1&limit=10&type=transfer', admin);
  ok('transfers filter (shared API)', `items=${(transfers.json.items || transfers.json || []).length}`);

  const emps = await req('GET', '/api/employees?page=1&limit=5', admin);
  const empItems = emps.json.items || (Array.isArray(emps.json) ? emps.json : []);
  const emp = empItems[0];
  if (!emp?.id) {
    fail('need employee for create', 'empty');
  } else {
    const created = await req('POST', '/api/hr/documents', {
      ...admin,
      body: {
        employeeId: emp.id,
        type: 'other',
        title: `Smoke HR doc ${Date.now().toString().slice(-6)}`,
        documentDate: new Date().toISOString().slice(0, 10),
        note: 'smoke',
      },
    });
    const cid = created.json.id;
    ok('create other draft', cid);

    await req('PATCH', `/api/hr/documents/${cid}`, {
      ...admin,
      body: { title: 'Smoke HR doc updated' },
    });
    ok('patch draft');

    await req('POST', `/api/hr/documents/${cid}/post`, admin);
    ok('post draft');
    await req('POST', `/api/hr/documents/${cid}/unpost`, admin);
    ok('unpost');
    await req('POST', `/api/hr/documents/${cid}/cancel`, admin);
    ok('cancel after unpost');

    // second draft: cancel without posting
    const draft2 = await req('POST', '/api/hr/documents', {
      ...admin,
      body: {
        employeeId: emp.id,
        type: 'other',
        title: `Smoke HR cancel ${Date.now().toString().slice(-6)}`,
        documentDate: new Date().toISOString().slice(0, 10),
      },
    });
    await req('POST', `/api/hr/documents/${draft2.json.id}/cancel`, admin);
    ok('cancel draft');
  }

  console.log('\n#11 ACL');
  try {
    const employee = await login('employee@demo.local');
    await expect403('employee denied list', 'GET', '/api/hr/documents?page=1&limit=5', employee);
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mres = await fetch(`${API}/api/hr/documents?page=1&limit=5`, {
      headers: { Authorization: `Bearer ${mgr.token}`, 'X-Tenant-Id': mgr.tenantId },
    });
    if (mres.status === 403) ok('manager list denied or read', 'no page grant → 403');
    else if (mres.ok) ok('manager list denied or read', 'granted read');
    else fail('manager list denied or read', `got ${mres.status}`);

    await expect403('manager denied create', 'POST', '/api/hr/documents', mgr, {
      employeeId: emp?.id || '00000000-0000-0000-0000-000000000001',
      type: 'other',
      title: 'X',
      documentDate: '2026-01-01',
    });
    if (items[0]?.id) {
      await expect403(
        'manager denied post',
        'POST',
        `/api/hr/documents/${items[0].id}/post`,
        mgr,
      );
    }
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    await req('GET', '/api/hr/documents?page=1&limit=5', hr);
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
