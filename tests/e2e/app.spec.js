import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { calculate } from '../../src/pages/calculos.js';

// These tests exercise the real browser client with intercepted Supabase HTTP
// responses. Database authorization is covered separately by SQL tests.
const USER = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const FOLDER = '33333333-3333-4333-8333-333333333333';
const ENTRY = '44444444-4444-4444-8444-444444444444';
const day = () => new Intl.DateTimeFormat('en-CA').format(new Date());

async function mockSupabase(page, { role = 'admin', signedIn = true, rejectMaterialWrite = false } = {}) {
  const user = { id: USER, email: 'laura@example.test', role: 'authenticated', aud: 'authenticated', user_metadata: { full_name: 'Laura' } };
  const jwt = `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: USER, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.test`;
  const session = { access_token: jwt, refresh_token: 'mock-refresh', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'bearer', user };
  if (signedIn) await page.addInitScript(({ session, project, user }) => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
    localStorage.setItem(`edifica-project-${user}`, project);
  }, { session, project: PROJECT, user: USER });
  const records = {
    projects: [{ id: PROJECT, name: 'Obra de teste', category: 'Obra residencial', stage: 'Alvenaria', created_by: USER, created_at: new Date().toISOString() }],
    project_members: [{ project_id: PROJECT, user_id: USER, role }],
    materials: [{ id: '55555555-5555-4555-8555-555555555555', project_id: PROJECT, product: 'Cimento CP-II', planned_quantity: 40, purchased_quantity: 40, unit: 'sacos', supplier: 'Depósito Norte', unit_price: 38.5, status: 'Entregue', purchase_date: day(), created_by: USER, created_at: new Date().toISOString() }],
    diary_entries: [{ id: ENTRY, project_id: PROJECT, entry_date: day(), stage: 'Alvenaria', description: 'Paredes da sala levantadas.', status: 'Em andamento', pending_issue: 'Falta tijolo para o fechamento.', created_by: USER, created_at: new Date().toISOString() }],
    inspections: [{ id: '66666666-6666-4666-8666-666666666666', project_id: PROJECT, title: 'Prumo e nível das paredes', scheduled_date: day(), status: 'Pendente', notes: '', created_by: USER, created_at: new Date().toISOString() }],
    folders: [{ id: FOLDER, project_id: PROJECT, name: 'Fotos', created_by: USER, created_at: new Date().toISOString() }],
    owner_comments: [], files: [], calculations: [], ai_messages: [],
  };
  const calls = [];
  await page.route('http://127.0.0.1:54321/**', async route => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const reply = (json, status = 200) => route.fulfill({ status, headers, json });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    let body;
    try { body = request.postDataJSON(); } catch { body = request.postData(); }
    calls.push({ path: url.pathname, method, body });
    if (url.pathname === '/auth/v1/user') return reply(user);
    if (url.pathname === '/auth/v1/token') return reply(session);
    if (url.pathname === '/auth/v1/logout') return reply({});
    if (url.pathname === '/rest/v1/rpc/list_project_members') return reply([{ user_id: USER, full_name: 'Laura', email: user.email, role }]);
    if (url.pathname === '/functions/v1/ai-assistant') return reply({
      content: 'Foi registrada a execução das paredes da sala.',
      sources: [{ type: 'diary_entries', id: ENTRY, label: 'Diário da obra' }],
      ...(body.kind === 'sketch' ? { sketch: { width: 100, height: 100, rooms: [{ label: 'Sala', x: 0, y: 0, width: 100, height: 100 }], openings: [] } } : {}),
    });
    if (url.pathname.startsWith('/storage/v1/object/sign/')) return reply({ signedURL: '/object/sign/project-files/test.pdf?token=mock' });
    if (url.pathname.startsWith('/storage/v1/object/')) return reply({ Key: 'project-files/test.pdf', Id: 'storage-object' });
    const table = url.pathname.replace('/rest/v1/', '');
    if (!(table in records)) return reply({ message: `Unexpected mock endpoint ${url.pathname}` }, 500);
    const matches = row => [...url.searchParams].every(([key, value]) => !value.startsWith('eq.') || String(row[key]) === value.slice(3));
    if (method === 'GET') {
      const rows = records[table].filter(matches);
      return reply(request.headers().accept?.includes('vnd.pgrst.object') ? rows[0] : rows);
    }
    if (table === 'materials' && rejectMaterialWrite) return reply({ code: '42501', message: 'new row violates row-level security policy' }, 403);
    if (method === 'POST') {
      const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...body };
      if (table === 'calculations') row.result = calculate(row.kind, row.inputs).result;
      records[table].push(row); return reply(row, 201);
    }
    if (method === 'PATCH') {
      const row = records[table].find(matches); Object.assign(row, body); return reply(row);
    }
    if (method === 'DELETE') {
      const rows = records[table].filter(matches); records[table] = records[table].filter(row => !matches(row));
      return reply(rows.map(row => ({ id: row.id })));
    }
    return reply({ message: 'Unhandled mock request' }, 500);
  });
  return { records, calls };
}

