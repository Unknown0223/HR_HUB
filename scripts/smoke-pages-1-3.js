#!/usr/bin/env node
/**
 * Deep smoke for sidebar #1–#3: dashboard, AI assistant, employees.
 * API on :3002 (local Nest), web :3001.
 * Usage: node scripts/smoke-pages-1-3.js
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
  return { status: res.status, json, headers: res.headers };
}

async function login(email, password) {
  const { json } = await req('POST', '/api/auth/login', {
    body: { email, password },
  });
  return {
    token: json.accessToken,
    tenantId: json.tenant?.id || json.user?.tenantId,
    user: json.user,
    employeeId: json.employeeId ?? null,
  };
}

async function sectionDashboard(auth) {
  console.log('\n#1 Dashboard');
  const { json } = await req('GET', '/api/dashboard/overview', auth);
  if (!json?.date || !json?.kpi) throw new Error('overview shape missing date/kpi');
  ok('overview 200', `date=${json.date} headcount=${json.kpi.headcount}`);
  if (!Array.isArray(json.divisions)) throw new Error('divisions not array');
  ok('divisions array', `${json.divisions.length} items`);
  if (json.metrics?.avgSalary && 'value' in json.metrics.avgSalary) {
    ok('avgSalary nullable contract', `value=${json.metrics.avgSalary.value}`);
  } else fail('avgSalary contract', 'missing');
  if (json.metrics?.staffing && 'planned' in json.metrics.staffing) {
    ok('staffing block', `planned=${json.metrics.staffing.planned}`);
  }
}

async function sectionAi(auth) {
  console.log('\n#2 AI assistant');
  const status = await req('GET', '/api/ai/status', auth);
  ok('ai status', `configured=${status.json.configured} providers=${status.json.providers?.length ?? 0}`);

  const list = await req('GET', '/api/ai/conversations', auth);
  if (!Array.isArray(list.json)) throw new Error('conversations not array');
  ok('conversations list', `${list.json.length} items`);

  const created = await req('POST', '/api/ai/conversations', {
    ...auth,
    body: { filters: {} },
  });
  const id = created.json.id;
  if (!id) throw new Error('create conversation missing id');
  ok('create conversation', id);

  const got = await req('GET', `/api/ai/conversations/${id}`, auth);
  ok('get conversation', `msgs=${got.json.messages?.length ?? 0}`);

  // Send a message — may error on provider credits; still must not 500 hang
  try {
    const sent = await req('POST', `/api/ai/conversations/${id}/messages`, {
      ...auth,
      body: { content: 'Ping: qisqa javob ber — faqat smoke test.', lang: 'uz' },
    });
    const pending = sent.json.messages?.some((m) => m.status === 'pending');
    ok('send message accepted', pending ? 'pending job' : `status=${sent.status}`);

    // Providers can hit TPM/high-demand waits (~65s max inline). Poll up to ~90s.
    let final = sent.json;
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const poll = await req('GET', `/api/ai/conversations/${id}`, auth);
      final = poll.json;
      if (!final.messages?.some((m) => m.status === 'pending')) break;
    }
    const last = [...(final.messages || [])].reverse().find((m) => m.role === 'assistant');
    if (!last) fail('assistant reply', 'no assistant message');
    else if (last.status === 'done') ok('assistant done', (last.content || '').slice(0, 60));
    else if (last.status === 'error') ok('assistant error surfaced', (last.content || last.meta?.error?.title || '').slice(0, 80));
    else {
      const steps = last.meta?.steps?.length ?? 0;
      // Still pending after long wait = provider hang; surface steps for diagnosis.
      fail('assistant reply', `stuck status=${last.status} steps=${steps}`);
    }
  } catch (e) {
    fail('send message', e.message);
  }

  await req('DELETE', `/api/ai/conversations/${id}`, auth);
  ok('delete conversation');
}

async function sectionEmployees(auth) {
  console.log('\n#3 Employees');
  const list = await req('GET', '/api/employees?page=1&limit=10&status=active', auth);
  const items = list.json.items || list.json;
  if (!Array.isArray(items) || !items.length) throw new Error('empty employee list');
  ok('list employees', `total=${list.json.total ?? items.length}`);

  const emp = items[0];
  const detail = await req('GET', `/api/employees/${emp.id}`, auth);
  ok('employee detail', emp.id);
  if (detail.json.payrollSummary?.yearSeries?.length) {
    fail('no fake yearSeries', `len=${detail.json.payrollSummary.yearSeries.length}`);
  } else ok('no fake yearSeries', 'empty/null');
  // manager must not be demo email stub (field may be null if no org manager)
  if (detail.json.manager?.email === 'manager@demo.local') {
    fail('org manager', 'still demo email');
  } else ok('org manager', detail.json.manager ? detail.json.manager.id : 'none');

  const xlsx = await fetch(`${API}/api/employees/export.xlsx`, {
    headers: { Authorization: `Bearer ${auth.token}`, 'X-Tenant-Id': auth.tenantId },
  });
  const ctype = xlsx.headers.get('content-type') || '';
  if (!xlsx.ok) fail('export.xlsx', xlsx.status);
  else if (!/sheet|excel|octet|zip|spreadsheet/i.test(ctype) && xlsx.status === 200) {
    // Nest may send application/vnd... or octet-stream
    const buf = Buffer.from(await xlsx.arrayBuffer());
    if (buf.length > 100) ok('export.xlsx', `${buf.length} bytes ctype=${ctype}`);
    else fail('export.xlsx', `tiny body ${buf.length}`);
  } else ok('export.xlsx', `ctype=${ctype}`);

  // Report settings: admin can PATCH
  try {
    await req('PATCH', `/api/employees/${emp.id}/reports/attendance/settings`, {
      ...auth,
      body: {},
      expectStatus: undefined,
    });
    ok('report settings PATCH (admin)');
  } catch (e) {
    // empty body may 400 — try GET first
    try {
      const cur = await req('GET', `/api/employees/${emp.id}/reports/attendance/settings`, auth);
      ok('report settings GET', JSON.stringify(cur.json).slice(0, 60));
    } catch (e2) {
      fail('report settings', e2.message);
    }
  }
}

async function sectionEmployeeRoleDenied() {
  console.log('\n#3 employee role ACL (if seed user exists)');
  const candidates = [
    ['employee@demo.local', 'Demo1234!'],
    ['hr@demo.local', 'Demo1234!'],
    ['manager@demo.local', 'Demo1234!'],
  ];
  for (const [email, password] of candidates) {
    try {
      const auth = await login(email, password);
      ok(`login ${email}`, auth.user.role);
      if (auth.user.role === 'employee') {
        try {
          await req('GET', '/api/dashboard/overview', { ...auth, expectStatus: 403 });
          ok('employee denied dashboard overview');
        } catch (e) {
          // expectStatus throws if not 403
          if (String(e.message).includes('→ 403')) ok('employee denied dashboard');
          else fail('employee dashboard ACL', e.message);
        }
        try {
          await req('GET', '/api/employees?limit=5', { ...auth, expectStatus: 403 });
          ok('employee denied employees list');
        } catch (e) {
          if (String(e.message).includes('→ 403')) ok('employee denied list');
          else fail('employee list ACL', e.message);
        }
        // self card if employeeId known via /api/auth/me
        const me = await req('GET', '/api/auth/me', auth);
        const selfId = me.json.employeeId;
        if (selfId) {
          await req('GET', `/api/employees/${selfId}`, auth);
          ok('employee self card 200', selfId);
          const admin = await login(EMAIL, PASSWORD);
          const others = await req('GET', '/api/employees?limit=20&status=active', {
            token: admin.token,
            tenantId: auth.tenantId,
          });
          const otherId = (others.json.items || []).find((e) => e.id !== selfId)?.id;
          if (otherId) {
            try {
              await req('GET', `/api/employees/${otherId}`, { ...auth, expectStatus: 403 });
              ok('employee denied other card');
            } catch (e) {
              if (String(e.message).includes('→ 403')) ok('employee denied other card');
              else fail('employee other card ACL', e.message);
            }
          }
        } else {
          fail('employee self card', 'no employeeId on /api/auth/me');
        }
      }
      if (auth.user.role === 'manager') {
        const list = await req('GET', '/api/employees?limit=1', auth);
        const id = (list.json.items || list.json)[0]?.id;
        if (id) {
          try {
            await req('PATCH', `/api/employees/${id}/reports/attendance/settings`, {
              ...auth,
              body: {},
              expectStatus: 403,
            });
            ok('manager denied report settings PATCH');
          } catch (e) {
            if (String(e.message).includes('→ 403')) ok('manager denied report settings PATCH');
            else fail('manager report settings ACL', e.message);
          }
        }
      }
    } catch (e) {
      console.log(`  · skip ${email}: ${String(e.message).slice(0, 80)}`);
    }
  }
}

async function main() {
  console.log(`API ${API}`);
  await req('GET', '/api/health');
  ok('health');

  const auth = await login(EMAIL, PASSWORD);
  ok('login admin', `${auth.user.email} role=${auth.user.role}`);
  const ctx = { token: auth.token, tenantId: auth.tenantId };

  await sectionDashboard(ctx);
  await sectionAi(ctx);
  await sectionEmployees(ctx);
  await sectionEmployeeRoleDenied();

  const failed = results.filter((r) => !r.pass);
  console.log(`\n—— ${results.length - failed.length}/${results.length} passed ——`);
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
