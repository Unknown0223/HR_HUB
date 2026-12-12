#!/usr/bin/env node
/**
 * Deep smoke for /catalog/applications — same candidate records as the funnel.
 * Usage: node scripts/smoke-pages-applications.js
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
  const headers = {
    Authorization: `Bearer ${auth.token}`,
    'X-Tenant-Id': auth.tenantId,
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 403) ok(label);
  else fail(label, `got ${res.status}`);
}

function rangeQs() {
  const to = new Date();
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - 89);
  return new URLSearchParams({ from: from.toISOString(), to: to.toISOString() }).toString();
}

async function main() {
  console.log(`API ${API}`);
  await req('GET', '/api/health');
  ok('health');
  const admin = await login(EMAIL);
  ok('login admin', admin.user?.role);

  console.log('\nApplications (admin)');
  await req('GET', '/api/recruitment/meta', admin);
  ok('meta');
  await req('GET', '/api/recruitment/vacancies', admin);
  ok('vacancies for filters');

  const qs = rangeQs();
  const list = await req('GET', `/api/recruitment/candidates?${qs}`, admin);
  const rows = Array.isArray(list.json) ? list.json : [];
  ok('list applications', `count=${rows.length}`);

  const hired = await req('GET', `/api/recruitment/candidates?${qs}&stage=hired`, admin);
  const hiredRows = Array.isArray(hired.json) ? hired.json : [];
  if (hiredRows.every((r) => r.stage === 'hired')) ok('stage filter', `hired=${hiredRows.length}`);
  else fail('stage filter', 'non-hired row');

  if (!rows[0]?.id) fail('open candidate card', 'no rows in range');
  else {
    const one = await req('GET', `/api/recruitment/candidates/${rows[0].id}`, admin);
    if (one.json?.id === rows[0].id) ok('open candidate card', one.json.fullName);
    else fail('open candidate card', 'id mismatch');
  }

  console.log('\nACL');
  try {
    const emp = await login('employee@demo.local');
    await expect403('employee denied list', 'GET', `/api/recruitment/candidates?${qs}`, emp);
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mres = await fetch(`${API}/api/recruitment/candidates?${qs}`, {
      headers: { Authorization: `Bearer ${mgr.token}`, 'X-Tenant-Id': mgr.tenantId },
    });
    if (mres.status === 403) ok('manager list denied or read', 'no page grant → 403');
    else if (mres.ok) {
      const mrows = await mres.json();
      const listRows = Array.isArray(mrows) ? mrows : [];
      ok('manager list denied or read', `granted read count=${listRows.length}`);
      if (listRows.some((c) => c.phone || c.email)) fail('manager PII redacted', 'phone/email present');
      else ok('manager PII redacted (list)');
    } else fail('manager list denied or read', `got ${mres.status}`);
    await expect403('manager denied create', 'POST', '/api/recruitment/candidates', mgr, { fullName: 'X Y' });
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    const hrList = await req('GET', `/api/recruitment/candidates?${qs}`, hr);
    const hrRows = Array.isArray(hrList.json) ? hrList.json : [];
    if (rows.length > 0 && hrRows.length === 0) fail('hr list 200', 'HR sees no applications');
    else ok('hr list 200', `count=${hrRows.length}`);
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
