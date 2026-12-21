import { supabase, configured, localBackend, unwrap, createApi, validateFile } from './src/api.js';
import * as ui from './src/ui.js';
import { renderMateriais } from './src/pages/materiais.js';
import { renderDiario } from './src/pages/diario.js';
import { renderLevantamentos } from './src/pages/levantamentos.js';
import { renderCalculos } from './src/pages/calculos.js';
import { renderIA } from './src/pages/ia.js';
const { el, form, action, modal, empty, toast, money, today, formatDate, confirmAction } = ui;
const roles = { admin: 'Arquiteto/Engenheiro', worker: 'Trabalhador', owner: 'Proprietário' };
const content = document.querySelector('#app-content');
const heading = document.querySelector('.page-heading');
let currentUser = null, projects = [], memberships = [], loadVersion = 0, recovering = false;
let checkingSession = false;
const page = document.body.dataset.page;
const projectPicker = document.querySelector('#obra');
function unavailablePicker(label) {
  projectPicker.disabled = true;
  projectPicker.onchange = null;
  projectPicker.replaceChildren(el('option', {}, label));
}
function showLoadError(err) {
  if (!document.querySelector('#account').hasChildNodes()) unavailablePicker('Obras indisponíveis');
  const offline = err.name === 'TimeoutError' || /fetch|network|failed to connect|load failed/i.test(err.message || '');
  let message = ui.errorMessage(err);
  if (offline) message = localBackend
    ? 'Não foi possível acessar o Supabase local. Abra o Docker Desktop, execute npm run db:start na pasta edificafront e tente novamente.'
    : 'O servidor não respondeu. Verifique sua conexão e tente novamente.';
  content.replaceChildren(el('div', { className: 'card page-error', role: 'alert' }, el('h3', {}, 'Não foi possível carregar'), el('p', {}, message), action('Tentar novamente', loadApp)));
}
const linkError = new URLSearchParams(location.hash.slice(1)).get('error') || new URLSearchParams(location.search).get('error');
function renderState(message) { content.replaceChildren(el('div', { className: 'card', role: 'status' }, message)); }
function createProjectDialog() {
  const holder = el('div'); const dialog = modal('Nova obra', holder);
  holder.append(form([
    { name: 'name', label: 'Nome da obra', required: true, maxLength: 160 },
    { name: 'category', label: 'Categoria', options: ['Obra residencial', 'Reforma comercial', 'Outra'], required: true },
    { name: 'stage', label: 'Etapa', placeholder: 'Alvenaria, instalações elétricas…', required: true, maxLength: 100 }
  ], async data => {
    const value = await unwrap(supabase.rpc('create_project', { p_name: data.name, p_category: data.category, p_stage: data.stage }));
    const project = Array.isArray(value) ? value[0] : value;
    localStorage.setItem(`edifica-project-${currentUser.id}`, project.id);
    dialog.close(); toast('Obra criada. Você é o responsável pela equipe.'); await loadApp();
  }, { submitLabel: 'Criar obra' }));
}
async function teamDialog(ctx) {
  const holder = el('div'); const dialog = modal(`Equipe · ${ctx.project.name}`, holder);
  async function draw() {
    const members = await ctx.api.members(); holder.replaceChildren(el('p', {}, 'Arquiteto/Engenheiro gerencia a obra e a equipe. Trabalhador registra compras, diário, inspeções, cálculos e arquivos. Proprietário acompanha e deixa observações. Todos podem consultar a IA.'));
    const admins = members.filter(m => m.role === 'admin').length;
    holder.append(ui.table(['Nome', 'E-mail', 'Perfil', 'Ações'], members.map(m => {
      if (m.role === 'admin' && admins === 1) {
        return [m.full_name, m.email || '—', roles.admin, el('span', { className: 'member-info' }, 'Adicione outro arquiteto/engenheiro antes de alterar ou remover este acesso.')];
      }
      const selector = el('select', { 'aria-label': `Perfil de ${m.full_name}` }, ...Object.entries(roles).map(([value, label]) => el('option', { value }, label))); selector.value = m.role;
      return [m.full_name, m.email || '—', selector, el('div', { className: 'row-actions' }, action('Salvar perfil', async () => {
        await unwrap(supabase.rpc('update_project_member', { p_project_id: ctx.project.id, p_user_id: m.user_id, p_role: selector.value })); dialog.close(); toast('Perfil atualizado.'); await loadApp();
      }), action('Remover', () => confirmAction('Remover acesso', `Remover o acesso de ${m.full_name} a esta obra?`, async () => { await unwrap(supabase.rpc('remove_project_member', { p_project_id: ctx.project.id, p_user_id: m.user_id })); dialog.close(); await loadApp(); })))];
    })));
    holder.append(el('h3', {}, 'Adicionar à equipe'), el('p', {}, 'A pessoa deve criar uma conta com este e-mail antes de ser adicionada.'), form([
      { name: 'email', label: 'E-mail', type: 'email', required: true },
      { name: 'role', label: 'Perfil', options: Object.entries(roles).map(([value, label]) => ({ value, label })), value: 'worker' }
    ], async data => { await unwrap(supabase.rpc('add_project_member', { p_project_id: ctx.project.id, p_email: data.email, p_role: data.role })); toast('Pessoa adicionada à obra.'); await draw(); }, { submitLabel: 'Adicionar pessoa' }));
  }
  try { await draw(); } catch (err) { holder.replaceChildren(el('p', { role: 'alert' }, ui.errorMessage(err))); }
}
function authScreen(mode = 'login') {
  document.querySelectorAll('dialog').forEach(dialog => dialog.close());
  loadVersion++; checkingSession = false; document.body.dataset.role = 'guest'; unavailablePicker('Entre para acessar suas obras');
  document.querySelector('#account').replaceChildren(); heading.hidden = true;
  const card = el('section', { className: 'card auth-card' }); content.replaceChildren(card);
  const titles = { login: 'Entrar no Edifica', signup: 'Criar conta', reset: 'Recuperar senha', password: 'Definir nova senha' };
  card.append(el('h1', {}, titles[mode]), el('p', {}, mode === 'signup' ? 'Crie sua conta para abrir uma obra ou ser adicionado a uma equipe.' : 'Acesse as informações das suas obras com segurança.'));
  if (linkError && mode === 'login') card.append(el('p', { className: 'field-error', role: 'alert' }, 'O link de acesso está inválido ou expirou. Solicite um novo link de recuperação ou entre com sua senha.'));
  const fields = [];
  if (mode === 'signup') fields.push({ name: 'full_name', label: 'Nome', required: true, maxLength: 120, autocomplete: 'name' });
  if (mode !== 'password') fields.push({ name: 'email', label: 'E-mail', type: 'email', required: true, autocomplete: 'email' });
  if (mode !== 'reset') fields.push({ name: 'password', label: 'Senha (mínimo 8 caracteres)', type: 'password', required: true, autocomplete: mode === 'login' ? 'current-password' : 'new-password' });
  card.append(form(fields, async data => {
    if (data.password && data.password.length < 8) throw new Error('Use uma senha com pelo menos 8 caracteres.');
    const redirect = new URL('index.html', location.href).href;
    if (mode === 'login') {
      // SIGNED_IN também cobre o cadastro com confirmação automática.
      await unwrap(supabase.auth.signInWithPassword({ email: data.email, password: data.password }));
    } else if (mode === 'signup') {
      const result = await unwrap(supabase.auth.signUp({ email: data.email, password: data.password, options: { data: { full_name: data.full_name }, emailRedirectTo: redirect } }));
      if (!result.session) { authScreen('login'); toast('Confira seu e-mail para confirmar o cadastro antes de entrar.'); }
    } else if (mode === 'reset') {
      await unwrap(supabase.auth.resetPasswordForEmail(data.email, { redirectTo: redirect })); toast('Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha.');
    } else {
      await unwrap(supabase.auth.updateUser({ password: data.password })); recovering = false; history.replaceState(null, '', location.pathname); toast('Senha atualizada.'); await loadApp();
    }
  }, { submitLabel: mode === 'login' ? 'Entrar' : mode === 'signup' ? 'Criar conta' : mode === 'reset' ? 'Enviar link' : 'Salvar senha' }));
  if (mode !== 'password') card.append(el('div', { className: 'toolbar' }, ...['login', 'signup', 'reset'].filter(m => m !== mode).map(m => action(titles[m], () => authScreen(m)))));
}
async function renderOverview(ctx) {
  const { root, api } = ctx;
  const [materials, entries, inspections, files] = await Promise.all([api.list('materials'), api.list('diary_entries', { order: 'entry_date' }), api.list('inspections'), api.list('files')]);
  if (!ctx.isCurrent()) return;
  root.append(el('div', { className: 'grid projects' }, ...projects.map((p, i) => el('a', { className: `obra g${i % 2 + 1}`, href: 'diario.html', onClick: () => localStorage.setItem(`edifica-project-${currentUser.id}`, p.id) }, el('span', { className: 'project-caption' }, p.category), el('b', {}, p.name), `Etapa: ${p.stage}`, el('small', {}, `Criada em ${formatDate(p.created_at)}`), el('span', { className: 'project-link' }, 'Acompanhar obra ↗')))));
  const stats = [
    [`${entries.filter(e => e.status === 'Concluída').length} / ${entries.filter(e => e.status === 'Em andamento').length}`, 'Atividades concluídas / em andamento'],
    [inspections.filter(i => i.scheduled_date === today() && i.status === 'Pendente').length, 'Inspeções previstas hoje'],
    [materials.filter(m => Number(m.purchased_quantity) < Number(m.planned_quantity)).length, 'Materiais em falta'],
    [money(materials.reduce((sum, m) => sum + Number(m.purchased_quantity) * Number(m.unit_price), 0)), 'Gasto com materiais']
  ];
  root.append(el('div', { className: 'grid' }, ...stats.map(([value, label]) => el('div', { className: 'card stat' }, el('b', {}, value), el('span', {}, label)))));
  if (ctx.ui.canEdit) root.append(el('p', { className: 'toolbar' }, ...[
    ['Adicionar atualização', 'diario.html?action=new'], ['Registrar compra', 'materiais.html?action=new'], ['Nova inspeção', 'diario.html?action=inspection'], ['Novo cálculo', 'calculos.html']
  ].map(([label, href]) => el('a', { className: 'btn alt', href }, label))));
  const pending = entries.filter(e => e.pending_issue);
  const recent = el('div', { className: 'card' }, el('h3', {}, 'Pendências'), ...(pending.length ? pending.slice(0, 10).map(e => el('p', {}, e.pending_issue)) : [empty('Nenhuma pendência registrada.')]), el('h3', {}, 'Recente'));
  recent.append(...entries.slice(0, 3).map(e => el('p', {}, el('small', {}, `${formatDate(e.entry_date)} · ${e.stage}`), el('br'), e.description)));
  const photos = files.filter(f => f.mime_type?.startsWith('image/')).slice(0, 4);
  const photoList = el('div', { className: 'photos' }); recent.append(photoList);
  for (const file of photos) {
    const button = action(file.name, async () => { const url = await api.fileUrl(file); ctx.ui.modal(file.name, el('img', { src: url, alt: file.description || file.name, className: 'file-preview' })); }, 'ph'); photoList.append(button);
  }
  if (!entries.length && !photos.length) recent.append(empty('As atualizações e fotos da obra aparecerão aqui.'));
  root.append(recent);
  if (ctx.role === 'admin') root.append(action('Editar dados da obra', () => {
    const holder = el('div'); const box = modal('Editar obra', holder);
    holder.append(form([{ name: 'name', label: 'Nome da obra', value: ctx.project.name, required: true, maxLength: 160 }, { name: 'category', label: 'Categoria', value: ctx.project.category, required: true, maxLength: 100 }, { name: 'stage', label: 'Etapa', value: ctx.project.stage, required: true, maxLength: 100 }], async data => { await unwrap(supabase.from('projects').update(data).eq('id', ctx.project.id).select().single()); box.close(); await loadApp(); }));
  }));
}
async function loadApp() {
  if (!configured) return;
  const version = ++loadVersion;
  checkingSession = true;
  const timer = setTimeout(() => {
    if (version !== loadVersion) return;
    checkingSession = false;
    loadVersion++;
    showLoadError(new DOMException('Tempo de conexão esgotado.', 'TimeoutError'));
  }, 15000);
  renderState('Carregando sua conta e suas obras…');
  try {
    const { user } = await unwrap(supabase.auth.getUser());
    if (version !== loadVersion) return;
    checkingSession = false;
    if (!user) { currentUser = null; authScreen(); return; }
    currentUser = user;
    if (recovering) { authScreen('password'); return; }
    const [loadedProjects, loadedMemberships] = await Promise.all([
      unwrap(supabase.from('projects').select('*').order('created_at', { ascending: true })),
      unwrap(supabase.from('project_members').select('project_id,role').eq('user_id', user.id))
    ]);
    if (version !== loadVersion) return;
    projects = loadedProjects; memberships = loadedMemberships;
    const saved = localStorage.getItem(`edifica-project-${user.id}`);
    const project = projects.find(p => p.id === saved) || projects[0];
    const role = project ? memberships.find(m => m.project_id === project.id)?.role : 'guest';
    document.body.dataset.role = role || 'guest'; heading.hidden = false;
    const select = projectPicker;
    select.disabled = !project;
    select.replaceChildren(...projects.map(p => el('option', { value: p.id }, p.name)));
    if (project) { select.value = project.id; localStorage.setItem(`edifica-project-${user.id}`, project.id); }
    else select.append(el('option', {}, 'Nenhuma obra'));
    select.onchange = () => { localStorage.setItem(`edifica-project-${user.id}`, select.value); loadApp(); };
    const account = document.querySelector('#account');
    account.replaceChildren(el('span', { className: 'account-name' }, user.user_metadata?.full_name || user.email), el('span', { className: 'role-badge' }, roles[role] || 'Sem obra'), action('Nova obra', createProjectDialog), action('Sair', () => unwrap(supabase.auth.signOut())));
    if (!project) {
      content.replaceChildren(el('div', { className: 'card' }, el('h2', {}, 'Sua primeira obra'), el('p', {}, 'Crie uma obra ou peça ao responsável para adicionar seu e-mail à equipe.'), action('Criar obra', createProjectDialog, 'btn'), action('Atualizar acesso', loadApp))); return;
    }
    const root = el('div'); content.replaceChildren(el('p', { className: 'access-note' }, role === 'owner' ? 'Modo acompanhamento: consulte os registros e deixe observações no diário.' : role === 'worker' ? 'Você pode registrar e editar compras, diário, inspeções, cálculos e arquivos.' : 'Você pode gerenciar a obra, os registros e os acessos da equipe.'), root);
    const isCurrent = () => version === loadVersion;
    const ctx = {
      root, project, role, user, isCurrent, api: createApi(project.id, user.id), ui: {
        ...ui,
        canEdit: role === 'admin' || role === 'worker', validateFile,
        modal: (title, node) => isCurrent() ? ui.modal(title, node) : { close() { } },
      }, refresh: loadApp
    };
    document.querySelectorAll('[data-team]').forEach(a => a.onclick = e => { e.preventDefault(); if (role === 'admin') teamDialog(ctx); });
    await ({ index: renderOverview, materiais: renderMateriais, diario: renderDiario, levantamentos: renderLevantamentos, calculos: renderCalculos, ia: renderIA }[page] || renderOverview)(ctx);
  } catch (err) {
    if (version !== loadVersion) return;
    if (err.name === 'AuthSessionMissingError' || err.status === 401) { currentUser = null; authScreen(); return; }
    showLoadError(err);
  } finally {
    clearTimeout(timer);
    if (version === loadVersion) checkingSession = false;
  }
}
if (!configured) {
  unavailablePicker('Conexão não configurada');
  document.body.dataset.role = 'guest'; heading.hidden = true;
  content.replaceChildren(el('div', { className: 'card' }, el('h1', {}, 'Configure a conexão do Edifica'), el('p', {}, 'O aplicativo precisa da URL e da chave pública do Supabase para funcionar.'), el('p', {}, 'Copie .env.example para .env.local e preencha VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY. Reinicie npm run dev.'), el('p', {}, 'O README contém os passos para iniciar o banco local, aplicar as migrações e configurar a IA.')));
} else {
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') { recovering = true; setTimeout(() => authScreen('password'), 0); }
    else if (event === 'SIGNED_OUT') { currentUser = null; recovering = false; authScreen(); }
    else if (event === 'SIGNED_IN' && session?.user.id !== currentUser?.id && !checkingSession && !recovering) setTimeout(loadApp, 0);
  });
  loadApp();
}
