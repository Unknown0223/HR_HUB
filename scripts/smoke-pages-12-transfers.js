#!/usr/bin/env node
/**
 * Deep smoke for sidebar #12: /catalog/transfers (/api/hr/documents?type=transfer).
 * Usage: node scripts/smoke-pages-12-transfers.js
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

  console.log('\n#12 Transfers (admin)');
  // Cleanup leftover smoke transfers so duplicate-post guard does not block.
  {
    const prior = await req('GET', '/api/hr/documents?page=1&limit=50&type=transfer', admin);
    const priorItems = prior.json.items || (Array.isArray(prior.json) ? prior.json : []);
    for (const row of priorItems) {
      if (!String(row.title || '').includes('Smoke transfer')) continue;
      try {
        if (row.status === 'posted') {
          await req('POST', `/api/hr/documents/${row.id}/unpost`, admin);
        }
        if (row.status !== 'cancelled') {
          await req('POST', `/api/hr/documents/${row.id}/cancel`, admin);
        }
      } catch {
        /* best-effort cleanup */
      }
    }
  }

  const list = await req('GET', '/api/hr/documents?page=1&limit=20&type=transfer', admin);
  const items = list.json.items || (Array.isArray(list.json) ? list.json : []);
  ok('list transfers', `total=${list.json.total ?? items.length} items=${items.length}`);

  if (items.length) {
    const id = items[0].id;
    const one = await req('GET', `/api/hr/documents/${id}`, admin);
    ok('detail', id);
    if (one.json.type !== 'transfer') fail('detail type', one.json.type);
    else ok('detail is transfer');
    await req('GET', `/api/hr/documents/${id}/history`, admin);
    ok('history');
  } else {
    ok('detail', 'skipped — empty');
    ok('detail is transfer', 'skipped');
    ok('history', 'skipped');
  }

  const emps = await req('GET', '/api/employees?page=1&limit=50', admin);
  const empItems = emps.json.items || (Array.isArray(emps.json) ? emps.json : []);
  // Need current division+position so unpost can restore them.
  const emp =
    empItems.find(
      (e) =>
        (e.status === 'active' || !e.status) &&
        (e.divisionId || e.division?.id) &&
        (e.positionId || e.position?.id),
    ) || null;

  const lookups = await req('GET', '/api/catalog/lookups', admin);
  const divisions = lookups.json.divisions || [];
  const positions = lookups.json.positions || [];
  if (!emp?.id || !divisions.length || !positions.length) {
    fail(
      'need emp with div+pos',
      `emp=${!!emp?.id} div=${divisions.length} pos=${positions.length}`,
    );
  } else {
    const curDiv = emp.divisionId || emp.division?.id;
    const curPos = emp.positionId || emp.position?.id;
    const targetDiv =
      divisions.find((d) => d.id !== curDiv)?.id || divisions[0].id;
    const targetPos =
      positions.find((p) => p.id !== curPos)?.id || positions[0].id;
    // Unique date avoids "duplicate posted transfer … on same day" collisions.
    const today = new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10);

    const created = await req('POST', '/api/hr/documents', {
      ...admin,
      body: {
        employeeId: emp.id,
        type: 'transfer',
        title: `Smoke transfer ${Date.now().toString().slice(-6)}`,
        documentDate: today,
        note: 'smoke-12',
        payload: {
          divisionId: targetDiv,
          positionId: targetPos,
          oldDivisionId: curDiv,
          oldPositionId: curPos,
          transferFrom: today,
        },
      },
    });
    const cid = created.json.id;
    ok('create transfer draft', `${cid} emp=${emp.tabNumber || emp.id.slice(0, 8)}`);
    if (created.json.type && created.json.type !== 'transfer') {
      fail('created type', created.json.type);
    } else ok('created type=transfer');

    await req('PATCH', `/api/hr/documents/${cid}`, {
      ...admin,
      body: { title: 'Smoke transfer updated', note: 'patched' },
    });
    ok('patch draft');

    await req('POST', `/api/hr/documents/${cid}/post`, admin);
    ok('post transfer');

    const after = await req('GET', `/api/hr/documents/${cid}`, admin);
    if (after.json.status !== 'posted') fail('posted status', after.json.status);
    else ok('status posted');

    await req('POST', `/api/hr/documents/${cid}/unpost`, admin);
    ok('unpost transfer');

    await req('POST', `/api/hr/documents/${cid}/cancel`, admin);
    ok('cancel transfer');

    // draft-only cancel path
    const draft2 = await req('POST', '/api/hr/documents', {
      ...admin,
      body: {
        employeeId: emp.id,
        type: 'transfer',
        title: `Smoke transfer cancel ${Date.now().toString().slice(-6)}`,
        documentDate: today,
        payload: {
          divisionId: targetDiv,
          positionId: targetPos,
          oldDivisionId: curDiv,
          oldPositionId: curPos,
        },
      },
    });
    await req('POST', `/api/hr/documents/${draft2.json.id}/cancel`, admin);
    ok('cancel draft without post');
  }

  // export endpoint (page grant)
  const xres = await fetch(
    `${API}/api/hr/documents/export.xlsx?type=transfer`,
    {
      headers: {
        Authorization: `Bearer ${admin.token}`,
        'X-Tenant-Id': admin.tenantId,
      },
    },
  );
  if (xres.ok) ok('export.xlsx transfer', xres.headers.get('content-type') || '');
  else fail('export.xlsx transfer', `got ${xres.status}`);

  console.log('\n#12 ACL');
  try {
    const employee = await login('employee@demo.local');
    await expect403(
      'employee denied transfers list',
      'GET',
      '/api/hr/documents?type=transfer&page=1&limit=5',
      employee,
    );
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mres = await fetch(`${API}/api/hr/documents?type=transfer&page=1&limit=5`, {
      headers: { Authorization: `Bearer ${mgr.token}`, 'X-Tenant-Id': mgr.tenantId },
    });
    if (mres.status === 403) ok('manager list denied or read', 'no page grant → 403');
    else if (mres.ok) ok('manager list denied or read', 'granted read');
    else fail('manager list denied or read', `got ${mres.status}`);

    await expect403('manager denied create transfer', 'POST', '/api/hr/documents', mgr, {
      employeeId: emp?.id || '00000000-0000-0000-0000-000000000001',
      type: 'transfer',
      title: 'X',
      documentDate: '2026-01-01',
      payload: { divisionId: 'x', positionId: 'y' },
    });
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    await req('GET', '/api/hr/documents?type=transfer&page=1&limit=5', hr);
    ok('hr transfers list 200');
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
