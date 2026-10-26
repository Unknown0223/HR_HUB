import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickReplacementModel, type ResolvedProvider } from './ai-providers';
import {
  callChat,
  classifyHttpError,
  dropNulls,
  errorKindFromText,
  fitMaxTokens,
  LlmError,
  messagesFor,
  retryAfterFromText,
  shrinkMessages,
  type ChatMessage,
  toolsFor,
  type FetchLike,
  type ToolSpec,
} from './llm-client';
import { AllProvidersFailedError, friendlyReason, LlmRouter } from './llm-router';
import { suggestedModel } from './ai-settings.service';

const prov = (id: string): ResolvedProvider => ({
  id,
  kind: 'custom',
  label: id.toUpperCase(),
  baseUrl: `https://${id}.test/v1`,
  model: `${id}-model`,
  apiKey: `key-${id}`,
  source: 'tenant',
});

const JSON_TYPE = { 'content-type': 'application/json' };
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: JSON_TYPE });
const fail = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
const answer = (content: string) => ok({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });

/** Routes each call by host to a queue of canned responses and records the calls. */
function fakeFetch(plan: Record<string, Array<() => Response | Promise<Response>>>) {
  const calls: { host: string; body: Record<string, unknown>; auth: string | null }[] = [];
  const f: FetchLike = async (url, init) => {
    const host = new URL(url).hostname.split('.')[0];
    calls.push({
      host,
      body: JSON.parse(String(init.body)),
      auth: new Headers(init.headers).get('authorization'),
    });
    const next = plan[host]?.shift();
    if (!next) throw new Error(`unexpected call to ${host}`);
    return next();
  };
  return { f, calls };
}

const req = { messages: [{ role: 'user' as const, content: 'hi' }] };

test('first healthy provider answers; the key goes in the Bearer header', async () => {
  const { f, calls } = fakeFetch({ a: [() => answer('hello')] });
  const r = await new LlmRouter({ fetch: f }).chat([prov('a'), prov('b')], req);
  assert.equal(r.result.content, 'hello');
  assert.equal(r.provider.id, 'a');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].auth, 'Bearer key-a');
  assert.equal(calls[0].body.model, 'a-model');
});

test('quota error on the first provider → the second continues', async () => {
  const { f, calls } = fakeFetch({
    a: [() => fail(429, { error: { message: 'You exceeded your current quota, requests per day' } })],
    b: [() => answer('from b')],
  });
  const seen: string[] = [];
  const router = new LlmRouter({ fetch: f });
  const r = await router.chat([prov('a'), prov('b')], req, (a) => seen.push(`${a.providerId}:${a.ok ? 'ok' : a.kind}`));
  assert.equal(r.result.content, 'from b');
  assert.deepEqual(seen, ['a:quota', 'b:ok']);
  assert.equal(calls.length, 2);
  assert.equal(router.cooldownOf('a')?.kind, 'quota');
});

test('provider on cooldown is skipped on the next request', async () => {
  let now = 1_000_000;
  const { f, calls } = fakeFetch({
    a: [() => fail(401, { error: { message: 'invalid api key' } })],
    b: [() => answer('1'), () => answer('2')],
  });
  const router = new LlmRouter({ fetch: f, now: () => now });
  await router.chat([prov('a'), prov('b')], req);
  now += 60_000;
  const r = await router.chat([prov('a'), prov('b')], req);
  assert.equal(r.result.content, '2');
  assert.deepEqual(calls.map((c) => c.host), ['a', 'b', 'b']);
});

test('cooldown expires and the provider is tried again', async () => {
  let now = 0;
  const { f, calls } = fakeFetch({
    a: [() => fail(503, 'down'), () => answer('back')],
    b: [() => answer('b1')],
  });
  const router = new LlmRouter({ fetch: f, now: () => now });
  await router.chat([prov('a'), prov('b')], req);
  now += 31_000;
  const r = await router.chat([prov('a'), prov('b')], req);
  assert.equal(r.result.content, 'back');
  assert.deepEqual(calls.map((c) => c.host), ['a', 'b', 'a']);
});

