import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {
  aiPageAllowed,
  apiAllowed,
  canAutoApproveAi,
  pageAllowed,
  pagesForApi,
  TOOL_PAGES,
} from './ai-access';
import {
  claimsNoMethod,
  confirmationReply,
  looksLikeFakeCall,
  newAction,
  parseApiCall,
  prepareRequest,
  runApiSearch,
  softFailure,
  viewFor,
  type AiAction,
} from './ai-actions';
import { extractAttachment, UnsupportedFileError } from './ai-attachments';
import { buildSystemPrompt } from './ai-prompt';
import { matchOp, normalizeApiPath, searchApi, setOpenApiDocument } from './api-catalog';
import { compactResult } from './platform-api';

const FULL = { bypass: true, allowed: [] };
const LIMITED = { bypass: false, allowed: ['/catalog/absences', '/employees'] };

setOpenApiDocument({
  components: {
    schemas: {
      CreateAbsenceDto: {
        type: 'object',
        required: ['employeeId', 'from'],
        properties: { employeeId: { type: 'string', format: 'uuid' }, from: { type: 'string' }, note: { type: 'string' } },
      },
    },
  },
  paths: {
    '/api/hr/absences': {
      get: { operationId: 'HrController_listAbsences', parameters: [{ name: 'from', in: 'query', schema: { type: 'string' } }] },
      post: {
        operationId: 'HrController_createAbsence',
        requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateAbsenceDto' } } } },
      },
    },
    '/api/hr/absences/{id}': { delete: { operationId: 'HrController_removeAbsence', parameters: [{ name: 'id', in: 'path', required: true }] } },
    '/api/hr/absences/bulk-action': { delete: { operationId: 'HrController_bulk' } },
    '/api/employees': { get: { operationId: 'EmployeesController_list' }, post: { operationId: 'EmployeesController_create' } },
    '/api/payroll/periods': { get: { operationId: 'PayrollController_periods' } },
    '/api/employees/{id}/photo': {
      post: { operationId: 'EmployeesController_photo', requestBody: { content: { 'multipart/form-data': {} } } },
    },
    '/api/employees/{id}/face': {
      post: {
        operationId: 'EmployeesController_uploadFace',
        requestBody: {
          content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } } },
        },
      },
    },
    '/api/employees/{id}/locations': { patch: { operationId: 'EmployeesController_updateLocations' } },
    '/api/auth/sessions': { get: { operationId: 'AuthController_sessions' } },
    '/api/settings/smtp': { put: { operationId: 'SettingsController_smtp' } },
  },
});

test('catalog skips excluded endpoints and prefers literal templates', () => {
  assert.equal(matchOp('GET', '/api/auth/sessions'), null);
  assert.equal(matchOp('PUT', '/api/settings/smtp'), null);
  assert.equal(matchOp('DELETE', '/api/hr/absences/bulk-action')?.name, 'Hr.bulk');
  assert.equal(matchOp('DELETE', '/api/hr/absences/3f0c1e2a-0000-4000-8000-000000000000')?.name, 'Hr.removeAbsence');
  assert.equal(normalizeApiPath('hr/absences/?x=1'), '/api/hr/absences');
  assert.equal(searchApi('absence', { method: 'POST' })[0]?.name, 'Hr.createAbsence');
});

test('page grants map API paths to pages', () => {
  assert.deepEqual(pagesForApi('/api/hr/absences'), ['/catalog/absences']);
  assert.equal(pagesForApi('/api/me/profile'), 'always');
  assert.equal(apiAllowed(LIMITED, '/api/hr/absences'), true);
  assert.equal(apiAllowed(LIMITED, '/api/payroll/periods'), false);
  assert.equal(apiAllowed(LIMITED, '/api/unknown-module'), false);
  assert.equal(apiAllowed(FULL, '/api/unknown-module'), true);
  assert.equal(apiAllowed({ bypass: false, allowed: ['/payroll'] }, '/api/payroll/accruals'), true);
  assert.equal(pageAllowed(LIMITED, TOOL_PAGES.payroll_summary), false);
  assert.equal(pageAllowed(LIMITED, TOOL_PAGES.find_employees), true);
  // attendance_today must follow attendance/dashboard grants — never "always"
  assert.notEqual(TOOL_PAGES.attendance_today, 'always');
  assert.equal(pageAllowed(LIMITED, TOOL_PAGES.attendance_today), false);
  assert.equal(
    pageAllowed({ bypass: false, allowed: ['/attendance'] }, TOOL_PAGES.attendance_today),
    true,
  );
  assert.equal(
    pageAllowed({ bypass: false, allowed: ['/dashboard'] }, TOOL_PAGES.attendance_today),
    true,
  );
});

