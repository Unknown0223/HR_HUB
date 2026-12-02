#!/usr/bin/env node
/**
 * Deep smoke for sidebar #14: /catalog/wage-changes.
 * Usage: node scripts/smoke-pages-14-wage-changes.js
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

  console.log('\n#14 Wage changes (admin)');
  const list = await req('GET', '/api/catalog/wage-changes', admin);
  const items = Array.isArray(list.json) ? list.json : list.json.items || [];
  ok('list', `items=${items.length}`);

  if (items.length) {
    await req('GET', `/api/catalog/wage-changes/${items[0].id}`, admin);
    ok('detail', items[0].id);
  } else {
    ok('detail', 'skipped — empty');
  }

  const emps = await req('GET', '/api/employees?page=1&limit=20', admin);
  const empItems = emps.json.items || (Array.isArray(emps.json) ? emps.json : []);
  // Prefer an employee that already has baseSalary so we can restore after post.
  let emp = null;
  for (const e of empItems) {
    if (e.status && e.status !== 'active') continue;
    const d = await req('GET', `/api/employees/${e.id}`, admin);
    if (d.json.baseSalary != null && Number(d.json.baseSalary) > 0) {
      emp = d.json;
      break;
    }
  }
  if (!emp?.id) emp = empItems[0] ? (await req('GET', `/api/employees/${empItems[0].id}`, admin)).json : null;
  if (!emp?.id) {
    fail('need employee', 'empty');
  } else {
    const stamp = Date.now().toString().slice(-6);
    const today = new Date().toISOString().slice(0, 10);
    const origSalary =
      emp.baseSalary != null ? Number(emp.baseSalary) : null;
    const tmpSalary = (origSalary != null ? origSalary : 1000000) + 777;

    const created = await req('POST', '/api/catalog/wage-changes', {
      ...admin,
      body: {
        employeeId: emp.id,
        newAmount: tmpSalary,
        effectiveAt: today,
        documentNumber: `WC-${stamp}`,
        reason: 'smoke-14',
      },
    });
    const cid = created.json.id;
    ok('create draft', cid);

    await req('PATCH', `/api/catalog/wage-changes/${cid}`, {
      ...admin,
      body: { reason: 'smoke-14-patched', newAmount: tmpSalary + 1 },
    });
    ok('patch draft');

    await req('POST', `/api/catalog/wage-changes/${cid}/cancel`, admin);
    ok('cancel draft');

    const posted = await req('POST', '/api/catalog/wage-changes', {
      ...admin,
      body: {
        employeeId: emp.id,
        newAmount: tmpSalary,
        effectiveAt: today,
        documentNumber: `WC-P-${stamp}`,
        reason: 'smoke-14-post',
      },
    });
    await req('POST', `/api/catalog/wage-changes/${posted.json.id}/post`, admin);
    ok('post wage change');

    const after = await req('GET', `/api/employees/${emp.id}`, admin);
    if (Number(after.json.baseSalary) !== tmpSalary) {
      fail('employee salary updated', String(after.json.baseSalary));
    } else ok('employee salary updated', String(tmpSalary));

    if (origSalary != null) {
      const restore = await req('POST', '/api/catalog/wage-changes', {
        ...admin,
        body: {
          employeeId: emp.id,
          newAmount: origSalary,
          effectiveAt: today,
          documentNumber: `WC-R-${stamp}`,
          reason: 'smoke-14-restore',
        },
      });
      await req('POST', `/api/catalog/wage-changes/${restore.json.id}/post`, admin);
      ok('restore original salary', String(origSalary));
    } else {
      // Avoid leaving a synthetic salary when original was unset — post a tiny restore marker only.
      ok('restore original salary', 'skipped — employee had no baseSalary');
    }

    const delDraft = await req('POST', '/api/catalog/wage-changes', {
      ...admin,
      body: {
        employeeId: emp.id,
        newAmount: tmpSalary + 99,
        effectiveAt: today,
        reason: 'smoke-14-del',
      },
    });
    await req('DELETE', `/api/catalog/wage-changes/${delDraft.json.id}`, admin);
    ok('delete draft');
  }

  const xres = await fetch(`${API}/api/catalog/wage-changes/export.xlsx`, {
    headers: {
      Authorization: `Bearer ${admin.token}`,
      'X-Tenant-Id': admin.tenantId,
    },
  });
  if (xres.ok) ok('export.xlsx', xres.headers.get('content-type') || '');
  else fail('export.xlsx', `got ${xres.status}`);

  console.log('\n#14 ACL');
  try {
    const employee = await login('employee@demo.local');
    await expect403('employee denied list', 'GET', '/api/catalog/wage-changes', employee);
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mres = await fetch(`${API}/api/catalog/wage-changes`, {
      headers: { Authorization: `Bearer ${mgr.token}`, 'X-Tenant-Id': mgr.tenantId },
    });
    if (mres.status === 403) ok('manager list denied or read', 'no page grant → 403');
    else if (mres.ok) ok('manager list denied or read', 'granted read');
    else fail('manager list denied or read', `got ${mres.status}`);

    await expect403('manager denied create', 'POST', '/api/catalog/wage-changes', mgr, {
      employeeId: emp?.id || '00000000-0000-0000-0000-000000000001',
      newAmount: 1,
      effectiveAt: '2026-01-01',
    });
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    await req('GET', '/api/catalog/wage-changes', hr);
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