test('all providers failing → AllProvidersFailedError with every attempt', async () => {
  const { f } = fakeFetch({ a: [() => fail(500, 'boom')], b: [() => fail(400, { error: { message: 'bad tools' } })] });
  await assert.rejects(
    new LlmRouter({ fetch: f }).chat([prov('a'), prov('b')], req),
    (e: unknown) => e instanceof AllProvidersFailedError && e.attempts.length === 2 && e.attempts[1].kind === 'bad_request',
  );
});

test('no providers → AllProvidersFailedError', async () => {
  await assert.rejects(new LlmRouter().chat([], req), AllProvidersFailedError);
});

test('short Retry-After on the only provider is waited out', async () => {
  const waits: number[] = [];
  const { f } = fakeFetch({ a: [() => fail(429, 'slow down', { 'retry-after': '2' }), () => answer('after wait')] });
  const r = await new LlmRouter({ fetch: f, sleep: async (ms) => void waits.push(ms) }).chat([prov('a')], req);
  assert.equal(r.result.content, 'after wait');
  assert.deepEqual(waits, [2500]);
});

test('longer per-minute limits are waited out only when the caller allows it', async () => {
  const limited = () => fail(429, 'Rate limit reached on tokens per minute. Please try again in 33.5s.');
  const { f } = fakeFetch({ a: [limited, () => answer('after wait')] });
  await assert.rejects(new LlmRouter({ fetch: f, sleep: async () => undefined }).chat([prov('a')], req), AllProvidersFailedError);

  const waits: number[] = [];
  const notified: number[] = [];
  const { f: f2 } = fakeFetch({ a: [limited, () => answer('after wait')] });
  const r = await new LlmRouter({ fetch: f2, sleep: async (ms) => void waits.push(ms) }).chat([prov('a')], req, undefined, {
    maxMs: 65_000,
    onWait: (_label, ms) => notified.push(ms),
  });
  assert.equal(r.result.content, 'after wait');
  assert.deepEqual(notified, [33_500]);
  assert.deepEqual(waits, [34_000]);
});

test('a per-minute limit on the first key switches to the next one at once, without waiting', async () => {
  const waits: number[] = [];
  const { f, calls } = fakeFetch({
    a: [() => fail(429, 'Rate limit reached on tokens per minute. Please try again in 30s.')],
    b: [() => answer('from b'), () => answer('b again')],
  });
  const router = new LlmRouter({ fetch: f, sleep: async (ms) => void waits.push(ms) });
  const first = await router.chat([prov('a'), prov('b')], req, undefined, { maxMs: 65_000 });
  assert.equal(first.result.content, 'from b');
  assert.deepEqual(waits, []);
  const second = await router.chat([prov('a'), prov('b')], req, undefined, { maxMs: 65_000 });
  assert.equal(second.result.content, 'b again');
  assert.deepEqual(calls.map((c) => c.host), ['a', 'b', 'b']);
});

test('Gemini per-minute quota is a short pause, its daily quota a long one', () => {
  const gemini = (quotaId: string, retry: string) =>
    classifyHttpError(
      new Response('', { status: 429 }),
      JSON.stringify([
        {
          error: {
            code: 429,
            message: 'You exceeded your current quota, please check your plan and billing details.',
            status: 'RESOURCE_EXHAUSTED',
            details: [
              { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId }] },
              { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: retry },
            ],
          },
        },
      ]),
    );
  const perMinute = gemini('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '41s');
  assert.equal(perMinute.kind, 'rate_limit');
  assert.equal(perMinute.retryAfterMs, 41_000);
  const daily = gemini('GenerateRequestsPerDayPerProjectPerModel-FreeTier', '20s');
  assert.equal(daily.kind, 'quota');

  // Only the short message is stored; it must still tell the two apart after a restart.
  assert.equal(errorKindFromText(perMinute.message), 'rate_limit');
  assert.equal(retryAfterFromText(perMinute.message), 41_000);
  assert.equal(errorKindFromText(daily.message), 'quota');
});

test('a pause recorded before a restart is re-applied, an expired one is not', () => {
  let now = 1_000_000;
  const router = new LlmRouter({ now: () => now });
  router.restore('a', { kind: 'quota', reason: 'daily', at: now - 10 * 60_000, retryAfterMs: null });
  router.restore('b', { kind: 'rate_limit', reason: 'tpm', at: now - 2 * 60_000, retryAfterMs: 30_000 });
  router.restore('c', { kind: 'rate_limit', reason: 'tpm', at: now - 5_000, retryAfterMs: 30_000 });
  assert.equal(router.cooldownOf('a')?.kind, 'quota');
  assert.equal(router.cooldownOf('b'), null);
  assert.equal(router.cooldownOf('c')?.kind, 'rate_limit');
  now += 30_000;
  assert.equal(router.cooldownOf('c'), null);
});

