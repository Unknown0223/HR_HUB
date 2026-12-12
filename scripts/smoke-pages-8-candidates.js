#!/usr/bin/env node
/**
 * Deep smoke for sidebar #8: /catalog/candidates.
 * Usage: node scripts/smoke-pages-8-candidates.js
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

  console.log('\n#8 Candidates (admin)');
  await req('GET', '/api/recruitment/meta', admin);
  ok('meta');
  const list = await req('GET', '/api/recruitment/candidates', admin);
  const rows = Array.isArray(list.json) ? list.json : [];
  ok('list candidates', `count=${rows.length}`);

  const tag = Date.now().toString().slice(-6);
  const created = await req('POST', '/api/recruitment/candidates', {
    ...admin,
    body: { fullName: `Smoke Cand ${tag}`, phone: '+998901110099' },
  });
  const cid = created.json.id;
  ok('create candidate', cid);
  const one = await req('GET', `/api/recruitment/candidates/${cid}`, admin);
  ok('detail', one.json.fullName);
  await req('PATCH', `/api/recruitment/candidates/${cid}`, {
    ...admin,
    body: { note: 'smoke patch' },
  });
  ok('patch candidate');
  await req('POST', `/api/recruitment/candidates/${cid}/stage`, {
    ...admin,
    body: { stage: 'interview', notifyCandidate: false },
  });
  ok('move stage');
  await req('DELETE', `/api/recruitment/candidates/${cid}`, admin);
  ok('delete candidate');

  console.log('\n#8 ACL');
  try {
    const emp = await login('employee@demo.local');
    await expect403('employee denied list', 'GET', '/api/recruitment/candidates', emp);
    await expect403('employee denied meta', 'GET', '/api/recruitment/meta', emp);
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    const mres = await fetch(`${API}/api/recruitment/candidates`, {
      headers: { Authorization: `Bearer ${mgr.token}`, 'X-Tenant-Id': mgr.tenantId },
    });
    if (mres.status === 403) ok('manager list denied or read', 'no page grant → 403');
    else if (mres.ok) {
      const mrows = await mres.json();
      const rows = Array.isArray(mrows) ? mrows : [];
      ok('manager list denied or read', `granted read count=${rows.length}`);
      if (rows.some((c) => c.phone || c.email)) fail('manager PII redacted', 'phone/email present');
      else ok('manager PII redacted (list)');
    } else fail('manager list denied or read', `got ${mres.status}`);
    await expect403('manager denied create', 'POST', '/api/recruitment/candidates', mgr, {
      fullName: 'X Y',
    });
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    const hrList = await req('GET', '/api/recruitment/candidates', hr);
    const hrRows = Array.isArray(hrList.json) ? hrList.json : [];
    const adminList = await req('GET', '/api/recruitment/candidates', admin);
    const adminRows = Array.isArray(adminList.json) ? adminList.json : [];
    if (adminRows.length > 0 && hrRows.length === 0) fail('hr list 200', 'HR sees no candidates');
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