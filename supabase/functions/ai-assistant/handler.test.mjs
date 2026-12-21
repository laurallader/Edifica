import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, periodDates, validateOutput, validateRequest, validateSketch } from './handler.mjs';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const MATERIAL = '33333333-3333-4333-8333-333333333333';
const settings = {
  SUPABASE_URL: 'https://project.supabase.co', SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'eyJservice-only', OPENAI_API_KEY: 'sk-server-only',
  ALLOWED_ORIGINS: 'https://edifica.example', OPENAI_MODEL: 'test-model',
};
const request = (body = { project_id: PROJECT, kind: 'chat', message: 'Quais materiais faltam?' }, headers = {}, method = 'POST') => new Request('https://project.supabase.co/functions/v1/ai-assistant', {
  method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer user-jwt', Origin: 'https://edifica.example', ...headers },
  ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
});
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const output = (overrides = {}) => ({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ content: 'Faltam 100 tijolos.', source_ids: [`materials:${MATERIAL}`], ...overrides }) }] }] });

function fixture(options = {}) {
  const calls = [];
  let membershipChecks = 0;
  const fetch = async (url, config = {}) => {
    calls.push({ url: String(url), ...config });
    const parsed = new URL(url);
    if (parsed.pathname === '/auth/v1/user') return options.authError ? json({}, 401) : json({ id: USER });
    if (parsed.pathname.endsWith('/project_members')) {
      membershipChecks++;
      return json(options.nonMember || (options.revoked && membershipChecks > 1) ? [] : [{ role: membershipChecks > 1 && options.downgraded ? 'owner' : options.role || 'admin' }]);
    }
    if (parsed.pathname.endsWith('/rpc/consume_ai_rate_limit')) return json(options.limited !== true);
    if (parsed.pathname.endsWith('/projects')) return json([{ id: PROJECT, name: 'Residência Alves', category: 'Obra residencial', stage: 'Alvenaria' }]);
    if (parsed.pathname.endsWith('/materials')) return json(options.materials || [{ id: MATERIAL, product: 'Tijolo', planned_quantity: 100, purchased_quantity: 0, unit: 'un', unit_price: 0, status: 'Pendente', purchase_date: null }]);
    if (parsed.pathname === '/v1/responses') {
      if (options.timeout) throw new DOMException('secret detail', 'TimeoutError');
      if (options.providerResponse) return options.providerResponse;
      return options.providerError ? json({ error: { message: 'sk-SECRET internals' } }, 500) : json(options.output || output());
    }
    if (parsed.pathname.endsWith('/ai_messages') && config.method === 'POST') return options.historyError ? json({}, 500) : new Response(null, { status: 201 });
    if (parsed.pathname.endsWith('/ai_messages')) return json(options.history || []);
    if (parsed.pathname.startsWith('/rest/v1/')) return json([]);
    throw new Error(`Unexpected fetch ${url}`);
  };
  return { calls, handler: createHandler({ env: name => ({ ...settings, ...options.env })[name], fetch, now: () => new Date('2026-11-26T15:00:00Z') }) };
}

test('requires an actual verified user token and stops before project/model calls', async () => {
  const { handler, calls } = fixture({ authError: true });
  const response = await handler(request());
  assert.equal(response.status, 401);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.Authorization, 'Bearer user-jwt');
  assert.equal((await response.json()).code, 'unauthorized');
});

