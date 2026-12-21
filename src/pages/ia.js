import { el, action, empty, formatDate } from '../ui.js';
const destinations = { material: 'materiais.html', materials: 'materiais.html', diary: 'diario.html', diary_entries: 'diario.html', inspection: 'diario.html', inspections: 'diario.html', calculation: 'calculos.html', calculations: 'calculos.html', file: 'levantamentos.html', files: 'levantamentos.html', project: 'index.html', projects: 'index.html' };
export function renderSources(sources = []) {
  return el('div', { className: 'src' }, sources.length ? 'Registros usados: ' : 'Sem fontes registradas.', ...sources.map((s, i) => [i ? ' · ' : '', el('a', { href: destinations[s.type] || 'index.html' }, s.label)]));
}
export async function renderIA(ctx) {
  const { root, api } = ctx;
  const messages = await api.list('ai_messages', { ascending: true });
  if (ctx.isCurrent && !ctx.isCurrent()) return;
  const period = el('select', { 'aria-label': 'Período do resumo' }, el('option', { value: 'week' }, 'Últimos 7 dias'), el('option', { value: 'month' }, 'Mês atual'));
  const summaries = new Map();
  const saved = messages.filter(m => m.kind === 'summary');
  for (const [i, message] of saved.entries()) {
    if (message.role !== 'assistant') continue;
    // Nas conversas já salvas, o período vem na solicitação anterior.
    const key = message.metadata?.period || (saved[i - 1]?.role === 'user' && saved[i - 1].metadata?.period);
    if (key) summaries.set(key, message);
  }
  const summary = el('div');
  function showSummary() {
    summaryButton.textContent = period.value === 'week' ? 'Gerar resumo da semana' : 'Gerar resumo do mês';
    const last = summaries.get(period.value);
    if (!last) return summary.replaceChildren(empty('Gere um resumo com os registros da obra no período selecionado.'));
    summary.replaceChildren(el('h3', {}, `Último resumo · ${formatDate(last.created_at)}`), el('p', { className: 'pre-wrap' }, last.content), renderSources(last.sources));
  }
  const summaryButton = action('Gerar resumo da semana', async () => {
    const selected = period.value;
    period.disabled = true;
    summaryButton.textContent = 'Gerando resumo…';
    try {
      const result = await api.askAI({ kind: 'summary', period: selected });
      summaries.set(selected, { ...result, created_at: new Date().toISOString() });
    } finally { period.disabled = false; showSummary(); }
  }, 'btn');
  period.addEventListener('change', showSummary);
  showSummary();
  root.append(el('div', { className: 'card' }, el('div', { className: 'toolbar' }, summaryButton, period), summary));
  const history = el('div', { 'aria-live': 'polite', className: 'chat-history' });
  const messageNode = (m) => el('div', { className: `m ${m.role === 'user' ? 'me' : 'ia'}` }, el('div', { className: 'pre-wrap' }, m.content), m.role === 'assistant' ? renderSources(m.sources) : null);
  const chatMessages = messages.filter(m => m.kind === 'chat');
  history.append(...(chatMessages.length ? chatMessages.map(messageNode) : [empty('Faça uma pergunta sobre os registros desta obra. A conversa é visível apenas para você.')]));
  const input = el('textarea', { rows: 2, maxLength: 2000, required: true, 'aria-label': 'Pergunte sobre a obra', placeholder: 'Pergunte sobre a obra' });
  const error = el('p', { className: 'field-error', role: 'alert', hidden: true });
  const submit = el('button', { type: 'submit', className: 'btn' }, 'Enviar');
  const send = el('form', { className: 'chat-input' }, input, submit, error);
  send.addEventListener('submit', async event => {
    event.preventDefault();
    const draft = input.value;
    const message = draft.trim();
    if (submit.disabled) return;
    if (!message) { error.textContent = 'Escreva sua pergunta.'; error.hidden = false; input.focus(); return; }
    submit.disabled = true; submit.textContent = 'Consultando…'; error.hidden = true;
    try {
      const result = await api.askAI({ kind: 'chat', message, period: period.value });
      history.querySelector('.empty-state')?.remove(); history.append(messageNode({ role: 'user', content: message }), messageNode({ role: 'assistant', ...result }));
      if (input.value === draft) input.value = '';
      history.scrollTop = history.scrollHeight;
    } catch (err) { error.textContent = err.message; error.hidden = false; }
    finally { submit.disabled = false; submit.textContent = 'Enviar'; }
  });
  const suggestions = el('p', {}, ...['O que foi feito nesta semana?', 'Quais materiais ainda faltam?', 'Quanto foi gasto?'].map(label => action(label, () => { input.value = label; input.focus(); })));
  root.append(el('div', { className: 'card chat' }, suggestions, history, send), el('p', { className: 'src' }, 'Respostas baseadas nos registros acessíveis desta obra. Confira as fontes e valide decisões técnicas com o profissional responsável.'));
  history.scrollTop = history.scrollHeight;
}