test('Live Server opens the corresponding Vite page and preserves the requested action', async ({ page }) => {
  const origin = 'http://127.0.0.1:5500';
  await page.route(origin + '/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (!['/diario.html', '/scripts/abrir-local.js', '/style.css', '/src/integration.css'].includes(path)) return route.abort();
    return route.fulfill({ path: fileURLToPath(new URL('../..' + path, import.meta.url)) });
  });
  // Use the isolated Vite server instead of relying on a running dev session.
  await page.route('http://127.0.0.1:5173/**', route => {
    if (route.request().method() === 'HEAD') return route.fulfill({ status: 200 });
    const url = new URL(route.request().url());
    url.port = '4173';
    return route.fulfill({ status: 302, headers: { location: url.href } });
  });
  await mockSupabase(page);
  await page.goto(origin + '/diario.html?action=inspection');
  await expect(page.getByRole('dialog', { name: 'Nova inspeção' })).toBeVisible();
  await expect(page).toHaveURL('http://127.0.0.1:4173/diario.html');
});

test('opening the HTML without a running Vite offers a link and startup steps', async ({ page }) => {
  await page.route('http://127.0.0.1:5173/**', route => route.abort('connectionrefused'));
  await page.goto(new URL('../../index.html', import.meta.url).href);
  await expect(page.locator('#app-content')).toContainText('npm run dev');
  await expect(page.locator('#obra')).not.toContainText('Carregando');
  await expect(page.getByRole('link', { name: 'Abrir o Edifica' })).toHaveAttribute('href', 'http://127.0.0.1:5173/index.html');
});

test('an unresponsive project request times out visibly and can be retried', async ({ page }) => {
  await mockSupabase(page);
  await page.clock.install();
  let unblock;
  const blocked = new Promise(resolve => { unblock = resolve; });
  await page.route('**/rest/v1/projects?*', async route => {
    await blocked;
    await route.fallback();
  }, { times: 1 });
  const started = page.waitForRequest('**/rest/v1/projects?*');
  await page.goto('/index.html');
  await started;
  await page.clock.fastForward(16000);
  await expect(page.getByRole('alert')).toContainText('Supabase local');
  await expect(page.locator('#obra')).not.toContainText('Carregando');
  unblock();
  await page.getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(page.locator('#app-content')).toContainText('Obra de teste');
  await expect(page.locator('#obra')).toBeEnabled();
});

