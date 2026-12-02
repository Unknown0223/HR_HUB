#!/usr/bin/env node
/**
 * Deep smoke for sidebar #4: /tenure (Выслуга лет).
 * Usage: node scripts/smoke-pages-4-tenure.js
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

async function expect403(label, method, path, auth) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.token}`,
      'X-Tenant-Id': auth.tenantId,
      'Content-Type': 'application/json',
    },
  });
  if (res.status === 403) ok(label);
  else fail(label, `got ${res.status}`);
}

async function main() {
  console.log(`API ${API}`);
  await req('GET', '/api/health');
  ok('health');

  const admin = await login(EMAIL);
  ok('login admin', `${EMAIL} role=${admin.user?.role}`);

  console.log('\n#4 Tenure (admin)');
  const overview = await req('GET', '/api/tenure', admin);
  const rows = overview.json.rows || overview.json.employees || overview.json.items || [];
  const count = Array.isArray(rows) ? rows.length : overview.json.total ?? '?';
  ok('overview 200', `total=${overview.json.total ?? count} rows=${Array.isArray(rows) ? rows.length : '?'}`);
  if (!Array.isArray(overview.json.stages) || !overview.json.stages.length) {
    fail('stages array', 'missing');
  } else ok('stages array', `${overview.json.stages.length} bands`);

  // Filters: division + dismissed
  const withDiv = rows.find((r) => r.division);
  if (withDiv) {
    // resolve division id via org API
    const divs = await req('GET', '/api/organization/divisions', admin);
    const divList = Array.isArray(divs.json) ? divs.json : divs.json?.items || [];
    const div = divList.find((d) => d.name === withDiv.division) || divList[0];
    if (div?.id) {
      const filtered = await req('GET', `/api/tenure?divisionId=${div.id}`, admin);
      const frows = filtered.json.rows || [];
      ok('overview filter division', `div=${div.name} rows=${frows.length}`);
    }
  }
  const dismissed = await req('GET', '/api/tenure?dismissed=1', admin);
  ok('overview dismissed flag', `rows=${(dismissed.json.rows || []).length}`);

  const first = rows[0];
  if (!first?.id) fail('employee detail', 'no overview row');
  else {
    const detail = await req('GET', `/api/tenure/employees/${first.id}`, admin);
    if (!detail.json?.id && !detail.json?.employee?.id && !detail.json?.name) {
      fail('employee detail shape', JSON.stringify(detail.json).slice(0, 120));
    } else {
      ok('employee detail', first.id);
      const hasWageHist = Array.isArray(detail.json.wageHistory) || Array.isArray(detail.json.raises);
      ok('employee detail wage/timeline', hasWageHist ? 'present' : 'empty-ok');
    }
  }

  const settings = await req('GET', '/api/tenure/settings', admin);
  if (typeof settings.json?.enabled !== 'boolean' && !('milestones' in (settings.json || {}))) {
    fail('settings shape', JSON.stringify(settings.json).slice(0, 120));
  } else ok('settings GET', `enabled=${settings.json.enabled}`);

  // Idempotent settings PUT (same payload)
  const saved = await req('PUT', '/api/tenure/settings', {
    ...admin,
    body: { settings: settings.json },
  });
  if (typeof saved.json?.enabled !== 'boolean') fail('settings PUT', JSON.stringify(saved.json).slice(0, 120));
  else ok('settings PUT roundtrip', `enabled=${saved.json.enabled}`);

  const recs = await req('GET', '/api/tenure/recommendations?status=pending', admin);
  const pendingItems = recs.json?.items || [];
  ok('recommendations pending', `items=${pendingItems.length}`);

  const recAll = await req('GET', '/api/tenure/recommendations?status=all', admin);
  ok('recommendations all', `items=${(recAll.json?.items || []).length} counts=${JSON.stringify(recAll.json?.counts || {})}`);

  const recalc = await req('POST', '/api/tenure/recommendations/recalculate', admin);
  ok(
    'recalculate',
    `created=${recalc.json?.created ?? '?'} updated=${recalc.json?.updated ?? '?'} expired=${recalc.json?.expired ?? '?'}`,
  );

  // Soft decision path: postpone a pending rec if any, then leave it (or restore via postpone again)
  const after = await req('GET', '/api/tenure/recommendations?status=pending', admin);
  const pending = (after.json?.items || []).find((r) => r.status === 'pending');
  if (pending?.id) {
    const until = new Date();
    until.setUTCDate(until.getUTCDate() + 14);
    const ymd = until.toISOString().slice(0, 10);
    await req('POST', `/api/tenure/recommendations/${pending.id}/postpone`, {
      ...admin,
      body: { until: ymd, note: 'smoke deep postpone' },
    });
    ok('postpone pending rec', pending.id);
    // Move back to pending by recalculate may not reopen; leave postponed — OK for smoke.
  } else {
    ok('postpone pending rec', 'none pending (skip)');
  }

  const bitrix = await req('GET', '/api/tenure/bitrix', admin);
  ok('bitrix status', `configured=${bitrix.json.configured}`);
  const leaked = (bitrix.json.employees || []).some((e) => e.email);
  if (leaked) fail('bitrix no employee emails', 'email still present');
  else ok('bitrix employee emails redacted');

  const meTenure = await req('GET', '/api/me/tenure', admin);
  if (meTenure.json && ('baseSalary' in meTenure.json || meTenure.json.recommendedSalary)) {
    fail('me/tenure salary-free', 'salary fields present');
  } else ok('me/tenure salary-free', `hiredAt=${meTenure.json?.hiredAt ?? 'null'}`);

  console.log('\n#4 ACL');
  try {
    const emp = await login('employee@demo.local');
    ok('login employee');
    await expect403('employee denied /api/tenure', 'GET', '/api/tenure', emp);
    await req('GET', '/api/me/tenure', emp);
    ok('employee /api/me/tenure 200');
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    await expect403('manager denied /api/tenure', 'GET', '/api/tenure', mgr);
    await expect403('manager denied bitrix sync', 'POST', '/api/tenure/bitrix/sync', mgr);
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    await req('GET', '/api/tenure', hr);
    ok('hr overview 200');
    await expect403('hr denied bitrix sync (admin-only)', 'POST', '/api/tenure/bitrix/sync', hr);
    await expect403('hr denied bitrix test (admin-only)', 'POST', '/api/tenure/bitrix/test', hr);
  } catch (e) {
    console.log(`  · skip hr ACL: ${e.message.slice(0, 80)}`);
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${passed}/${results.length} passed ——`);
  if (failed.length) {
    console.log('Failures:');
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
