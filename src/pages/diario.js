const statuses = ['Pendente', 'Concluída', 'Com problema'];
const options = values => values.map(value => ({ value, label: value }));
let inspectionFilter;

export async function renderDiario(ctx) {
  const { root, project, role, user, api, ui } = ctx;
  const { el, form, modal, formatDate, today } = ui;
  const canEdit = role === 'admin' || role === 'worker';
  const [entries, inspections, comments, files, members] = await Promise.all([
    api.list('diary_entries', { order: 'entry_date', ascending: false }),
    api.list('inspections', { order: 'scheduled_date', ascending: false }),
    api.list('owner_comments', { order: 'created_at', ascending: true }),
    api.list('files'), api.members(),
  ]);
  if (ctx.isCurrent && !ctx.isCurrent()) return;
  const names = new Map(members.map(member => [member.user_id, member.full_name || 'Integrante']));
  const author = id => names.get(id) || 'Integrante';
  const refresh = () => ctx.refresh ? ctx.refresh() : renderDiario(ctx);
  const action = (label, handler, className = 'btn alt') => el('button', {
    type: 'button', className, onClick: async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try { await handler(); } catch (error) { ui.error(error); }
      finally { button.disabled = false; }
    },
  }, label);
  const confirmDelete = (title, explanation, handler) => {
    let dialog;
    const body = el('div', {}, el('p', {}, explanation), action('Excluir', async () => {
      await handler(); dialog.close(); await refresh();
    }), action('Cancelar', () => dialog.close()));
    dialog = modal(title, body);
  };

  function editEntry(entry) {
    let dialog;
    const fields = [
      { name: 'entry_date', label: 'Data', type: 'date', value: entry?.entry_date || today(), required: true },
      { name: 'stage', label: 'Etapa', value: entry?.stage || project.stage || '', required: true, maxLength: 100 },
      { name: 'description', label: 'Atualização', type: 'textarea', value: entry?.description || '', required: true, maxLength: 10000 },
      { name: 'status', label: 'Situação', options: options(['Em andamento', 'Concluída']), value: entry?.status || 'Em andamento' },
      { name: 'pending_issue', label: 'Pendência', type: 'textarea', value: entry?.pending_issue || '', maxLength: 2000 },
    ];
    dialog = modal(entry ? 'Editar atualização' : 'Nova atualização', form(fields, async values => {
      const data = { ...values, stage: values.stage.trim(), description: values.description.trim(), pending_issue: values.pending_issue.trim() };
      if (!data.stage || !data.description) throw new Error('Informe a etapa e a atualização.');
      if (entry) await api.update('diary_entries', entry.id, data);
      else await api.insert('diary_entries', data);
      dialog.close(); ui.toast('Atualização salva.'); await refresh();
    }));
  }

  function editInspection(inspection) {
    let dialog;
    dialog = modal(inspection ? 'Editar inspeção' : 'Nova inspeção', form([
      { name: 'title', label: 'Inspeção', value: inspection?.title || '', required: true, maxLength: 300 },
      { name: 'scheduled_date', label: 'Data prevista', type: 'date', value: inspection?.scheduled_date || inspectionDate.value || today(), required: true },
      { name: 'status', label: 'Situação', options: options(statuses), value: inspection?.status || 'Pendente' },
      { name: 'notes', label: 'Observações', type: 'textarea', value: inspection?.notes || '' },
    ], async values => {
      const data = { ...values, title: values.title.trim(), notes: values.notes.trim() };
      if (!data.title) throw new Error('Informe o nome da inspeção.');
      if (inspection) await api.update('inspections', inspection.id, data);
      else await api.insert('inspections', data);
      if (inspectionDate.value) rememberInspectionDate(data.scheduled_date);
      dialog.close(); ui.toast('Inspeção salva.'); await refresh();
    }));
  }

  function addPhoto(entry) {
    let dialog;
    dialog = modal('Anexar fotos à atualização', form([
      { name: 'photos', label: 'Fotos (JPG, PNG ou WebP, até 20 MB cada)', type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, required: true },
      { name: 'description', label: 'Descrição', type: 'textarea', maxLength: 3000 },
    ], async values => {
      const selected = [...(values.photos || [])];
      if (!selected.length) throw new Error('Selecione uma foto.');
      for (const file of selected) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Selecione apenas fotos JPG, PNG ou WebP.');
        ui.validateFile(file);
      }
      let uploaded = 0;
      try {
        for (const file of selected) {
          await api.upload(file, { diary_entry_id: entry.id, description: values.description.trim() }); uploaded++;
        }
      } catch (error) {
        dialog.close(); await refresh();
        ui.error(new Error(`${uploaded} foto(s) salva(s). ${error.message} Envie novamente apenas as fotos que faltaram.`));
        return;
      }
      dialog.close(); ui.toast('Fotos anexadas.'); await refresh();
    }, { submitLabel: 'Anexar fotos' }));
  }

  async function viewPhoto(file) {
    const url = await api.fileUrl(file);
    const image = el('img', { src: url, alt: file.description || file.name, className: 'file-preview' });
    const body = el('div', {}, image, el('p', {}, file.description || file.name));
    const preview = modal(file.name, body);
    if (canEdit) body.append(action('Excluir foto', () => confirmDelete('Excluir foto', `Excluir ${file.name}?`, async () => {
      await api.remove('files', file.id);
      preview.close();
    })));
  }

  function rememberInspectionDate(date) {
    inspectionFilter = { userId: user.id, projectId: project.id, date };
  }
  const initialDate = inspectionFilter?.userId === user.id && inspectionFilter.projectId === project.id ? inspectionFilter.date : today();
  const inspectionDate = el('input', { type: 'date', value: initialDate, 'aria-label': 'Data das inspeções' });
  const inspectionHeading = el('h3');
  const inspectionList = el('div');
  function drawInspections() {
    rememberInspectionDate(inspectionDate.value);
    inspectionHeading.textContent = !inspectionDate.value ? 'Inspeções' : inspectionDate.value === today() ? 'Inspeções de hoje' : `Inspeções de ${formatDate(inspectionDate.value)}`;
    const visible = inspections.filter(item => !inspectionDate.value || item.scheduled_date === inspectionDate.value);
    inspectionList.replaceChildren();
    if (!visible.length) inspectionList.append(ui.empty(inspectionDate.value ? 'Nenhuma inspeção nesta data.' : 'Nenhuma inspeção cadastrada.'));
    for (const inspection of visible) {
      const row = el('div', { className: 'line' }, el('p', {}, inspection.title, ' ',
        el('span', { className: `tag ${inspection.status === 'Concluída' ? 't-ok' : inspection.status === 'Com problema' ? 't-bad' : 't-wait'}` }, inspection.status)),
        el('small', {}, `${formatDate(inspection.scheduled_date)}${inspection.completed_by ? ` · por ${author(inspection.completed_by)}` : ''}${inspection.completed_at ? ` · ${new Date(inspection.completed_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}`));
      if (inspection.notes) row.append(el('p', { className: 'pre-wrap' }, inspection.notes));
      if (canEdit) {
        const controls = el('p', { className: 'toolbar' });
        if (inspection.status !== 'Concluída') controls.append(action('Concluir', async () => {
          await api.update('inspections', inspection.id, { status: 'Concluída' });
          ui.toast('Inspeção concluída.'); await refresh();
        }));
        controls.append(action('Editar / registrar problema', () => editInspection(inspection)), action('Excluir', () => confirmDelete(
          'Excluir inspeção', `Excluir a inspeção “${inspection.title}”?`, () => api.remove('inspections', inspection.id))));
        row.append(controls);
      }
      inspectionList.append(row);
    }
  }
  inspectionDate.addEventListener('change', drawInspections);
  const inspectionCard = el('section', { className: 'card' }, inspectionHeading,
    el('p', { className: 'toolbar' }, inspectionDate, action('Todas as datas', () => { inspectionDate.value = ''; drawInspections(); })), inspectionList);
  if (canEdit) inspectionCard.append(action('+ Nova inspeção', () => editInspection(), 'btn'));

  const dateFilter = el('input', { type: 'date', 'aria-label': 'Filtrar por data' });
  const stageFilter = el('select', { 'aria-label': 'Filtrar por etapa' }, el('option', { value: '' }, 'Todas as etapas'),
    ...[...new Set(entries.map(entry => entry.stage))].sort().map(stage => el('option', { value: stage }, stage)));
  const authorFilter = el('select', { 'aria-label': 'Filtrar por responsável' }, el('option', { value: '' }, 'Todos os responsáveis'),
    ...members.map(member => el('option', { value: member.user_id }, author(member.user_id))));
  const entryList = el('div');
  function drawEntries() {
    const visible = entries.filter(entry => (!dateFilter.value || entry.entry_date === dateFilter.value) &&
      (!stageFilter.value || entry.stage === stageFilter.value) && (!authorFilter.value || entry.created_by === authorFilter.value));
    entryList.replaceChildren();
    if (!visible.length) entryList.append(ui.empty('Nenhuma atualização encontrada.'));
    for (const entry of visible) {
      const card = el('article', { className: 'card', id: `diary-${entry.id}` });
      const line = el('div', { className: 'line' }, el('small', {}, `${formatDate(entry.entry_date)} · ${entry.stage} · ${author(entry.created_by)}`),
        el('p', { className: 'pre-wrap' }, entry.description), el('span', { className: `tag ${entry.status === 'Concluída' ? 't-ok' : 't-wait'}` }, entry.status));
      const entryFiles = files.filter(file => file.diary_entry_id === entry.id);
      if (entryFiles.length) {
        const photos = el('div', { className: 'photos' });
        for (const file of entryFiles) photos.append(action(file.description || file.name, () => viewPhoto(file), 'ph'));
        line.append(photos);
      }
      if (entry.pending_issue) line.append(el('p', { className: 'tag t-bad pre-wrap' }, entry.pending_issue));
      for (const comment of comments.filter(item => item.diary_entry_id === entry.id)) {
        const note = el('div', { className: 'owner-note' }, el('b', {}, 'Observação do proprietário'),
          el('small', {}, ` · ${author(comment.created_by)}, ${formatDate(comment.created_at)}`), el('p', { className: 'pre-wrap' }, comment.content));
        if (comment.created_by === user.id) note.append(action('Excluir observação', () => confirmDelete(
          'Excluir observação', 'Excluir sua observação?', () => api.remove('owner_comments', comment.id))));
        line.append(note);
      }
      if (role === 'owner') line.append(form([
        { name: 'content', label: 'Deixar observação (não altera o registro)', type: 'textarea', required: true, maxLength: 3000 },
      ], async values => {
        if (!values.content.trim()) throw new Error('Escreva uma observação.');
        await api.insert('owner_comments', { diary_entry_id: entry.id, content: values.content.trim() });
        ui.toast('Observação enviada.'); await refresh();
      }, { submitLabel: 'Enviar observação' }));
      if (canEdit) line.append(el('p', { className: 'toolbar' }, action('Editar', () => editEntry(entry)), action('Anexar fotos', () => addPhoto(entry)),
        action('Excluir', () => confirmDelete('Excluir atualização', 'A atualização, as fotos anexadas e as observações serão excluídas.', async () => {
          for (const file of entryFiles) await api.remove('files', file.id);
          await api.remove('diary_entries', entry.id);
        }))));
      card.append(line); entryList.append(card);
    }
  }
  for (const input of [dateFilter, stageFilter, authorFilter]) input.addEventListener('change', drawEntries);
  root.replaceChildren(inspectionCard);
  if (canEdit) root.append(el('p', { className: 'toolbar edit' }, action('+ Nova atualização', () => editEntry(), 'btn')));
  root.append(el('p', { className: 'toolbar' }, dateFilter, stageFilter, authorFilter), entryList);
  drawInspections(); drawEntries();
  const quickAction = new URLSearchParams(location.search).get('action');
  if ((location.hash === '#nova-atualizacao' || quickAction === 'new') && canEdit) {
    history.replaceState(null, '', location.pathname); editEntry();
  }
  if ((location.hash === '#nova-inspecao' || quickAction === 'inspection') && canEdit) {
    history.replaceState(null, '', location.pathname); editInspection();
  }
}