test('sign in connects the auth form to Supabase and loads the overview', async ({ page }) => {
  const { calls } = await mockSupabase(page, { signedIn: false });
  await page.goto('/index.html');
  await expect(page.getByRole('heading', { name: 'Entrar no Edifica' })).toBeVisible();
  await page.getByLabel('E-mail', { exact: true }).fill('laura@example.test');
  await page.getByLabel('Senha (mínimo 8 caracteres)', { exact: true }).fill('senha-test-123');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('#app-content')).toContainText('Obra de teste');
  expect(calls.some(call => call.path === '/auth/v1/token' && call.body.email === 'laura@example.test')).toBeTruthy();
  expect(calls.filter(call => call.path === '/auth/v1/user')).toHaveLength(1);
  await page.getByRole('button', { name: 'Sair', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Entrar no Edifica' })).toBeVisible();
  await expect(page.locator('#account')).toBeEmpty();
});

test('all six routes load actual records without demo placeholders', async ({ page }, testInfo) => {
  await mockSupabase(page);
  for (const [route, text] of [['index', 'Obra de teste'], ['materiais', 'Cimento CP-II'], ['diario', 'Paredes da sala levantadas.'],
  ['levantamentos', 'Fotos'], ['calculos', 'Histórico salvo'], ['ia', 'Gere um resumo']]) {
    await page.goto(`/${route}.html`);
    await expect(page.locator('#app-content')).toContainText(text);
    await expect(page.locator('.logo .brand-mark')).toHaveText('e.');
    await expect(page.locator('.side [aria-current="page"]')).toHaveAttribute('href', route + '.html');
    await expect(page.locator('body')).not.toContainText('Demonstração');
    await expect(page.locator('#role')).toHaveCount(0);
    if (route === 'index') await page.screenshot({ path: testInfo.outputPath('overview-desktop.png'), fullPage: true });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const bottom = page.locator('.bottom');
      await expect(bottom.locator('[aria-current="page"]')).toHaveAttribute('href', route + '.html');
      await expect(bottom.locator('[data-team]')).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth), route).toBeLessThanOrEqual(width);
      if (route === 'diario' && width === 390) await page.screenshot({ path: testInfo.outputPath('diary-mobile.png'), animations: 'disabled' });
    }
    await page.setViewportSize({ width: 1280, height: 720 });
  }
});

