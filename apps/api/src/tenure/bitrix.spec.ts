import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BitrixApi, aggregateTasks, matchUsers, normalizeWebhook, parseTask, parseUser, webhookPortal } from './bitrix';

const d = (s: string) => new Date(s);

describe('bitrix24 webhook', () => {
  it('accepts portal webhooks and rejects local or malformed ones', () => {
    assert.equal(normalizeWebhook(' https://akfa.bitrix24.ru/rest/12/abc123def/ '), 'https://akfa.bitrix24.ru/rest/12/abc123def/');
    assert.equal(normalizeWebhook('https://crm.akfa.uz/rest/1/abcdefgh'), 'https://crm.akfa.uz/rest/1/abcdefgh/');
    for (const bad of [
      'http://akfa.bitrix24.ru/rest/1/abcdefgh/',
      'https://127.0.0.1/rest/1/abcdefgh/',
      'https://localhost/rest/1/abcdefgh/',
      'https://bitrix.local/rest/1/abcdefgh/',
      'https://akfa.bitrix24.ru/crm/deal/',
      'not a url',
    ]) {
      assert.throws(() => normalizeWebhook(bad), Error, bad);
    }
    assert.equal(webhookPortal('https://akfa.bitrix24.ru/rest/12/abc123def/'), 'akfa.bitrix24.ru');
  });

  it('parses users and tasks in both key styles', () => {
    const u = parseUser({ ID: '7', NAME: 'Ali', LAST_NAME: 'Valiyev', EMAIL: 'Ali@Akfa.UZ', PERSONAL_MOBILE: '+998 90 123 45 67' });
    assert.deepEqual(u, { id: '7', name: 'Valiyev Ali', email: 'ali@akfa.uz', phones: ['+998 90 123 45 67'] });
    assert.equal(parseTask({ responsibleId: '7', status: '5' }).responsibleId, '7');
    assert.equal(parseTask({ RESPONSIBLE_ID: '8', STATUS: '2', DEADLINE: '2026-10-01T18:00:00+05:00' }).deadline?.toISOString(), '2026-10-01T13:00:00.000Z');
  });

  it('counts tasks in the window: done, on time and overdue', () => {
    const from = d('2026-05-01T00:00:00Z');
    const now = d('2026-10-24T00:00:00Z');
    const stats = aggregateTasks(
      [
        { responsibleId: '7', status: '5', deadline: d('2026-06-10'), closedDate: d('2026-06-09'), createdDate: d('2026-06-01') },
        { responsibleId: '7', status: '5', deadline: d('2026-06-10'), closedDate: d('2026-06-12'), createdDate: d('2026-06-01') },
        { responsibleId: '7', status: '4', deadline: null, closedDate: d('2026-07-01'), createdDate: d('2026-04-01') },
        { responsibleId: '7', status: '3', deadline: d('2026-09-01'), closedDate: null, createdDate: d('2026-08-01') },
        { responsibleId: '7', status: '2', deadline: d('2026-12-01'), closedDate: null, createdDate: d('2026-10-01') },
        { responsibleId: '7', status: '7', deadline: null, closedDate: null, createdDate: d('2026-10-01') },
        { responsibleId: '7', status: '5', deadline: null, closedDate: d('2026-03-01'), createdDate: d('2026-02-01') },
        { responsibleId: '9', status: '5', deadline: null, closedDate: d('2026-10-01'), createdDate: d('2026-09-01') },
      ],
      from,
      now,
    );
    assert.deepEqual(stats.get('7'), { total: 5, done: 3, doneOnTime: 2, overdue: 2 });
    assert.deepEqual(stats.get('9'), { total: 1, done: 1, doneOnTime: 1, overdue: 0 });
  });

  it('matches by email, phone, then unique name', () => {
    const users = [
      { id: '1', name: 'Valiyev Ali', email: 'ali@akfa.uz', phones: [] },
      { id: '2', name: 'Karimova Dilnoza', email: null, phones: ['+998 (90) 111-22-33'] },
      { id: '3', name: 'Rustamov Oybek', email: null, phones: [] },
      { id: '4', name: 'Nishonov Jasur', email: null, phones: [] },
      { id: '5', name: 'Nishonov Jasur', email: null, phones: [] },
    ];
    const m = matchUsers(
      [
        { id: 'e1', emails: ['ALI@akfa.uz'], phone: null, lastName: 'Boshqa', firstName: 'Ism' },
        { id: 'e2', emails: [], phone: '901112233', lastName: 'Karimova', firstName: 'Dilnoza' },
        { id: 'e3', emails: [], phone: null, lastName: 'Rustamov', firstName: 'Oybek' },
        { id: 'e4', emails: [], phone: null, lastName: 'Nishonov', firstName: 'Jasur' },
      ],
      users,
    );
    assert.deepEqual(m.get('e1'), { bitrixUserId: '1', bitrixName: 'Valiyev Ali', matchedBy: 'email' });
    assert.equal(m.get('e2')?.matchedBy, 'phone');
    assert.equal(m.get('e3')?.matchedBy, 'name');
    assert.equal(m.has('e4'), false, 'two Bitrix users share the name');
  });

  it('pages through user.get and surfaces auth errors', async () => {
    const calls: string[] = [];
    const fake = (async (url: string, init: { body: string }) => {
      calls.push(`${url} ${init.body}`);
      const start = JSON.parse(init.body).start;
      const body = start === 0 ? { result: [{ ID: '1', NAME: 'A' }], next: 50 } : { result: [{ ID: '2', NAME: 'B' }] };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const users = await new BitrixApi('https://x.bitrix24.ru/rest/1/abcdefgh/', fake).users();
    assert.deepEqual(users.map((u) => u.id), ['1', '2']);
    assert.match(calls[0], /\/rest\/1\/abcdefgh\/user\.get\.json/);

    const denied = (async () =>
      new Response(JSON.stringify({ error: 'INVALID_CREDENTIALS', error_description: 'Invalid' }), { status: 401 })) as unknown as typeof fetch;
    await assert.rejects(new BitrixApi('https://x.bitrix24.ru/rest/1/abcdefgh/', denied).profile(), /Вебхук отклонён/);
  });
});