test('AI page grant and auto-approve policy', () => {
  assert.equal(aiPageAllowed({ bypass: true, allowed: [] }), true);
  assert.equal(aiPageAllowed({ bypass: false, allowed: ['/employees'] }), false);
  assert.equal(aiPageAllowed({ bypass: false, allowed: ['/ai-assistant'] }), true);
  assert.equal(canAutoApproveAi('platform_admin'), true);
  assert.equal(canAutoApproveAi('tenant_admin'), true);
  assert.equal(canAutoApproveAi('hr'), true);
  assert.equal(canAutoApproveAi('manager'), false);
  assert.equal(canAutoApproveAi('employee'), false);
});

test('api_call validation', () => {
  const ok = parseApiCall(JSON.stringify({ method: 'POST', path: '/hr/absences', body: { employeeId: 'x' }, summary: 'Отпуск' }), LIMITED);
  assert.ok(!('error' in ok) && ok.write && ok.path === '/api/hr/absences');
  const noSummary = parseApiCall(JSON.stringify({ method: 'POST', path: '/api/hr/absences', body: {} }), FULL);
  assert.match((noSummary as { error: string }).error, /summary/);
  const template = parseApiCall(JSON.stringify({ method: 'DELETE', path: '/api/hr/absences/{id}', summary: 's' }), FULL);
  assert.match((template as { error: string }).error, /шаблон/);
  const denied = parseApiCall(JSON.stringify({ method: 'GET', path: '/api/payroll/periods' }), LIMITED);
  assert.match((denied as { error: string }).error, /Нет доступа/);
  const excluded = parseApiCall(JSON.stringify({ method: 'GET', path: '/api/auth/sessions' }), FULL);
  assert.match((excluded as { error: string }).error, /недоступен/);
  const multipart = parseApiCall(JSON.stringify({ method: 'POST', path: '/api/employees/1/photo', summary: 's' }), FULL);
  assert.match((multipart as { error: string }).error, /недоступен/);
  assert.match(runApiSearch(JSON.stringify({ query: 'payroll periods' }), LIMITED), /Ничего не найдено/);
  assert.match(runApiSearch(JSON.stringify({ query: 'absences', method: 'POST' }), LIMITED), /employeeId: string:uuid/);
});

const EMP = '3f0c1e2a-0000-4000-8000-0000000000aa';
const ATT = '9b1e0000-0000-4000-8000-0000000000bb';

function parsed(args: Record<string, unknown>, index: number): AiAction {
  const p = parseApiCall(JSON.stringify(args), FULL);
  if ('error' in p) throw new Error(p.error);
  return newAction(p, index);
}

test('a new-employee chain is prepared at once and filled with the created ID when run', () => {
  const create = parsed({ method: 'POST', path: '/api/employees', body: { tabNumber: '17', firstName: 'Ali', lastName: 'Karimov' }, summary: 'Создать' }, 0);
  const face = parsed({ method: 'POST', path: '/api/employees/{{A1.id}}/face', files: { file: ATT }, summary: 'Фото' }, 1);
  const loc = parsed({ method: 'PATCH', path: '/api/employees/{{A1.id}}/locations', body: { attach: [{ locationId: 'L1' }] }, summary: 'Локация' }, 2);
  assert.deepEqual([create.ref, face.ref, loc.ref], ['A1', 'A2', 'A3']);
  assert.deepEqual(face.files, { file: ATT });

  assert.throws(() => prepareRequest(face, [create, face]), /A1.*не выполнен/);
  create.status = 'done';
  create.result = JSON.stringify({ id: EMP, tabNumber: '17' });
  assert.equal(prepareRequest(face, [create, face]).path, `/api/employees/${EMP}/face`);
  assert.deepEqual(prepareRequest(loc, [create, face, loc]).body, { attach: [{ locationId: 'L1' }] });
});