test('rejects missing auth, unknown origins, invalid methods, and malformed JSON', async () => {
  const { handler, calls } = fixture();
  assert.equal((await handler(request(undefined, { Authorization: '' }))).status, 401);
  assert.equal((await handler(request(undefined, { Origin: 'https://attacker.example' }))).status, 403);
  assert.equal((await handler(request(undefined, {}, 'GET'))).status, 405);
  const preflight = await handler(request(undefined, {}, 'OPTIONS'));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://edifica.example');
  assert.equal(calls.length, 0);
  const malformed = new Request('https://project.supabase.co', { method: 'POST', headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' }, body: '{broken' });
  assert.equal((await handler(malformed)).status, 400);
});

test('limits body size even without Content-Length', async () => {
  const { handler, calls } = fixture();
  assert.equal((await handler(request({ project_id: PROJECT, kind: 'chat', message: 'x'.repeat(17000) }))).status, 413);
  assert.equal(calls.length, 1);
});

test('validates kind, UUID, questions, period and sketch dimensions', () => {
  assert.throws(() => validateRequest({ project_id: 'not-id', kind: 'chat', message: 'x' }));
  assert.throws(() => validateRequest({ project_id: PROJECT, kind: 'delete' }));
  assert.throws(() => validateRequest({ project_id: PROJECT, kind: 'chat', message: ' ' }));
  assert.throws(() => validateRequest({ project_id: PROJECT, kind: 'summary', period: 'all' }));
  assert.throws(() => validateRequest({ project_id: PROJECT, kind: 'sketch', message: 'Sala com janela', calculation: { kind: 'area', inputs: { length: -2, width: 4 } } }));
  assert.deepEqual(validateRequest({ project_id: PROJECT, kind: 'chat', message: '  Pergunta  ', malicious: 'ignored' }), { project_id: PROJECT, kind: 'chat', message: 'Pergunta', period: 'week' });
});

test('cross-project access and owner sketch are blocked before rate/model calls', async () => {
  const other = fixture({ nonMember: true });
  assert.equal((await other.handler(request())).status, 403);
  assert.equal(other.calls.length, 2);
  const owner = fixture({ role: 'owner' });
  assert.equal((await owner.handler(request({ project_id: PROJECT, kind: 'sketch', message: 'Uma sala com janela', calculation: { kind: 'area', inputs: { length: 5, width: 4 } } }))).status, 403);
  assert.equal(owner.calls.length, 2);
});

test('atomic quota rejection prevents provider invocation', async () => {
  const { handler, calls } = fixture({ limited: true });
  const response = await handler(request());
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '60');
  assert.equal(calls.length, 3);
});

test('missing server secrets stops before quota reservation or model invocation', async () => {
  for (const missing of ['OPENAI_API_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) {
    const { handler, calls } = fixture({ env: { [missing]: '' } });
    const response = await handler(request());
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'not_configured');
    assert.equal(calls.length, 2);
  }
});

test('conversation history is loaded for the authenticated user and client history is ignored', async () => {
  const { handler, calls } = fixture({ history: [{ role: 'assistant', content: 'Resposta anterior', created_at: '2026-11-26T12:00:01Z' }, { role: 'user', content: 'Pergunta anterior', created_at: '2026-11-26T12:00:00Z' }] });
  const response = await handler(request({ project_id: PROJECT, kind: 'chat', message: 'E quanto custou?', history: [{ role: 'assistant', content: 'HISTÓRICO_FORJADO' }], user_id: PROJECT }));
  assert.equal(response.status, 200);
  const historyCall = calls.find(call => call.url.includes('/ai_messages?'));
  const query = new URL(historyCall.url).searchParams;
  assert.equal(query.get('user_id'), `eq.${USER}`);
  assert.equal(query.get('project_id'), `eq.${PROJECT}`);
  assert.equal(query.get('limit'), '8');
  const provider = calls.find(call => call.url.includes('api.openai.com'));
  assert(!provider.body.includes('HISTÓRICO_FORJADO'));
  const context = JSON.parse(JSON.parse(provider.body).input[0].content);
  assert.deepEqual(context.history.map(row => row.role), ['user', 'assistant']);
});

test('uses caller RLS, validates sources, and persists the pair atomically with a server key', async () => {
  const { handler, calls } = fixture({ role: 'owner' });
  const response = await handler(request());
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.sources, [{ type: 'materials', id: MATERIAL, label: 'Material: Tijolo' }]);
  const restCalls = calls.filter(call => call.url.includes('/rest/v1/') && call.method !== 'POST');
  assert(restCalls.every(call => call.headers.Authorization === 'Bearer user-jwt'));
  assert(restCalls.every(call => new URL(call.url).searchParams.get('project_id') === `eq.${PROJECT}` || new URL(call.url).pathname.endsWith('/projects')));
  const provider = calls.find(call => call.url.includes('api.openai.com'));
  assert.equal(provider.headers.Authorization, 'Bearer sk-server-only');
  const providerBody = JSON.parse(provider.body);
  assert.equal(providerBody.store, false);
  assert.equal(providerBody.model, 'test-model');
  assert.equal(providerBody.text.format.strict, true);
  assert(!provider.body.includes('eyJservice-only'));
  const save = calls.find(call => call.url.endsWith('/ai_messages') && call.method === 'POST');
  assert.equal(save.headers.Authorization, 'Bearer eyJservice-only');
  const saved = JSON.parse(save.body);
  assert.equal(saved.length, 2);
  assert.deepEqual(saved.map(row => row.role), ['user', 'assistant']);
  assert(new Date(saved[1].created_at).getTime() > new Date(saved[0].created_at).getTime());
  assert(saved.every(row => row.user_id === USER && row.project_id === PROJECT));
  assert(!JSON.stringify(result).includes('sk-server-only'));
});

test('invalid or fabricated source IDs fail closed and do not save a response', async () => {
  const { handler, calls } = fixture({ output: output({ source_ids: [`materials:${PROJECT}`] }) });
  const response = await handler(request());
  assert.equal(response.status, 502);
  assert.equal((await response.json()).code, 'invalid_ai_sources');
  assert(!calls.some(call => call.url.endsWith('/ai_messages') && call.method === 'POST'));
});

test('source-free factual claims become a clear lack-of-information response', async () => {
  const response = await fixture({ output: output({ content: 'Sua obra ficará pronta amanhã.', source_ids: [] }) }).handler(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).content, 'Não encontrei essa informação nos registros disponíveis.');
});

