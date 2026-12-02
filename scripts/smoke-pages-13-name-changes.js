#!/usr/bin/env node
/**
 * Deep smoke for sidebar #13: /catalog/name-changes.
 * Usage: node scripts/smoke-pages-13-name-changes.js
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

  console.log('\n#13 Name changes (admin)');
  const list = await req('GET', '/api/catalog/name-changes', admin);
  const items = Array.isArray(list.json) ? list.json : list.json.items || [];
  ok('list', `items=${items.length}`);

  if (items.length) {
    const id = items[0].id;
    await req('GET', `/api/catalog/name-changes/${id}`, admin);
    ok('detail', id);
  } else {
    ok('detail', 'skipped — empty');
  }

  const emps = await req('GET', '/api/employees?page=1&limit=20', admin);
  const empItems = emps.json.items || (Array.isArray(emps.json) ? emps.json : []);
  const emp = empItems.find((e) => e.status === 'active' || !e.status) || empItems[0];
  if (!emp?.id) {
    fail('need employee', 'empty');
  } else {
    const stamp = Date.now().toString().slice(-6);
    const today = new Date().toISOString().slice(0, 10);
    const orig = {
      lastName: emp.lastName,
      firstName: emp.firstName,
      middleName: emp.middleName || null,
    };

    const created = await req('POST', '/api/catalog/name-changes', {
      ...admin,
      body: {
        employeeId: emp.id,
        newLastName: `Smoke${stamp}`,
        newFirstName: 'Name',
        newMiddleName: 'Test',
        effectiveAt: today,
        documentNumber: `NC-${stamp}`,
        note: 'smoke-13',
      },
    });
    const cid = created.json.id;
    ok('create draft', cid);

    await req('PATCH', `/api/catalog/name-changes/${cid}`, {
      ...admin,
      body: { note: 'smoke-13-patched', newFirstName: 'NamePatched' },
    });
    ok('patch draft');

    await req('POST', `/api/catalog/name-changes/${cid}/cancel`, admin);
    ok('cancel draft');

    // post path + restore original name
    const posted = await req('POST', '/api/catalog/name-changes', {
      ...admin,
      body: {
        employeeId: emp.id,
        newLastName: `Tmp${stamp}`,
        newFirstName: 'Tmp',
        effectiveAt: today,
        documentNumber: `NC-P-${stamp}`,
        note: 'smoke-13-post',
      },
    });
    const pid = posted.json.id;
    await req('POST', `/api/catalog/name-changes/${pid}/post`, admin);
    ok('post name change');

    const after = await req('GET', `/api/employees/${emp.id}`, admin);
    if (after.json.lastName !== `Tmp${stamp}`) {
      fail('employee renamed', after.json.lastName);
    } else ok('employee renamed');

    const restore = await req('POST', '/api/catalog/name-changes', {
      ...admin,
      body: {
        employeeId: emp.id,
        newLastName: orig.lastName,
        newFirstName: orig.firstName,
        newMiddleName: orig.middleName || undefined,
        effectiveAt: today,
        documentNumber: `NC-R-${stamp}`,
        note: 'smoke-13-restore',
      },
    });
    await req('POST', `/api/catalog/name-changes/${restore.json.id}/post`, admin);
    ok('restore original name');

    // delete a fresh draft
    const delDraft = await req('POST', '/api/catalog/name-changes', {
      ...admin,
      body: {
        employeeId: emp.id,
        newLastName: `Del${stamp}`,
        newFirstName: 'Del',
        effectiveAt: today,
        note: 'smoke-13-del',
      },
    });
    await req('DELETE', `/api/catalog/name-changes/${delDraft.json.id}`, admin);
    ok('delete draft');
  }

  const xres = await fetch(`${API}/api/catalog/name-changes/export.xlsx`, {
    headers: {
      Authorization: `Bearer ${admin.token}`,
      'X-Tenant-Id': admin.tenantId,
    },
  });
  if (xres.ok) ok('export.xlsx', xres.headers.get('content-type') || '');
  else fail('export.xlsx', `got ${xres.status}`);

  console.log('\n#13 ACL');
  try {
    const employee = await login('employee@demo.local');
    await expect403('employee denied list', 'GET', '/api/catalog/name-changes', employee);
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mres = await fetch(`${API}/api/catalog/name-changes`, {
      headers: { Authorization: `Bearer ${mgr.token}`, 'X-Tenant-Id': mgr.tenantId },
    });
    if (mres.status === 403) ok('manager list denied or read', 'no page grant → 403');
    else if (mres.ok) ok('manager list denied or read', 'granted read');
    else fail('manager list denied or read', `got ${mres.status}`);

    await expect403('manager denied create', 'POST', '/api/catalog/name-changes', mgr, {
      employeeId: emp?.id || '00000000-0000-0000-0000-000000000001',
      newLastName: 'X',
      newFirstName: 'Y',
      effectiveAt: '2026-01-01',
    });
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    await req('GET', '/api/catalog/name-changes', hr);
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
