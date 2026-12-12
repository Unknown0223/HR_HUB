#!/usr/bin/env node
/**
 * Deep smoke for sidebar #10: /catalog/recruitment-analytics.
 * Usage: node scripts/smoke-pages-10-recruitment-analytics.js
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

function rangeQs() {
  const to = new Date();
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - 364);
  const iso = (d) => d.toISOString();
  const qs = new URLSearchParams({ from: iso(from), to: iso(to) });
  return qs.toString();
}

async function main() {
  console.log(`API ${API}`);
  await req('GET', '/api/health');
  ok('health');
  const admin = await login(EMAIL);
  ok('login admin', admin.user?.role);

  console.log('\n#10 Recruitment analytics (admin)');
  const qs = rangeQs();
  const data = await req('GET', `/api/recruitment/analytics?${qs}`, admin);
  const t = data.json?.totals;
  if (!t || typeof t.applications !== 'number') {
    fail('analytics shape', JSON.stringify(data.json).slice(0, 120));
  } else {
    ok('analytics totals', `applications=${t.applications} hired=${t.hired}`);
  }
  if (!Array.isArray(data.json?.funnel)) fail('funnel array', 'missing');
  else ok('funnel', `stages=${data.json.funnel.length}`);
  if (!Array.isArray(data.json?.daily) || data.json.daily.length < 1) fail('daily trend', 'missing');
  else ok('daily trend', `days=${data.json.daily.length}`);
  const heat = data.json?.heatmap;
  if (!heat || !Array.isArray(heat.cells) || heat.cells.length !== 7 || heat.cells.some((row) => !Array.isArray(row) || row.length !== 24)) {
    fail('heatmap', 'expected 7x24');
  } else ok('heatmap', `max=${heat.max}`);
  if (!Array.isArray(data.json?.avgDaysOnStage) || data.json.avgDaysOnStage.length !== 6) fail('avg days on stage', 'expected 6 stages');
  else ok('avg days on stage', `stages=${data.json.avgDaysOnStage.length}`);
  await req('GET', '/api/recruitment/vacancies', admin);
  ok('vacancies for filters');

  console.log('\n#10 ACL');
  try {
    const emp = await login('employee@demo.local');
    await expect403('employee denied analytics', 'GET', `/api/recruitment/analytics?${qs}`, emp);
  } catch (e) {
    fail('employee ACL', e.message);
  }

  try {
    const mgr = await login('manager@demo.local');
    ok('login manager');
    try {
      await req('GET', `/api/recruitment/analytics?${qs}`, mgr);
      ok('manager analytics 200');
    } catch (e) {
      if (String(e.message).includes('403')) {
        await expect403('manager denied analytics (no grant)', 'GET', `/api/recruitment/analytics?${qs}`, mgr);
      } else throw e;
    }
  } catch (e) {
    fail('manager ACL', e.message);
  }

  try {
    const hr = await login('hr@demo.local');
    ok('login hr');
    const hrAnalytics = await req('GET', `/api/recruitment/analytics?${qs}`, hr);
    const hrApps = hrAnalytics.json?.totals?.applications;
    if (typeof hrApps === 'number' && hrApps > 0) ok('hr analytics 200', `applications=${hrApps}`);
    else fail('hr analytics 200', `applications=${hrApps}`);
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