test('team dialog protects the only administrator and refuses a blank project name', async ({ page }) => {
  const { calls } = await mockSupabase(page);
  await page.goto('/index.html');
  await page.getByRole('link', { name: 'Gerenciar equipe' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Adicione outro arquiteto/engenheiro');
  await expect(dialog.getByRole('button', { name: 'Remover' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Fechar' }).click();
  await page.getByRole('button', { name: 'Nova obra' }).click();
  await dialog.getByLabel('Nome da obra').fill('   ');
  await dialog.getByLabel('Etapa').fill('Planejamento');
  await dialog.getByRole('button', { name: 'Criar obra' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Nome da obra');
  expect(calls.some(c => c.path.endsWith('/create_project'))).toBe(false);
});

test('worker registers a material with the interface units and real request fields', async ({ page }) => {
  const { records } = await mockSupabase(page, { role: 'worker' });
  await page.goto('/materiais.html');
  await expect(page.locator('[data-team]').first()).toBeHidden();
  const dialog = page.locator('#purchase-form');
  await dialog.getByLabel('Produto', { exact: true }).fill('Tijolo 8 furos');
  await dialog.getByLabel('Quantidade planejada').fill('3000');
  await dialog.getByLabel('Unidade', { exact: true }).fill('un');
  await dialog.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'Tijolo 8 furos', exact: true })).toBeVisible();
  expect(records.materials.at(-1)).toMatchObject({ product: 'Tijolo 8 furos', planned_quantity: 3000, purchased_quantity: 0, unit: 'un', project_id: PROJECT, created_by: USER });
});

test('server authorization errors remain visible in the form', async ({ page }) => {
  await mockSupabase(page, { rejectMaterialWrite: true });
  await page.goto('/materiais.html');
  const dialog = page.locator('#purchase-form');
  await dialog.getByLabel('Produto', { exact: true }).fill('Tijolo');
  await dialog.getByLabel('Quantidade planejada').fill('50');
  await dialog.getByLabel('Unidade', { exact: true }).fill('un');
  await dialog.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Seu perfil não permite esta ação');
  await expect(dialog.getByRole('button', { name: 'Salvar', exact: true })).toBeEnabled();
});

test('diary quick action saves an update and inspection completion sends a status change', async ({ page }) => {
  const { records, calls } = await mockSupabase(page);
  await page.goto('/diario.html?action=new');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Nova atualização' })).toBeVisible();
  await dialog.getByLabel('Atualização', { exact: true }).fill('Armadura das vigas concluída.');
  await dialog.getByLabel('Situação').selectOption('Concluída');
  await dialog.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.locator('#app-content')).toContainText('Armadura das vigas concluída.');
  expect(records.diary_entries.at(-1).status).toBe('Concluída');
  await page.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Concluir', exact: true })).toHaveCount(0);
  expect(calls.some(call => call.path === '/rest/v1/inspections' && call.method === 'PATCH' && call.body.status === 'Concluída')).toBeTruthy();
});

test('owner can leave an observation but cannot edit project records', async ({ page }) => {
  const { records } = await mockSupabase(page, { role: 'owner' });
  await page.goto('/diario.html');
  await expect(page.getByRole('button', { name: '+ Nova atualização', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Concluir', exact: true })).toHaveCount(0);
  await page.getByLabel('Deixar observação (não altera o registro)').fill('Podemos conferir a altura da janela?');
  await page.getByRole('button', { name: 'Enviar observação', exact: true }).click();
  await expect(page.locator('.owner-note')).toContainText(['Podemos conferir a altura da janela?']);
  expect(records.owner_comments[0]).toMatchObject({ diary_entry_id: ENTRY, created_by: USER });
  await page.goto('/materiais.html');
  await expect(page.getByRole('button', { name: 'Registrar compra', exact: true })).toHaveCount(0);
  await expect(page.getByRole('cell', { name: 'Cimento CP-II', exact: true })).toBeVisible();
});

test('future inspections stay visible through creation and completion', async ({ page }) => {
  await mockSupabase(page);
  await page.goto('/diario.html');
  const date = page.getByLabel('Data das inspeções');
  await date.fill('2032-04-12');
  await page.getByRole('button', { name: '+ Nova inspeção' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Data prevista')).toHaveValue('2032-04-12');
  await dialog.getByLabel('Data prevista').fill('2032-04-15');
  await dialog.getByLabel('Inspeção', { exact: true }).fill('Verificar acabamento');
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByRole('heading', { name: 'Inspeções de 15/04/2032' })).toBeVisible();
  await page.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect(page.locator('section .line').filter({ hasText: 'Verificar acabamento' })).toContainText('Concluída');
  await expect(date).toHaveValue('2032-04-15');
});

test('calculation validates measurements, persists inputs and displays the server result', async ({ page }) => {
  const { records } = await mockSupabase(page);
  await page.goto('/calculos.html');
  await page.getByLabel('Comprimento (m)', { exact: true }).first().fill('4.5');
  await page.getByLabel('Largura (m)', { exact: true }).first().fill('3.2');
  await expect(page.locator('#calc-area .res')).toContainText('14,40 m²');
  await page.getByRole('button', { name: 'Salvar cálculo', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Ambiente', { exact: true }).fill('Sala');
  await page.getByRole('dialog').getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'Sala', exact: true })).toBeVisible();
  expect(records.calculations[0]).toMatchObject({ kind: 'area', inputs: { length: 4.5, width: 3.2 }, result: { area: 14.4, perimeter: 15.4 } });
  await page.getByRole('tab', { name: 'Pintura', exact: true }).click();
  await page.getByLabel('Paredes (m²)', { exact: true }).fill('10');
  await page.getByLabel('Portas + janelas (m²)', { exact: true }).fill('20');
  await expect(page.locator('#calc-paint .field-error')).toContainText('não pode superar');
});

test('file upload uses private Storage and opens a short-lived signed link', async ({ page }) => {
  const { records, calls } = await mockSupabase(page);
  await page.goto('/levantamentos.html');
  await page.locator('.folder small').click();
  await expect(page.getByLabel('Filtrar por categoria')).toHaveValue(FOLDER);
  await expect(page.getByRole('button', { name: 'Fotos' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Anexar arquivo', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'planta.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
  await expect(dialog.getByLabel('Categoria', { exact: true })).toHaveValue(FOLDER);
  await dialog.getByLabel('Descrição', { exact: true }).fill('Planta de referência');
  await dialog.getByRole('button', { name: 'Anexar arquivo', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'planta.pdf', exact: true })).toBeVisible();
  expect(records.files[0].storage_path).toMatch(new RegExp(`^${PROJECT}/${USER}/`));
  expect(calls.some(call => call.path.startsWith('/storage/v1/object/project-files/'))).toBeTruthy();
  await page.getByRole('button', { name: 'Ver', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Abrir arquivo' })).toHaveAttribute('href', /token=mock/);
  await expect(page.getByRole('dialog')).toContainText('60 segundos');
});

test('a failed deletion reports the error inside the active confirmation dialog', async ({ page }) => {
  await mockSupabase(page, { rejectMaterialWrite: true });
  await page.goto('/materiais.html');
  await page.getByRole('button', { name: 'Excluir', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Confirmar' }).click();
  await expect(dialog.getByRole('status')).toContainText('Seu perfil não permite esta ação');
  await expect(dialog.getByRole('status')).toBeInViewport();
  await dialog.getByRole('button', { name: 'Fechar' }).click();
  await expect(page.getByRole('cell', { name: 'Cimento CP-II' })).toBeVisible();
});

test('AI displays only summaries from the selected period, including existing history', async ({ page }) => {
  const { records } = await mockSupabase(page);
  const base = { project_id: PROJECT, created_at: new Date().toISOString(), kind: 'summary', sources: [] };
  records.ai_messages.push(
    { ...base, role: 'user', metadata: { period: 'month' }, content: 'Resumir mês' },
    { ...base, role: 'assistant', metadata: {}, content: 'Resumo mensal salvo' },
  );
  await page.goto('/ia.html');
  const period = page.getByLabel('Período do resumo');
  await expect(page.locator('#app-content')).toContainText('Gere um resumo');
  await page.getByRole('button', { name: 'Gerar resumo da semana' }).click();
  await expect(page.locator('#app-content')).toContainText('execução das paredes');
  await period.selectOption('month');
  await expect(page.locator('#app-content')).toContainText('Resumo mensal salvo');
  await expect(page.locator('#app-content')).not.toContainText('execução das paredes');
  await period.selectOption('week');
  await expect(page.locator('#app-content')).toContainText('execução das paredes');
});

test('AI uses the server function and displays answer sources', async ({ page }) => {
  const { calls } = await mockSupabase(page);
  await page.goto('/ia.html');
  await page.getByLabel('Pergunte sobre a obra', { exact: true }).fill('O que foi feito nesta semana?');
  await page.getByRole('button', { name: 'Enviar', exact: true }).click();
  await expect(page.locator('.chat-history')).toContainText('Foi registrada a execução das paredes da sala.');
  await expect(page.locator('.chat-history').getByRole('link', { name: /Diário da obra/ })).toHaveAttribute('href', 'diario.html');
  const call = calls.find(call => call.path === '/functions/v1/ai-assistant');
  expect(call.body).toMatchObject({ kind: 'chat', project_id: PROJECT, message: 'O que foi feito nesta semana?' });
});

test('AI sketch draws validated structured geometry without injecting markup', async ({ page }) => {
  await mockSupabase(page);
  await page.goto('/calculos.html');
  await page.getByLabel('Comprimento (m)', { exact: true }).first().fill('6');
  await page.getByLabel('Largura (m)', { exact: true }).first().fill('4');
  await page.getByRole('button', { name: 'Criar esboço com IA', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Ambientes, organização dos espaços e posição de portas e janelas').fill('Sala aberta com porta à esquerda e janela ao fundo.');
  await page.getByRole('dialog').getByRole('button', { name: 'Gerar esboço', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Esboço conceitual dos ambientes' })).toBeVisible();
  await expect(page.locator('.sketch')).toContainText('sem escala nem medidas garantidas');
});