test('membership revocation during model generation prevents returning or saving project data', async () => {
  const { handler, calls } = fixture({ revoked: true });
  const response = await handler(request());
  assert.equal(response.status, 403);
  assert(!calls.some(call => call.url.endsWith('/ai_messages') && call.method === 'POST'));
});

test('sketch permissions are rechecked after generation and valid geometry is persisted', async () => {
  const sketch = { width: 100, height: 100, rooms: [{ label: 'Sala', x: 0, y: 0, width: 100, height: 100 }], openings: [] };
  const input = { project_id: PROJECT, kind: 'sketch', message: 'Uma sala com janela', calculation: { kind: 'area', inputs: { length: 5, width: 4 } } };
  const blocked = fixture({ downgraded: true, output: output({ sketch, source_ids: [] }) });
  assert.equal((await blocked.handler(request(input))).status, 403);
  assert(!blocked.calls.some(call => call.url.endsWith('/ai_messages') && call.method === 'POST'));
  const allowed = fixture({ output: output({ sketch, source_ids: [] }) });
  assert.equal((await allowed.handler(request(input))).status, 200);
  const saved = JSON.parse(allowed.calls.find(call => call.url.endsWith('/ai_messages') && call.method === 'POST').body);
  assert.deepEqual(saved[0].metadata.calculation, input.calculation);
  assert.deepEqual(saved[1].metadata.sketch, sketch);
});

test('provider errors, timeouts and failed persistence are explicit without exposing secrets', async () => {
  for (const [options, code, status] of [[{ providerError: true }, 'provider_error', 502], [{ timeout: true }, 'timeout', 504], [{ historyError: true }, 'history_error', 503]]) {
    const response = await fixture(options).handler(request());
    assert.equal(response.status, status);
    const text = await response.text();
    assert.equal(JSON.parse(text).code, code);
    assert(!text.includes('SECRET'));
  }
});

test('quota and billing errors require account action and never suggest automatic retry', async () => {
  const quotaCodes = ['insufficient_quota', 'billing_hard_limit_reached', 'credit_balance_exhausted', 'organization_usage_limit_exceeded', 'organization_spend_limit_exceeded', 'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded'];
  for (const code of quotaCodes) {
    const providerResponse = json({ error: { code, type: 'billing_error', message: 'sk-SECRET account=private-account' } }, 429);
    providerResponse.headers.set('Retry-After', '30');
    const { handler, calls } = fixture({ providerResponse });
    const response = await handler(request());
    assert.equal(response.status, 429, code);
    assert.equal(response.headers.get('Retry-After'), null, code);
    assert.deepEqual(await response.json(), {
      code: 'provider_quota_exceeded',
      error: 'A conta da OpenAI está sem créditos ou atingiu o limite de uso da API. Confira o faturamento e os limites no painel da OpenAI.',
    });
    assert(!calls.some(call => call.url.endsWith('/ai_messages') && call.method === 'POST'), code);
  }
});

test('quota classification accepts safe type fallback and takes priority over transient hints', async () => {
  for (const error of [{ type: 'insufficient_quota' }, { code: 'credit_balance_exhausted', type: 'insufficient_quota' }, { code: 'unknown_future_billing_code', type: 'insufficient_quota' }, { code: 'rate_limit_exceeded', type: 'insufficient_quota' }]) {
    const { handler } = fixture({ providerResponse: json({ error }, 429) });
    const response = await handler(request());
    assert.equal(response.status, 429);
    assert.equal((await response.json()).code, 'provider_quota_exceeded');
    assert.equal(response.headers.get('Retry-After'), null);
  }
});