test('refs fill body values and keep their type; a bad ID cannot change the endpoint', () => {
  const a1: AiAction = { ...parsed({ method: 'POST', path: '/api/employees', body: {}, summary: 's' }, 0), status: 'done', result: '{"id":7}' };
  const a2 = parsed({ method: 'POST', path: '/api/hr/absences', body: { employeeId: '{{A1.id}}', note: 'для №{{A1.id}}' }, summary: 's' }, 1);
  assert.deepEqual(prepareRequest(a2, [a1, a2]).body, { employeeId: 7, note: 'для №7' });

  const evil: AiAction = { ...a1, result: JSON.stringify({ id: '../../auth/sessions' }) };
  const face = parsed({ method: 'POST', path: '/api/employees/{{A1.id}}/face', files: { file: ATT }, summary: 's' }, 1);
  assert.throws(() => prepareRequest(face, [evil, face]), /Некорректный путь/);
});

test('upload endpoints need an attachment, others refuse files', () => {
  const missing = parseApiCall(JSON.stringify({ method: 'POST', path: `/api/employees/${EMP}/face`, summary: 's' }), FULL);
  assert.match((missing as { error: string }).error, /files: \{ "file"/);
  const wrongField = parseApiCall(JSON.stringify({ method: 'POST', path: `/api/employees/${EMP}/face`, files: { photo: ATT }, summary: 's' }), FULL);
  assert.match((wrongField as { error: string }).error, /Неизвестное поле/);
  const extra = parseApiCall(JSON.stringify({ method: 'POST', path: '/api/employees', files: { file: ATT }, summary: 's' }), FULL);
  assert.match((extra as { error: string }).error, /не принимает файлы/);
  const getRef = parseApiCall(JSON.stringify({ method: 'GET', path: '/api/employees/{{A1.id}}/face' }), FULL);
  assert.match((getRef as { error: string }).error, /только в изменениях/);
  const found = JSON.parse(runApiSearch(JSON.stringify({ query: 'employees face', method: 'POST' }), FULL)) as { methods: string[] };
  assert.ok(found.methods.some((m) => m.includes('files: { "file": "<attachmentId>" }')));
});

test('each finished action points at the record page to watch', () => {
  assert.equal(viewFor({ method: 'POST', path: '/api/employees', result: JSON.stringify({ id: EMP }), page: '/employees' }), `/employees/${EMP}`);
  assert.equal(viewFor({ method: 'POST', path: `/api/employees/${EMP}/face`, result: '{}', page: '/employees' }), `/employees/${EMP}`);
  assert.equal(viewFor({ method: 'DELETE', path: `/api/employees/${EMP}`, result: '{}', page: '/employees' }), '/employees');
  assert.equal(viewFor({ method: 'POST', path: '/api/hr/absences', result: '{"id":"x"}', page: '/catalog/absences' }), '/catalog/absences');
});

test('large API results keep a valid JSON prefix of the list', () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({ id: i, name: `Сотрудник ${i}` }));
  const out = compactResult(JSON.stringify({ total: 500, items: rows }), 2000);
  const [json, note] = out.split('\n');
  const parsed = JSON.parse(json) as { total: number; items: unknown[] };
  assert.equal(parsed.total, 500);
  assert.ok(parsed.items.length < 500 && json.length <= 2000);
  assert.match(note, /из 500/);
});

test('large API results drop empty fields and timestamps before cutting rows', () => {
  const rows = Array.from({ length: 40 }, (_, i) => ({
    id: i,
    name: `Сотрудник ${i}`,
    photoUrl: null,
    note: '',
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }));
  const out = compactResult(JSON.stringify(rows), 1500);
  const parsed = JSON.parse(out) as Record<string, unknown>[];
  assert.equal(parsed.length, 40);
  assert.deepEqual(parsed[3], { id: 3, name: 'Сотрудник 3' });
});

