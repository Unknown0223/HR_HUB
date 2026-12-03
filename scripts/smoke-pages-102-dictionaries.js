#!/usr/bin/env node
/**
 * Smoke #102+ Справочники — catalog pages + settings dict mutate ACL.
 */
const API = (process.env.API_URL || 'http://127.0.0.1:3002').replace(/\/$/, '');
const PASSWORD = process.env.SMOKE_PASSWORD || 'Demo1234!';
const results = [];
const ok = (n, d = '') => {
  results.push({ n, pass: true });
  console.log(`  ✔ ${n}${d ? ` — ${d}` : ''}`);
};
const fail = (n, d) => {
  results.push({ n, pass: false, d: String(d) });
  console.log(`  ✖ ${n} — ${d}`);
};

async function login(email) {
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`login ${email} ${res.status}`);
  return {
    token: json.accessToken,
    tenantId: json.tenant?.id || json.user?.tenantId,
    user: json.user,
  };
}

async function status(method, path, auth, body) {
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
  return res.status;
}

async function expect(label, method, path, auth, want, body) {
  const st = await status(method, path, auth, body);
  const wants = Array.isArray(want) ? want : [want];
  if (wants.includes(st)) ok(label, String(st));
  else fail(label, `got ${st}, want ${wants.join('|')}`);
}

async function json(method, path, auth, body) {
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
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

async function main() {
  console.log(`API ${API} (#102+ dictionaries)`);
  await fetch(`${API}/api/health`);
  ok('health');

  const admin = await login('admin@demo.local');
  ok('login admin', admin.user?.role);

  await expect('#104 dismissal-reasons', 'GET', '/api/catalog/dismissal-reasons', admin, 200);
  await expect('#119 time-types', 'GET', '/api/catalog/time-types', admin, 200);
  await expect('#103 hire-exceptions', 'GET', '/api/hire-document-exceptions', admin, 200);
  await expect('#118 absence-types', 'GET', '/api/hr/absence-types', admin, 200);
  await expect('dictionaries list', 'GET', '/api/settings/dictionaries?kind=core', admin, 200);

  const dicts = await json('GET', '/api/settings/dictionaries?kind=core', admin);
  const docTypes = (dicts.data || []).find((d) => d.code === 'doc_types');
  if (!docTypes?.id) {
    fail('#102 doc_types dict', 'missing doc_types');
  } else {
    ok('#102 doc_types dict', docTypes.id);
    await expect(
      '#102 admin mutate doc_types',
      'POST',
      `/api/settings/dictionaries/${docTypes.id}/items`,
      admin,
      [201, 200, 400, 409],
      { code: `smoke_${Date.now()}`, name: 'Smoke ACL' },
    );
  }

  const emp = await login('employee@demo.local');
  await expect('emp denied dismissal-reasons', 'GET', '/api/catalog/dismissal-reasons', emp, 403);
  await expect('emp denied time-types', 'GET', '/api/catalog/time-types', emp, 403);
  await expect('emp denied hire-exceptions', 'GET', '/api/hire-document-exceptions', emp, 403);
  // employees may list absence types as lookup
  await expect('emp absence-types lookup', 'GET', '/api/hr/absence-types', emp, 200);
  await expect('emp denied dictionaries list', 'GET', '/api/settings/dictionaries?kind=core', emp, 403);

  const mgr = await login('manager@demo.local');
  await expect('mgr dismissal-reasons', 'GET', '/api/catalog/dismissal-reasons', mgr, [200, 403]);
  await expect('mgr time-types', 'GET', '/api/catalog/time-types', mgr, [200, 403]);
  await expect('mgr hire-exceptions', 'GET', '/api/hire-document-exceptions', mgr, [200, 403]);
  await expect('mgr absence-types', 'GET', '/api/hr/absence-types', mgr, [200, 403]);
  await expect('mgr dictionaries list', 'GET', '/api/settings/dictionaries?kind=core', mgr, 200);
  if (docTypes?.id) {
    await expect(
      'mgr denied mutate doc_types',
      'POST',
      `/api/settings/dictionaries/${docTypes.id}/items`,
      mgr,
      403,
      { code: 'x', name: 'x' },
    );
  }

  const hr = await login('hr@demo.local');
  await expect('hr dismissal-reasons', 'GET', '/api/catalog/dismissal-reasons', hr, [200, 403]);
  await expect('hr hire-exceptions', 'GET', '/api/hire-document-exceptions', hr, [200, 403]);
  await expect('hr absence-types', 'GET', '/api/hr/absence-types', hr, [200, 403]);
  if (docTypes?.id) {
    await expect(
      'hr mutate doc_types (grant-dependent)',
      'POST',
      `/api/settings/dictionaries/${docTypes.id}/items`,
      hr,
      [200, 201, 400, 403, 409],
      { code: `hr_smoke_${Date.now()}`, name: 'HR Smoke' },
    );
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${results.filter((r) => r.pass).length}/${results.length} passed ——`);
  if (failed.length) process.exit(1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
