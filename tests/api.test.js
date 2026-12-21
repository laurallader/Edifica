import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi, validateFile, MAX_FILE_SIZE } from '../src/api.js';

function mockClient({ pageRows, insertError = null, cleanupError = null } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      const query = { operation: 'list', data: null, filters: [], start: 0, end: 499 };
      const builder = {
        select() { return builder; },
        eq(key, value) { query.filters.push([key, value]); return builder; },
        is(key, value) { query.filters.push([key, value]); return builder; },
        order() { return builder; },
        range(start, end) { query.start = start; query.end = end; return builder; },
        insert(data) { query.operation = 'insert'; query.data = data; return builder; },
        update(data) { query.operation = 'update'; query.data = data; return builder; },
        delete() { query.operation = 'delete'; return builder; },
        single() { query.single = true; return builder; },
        then(resolve) {
          calls.push({ table, ...query });
          let result;
          if (query.operation === 'insert') result = { data: { id: 'record', ...query.data }, error: insertError };
          else if (query.operation === 'delete') result = { data: [], error: null };
          else result = { data: pageRows?.(query) || [], error: null };
          return Promise.resolve(result).then(resolve);
        }
      };
      return builder;
    },
    storage: {
      from(bucket) {
        return {
          async upload(path, file, options) { calls.push({ operation: 'upload', bucket, path, file, options }); return { data: { path }, error: null }; },
          async remove(paths) { calls.push({ operation: 'cleanup', bucket, paths }); return { data: [], error: cleanupError }; },
          async createSignedUrl(path, expiresIn, options) { calls.push({ operation: 'sign', bucket, path, expiresIn, options }); return { data: { signedUrl: 'https://private.example/file?token=signed-token' }, error: null }; }
        };
      }
    },
    functions: { async invoke(name, options) { calls.push({ operation: 'invoke', name, options }); return { data: { content: 'Resposta', sources: [] }, error: null }; } }
  };
}

test('records beyond the first API page are loaded with project constraints', async () => {
  const client = mockClient({ pageRows: query => Array.from({ length: query.start === 0 ? 500 : 2 }, (_, i) => ({ id: String(query.start + i) })) });
  const rows = await createApi('project', 'user', client).list('materials', { filters: { status: 'Pendente' } });
  assert.equal(rows.length, 502);
  assert.deepEqual(client.calls.map(c => [c.start, c.end]), [[0, 499], [500, 999]]);
  for (const call of client.calls) assert.deepEqual(call.filters, [['project_id', 'project'], ['status', 'Pendente']]);
});

test('uploads use a private unique path and do not accept caller ownership overrides', async () => {
  const client = mockClient(); const file = { name: 'medidas da sala.pdf', size: 120, type: 'application/pdf' };
  const saved = await createApi('project', 'user', client).upload(file, { project_id: 'other', created_by: 'other', description: 'Sala' });
  assert.equal(saved.project_id, 'project'); assert.equal(saved.created_by, 'user');
  assert.match(saved.storage_path, /^project\/user\/[0-9a-f-]+_medidas_da_sala\.pdf$/);
  assert.equal(client.calls[0].bucket, 'project-files'); assert.equal(client.calls[0].options.upsert, false);
});

test('a failed metadata insert compensates the private upload and keeps the original error', async () => {
  const failure = new Error('Metadata rejected'); const client = mockClient({ insertError: failure });
  await assert.rejects(createApi('project', 'user', client).upload({ name: 'x.pdf', size: 10, type: 'application/pdf' }), error => error === failure);
  assert.deepEqual(client.calls.map(c => c.operation), ['upload', 'insert', 'cleanup']);
  assert.deepEqual(client.calls.at(-1).paths, [client.calls[0].path]);
});

test('failed cleanup is reported explicitly and invalid files never leave the browser', async () => {
  const client = mockClient({ insertError: new Error('Metadata rejected'), cleanupError: new Error('Storage unavailable') });
  await assert.rejects(createApi('project', 'user', client).upload({ name: 'x.pdf', size: 10, type: 'application/pdf' }), /envio incompleto/);
  const untouched = mockClient();
  for (const file of [{ name: 'x.pdf', size: 0, type: 'application/pdf' }, { name: 'x.pdf', size: MAX_FILE_SIZE + 1, type: 'application/pdf' }, { name: 'unsafe.html', size: 10, type: 'text/html' }]) {
    await assert.rejects(createApi('project', 'user', untouched).upload(file));
  }
  assert.equal(untouched.calls.length, 0);
  assert.doesNotThrow(() => validateFile({ name: 'x.csv', size: MAX_FILE_SIZE, type: 'text/csv' }));
});

test('private downloads expire after 60 seconds and AI cannot be switched to another project by a caller', async () => {
  const client = mockClient(); const api = createApi('project', 'user', client);
  const file = { storage_path: 'project/user/file', name: 'Medições & orçamento #1 + 5%.pdf' };
  const download = new URL(await api.fileUrl(file, { download: true }));
  assert.equal(download.searchParams.get('download'), file.name);
  assert.equal(download.searchParams.get('token'), 'signed-token');
  assert.equal(client.calls[0].expiresIn, 60);
  assert.equal(await api.fileUrl(file), 'https://private.example/file?token=signed-token');
  await api.askAI({ project_id: 'other', kind: 'chat', message: 'Pergunta' });
  assert.equal(client.calls.at(-1).options.body.project_id, 'project');
});

test('deletes with no affected row do not show a false success', async () => {
  const client = mockClient();
  await assert.rejects(createApi('project', 'user', client).remove('materials', 'missing'), /não foi encontrado/);
});
