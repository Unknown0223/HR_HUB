#!/usr/bin/env node
/**
 * Deep smoke for sidebar #16: /catalog/absences (/api/hr/absences).
 * Usage: node scripts/smoke-pages-16-absences.js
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

  console.log('\n#16 Absences (admin)');
  const list = await req('GET', '/api/hr/absences', admin);
  const items = Array.isArray(list.json) ? list.json : list.json.items || [];
  ok('list', `items=${items.length}`);

  if (items.length) {
    await req('GET', `/api/hr/absences/${items[0].id}`, admin);
    ok('detail', items[0].id);
  } else {
    ok('detail', 'skipped — empty');
  }

  const types = await req('GET', '/api/hr/absence-types', admin);
  const typeItems = Array.isArray(types.json) ? types.json : types.json.items || [];
  const absenceType = typeItems.find((t) => t.isActive !== false) || typeItems[0];

  const emps = await req('GET', '/api/employees?page=1&limit=5', admin);
  const empItems = emps.json.items || (Array.isArray(emps.json) ? emps.json : []);
  const emp = empItems[0];

  if (!emp?.id || !absenceType?.id) {
    fail('need employee+type', `emp=${!!emp?.id} type=${!!absenceType?.id}`);
  } else {
    const today = new Date().toISOString().slice(0, 10);
    const created = await req('POST', '/api/hr/absences', {
      ...admin,
      body: {
        employeeId: emp.id,
        absenceTypeId: absenceType.id,
        startDate: today,
        endDate: today,
        note: 'smoke-16',
        documentType: 'vacation',
        documentDate: today,
      },
    });
    const cid = created.json.id;
    ok('create draft', cid);

    await req('PATCH', `/api/hr/absences/${cid}`, {
      ...admin,
      body: { note: 'smoke-16-patched' },
    });
    ok('patch draft');

    await req('POST', `/api/hr/absences/${cid}/post`, admin);
    ok('post');
    await req('POST', `/api/hr/absences/${cid}/unpost`, admin);
    ok('unpost');
    await req('DELETE', `/api/hr/absences/${cid}`, admin);
    ok('delete after unpost');
  }

  console.log('\n#16 ACL');
  try {
    const employee = await login('employee@demo.local');
    await expect403('employee denied list', 'GET', '/api/hr/absences', employee);
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mres = await fetch(`${API}/api/hr/absences`, {
      headers: { Authorization: `Bearer ${mgr.token}`, 'X-Tenant-Id': mgr.tenantId },
    });
    if (mres.status === 403) ok('manager list denied or read', 'no page grant → 403');
    else if (mres.ok) ok('manager list denied or read', 'granted read');
    else fail('manager list denied or read', `got ${mres.status}`);

    await expect403('manager denied create', 'POST', '/api/hr/absences', mgr, {
      employeeId: emp?.id || '00000000-0000-0000-0000-000000000001',
      absenceTypeId: absenceType?.id || '00000000-0000-0000-0000-000000000001',
      startDate: '2026-01-01',
      endDate: '2026-01-01',
    });
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    await req('GET', '/api/hr/absences', hr);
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