test('a daily quota with a known reset time is skipped until then, not re-asked every hour', () => {
  let now = 1_000_000;
  const router = new LlmRouter({ now: () => now });
  router.restore('g', { kind: 'quota', reason: 'daily', at: now, retryAfterMs: 13 * 3_600_000 });
  now += 2 * 3_600_000;
  assert.equal(router.cooldownOf('g')?.kind, 'quota');
  now += 11 * 3_600_000;
  assert.equal(router.cooldownOf('g'), null);
  assert.equal(friendlyReason('quota', 47_065_000), 'исчерпан бесплатный лимит на сегодня — восстановится через 13 ч 5 мин');
});

test('a provider blocked by the network (placeholder page) is skipped for 30 minutes, a plain outage for 30 s', () => {
  let now = 1_000_000;
  const router = new LlmRouter({ now: () => now });
  const stub = 'Сервис ответил заглушкой: пришёл text/plain «OK» вместо JSON. API недоступно из этой сети или региона';
  router.restore('gh', { kind: 'unavailable', reason: stub, at: now, retryAfterMs: null });
  router.restore('x', { kind: 'unavailable', reason: 'Bad gateway', at: now, retryAfterMs: null });
  now += 60_000;
  assert.equal(router.cooldownOf('gh')?.kind, 'unavailable');
  assert.equal(router.cooldownOf('x'), null);
  now += 30 * 60_000;
  assert.equal(router.cooldownOf('gh'), null);
});

test('a garbled response is retried once on the same provider', async () => {
  const { f, calls } = fakeFetch({ a: [() => new Response('{"choices":[', { status: 200, headers: JSON_TYPE }), () => answer('second try')] });
  const r = await new LlmRouter({ fetch: f, sleep: async () => undefined }).chat([prov('a')], req);
  assert.equal(r.result.content, 'second try');
  assert.equal(calls.length, 2);
});

test('a plain-text stub from a network filter skips the key at once', async () => {
  const { f, calls } = fakeFetch({ a: [() => new Response('OK', { status: 200 })], b: [() => answer('from b')] });
  const router = new LlmRouter({ fetch: f, sleep: async () => undefined });
  const r = await router.chat([prov('a'), prov('b')], req);
  assert.equal(r.result.content, 'from b');
  assert.deepEqual(calls.map((c) => c.host), ['a', 'b']);
  assert.equal(r.attempts[0].kind, 'unavailable');
  assert.match(r.attempts[0].error ?? '', /text\/plain «OK»/);
  assert.equal(errorKindFromText(r.attempts[0].error ?? ''), 'unavailable');
  assert.match(friendlyReason('unavailable', null, r.attempts[0].error), /недоступно из этой сети/);
});

test('a user stop cuts the rate-limit wait short and does not penalise the provider', async () => {
  const ctrl = new AbortController();
  const { f } = fakeFetch({ a: [() => fail(429, 'Please try again in 30s. tokens per minute')] });
  const router = new LlmRouter({ fetch: f, sleep: () => new Promise(() => undefined) });
  const run = router.chat([prov('a')], req, undefined, { maxMs: 65_000, signal: ctrl.signal, onWait: () => ctrl.abort() });
  await assert.rejects(run, AllProvidersFailedError);

  const stopped = new AbortController();
  stopped.abort();
  const { f: f2, calls } = fakeFetch({ b: [() => answer('never')] });
  const r2 = new LlmRouter({ fetch: f2 });
  await assert.rejects(r2.chat([prov('b')], req, undefined, { maxMs: 0, signal: stopped.signal }), AllProvidersFailedError);
  assert.equal(r2.cooldownOf('b'), null);
  assert.equal(calls.length, 0);
});

