import { execFile } from 'node:child_process';
import { promisify, parseEnv } from 'node:util';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const envPath = resolve(root, '.env.local');
try {
  // Capture CLI output: service keys from status must never be copied to Vite or logged.
  const { stdout } = await promisify(execFile)(resolve(root, 'node_modules/.bin/supabase'), ['status', '--output', 'json'], { cwd: root, timeout: 15000 });
  const status = JSON.parse(stdout);
  const url = status.API_URL;
  const publicKey = status.PUBLISHABLE_KEY || status.ANON_KEY;
  if (!url || !publicKey || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)) throw new Error('O Supabase local não retornou URL e chave pública válidas.');
  let existing = '';
  try { existing = await readFile(envPath, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const oldUrl = parseEnv(existing).VITE_SUPABASE_URL;
  if (oldUrl && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(oldUrl).hostname)) throw new Error('O .env.local já aponta para um projeto remoto. Preserve esse arquivo e configure o ambiente local manualmente conforme o README.');
  const rest = existing.split('\n').filter(line => !/^\s*(?:export\s+)?VITE_SUPABASE_(URL|PUBLISHABLE_KEY|ANON_KEY)\s*=/.test(line)).join('\n').trim();
  await writeFile(envPath, `${rest ? rest + '\n' : ''}VITE_SUPABASE_URL=${url}\nVITE_SUPABASE_PUBLISHABLE_KEY=${publicKey}\n`, { mode: 0o600 });
  console.log('Conexão local gravada em .env.local. Nenhuma chave privada foi copiada. Execute npm run dev.');
} catch (error) {
  // execFile errors include captured CLI output, so do not print the raw exception.
  console.error(error.cmd ? 'Não foi possível consultar o Supabase local. Inicie o Docker e execute npm run db:start primeiro.' : error.message);
  process.exitCode = 1;
}
