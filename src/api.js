import { createClient } from '@supabase/supabase-js';
const environment = import.meta.env || {};
const url = environment.VITE_SUPABASE_URL;
const key = environment.VITE_SUPABASE_PUBLISHABLE_KEY || environment.VITE_SUPABASE_ANON_KEY;
let client = null;
if (url && key && !key.includes('cole-a-chave')) {
  try { client = createClient(url, key); } catch { /* Show the connection setup screen for invalid configuration. */ }
}
export const supabase = client;
export const configured = Boolean(client);
export const localBackend = configured && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
export async function unwrap(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}
export const BUCKET = 'project-files';
export const MAX_FILE_SIZE = 20 * 1024 * 1024;
const MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain', 'text/csv']);
export function validateFile(file) {
  if (!file || !file.size) throw new Error('Selecione um arquivo não vazio.');
  if (file.size > MAX_FILE_SIZE) throw new Error('O arquivo deve ter no máximo 20 MB.');
  if (!file.name || file.name.length > 255) throw new Error('O nome do arquivo deve ter até 255 caracteres.');
  if (!MIME_TYPES.has(file.type)) throw new Error('Use PDF, JPG, PNG, WEBP, TXT ou CSV.');
}
export function createApi(projectId, userId, client = supabase) {
  const api = {
    async list(table, { order = 'created_at', ascending = false, filters = {} } = {}) {
      const result = [];
      for (let offset = 0; offset <= 20000; offset += 500) {
        let query = client.from(table).select('*').eq('project_id', projectId).order(order, { ascending });
        if (order !== 'id') query = query.order('id', { ascending });
        for (const [name, value] of Object.entries(filters)) query = value === null ? query.is(name, null) : query.eq(name, value);
        const rows = await unwrap(query.range(offset, offset + 499));
        if (result.length + rows.length > 20000) break;
        result.push(...rows);
        if (rows.length < 500) return result;
      }
      throw new Error('A consulta ultrapassou 20.000 registros. Selecione um período menor para carregar os dados completos.');
    },
    insert: (table, data) => unwrap(client.from(table).insert({ ...data, project_id: projectId, created_by: userId }).select().single()),
    update: (table, id, data) => unwrap(client.from(table).update(data).eq('id', id).eq('project_id', projectId).select().single()),
    async remove(table, id) {
      if (table === 'files') {
        const file = await unwrap(client.from('files').select('*').eq('id', id).eq('project_id', projectId).single());
        await unwrap(client.storage.from(BUCKET).remove([file.storage_path]));
      }
      const rows = await unwrap(client.from(table).delete().eq('id', id).eq('project_id', projectId).select('id'));
      if (!rows.length) throw new Error('O registro não foi encontrado ou seu perfil não permite excluí-lo.');
    },
    members: () => unwrap(client.rpc('list_project_members', { p_project_id: projectId })),
    async upload(file, metadata = {}) {
      validateFile(file);
      const safeName = file.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-140);
      const path = `${projectId}/${userId}/${crypto.randomUUID()}_${safeName}`;
      await unwrap(client.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false }));
      try {
        return await api.insert('files', {
          folder_id: metadata.folder_id || null, diary_entry_id: metadata.diary_entry_id || null, material_id: metadata.material_id || null,
          description: metadata.description || '', name: file.name, storage_path: path, mime_type: file.type, size_bytes: file.size
        });
      } catch (err) {
        const cleanup = await client.storage.from(BUCKET).remove([path]);
        if (cleanup.error) throw new Error('Não foi possível registrar o arquivo nem remover o envio incompleto. Tente novamente e informe o administrador.');
        throw err;
      }
    },
    async fileUrl(file, { download = false } = {}) {
      const data = await unwrap(client.storage.from(BUCKET).createSignedUrl(file.storage_path, 60));
      if (!download) return data.signedUrl;
      // O SDK recodifica os caracteres escapados se receber o nome na assinatura.
      const url = new URL(data.signedUrl);
      url.searchParams.set('download', file.name);
      return url.href;
    },
    async askAI(payload) {
      const { data, error } = await client.functions.invoke('ai-assistant', { body: { ...payload, project_id: projectId } });
      if (error) {
        let message = 'Não foi possível consultar a IA. Tente novamente.';
        if (error.context) { try { const body = await error.context.json(); message = body.error?.message || body.error || message; } catch { /* no response body */ } }
        throw new Error(typeof message === 'string' ? message : 'Não foi possível consultar a IA.');
      }
      return data;
    }
  };
  return api;
}