test('errorKindFromText recognises stored provider messages', () => {
  assert.equal(errorKindFromText('You exceeded your current quota, please check your plan and billing details.'), 'quota');
  assert.equal(errorKindFromText('Rate limit reached for model x on tokens per minute (TPM)'), 'rate_limit');
  assert.equal(errorKindFromText('Invalid API Key'), 'auth');
  assert.equal(errorKindFromText('The model `llama-3.3-70b-versatile` does not exist or you do not have access to it.'), 'model');
  assert.equal(errorKindFromText('fetch failed'), 'unavailable');
  assert.equal(errorKindFromText('something odd'), 'bad_request');
});

test('friendlyReason hides provider jargon', () => {
  assert.equal(friendlyReason('rate_limit', 25_200), 'превышен лимит запросов в минуту — освободится через 26 с');
  assert.equal(friendlyReason('quota'), 'исчерпан бесплатный лимит на сегодня');
  assert.equal(friendlyReason(undefined), 'провайдер отклонил запрос');
});

test('when everything is cooling down the soonest-to-recover provider is still tried', async () => {
  let now = 0;
  const { f, calls } = fakeFetch({
    a: [() => fail(401, 'bad key')],
    b: [() => fail(503, 'down'), () => answer('b again')],
  });
  const router = new LlmRouter({ fetch: f, now: () => now });
  await assert.rejects(router.chat([prov('a'), prov('b')], req));
  now += 1_000;
  const r = await router.chat([prov('a'), prov('b')], req);
  assert.equal(r.result.content, 'b again');
  assert.deepEqual(calls.map((c) => c.host), ['a', 'b', 'b']);
});

test('tool calls are parsed and get 9-char alphanumeric ids', async () => {
  const { f } = fakeFetch({
    a: [
      () =>
        ok({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  { id: 'call_very_long_provider_id', type: 'function', function: { name: 'headcount_snapshot', arguments: '{}' } },
                  { id: 'x', type: 'function', function: { name: 'year_summary', arguments: { year: 2026 } } },
                ],
              },
            },
          ],
        }),
    ],
  });
  const r = await callChat(prov('a'), req, { fetch: f });
  assert.equal(r.toolCalls.length, 2);
  for (const c of r.toolCalls) assert.match(c.id, /^[A-Za-z0-9]{9}$/);
  assert.equal(r.toolCalls[1].function.arguments, '{"year":2026}');
});

test('empty model output is a bad_response', async () => {
  const { f } = fakeFetch({ a: [() => ok({ choices: [{ message: { content: '' } }] })] });
  await assert.rejects(callChat(prov('a'), req, { fetch: f }), (e: unknown) => e instanceof LlmError && e.kind === 'bad_response');
});

const TPM_ERROR = (limit: number, requested: number, unit = 'tokens per minute (TPM)') => ({
  error: { message: `Request too large for model \`openai/gpt-oss-120b\` on ${unit}: Limit ${limit}, Requested ${requested}, please reduce your message size and try again.` },
});

test('a request over the per-minute budget is retried once with a smaller max_tokens', async () => {
  const { f, calls } = fakeFetch({ a: [() => fail(413, TPM_ERROR(8000, 8250)), () => answer('fits now')] });
  const r = await callChat(prov('a'), req, { fetch: f });
  assert.equal(r.content, 'fits now');
  assert.equal(calls[0].body.max_tokens, 4096);
  assert.equal(calls[1].body.max_tokens, 4096 - 250 - 200);
});

test('Groq gets the compact system prompt and a smaller answer budget; others get the full prompt', async () => {
  const groq: ResolvedProvider = { ...prov('groq'), kind: 'groq' };
  const { f, calls } = fakeFetch({ groq: [() => answer('g')], a: [() => answer('a')] });
  const r = { messages: [{ role: 'system' as const, content: 'FULL' }, { role: 'user' as const, content: 'hi' }], compactSystem: 'SHORT' };
  await callChat(groq, r, { fetch: f });
  await callChat(prov('a'), r, { fetch: f });
  const sys = (i: number) => (calls[i].body.messages as ChatMessage[])[0].content;
  assert.deepEqual([sys(0), calls[0].body.max_tokens, calls[0].body.compactSystem], ['SHORT', 2560, undefined]);
  assert.deepEqual([sys(1), calls[1].body.max_tokens], ['FULL', 4096]);
});

