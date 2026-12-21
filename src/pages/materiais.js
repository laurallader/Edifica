import { el, form, money, formatDate, table, empty, action, confirmAction, toast } from '../ui.js';
export async function renderMateriais(ctx) {
  const { root, api, ui } = ctx;
  const { modal } = ui;
  const [materials, members, files] = await Promise.all([api.list('materials'), api.members(), api.list('files')]);
  if (ctx.isCurrent && !ctx.isCurrent()) return;
  const quantity = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  const authors = new Map(members.map(m => [m.user_id, m.full_name]));
  const spent = materials.reduce((sum, m) => sum + Number(m.purchased_quantity) * Number(m.unit_price), 0);
  root.append(el('div', { className: 'grid' }, el('div', { className: 'card stat' }, el('b', {}, money(spent)), el('span', {}, 'Total gasto')), el('div', { className: 'card stat' }, el('b', {}, materials.filter(m => Number(m.planned_quantity) > Number(m.purchased_quantity)).length), el('span', {}, 'Pendentes'))));
  const editor = (record = {}, container = null) => {
    const content = container || el('div');
    const fields = [
      { name: 'product', label: 'Produto', required: true, value: record.product, maxLength: 200 },
      { name: 'planned_quantity', label: 'Quantidade planejada', type: 'number', min: 0.001, max: 1000000000, step: '0.001', required: true, value: record.planned_quantity },
      { name: 'purchased_quantity', label: 'Quantidade comprada', type: 'number', min: 0, max: 1000000000, step: '0.001', required: true, value: record.purchased_quantity ?? 0 },
      { name: 'unit', label: 'Unidade', placeholder: 'saco, m, un', required: true, value: record.unit, maxLength: 30 },
      { name: 'supplier', label: 'Fornecedor', value: record.supplier, maxLength: 200 },
      { name: 'unit_price', label: 'Valor unitário (R$)', type: 'number', min: 0, max: 1000000000, step: '0.01', required: true, value: record.unit_price ?? 0 },
      { name: 'status', label: 'Situação', options: ['Pendente', 'Comprado', 'Entregue'], value: record.status || 'Pendente' },
      { name: 'purchase_date', label: 'Data da compra', type: 'date', value: record.purchase_date || '' },
      { name: 'receipt', label: 'Anexar comprovante', type: 'file', accept: '.pdf,.jpg,.jpeg,.png,.webp,.txt,.csv', help: 'Até 20 MB. Opcional.' }
    ];
    const dialog = container ? null : modal(record.id ? 'Editar compra' : 'Registrar compra', content);
    let savedRecord = null;
    content.append(form(fields, async values => {
      const data = { product: values.product, planned_quantity: Number(values.planned_quantity), purchased_quantity: Number(values.purchased_quantity), unit: values.unit, supplier: values.supplier, unit_price: Number(values.unit_price), status: values.status, purchase_date: values.purchase_date || null };
      if (data.status === 'Pendente' && data.purchased_quantity !== 0) throw new Error('Uma compra pendente deve ter quantidade comprada igual a zero.');
      if (data.status !== 'Pendente' && (!data.purchase_date || data.purchased_quantity <= 0)) throw new Error('Informe a data e a quantidade comprada para compras realizadas.');
      if (values.receipt?.[0]) ui.validateFile(values.receipt[0]);
      const saved = await (record.id || savedRecord ? api.update('materials', record.id || savedRecord.id, data) : api.insert('materials', data));
      savedRecord = saved;
      if (values.receipt?.[0]) {
        try { await api.upload(values.receipt[0], { material_id: saved.id, description: `Comprovante: ${saved.product}` }); }
        catch (err) { throw new Error(`Compra salva. O comprovante não foi anexado: ${err.message} Você pode tentar anexá-lo novamente neste formulário.`); }
      }
      dialog?.close(); toast('Compra salva.'); await ctx.refresh();
    }));
  };
  if (ui.canEdit) {
    const purchase = el('div', { className: 'card edit', id: 'purchase-form' }, el('h3', {}, 'Registrar compra'));
    editor({}, purchase); root.append(purchase);
  }
  const search = el('input', { 'aria-label': 'Pesquisar produto', placeholder: 'Pesquisar produto', type: 'search' });
  const status = el('select', { 'aria-label': 'Filtrar situação' }, ...['Todas as situações', 'Pendente', 'Comprado', 'Entregue'].map(s => el('option', { value: s }, s)));
  root.append(el('p', { className: 'toolbar' }, search, status));
  const list = el('div'); root.append(list);
  const draw = () => {
    const selected = materials.filter(m => m.product.toLocaleLowerCase('pt-BR').includes(search.value.toLocaleLowerCase('pt-BR')) && (status.value === 'Todas as situações' || m.status === status.value));
    list.replaceChildren(selected.length ? table(['Produto', 'Planej./Comprado', 'Fornecedor', 'Data', 'Unit.', 'Total', 'Situação', 'Resp.', 'Ações'], selected.map(m => {
      const attachments = files.filter(f => f.material_id === m.id);
      const actions = el('div', { className: 'row-actions' }, ...attachments.map(file => action('Comprovante', async () => { const url = await api.fileUrl(file); modal(file.name, el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', className: 'btn' }, 'Abrir comprovante (link válido por 60 s)')); })));
      if (ui.canEdit) actions.append(action('Editar', () => editor(m)), action('Excluir', () => confirmAction('Excluir compra', `Excluir ${m.product} e seus comprovantes?`, async () => { for (const f of attachments) await api.remove('files', f.id); await api.remove('materials', m.id); await ctx.refresh(); })));
      return [m.product, `${quantity(m.planned_quantity)} / ${quantity(m.purchased_quantity)} ${m.unit}`, m.supplier || '—', formatDate(m.purchase_date), money(m.unit_price), money(Number(m.purchased_quantity) * Number(m.unit_price)), el('span', { className: `tag ${m.status === 'Entregue' ? 't-ok' : m.status === 'Pendente' ? 't-wait' : ''}` }, m.status), authors.get(m.created_by) || 'Usuário', actions];
    })) : empty('Nenhuma compra encontrada.'));
  };
  search.addEventListener('input', draw); status.addEventListener('change', draw); draw();
  if (!ui.canEdit) root.append(el('p', { className: 'owner-note' }, 'Modo acompanhamento: você pode consultar os gastos e comprovantes, mas não alterar registros.'));
  if (new URLSearchParams(location.search).get('action') === 'new' && ui.canEdit) { history.replaceState(null, '', location.pathname); root.querySelector('#purchase-form input')?.focus(); }
}