test('the compact prompt drops the menu and long sections but keeps the confirmation rules', () => {
  const input = { role: 'hr', userName: 'U', today: '2026-10-25', filters: {}, lang: 'uz' as const, navMap: 'MENU-LIST'.repeat(100) };
  const full = buildSystemPrompt(input);
  const compact = buildSystemPrompt({ ...input, compact: true });
  assert.ok(full.includes('MENU-LIST') && !compact.includes('MENU-LIST'));
  assert.ok(!compact.includes('НОВЫЙ СОТРУДНИК') && full.includes('НОВЫЙ СОТРУДНИК'));
  for (const p of [full, compact]) assert.match(p, /«ha» deb yozing/);
  assert.ok(compact.length < full.length / 2);
});

test('a request written as text instead of a tool call is detected', () => {
  assert.ok(looksLikeFakeCall('```json\n{ "method": "GET", "path": "/api/employees" }\n```'));
  assert.ok(looksLikeFakeCall('So‘rov awaiting_confirmation holatida bo‘ladi'));
  assert.ok(!looksLikeFakeCall('Xodim topildi: Melibaev B. M., tabel raqami 1042.'));
});

test('"there is no method for that" is recognised in Uzbek and Russian', () => {
  assert.ok(claimsNoMethod('holatini qo‘lda belgilash uchun maxsus API‑metod mavjud emas'));
  assert.ok(claimsNoMethod('Для этого в платформе нет метода API.'));
  assert.ok(!claimsNoMethod('Davomat 22 kun uchun tayyorlandi, tasdiqlang.'));
});

test('"ha" / "yo‘q" typed in the chat confirm or cancel; other text does not', () => {
  for (const t of ['ha', 'Ha!', 'xa', 'To‘g‘ri', "to'g'ri", 'Tasdiqlash', 'да', 'Да.', 'ok']) assert.equal(confirmationReply(t), true, t);
  for (const t of ['yo‘q', "yo'q", 'Yoʻq', 'bekor qilish', 'нет', 'Отмена']) assert.equal(confirmationReply(t), false, t);
  for (const t of ['ha, lekin faqat 1-sanadan', 'нет, другой сотрудник', 'shu oy uchun qil']) assert.equal(confirmationReply(t), null, t);
});

test('attachments: xlsx, docx and csv become text; unknown formats are rejected', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Список');
  ws.addRow(['ФИО', 'Дата']);
  ws.addRow(['Иванов', new Date('2026-10-01')]);
  const xlsx = Buffer.from(await wb.xlsx.writeBuffer());
  const x = await extractAttachment({ originalname: 'a.xlsx', mimetype: '', buffer: xlsx });
  assert.match(x.text ?? '', /Лист «Список»[\s\S]*Иванов\t2026-10-01/);

  const zip = new JSZip();
  zip.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Приказ &amp; №1</w:t></w:r></w:p><w:p><w:r><w:t>Текст</w:t></w:r></w:p></w:body></w:document>');
  const docx = await zip.generateAsync({ type: 'nodebuffer' });
  const d = await extractAttachment({ originalname: 'a.docx', mimetype: '', buffer: docx });
  assert.equal(d.text, 'Приказ & №1\nТекст');

  const c = await extractAttachment({ originalname: 'a.csv', mimetype: 'text/csv', buffer: Buffer.from('\uFEFFa;b\n1;2') });
  assert.equal(c.text, 'a;b\n1;2');

  await assert.rejects(extractAttachment({ originalname: 'a.exe', mimetype: '', buffer: Buffer.from('MZ') }), UnsupportedFileError);
});

test('softFailure: a 2xx answer whose work failed is not a success', () => {
  const sync = JSON.stringify({
    profile: { syncStatus: 'failed', lastError: 'Access Controller: GW sync-face 404' },
    results: [{ ok: false }],
  });
  assert.equal(softFailure(sync), 'Access Controller: GW sync-face 404');
  assert.equal(softFailure(JSON.stringify({ ok: false, message: 'Нет связи' })), 'Нет связи');
  assert.equal(softFailure(JSON.stringify({ success: false })), 'операция не выполнена');
  assert.equal(softFailure(JSON.stringify({ profile: { syncStatus: 'synced' } })), null);
  assert.equal(softFailure(JSON.stringify({ id: 'x', ok: true })), null);
  assert.equal(softFailure('not json'), null);
  assert.equal(softFailure(JSON.stringify([{ ok: false }])), null);
});