test('max_tokens is not shrunk for input-only limits or below a useful answer size', () => {
  assert.equal(fitMaxTokens(TPM_ERROR(7000, 17245, 'input tokens per minute (ITPM)').error.message, 4096), null);
  assert.equal(fitMaxTokens(TPM_ERROR(8000, 15419).error.message, 4096), null);
  assert.equal(fitMaxTokens('context length exceeded', 4096), null);
});

test('shrinkMessages cuts tool results and earlier turns, keeps the system prompt and the question', () => {
  const long = 'x'.repeat(5000);
  const messages: ChatMessage[] = [
    { role: 'system', content: long },
    { role: 'user', content: long },
    { role: 'assistant', content: long },
    { role: 'user', content: long },
    { role: 'tool', content: long, tool_call_id: 't', name: 'api_call' },
  ];
  assert.ok(shrinkMessages(messages));
  assert.deepEqual(
    messages.map((m) => (m.content as string).length),
    [5000, 1200 + '…(сокращено)'.length, 1200 + '…(сокращено)'.length, 5000, 2500 + '…(сокращено)'.length],
  );
  assert.ok(!shrinkMessages(messages));
});

test('network failure is classified as unavailable', async () => {
  const f: FetchLike = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(callChat(prov('a'), req, { fetch: f }), (e: unknown) => e instanceof LlmError && e.kind === 'unavailable');
});

test('classifyHttpError maps statuses and messages', () => {
  const c = (status: number, body: string, headers: Record<string, string> = {}) =>
    classifyHttpError(new Response(body, { status, headers }), body);
  assert.equal(c(401, '{}').kind, 'auth');
  assert.equal(c(402, 'payment').kind, 'quota');
  assert.equal(c(429, 'Rate limit reached for requests per minute').kind, 'rate_limit');
  assert.equal(c(429, 'Rate limit reached for requests per day (RPD)').kind, 'quota');
  assert.equal(c(404, 'not found').kind, 'model');
  assert.equal(c(400, '{"error":{"message":"The model `x` has been decommissioned"}}').kind, 'model');
  assert.equal(c(400, 'context length exceeded').kind, 'too_large');
  assert.equal(c(502, 'bad gateway').kind, 'unavailable');
  assert.equal(c(400, 'tool_use_failed').kind, 'bad_request');
  assert.equal(c(429, 'x', { 'retry-after': '7' }).retryAfterMs, 7000);
  assert.equal(c(429, '{"error":{"message":"Please retry in 3.5s"}}').retryAfterMs, 3500);
  assert.equal(c(429, 'Rate limit reached on tokens per minute (TPM). Please try again in 25.5225s.').retryAfterMs, 25522.5);
  assert.equal(c(429, 'Please try again in 1m20.5s.').retryAfterMs, 80500);
  assert.equal(c(429, 'Please try again in 450ms.').retryAfterMs, 450);
  assert.equal(c(401, '{"error":{"message":"Invalid API Key"}}').message, 'Invalid API Key');
});

test('suggestedModel: reads the replacement from a "model retired" error', () => {
  assert.equal(
    suggestedModel(
      'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash for the latest features.',
    ),
    'gemini-3.5-flash',
  );
  assert.equal(suggestedModel('The model `llama-3.1-70b` has been decommissioned. Please use model llama-3.3-70b-versatile instead.'), 'llama-3.3-70b-versatile');
  assert.equal(suggestedModel('Use models/gemini-3.5-flash-lite.'), 'gemini-3.5-flash-lite');
  assert.equal(suggestedModel('Invalid API key'), null);
  assert.equal(suggestedModel('Please use a different region'), null);
});

test('messagesFor: Gemini gets thought signatures back, others never see them', () => {
  const base = { id: 'p', label: 'P', baseUrl: 'https://x/v1', model: 'm', apiKey: 'k', source: 'tenant' as const };
  const signed = {
    role: 'assistant' as const,
    content: '',
    tool_calls: [
      { id: 'a1', type: 'function' as const, function: { name: 'f', arguments: '{}' }, extra_content: { google: { thought_signature: 'SIG' } } },
      { id: 'a2', type: 'function' as const, function: { name: 'g', arguments: '{}' } },
    ],
  };
  const foreign = { role: 'assistant' as const, content: '', tool_calls: [{ id: 'b1', type: 'function' as const, function: { name: 'f', arguments: '{}' } }] };
  const gem = messagesFor({ ...base, kind: 'gemini' }, [signed, foreign]) as typeof signed[];
  assert.equal((gem[0].tool_calls[0].extra_content?.google as { thought_signature: string }).thought_signature, 'SIG');
  assert.equal(gem[0].tool_calls[1].extra_content, undefined);
  assert.equal((gem[1].tool_calls[0].extra_content?.google as { thought_signature: string }).thought_signature, 'skip_thought_signature_validator');
  const other = messagesFor({ ...base, kind: 'groq' }, [signed]) as typeof signed[];
  assert.ok(other[0].tool_calls.every((c) => !('extra_content' in c)));
});

