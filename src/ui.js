export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (/^on[A-Z]/.test(key)) node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'className') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key in node && !key.startsWith('aria')) node[key] = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) if (child !== null && child !== undefined && child !== false) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  return node;
}
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const formatDate = value => value ? new Intl.DateTimeFormat('pt-BR').format(new Date(value.length === 10 ? `${value}T12:00:00` : value)) : '—';
export const number = (value, digits = 2) => Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const money = value => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const empty = text => el('p', { className: 'empty-state' }, text);
export function errorMessage(error) {
  const code = error?.code;
  if (/invalid login credentials/i.test(error?.message || '')) return 'E-mail ou senha incorretos.';
  if (/email not confirmed/i.test(error?.message || '')) return 'Confirme seu e-mail antes de entrar.';
  if (/user already registered/i.test(error?.message || '')) return 'Este e-mail já está cadastrado. Entre ou recupere sua senha.';
  if (/rate limit|too many requests/i.test(error?.message || '')) return 'Muitas tentativas. Aguarde um pouco e tente novamente.';
  if (/invalid.*password|password.*least/i.test(error?.message || '')) return 'Use uma senha com pelo menos 8 caracteres.';
  if (code === '42501') return 'Seu perfil não permite esta ação. Atualize a página para conferir seu acesso.';
  if (code === '23505') return 'Já existe um registro com esses dados.';
  if (code === '23503') return 'Este registro tem vínculos. Remova os vínculos antes de excluir.';
  if (code === '23514' && error.message === 'A obra precisa de pelo menos um arquiteto/engenheiro.') return error.message;
  if (code === '23514' || code === '22P02') return 'Confira os campos: há um valor inválido.';
  if (/fetch|network|Failed to/i.test(error?.message || '')) return 'Não foi possível conectar. Confira sua conexão e tente novamente.';
  return error?.message || 'Não foi possível concluir a ação. Tente novamente.';
}
let timer;
export function toast(message) {
  // Um diálogo nativo aberto cobre até as notificações fixas do body.
  const host = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
  const node = document.querySelector('.toast') || el('div', { className: 'toast', role: 'status' });
  if (node.parentNode !== host) host.append(node);
  node.textContent = message; node.classList.add('visible');
  clearTimeout(timer); timer = setTimeout(() => node.classList.remove('visible'), 6000);
}
export const error = err => toast(errorMessage(err));
export function modal(title, content) {
  const titleId = `dialog-${crypto.randomUUID()}`;
  const dialog = el('dialog', { className: 'app-dialog', 'aria-labelledby': titleId });
  const close = () => dialog.close();
  dialog.append(el('div', { className: 'dialog-heading' }, el('h2', { id: titleId }, title), el('button', { className: 'btn alt', type: 'button', onClick: close, 'aria-label': 'Fechar' }, 'Fechar')), content);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog); dialog.showModal();
  return { close, dialog };
}
export function form(fields, onSubmit, { submitLabel = 'Salvar' } = {}) {
  const controls = new Map();
  const grid = el('div', { className: 'form' });
  for (const field of fields) {
    const id = `field-${crypto.randomUUID()}`;
    let input;
    const attrs = { id, name: field.name, required: field.required, min: field.min, max: field.max, step: field.step, maxLength: field.maxLength ?? 5000, placeholder: field.placeholder, autocomplete: field.autocomplete };
    if (field.options) input = el('select', attrs, ...field.options.map(o => el('option', { value: typeof o === 'string' ? o : o.value }, typeof o === 'string' ? o : o.label)));
    else if (field.type === 'textarea') input = el('textarea', { ...attrs, rows: 4 });
    else input = el('input', { ...attrs, type: field.type || 'text', multiple: field.multiple, accept: field.accept });
    if (field.value !== undefined && field.type !== 'file') input.value = field.value;
    controls.set(field.name, input);
    input.setAttribute('aria-labelledby', `${id}-label`);
    if (field.help) input.setAttribute('aria-describedby', `${id}-help`);
    grid.append(el('label', { htmlFor: id }, el('span', { id: `${id}-label` }, field.label), input,
      field.help ? el('small', { id: `${id}-help` }, field.help) : null));
  }
  const status = el('p', { className: 'field-error', role: 'alert', hidden: true });
  const submit = el('button', { className: 'btn', type: 'submit' }, submitLabel);
  const node = el('form', {}, grid, status, el('p', { className: 'toolbar' }, submit));
  node.addEventListener('submit', async e => {
    e.preventDefault(); if (submit.disabled || !node.reportValidity()) return;
    status.hidden = true; submit.disabled = true; submit.textContent = 'Aguarde…';
    const values = Object.fromEntries([...controls].map(([name, input]) => [name, input.type === 'file' ? input.files : input.type === 'password' ? input.value : input.value.trim()]));
    try {
      const missing = fields.find(field => field.required && values[field.name] === '');
      if (missing) {
        controls.get(missing.name).focus();
        throw new Error(`Preencha o campo “${missing.label}”.`);
      }
      await onSubmit(values, node);
    } catch (err) { status.textContent = errorMessage(err); status.hidden = false; }
    finally { submit.disabled = false; submit.textContent = submitLabel; }
  });
  return node;
}
export function table(headers, rows) {
  return el('div', { className: 'card scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ...headers.map(h => el('th', {}, h)))), el('tbody', {}, ...rows.map(row => el('tr', {}, ...row.map(cell => el('td', {}, cell)))))));
}
export function action(label, fn, className = 'btn alt') {
  return el('button', {
    type: 'button', className, onClick: async event => {
      const button = event.currentTarget; if (button.disabled) return; button.disabled = true;
      try { await fn(); } catch (err) { error(err); } finally { button.disabled = false; }
    }
  }, label);
}
export function confirmAction(title, message, fn) {
  const content = el('div', {}, el('p', {}, message));
  const box = modal(title, content);
  content.append(action('Confirmar', async () => { await fn(); box.close(); }, 'btn'));
}
