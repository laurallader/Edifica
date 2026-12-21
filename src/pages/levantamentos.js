export async function renderLevantamentos(ctx) {
  const { root, role, api, ui } = ctx;
  const { el, form, modal, formatDate } = ui;
  const canEdit = role === 'admin' || role === 'worker';
  const [files, folders, members] = await Promise.all([
    api.list('files', { order: 'created_at', ascending: false }),
    api.list('folders', { order: 'name', ascending: true }), api.members(),
  ]);
  if (ctx.isCurrent && !ctx.isCurrent()) return;
  const names = new Map(members.map(member => [member.user_id, member.full_name || 'Integrante']));
  const folderNames = new Map(folders.map(folder => [folder.id, folder.name]));
  const refresh = () => ctx.refresh ? ctx.refresh() : renderLevantamentos(ctx);
  const action = (label, handler, className = 'btn alt') => el('button', {
    type: 'button', className, onClick: async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try { await handler(); } catch (error) { ui.error(error); }
      finally { button.disabled = false; }
    },
  }, label);
  function confirmDelete(title, explanation, handler) {
    let dialog;
    dialog = modal(title, el('div', {}, el('p', {}, explanation), action('Excluir', async () => {
      await handler(); dialog.close(); await refresh();
    }), action('Cancelar', () => dialog.close())));
  }

  function editFolder(folder) {
    let dialog;
    dialog = modal(folder ? 'Renomear pasta' : 'Nova pasta', form([
      { name: 'name', label: 'Nome da pasta', value: folder?.name || '', required: true, maxLength: 120 },
    ], async values => {
      const name = values.name.trim();
      if (!name) throw new Error('Informe o nome da pasta.');
      if (folder) await api.update('folders', folder.id, { name });
      else await api.insert('folders', { name });
      dialog.close(); ui.toast('Pasta salva.'); await refresh();
    }));
  }

  function uploadFile() {
    let dialog;
    dialog = modal('Anexar arquivo', form([
      { name: 'file', label: 'Arquivo (PDF, JPG, PNG, WebP, TXT ou CSV; até 20 MB)', type: 'file', accept: '.pdf,.jpg,.jpeg,.png,.webp,.txt,.csv', required: true },
      {
        name: 'folder_id', label: 'Categoria', value: folderFilter.value === '__none' ? '' : folderFilter.value, options: [
          { value: '', label: 'Sem pasta' }, ...folders.map(folder => ({ value: folder.id, label: folder.name })),
        ]
      },
      { name: 'description', label: 'Descrição', type: 'textarea', maxLength: 3000 },
    ], async values => {
      const file = values.file?.[0];
      if (!file) throw new Error('Selecione um arquivo.');
      await api.upload(file, { folder_id: values.folder_id || null, description: values.description.trim() });
      dialog.close(); ui.toast('Arquivo anexado.'); await refresh();
    }, { submitLabel: 'Anexar arquivo' }));
  }

  function editFile(file) {
    let dialog;
    dialog = modal('Editar arquivo', form([
      {
        name: 'folder_id', label: 'Categoria', value: file.folder_id || '', options: [
          { value: '', label: 'Sem pasta' }, ...folders.map(folder => ({ value: folder.id, label: folder.name })),
        ]
      },
      { name: 'description', label: 'Descrição', type: 'textarea', value: file.description || '', maxLength: 3000 },
    ], async values => {
      await api.update('files', file.id, { folder_id: values.folder_id || null, description: values.description.trim() });
      dialog.close(); ui.toast('Arquivo atualizado.'); await refresh();
    }));
  }

  async function viewFile(file) {
    const url = await api.fileUrl(file);
    const body = el('div', {}, el('p', {}, file.description || file.name));
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mime_type)) {
      body.prepend(el('img', { src: url, alt: file.description || file.name, className: 'file-preview' }));
    } else {
      body.append(el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', className: 'btn alt' }, 'Abrir arquivo'));
    }
    body.append(el('p', {}, 'Acesso privado. Este link expira em 60 segundos.'));
    modal(file.name, body);
  }

  async function downloadFile(file) {
    const url = await api.fileUrl(file, { download: true });
    const link = el('a', { href: url, download: file.name, rel: 'noopener noreferrer' });
    document.body.append(link); link.click(); link.remove();
  }

  const search = el('input', { type: 'search', placeholder: 'Pesquisar arquivos', 'aria-label': 'Pesquisar arquivos' });
  const folderFilter = el('select', { 'aria-label': 'Filtrar por categoria' }, el('option', { value: '' }, 'Todas as categorias'),
    el('option', { value: '__none' }, 'Sem pasta'), ...folders.map(folder => el('option', { value: folder.id }, folder.name)));
  const toolbar = el('p', { className: 'toolbar' }, search, folderFilter);
  if (canEdit) toolbar.append(action('+ Nova pasta', () => editFolder(), 'btn edit'), action('Anexar arquivo', uploadFile, 'btn edit'));

  const folderGrid = el('div', { className: 'grid' });
  const folderCards = new Map();
  for (const folder of folders) {
    const count = files.filter(file => file.folder_id === folder.id).length;
    const selectFolder = action(folder.name, () => {
      folderFilter.value = folder.id; drawFiles();
    }, 'folder-select');
    const card = el('div', { className: 'card folder', onClick: event => {
      if (!event.target.closest('button')) selectFolder.click();
    } }, selectFolder, el('small', {}, `${count} arquivo${count === 1 ? '' : 's'}`));
    folderCards.set(folder.id, { card, selectFolder });
    if (canEdit) card.append(el('p', { className: 'toolbar' }, action('Renomear', () => editFolder(folder)), action('Excluir pasta', () => {
      if (count) { ui.error(new Error('Mova ou exclua os arquivos desta pasta antes de excluí-la.')); return; }
      confirmDelete('Excluir pasta', `Excluir a pasta “${folder.name}”?`, () => api.remove('folders', folder.id));
    })));
    folderGrid.append(card);
  }
  const fileList = el('div');
  function drawFiles() {
    for (const [id, { card, selectFolder }] of folderCards) {
      const selected = folderFilter.value === id;
      card.classList.toggle('selected', selected);
      selectFolder.setAttribute('aria-pressed', String(selected));
    }
    const term = search.value.toLocaleLowerCase('pt-BR').trim();
    const visible = files.filter(file =>
      (!folderFilter.value || (folderFilter.value === '__none' ? !file.folder_id : file.folder_id === folderFilter.value)) &&
      `${file.name} ${file.description || ''} ${folderNames.get(file.folder_id) || ''}`.toLocaleLowerCase('pt-BR').includes(term));
    fileList.replaceChildren();
    if (!visible.length) { fileList.append(ui.empty('Nenhum arquivo encontrado.')); return; }
    fileList.append(ui.table(['Arquivo', 'Categoria', 'Descrição', 'Data', 'Enviado por', 'Ações'], visible.map(file => {
      const controls = el('div', { className: 'toolbar' }, action('Ver', () => viewFile(file)), action('Baixar', () => downloadFile(file)));
      if (canEdit) controls.append(action('Editar', () => editFile(file)), action('Excluir', () => confirmDelete(
        'Excluir arquivo', `Excluir permanentemente “${file.name}”?`, () => api.remove('files', file.id))));
      return [file.name, folderNames.get(file.folder_id) || (file.diary_entry_id ? 'Fotos do diário' : file.material_id ? 'Comprovantes' : 'Sem pasta'),
      file.description || '—', formatDate(file.created_at), names.get(file.created_by) || 'Integrante', controls];
    })));
  }
  search.addEventListener('input', drawFiles); folderFilter.addEventListener('change', drawFiles);
  root.replaceChildren(toolbar, folderGrid, fileList);
  if (!canEdit) root.append(el('p', { className: 'owner-note' }, 'Modo acompanhamento: você pode consultar e baixar os arquivos desta obra.'));
  drawFiles();
}