test('pickReplacementModel: best tool-capable chat model from the provider list', () => {
  const groq = ['allam-2-7b', 'meta-llama/llama-prompt-guard-2-22m', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'whisper-large-v3'];
  assert.equal(pickReplacementModel('groq', groq, 'llama-3.3-70b-versatile'), 'openai/gpt-oss-120b');
  const gemini = ['gemini-2.5-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-live', 'gemini-3.5-flash-image', 'gemini-3.5-pro'];
  assert.equal(pickReplacementModel('gemini', gemini, 'gemini-2.5-flash'), 'gemini-3.5-flash');
  assert.equal(pickReplacementModel('groq', ['whisper-large-v3'], 'x'), null);
});

test('messagesFor: images reach vision models only; others get a text note', () => {
  const base = { id: 'p', label: 'P', baseUrl: 'https://x/v1', apiKey: 'k', source: 'tenant' as const };
  const msg = {
    role: 'user' as const,
    content: [
      { type: 'text' as const, text: 'Что на фото?' },
      { type: 'image_url' as const, image_url: { url: 'data:image/jpeg;base64,AAAA' } },
    ],
  };
  const gem = messagesFor({ ...base, kind: 'gemini', model: 'gemini-3.5-flash' }, [msg]);
  assert.ok(Array.isArray(gem[0].content));
  const groq = messagesFor({ ...base, kind: 'groq', model: 'llama-3.3-70b-versatile' }, [msg]);
  assert.equal(typeof groq[0].content, 'string');
  assert.match(groq[0].content as string, /Что на фото\?[\s\S]*изображений: 1/);
});

test('groq gets nullable optional tool parameters; other providers keep the schema as is', () => {
  const spec: ToolSpec = {
    type: 'function',
    function: {
      name: 'attendance_today',
      description: 'd',
      parameters: {
        type: 'object',
        properties: { date: { type: 'string' }, divisions: { type: 'array', items: { type: 'string' } }, mode: { type: 'string', enum: ['a', 'b'] }, id: { type: 'string' } },
        required: ['id'],
      },
    },
  };
  const [g] = toolsFor({ kind: 'groq' }, [spec]);
  const props = (g.function.parameters as { properties: Record<string, Record<string, unknown>> }).properties;
  assert.deepEqual(props.date.type, ['string', 'null']);
  assert.deepEqual(props.divisions.type, ['array', 'null']);
  assert.deepEqual(props.mode.enum, ['a', 'b', null]);
  assert.equal(props.id.type, 'string');
  assert.equal(toolsFor({ kind: 'gemini' }, [spec])[0], spec);
  assert.deepEqual(dropNulls({ date: null, divisions: null, q: 'x' }), { q: 'x' });
});

test('a question with photos goes to a vision model first, then the usual order', async () => {
  const text: ResolvedProvider = { ...prov('t'), kind: 'groq', model: 'openai/gpt-oss-120b' };
  const eyes: ResolvedProvider = { ...prov('v'), kind: 'gemini', model: 'gemini-3.5-flash' };
  const photo = {
    messages: [
      {
        role: 'user' as const,
        content: [
          { type: 'text' as const, text: 'добавь сотрудника' },
          { type: 'image_url' as const, image_url: { url: 'data:image/jpeg;base64,AAAA' } },
        ],
      },
    ],
  };
  const { f, calls } = fakeFetch({ v: [() => answer('ok'), () => answer('ok')], t: [() => answer('ok')] });
  const router = new LlmRouter({ fetch: f });
  assert.equal((await router.chat([text, eyes], photo)).provider.id, 'v');
  assert.equal((await router.chat([text, eyes], req)).provider.id, 't');
  assert.deepEqual(calls.map((c) => c.host), ['v', 't']);
});