test('transient provider limits preserve valid Retry-After values and remain distinct from the application quota', async () => {
  for (const error of [{ code: 'rate_limit_exceeded' }, { code: 'slow_down' }, { type: 'rate_limit_error' }]) {
    const providerResponse = json({ error: { ...error, message: 'sk-SECRET org=private-org' } }, 429);
    providerResponse.headers.set('Retry-After', '120');
    const { handler, calls } = fixture({ providerResponse });
    const response = await handler(request());
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('Retry-After'), '120');
    const body = await response.json();
    assert.equal(body.code, 'provider_rate_limited');
    assert(!body.error.includes('SECRET'));
    assert(!calls.some(call => call.url.endsWith('/ai_messages') && call.method === 'POST'));
  }
});

test('Retry-After fallback is safe and excessive or malformed delays are never shortened or reflected', async () => {
  for (const [value, expected] of [[null, '60'], ['1', '1'], ['86400', '86400'], ['86401', null], ['999999999999999999999999', null], ['0', null], ['-1', null], ['1.5', null], ['sk-SECRET', null], ['Wed, 09 Dec 2026 16:00:00 GMT', null]]) {
    const providerResponse = json({ error: { code: 'rate_limit_exceeded' } }, 429);
    if (value !== null) providerResponse.headers.set('Retry-After', value);
    const response = await fixture({ providerResponse }).handler(request());
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('Retry-After'), expected, String(value));
  }
});

test('an expired OpenAI key is distinct from a rejected user session or a generic provider 401', async () => {
  const providerResponse = json({ error: { code: 'expired_secret_key', type: 'invalid_request_error', message: 'Expired key sk-SECRET' } }, 401);
  const { handler, calls } = fixture({ providerResponse });
  const response = await handler(request());
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.code, 'provider_key_expired');
  assert.match(body.error, /chave da OpenAI expirou/i);
  assert.doesNotMatch(body.error, /SECRET|revogada/);
  assert.equal(response.headers.get('Retry-After'), null);
  assert(!calls.some(call => call.url.endsWith('/ai_messages') && call.method === 'POST'));
});

test('invalid provider credentials and model configuration have actionable safe errors without ending the user session', async () => {
  for (const [status, providerCode, code] of [[401, 'invalid_api_key', 'provider_auth_error'], [401, null, 'provider_auth_error'], [403, 'invalid_api_key', 'provider_auth_error'], [403, 'permission_denied', 'provider_model_error'], [404, 'model_not_found', 'provider_model_error'], [400, 'model_not_found', 'provider_model_error'], [400, 'invalid_request_error', 'provider_config_error']]) {
    const { handler, calls } = fixture({ providerResponse: json({ error: { code: providerCode, message: 'API key sk-SECRET project private-project' } }, status) });
    const response = await handler(request());
    assert.equal(response.status, 503, `${status}/${providerCode}`);
    assert.equal(response.headers.get('Retry-After'), null);
    const body = await response.json();
    assert.equal(body.code, code);
    if (status === 401 && !providerCode) assert.doesNotMatch(body.error, /expirou|revogada/);
    assert(!JSON.stringify(body).includes('SECRET'));
    assert(!JSON.stringify(body).includes('private-project'));
    assert(!calls.some(call => call.url.endsWith('/ai_messages') && call.method === 'POST'));
  }
});

test('malformed provider bodies and unidentified 429 responses do not leak raw content or claim temporary throttling', async () => {
  for (const [status, body] of [[500, '<html>sk-SECRET</html>'], [503, '{invalid sk-SECRET'], [429, 'sk-SECRET'], [429, '{"error":"sk-SECRET"}'], [429, '{"error":{"code":"unknown","message":"sk-SECRET"}}']]) {
    const { handler, calls } = fixture({ providerResponse: new Response(body, { status, headers: { 'Retry-After': '10' } }) });
    const response = await handler(request());
    assert.equal(response.status, 502);
    assert.equal(response.headers.get('Retry-After'), null);
    const result = await response.json();
    assert.equal(result.code, 'provider_error');
    assert(!JSON.stringify(result).includes('SECRET'));
    assert(!calls.some(call => call.url.endsWith('/ai_messages') && call.method === 'POST'));
  }
});

