#!/usr/bin/env node
/**
 * Deep smoke for sidebar #26: /catalog/tariff-approvals.
 * Usage: node scripts/smoke-pages-26-tariff-approvals.js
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

  console.log('\n#26 Tariff approvals (admin)');
  const list = await req('GET', '/api/catalog/tariff-approvals', admin);
  const items = Array.isArray(list.json) ? list.json : list.json.items || [];
  ok('list', `items=${items.length}`);

  const groups = await req('GET', '/api/catalog/tariff-groups', admin);
  const groupItems = Array.isArray(groups.json) ? groups.json : groups.json.items || [];
  const group = groupItems[0];
  if (!group?.id) {
    fail('need tariff group', 'empty');
  } else {
    const stamp = Date.now().toString().slice(-6);
    const today = new Date().toISOString().slice(0, 10);
    const created = await req('POST', '/api/catalog/tariff-approvals', {
      ...admin,
      body: {
        tariffGroupId: group.id,
        documentDate: today,
        documentNumber: `TA-${stamp}`,
        effectiveAt: today,
        baseRate: Number(group.baseRate) || 1000,
        status: 'draft',
        note: 'smoke-26',
      },
    });
    const cid = created.json.id;
    ok('create draft', cid);

    await req('PATCH', `/api/catalog/tariff-approvals/${cid}`, {
      ...admin,
      body: { note: 'smoke-26-patched' },
    });
    ok('patch draft');

    await req('DELETE', `/api/catalog/tariff-approvals/${cid}`, admin);
    ok('delete draft');
  }

  console.log('\n#26 ACL');
  try {
    const employee = await login('employee@demo.local');
    await expect403('employee denied list', 'GET', '/api/catalog/tariff-approvals', employee);
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mres = await fetch(`${API}/api/catalog/tariff-approvals`, {
      headers: { Authorization: `Bearer ${mgr.token}`, 'X-Tenant-Id': mgr.tenantId },
    });
    if (mres.status === 403) ok('manager list denied or read', 'no page grant → 403');
    else if (mres.ok) ok('manager list denied or read', 'granted read');
    else fail('manager list denied or read', `got ${mres.status}`);

    await expect403('manager denied create', 'POST', '/api/catalog/tariff-approvals', mgr, {
      tariffGroupId: '00000000-0000-0000-0000-000000000001',
      documentDate: '2026-01-01',
      effectiveAt: '2026-01-01',
      baseRate: 1,
    });
    await expect403(
      'manager denied bulk-post',
      'POST',
      '/api/catalog/tariff-approvals/bulk-post',
      mgr,
      { ids: [] },
    );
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