test('malformed success bodies are classified as invalid provider output and never saved', async () => {
  for (const body of ['<html>sk-SECRET</html>', 'null']) {
    const { handler, calls } = fixture({ providerResponse: new Response(body, { status: 200 }) });
    const response = await handler(request());
    assert.equal(response.status, 502);
    assert.equal((await response.json()).code, 'invalid_ai_output');
    assert(!calls.some(call => call.url.endsWith('/ai_messages') && call.method === 'POST'));
  }
});

test('incomplete/refused model output is not saved as success', async () => {
  assert.equal((await fixture({ output: { status: 'incomplete', output: [] } }).handler(request())).status, 502);
  assert.equal((await fixture({ output: { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'No' }] }] } }).handler(request())).status, 422);
});

test('normalizes sketches, discards extraneous properties and rejects out-of-bounds geometry', () => {
  const sketch = { width: 100, height: 100, rooms: [{ label: ' Sala ', x: 0, y: 0, width: 100, height: 100, svg: '<script>' }], openings: [] };
  assert.deepEqual(validateSketch(sketch), { width: 100, height: 100, rooms: [{ label: 'Sala', x: 0, y: 0, width: 100, height: 100 }], openings: [] });
  assert.throws(() => validateSketch({ ...sketch, rooms: [{ ...sketch.rooms[0], x: 80 }] }));
  assert.throws(() => validateSketch({ ...sketch, openings: [{ label: 'Porta', x1: 0, x2: Infinity, y1: 10, y2: 20 }] }));
  const result = validateOutput({ content: 'Proposta de organização.', source_ids: [], sketch }, { records: [], truncated: false }, 'sketch');
  assert(result.content.includes('Não é planta técnica'));
});

test('summary dates follow São Paulo and include today within seven calendar days', () => {
  assert.deepEqual(periodDates('week', new Date('2026-11-27T01:00:00Z')), { start: '2026-11-20', end: '2026-11-26' });
  assert.deepEqual(periodDates('month', new Date('2026-12-01T01:00:00Z')), { start: '2026-11-01', end: '2026-11-30' });
});

test('summary bounds dated records and keeps pending purchases with null purchase dates', async () => {
  const { handler, calls } = fixture();
  assert.equal((await handler(request({ project_id: PROJECT, kind: 'summary', period: 'week' }))).status, 200);
  const materials = calls.find(call => call.url.includes('/materials?'));
  assert.equal(new URL(materials.url).searchParams.has('and'), false);
  const diary = calls.find(call => call.url.includes('/diary_entries?'));
  assert.equal(new URL(diary.url).searchParams.get('and'), '(entry_date.gte.2026-11-20,entry_date.lt.2026-11-27)');
  const inspection = calls.find(call => call.url.includes('/inspections?'));
  assert(new URL(inspection.url).searchParams.get('or').includes('completed_at.gte.2026-11-20T00:00:00-03:00'));
});

test('truncated context cannot silently appear to represent the whole project', async () => {
  const materials = Array.from({ length: 41 }, (_, i) => ({ id: i === 0 ? MATERIAL : `${i}`, product: `Tijolo ${i}`, planned_quantity: 100, purchased_quantity: 0, unit_price: 0 }));
  const { handler, calls } = fixture({ materials });
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert((await response.json()).content.includes('Consulta parcial'));
  const prompt = JSON.parse(JSON.parse(calls.find(call => call.url.includes('api.openai.com')).body).input[0].content);
  assert.equal(prompt.truncated, true);
  assert.equal(prompt.records.filter(row => row.type === 'materials').length, 40);
});

test('supports new Supabase dictionary API keys without sending a non-JWT bearer key', async () => {
  const { handler, calls } = fixture({ env: { SUPABASE_ANON_KEY: '', SUPABASE_SERVICE_ROLE_KEY: '', SUPABASE_PUBLISHABLE_KEYS: '{"default":"sb_publishable_test"}', SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}' } });
  assert.equal((await handler(request())).status, 200);
  assert.equal(calls[0].headers.apikey, 'sb_publishable_test');
  const save = calls.find(call => call.url.endsWith('/ai_messages') && call.method === 'POST');
  assert.equal(save.headers.apikey, 'sb_secret_test');
  assert.equal(save.headers.Authorization, undefined);
});
