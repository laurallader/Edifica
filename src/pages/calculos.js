const definitions = {
  area: { title: 'Área e perímetro', formula: 'A = c × l · P = 2 × (c + l)', caption: 'Resultado geométrico', fields: [['length', 'Comprimento (m)'], ['width', 'Largura (m)']] },
  concrete: { title: 'Volume de concreto', formula: 'V = c × l × h', caption: 'Estimativa de material (sem perdas)', fields: [['length', 'Comprimento (m)'], ['width', 'Largura (m)'], ['height', 'Altura (m)']] },
  floor: { title: 'Piso e revestimento', formula: 'área × (1 + perda/100)', caption: 'Estimativa de material', fields: [['area', 'Área (m²)'], ['loss', 'Perda (%)']] },
  paint: { title: 'Pintura', formula: 'paredes − vãos', caption: 'Estimativa de material', fields: [['walls', 'Paredes (m²)'], ['openings', 'Portas + janelas (m²)']] },
};
const measure = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 20 });
const sketchWarning = 'Estudo conceitual — sujeito à revisão do profissional responsável';
const sketchLimit = 'Não é planta técnica: sem escala nem medidas garantidas.';

export function calculate(kind, raw) {
  const definition = definitions[kind];
  if (!definition) throw new Error('Tipo de cálculo inválido.');
  const inputs = {};
  for (const [key, label] of definition.fields) {
    if (raw[key] === '' || raw[key] === null || raw[key] === undefined) throw new Error(`Informe ${label.toLowerCase()}.`);
    const value = Number(raw[key]);
    const zeroAllowed = key === 'loss' || key === 'openings';
    if (!Number.isFinite(value) || value < 0 || (!zeroAllowed && value === 0) || value > 1000000) {
      throw new Error(`${label}: informe um número ${zeroAllowed ? 'igual ou maior que zero' : 'maior que zero'}, até 1.000.000.`);
    }
    if (key === 'loss' && value > 100) throw new Error('A perda deve estar entre 0% e 100%.');
    inputs[key] = value;
  }
  if (kind === 'paint' && inputs.openings > inputs.walls) throw new Error('A área de portas e janelas não pode superar a área das paredes.');
  let result;
  if (kind === 'area') result = { area: inputs.length * inputs.width, perimeter: 2 * (inputs.length + inputs.width), unit: 'm²' };
  if (kind === 'concrete') result = { volume: inputs.length * inputs.width * inputs.height, unit: 'm³' };
  if (kind === 'floor') result = { area: inputs.area * (1 + inputs.loss / 100), unit: 'm²' };
  if (kind === 'paint') result = { area: inputs.walls - inputs.openings, unit: 'm²' };
  return { inputs, result };
}

export function validateSketch(sketch) {
  if (!sketch || sketch.width !== 100 || sketch.height !== 100 || !Array.isArray(sketch.rooms) || !sketch.rooms.length || sketch.rooms.length > 12) {
    throw new Error('O esboço retornado tem formato inválido.');
  }
  const coordinate = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
  const label = value => typeof value === 'string' && value.length > 0 && value.length <= 100;
  for (const room of sketch.rooms) {
    if (![room.x, room.y, room.width, room.height].every(coordinate) || !room.width || !room.height ||
      room.x + room.width > 100.001 || room.y + room.height > 100.001 || !label(room.label)) throw new Error('O esboço retornado contém um ambiente inválido.');
  }
  if (!Array.isArray(sketch.openings) || sketch.openings.length > 24) throw new Error('O esboço retornado contém aberturas inválidas.');
  for (const opening of sketch.openings) {
    if (![opening.x1, opening.y1, opening.x2, opening.y2].every(coordinate) || !label(opening.label)) throw new Error('O esboço retornado contém uma abertura inválida.');
  }
  return sketch;
}

export async function renderCalculos(ctx) {
  const { root, role, api, ui } = ctx;
  const { el, form, modal, number, formatDate } = ui;
  const canEdit = role === 'admin' || role === 'worker';
  const [historyRows, members, sketches] = await Promise.all([
    api.list('calculations', { order: 'created_at', ascending: false }), api.members(),
    api.list('ai_messages', { filters: { kind: 'sketch' }, ascending: true }),
  ]);
  if (ctx.isCurrent && !ctx.isCurrent()) return;
  const names = new Map(members.map(member => [member.user_id, member.full_name || 'Integrante']));
  const refresh = () => ctx.refresh ? ctx.refresh() : renderCalculos(ctx);
  const action = (label, handler, className = 'btn alt') => el('button', {
    type: 'button', className, onClick: async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try { await handler(); } catch (error) { ui.error(error); }
      finally { button.disabled = false; }
    },
  }, label);
  const formatResult = (kind, result) => kind === 'concrete' ? `${number(result.volume, 3)} m³` :
    `${number(result.area, 2)} m²${kind === 'area' ? ` · perímetro ${number(result.perimeter, 2)} m` : kind === 'floor' ? ' a comprar' : ''}`;
  let active = 'area';
  const values = {}, panels = {}, tabButtons = {};
  const tabs = el('div', { className: 'tabs', role: 'tablist', 'aria-label': 'Tipos de cálculo' });
  const panelsRoot = el('div');
  const sketchContainer = el('div');
  function readValues(kind) { return Object.fromEntries(Object.entries(values[kind]).map(([key, input]) => [key, input.value])); }
  function showPanel(kind) {
    active = kind;
    for (const key of Object.keys(definitions)) {
      panels[key].classList.toggle('on', key === kind);
      panels[key].hidden = key !== kind;
      tabButtons[key].classList.toggle('on', key === kind);
      tabButtons[key].setAttribute('aria-selected', String(key === kind));
      tabButtons[key].tabIndex = key === kind ? 0 : -1;
    }
    if (sketchButton) sketchButton.disabled = kind !== 'area';
  }
  let sketchButton;
  for (const [kind, definition] of Object.entries(definitions)) {
    values[kind] = {};
    const button = el('button', { type: 'button', role: 'tab', id: `tab-${kind}`, 'aria-controls': `calc-${kind}`, onClick: () => showPanel(kind) }, definition.title);
    button.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const keys = Object.keys(definitions), index = keys.indexOf(active);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length;
      showPanel(keys[next]); tabButtons[keys[next]].focus();
    });
    tabButtons[kind] = button; tabs.append(button);
    const inputs = el('div', { className: 'form' });
    const resultNode = el('b', {}, 'Preencha as medidas para calcular.');
    const errorNode = el('p', { className: 'field-error', role: 'status', 'aria-live': 'polite' });
    const update = () => {
      try { resultNode.textContent = formatResult(kind, calculate(kind, readValues(kind)).result); errorNode.textContent = ''; }
      catch (error) { resultNode.textContent = '—'; errorNode.textContent = error.message; }
    };
    for (const [key, label] of definition.fields) {
      const input = el('input', {
        type: 'number', step: 'any', min: key === 'loss' || key === 'openings' ? '0' : '0.000001',
        max: key === 'loss' ? '100' : '1000000', required: true, value: key === 'loss' ? '10' : '', 'aria-label': label, onInput: update
      });
      values[kind][key] = input; inputs.append(el('label', {}, label, input));
    }
    const panel = el('section', { className: 'card pane', id: `calc-${kind}`, role: 'tabpanel', 'aria-labelledby': `tab-${kind}` },
      inputs, el('p', {}, el('small', {}, `Fórmula: ${definition.formula}`)),
      el('div', { className: 'res', 'aria-live': 'polite' }, el('small', {}, definition.caption), resultNode), errorNode);
    panels[kind] = panel; panelsRoot.append(panel);
  }

  function saveCalculation() {
    const kind = active;
    const { inputs } = calculate(kind, readValues(kind));
    let dialog;
    dialog = modal('Salvar cálculo', form([
      { name: 'title', label: 'Título', value: definitions[kind].title, required: true, maxLength: 200 },
      { name: 'environment', label: 'Ambiente', required: true, maxLength: 120 },
    ], async values => {
      if (!values.title.trim() || !values.environment.trim()) throw new Error('Informe o título e o ambiente.');
      await api.insert('calculations', { title: values.title.trim(), environment: values.environment.trim(), kind, inputs, result: {} });
      dialog.close(); ui.toast('Cálculo salvo.'); await refresh();
    }));
  }

  function showSketch(sketch, content, inputDimensions) {
    validateSketch(sketch);
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '-2 -2 104 104'); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Esboço conceitual dos ambientes');
    svg.style.width = 'min(100%, 560px)'; svg.style.height = 'auto';
    const title = document.createElementNS(ns, 'title'); title.textContent = 'Esboço conceitual — sem escala'; svg.append(title);
    for (const room of sketch.rooms) {
      const rect = document.createElementNS(ns, 'rect');
      for (const key of ['x', 'y', 'width', 'height']) rect.setAttribute(key, String(room[key]));
      rect.setAttribute('fill', '#f8fafc'); rect.setAttribute('stroke', '#0f2a4a'); rect.setAttribute('stroke-width', '0.7');
      const label = document.createElementNS(ns, 'text');
      label.setAttribute('x', String(room.x + room.width / 2)); label.setAttribute('y', String(room.y + room.height / 2));
      label.setAttribute('text-anchor', 'middle'); label.setAttribute('dominant-baseline', 'middle');
      label.setAttribute('font-size', '3'); label.setAttribute('fill', '#0f2a4a'); label.textContent = room.label;
      svg.append(rect, label);
    }
    for (const opening of sketch.openings) {
      const line = document.createElementNS(ns, 'line');
      for (const key of ['x1', 'y1', 'x2', 'y2']) line.setAttribute(key, String(opening[key]));
      line.setAttribute('stroke', '#f97316'); line.setAttribute('stroke-width', '1.5');
      const label = document.createElementNS(ns, 'title'); label.textContent = opening.label; line.append(label); svg.append(line);
    }
    // The server also includes this warning in the saved response.
    const suffix = `\n\n${sketchWarning}. ${sketchLimit}`;
    const description = content.endsWith(suffix) ? content.slice(0, -suffix.length) : content;
    sketchContainer.replaceChildren(el('section', { className: 'card sketch' }, el('h3', {}, 'Esboço conceitual'), svg,
      el('p', {}, `Medidas informadas: ${measure.format(inputDimensions.length)} m × ${measure.format(inputDimensions.width)} m.`),
      el('p', { className: 'pre-wrap' }, description),
      el('p', {}, el('b', {}, sketchWarning), el('br'), el('small', {}, sketchLimit))));
  }

  function requestSketch() {
    const { inputs } = calculate('area', readValues('area'));
    if (inputs.length > 10000 || inputs.width > 10000) throw new Error('Para gerar o esboço, informe comprimento e largura de até 10.000 m.');
    let dialog;
    dialog = modal('Criar esboço com IA', el('div', {}, el('p', {}, `Área disponível: ${measure.format(inputs.length)} m × ${measure.format(inputs.width)} m.`), form([
      { name: 'description', label: 'Ambientes, organização dos espaços e posição de portas e janelas', type: 'textarea', required: true, maxLength: 2000 },
    ], async values => {
      const message = values.description.trim();
      if (message.length < 5 || message.length > 2000) throw new Error('Descreva os ambientes e aberturas usando de 5 a 2.000 caracteres.');
      const response = await api.askAI({ kind: 'sketch', message, calculation: { kind: 'area', inputs } });
      showSketch(response.sketch, response.content, inputs); dialog.close(); ui.toast('Esboço gerado.');
    }, { submitLabel: 'Gerar esboço' })));
  }

  const toolbar = el('p', { className: 'toolbar' });
  if (canEdit) {
    sketchButton = action('Criar esboço com IA', requestSketch, 'btn alt edit');
    sketchButton.title = 'Disponível no cálculo de área e perímetro.';
    toolbar.append(action('Salvar cálculo', saveCalculation, 'btn edit'), sketchButton);
  } else toolbar.append(el('span', { className: 'owner-note' }, 'Modo acompanhamento: consulte os cálculos e experimente medidas. Apenas a equipe pode salvar ou gerar esboços.'));
  const historyCard = el('section', { className: 'card scroll' }, el('h3', {}, 'Histórico salvo'));
  if (!historyRows.length) historyCard.append(ui.empty('Nenhum cálculo salvo nesta obra.'));
  else historyCard.append(ui.table(['Título', 'Ambiente', 'Autor', 'Data', 'Resultado', 'Ações'], historyRows.map(row => {
    const actions = el('div', { className: 'toolbar' }, action('Ver medidas', () => {
      const description = definitions[row.kind];
      if (!description) throw new Error('Tipo de cálculo desconhecido.');
      modal(row.title, el('div', {}, ...description.fields.map(([key, label]) => el('p', {}, `${label}: ${measure.format(row.inputs[key])}`)),
        el('p', {}, `Fórmula: ${description.formula}`), el('b', {}, formatResult(row.kind, row.result))));
    }));
    if (canEdit) actions.append(action('Excluir', () => {
      let dialog;
      dialog = modal('Excluir cálculo', el('div', {}, el('p', {}, `Excluir “${row.title}”?`), action('Excluir', async () => {
        await api.remove('calculations', row.id); dialog.close(); await refresh();
      }), action('Cancelar', () => dialog.close())));
    }));
    return [row.title, row.environment, names.get(row.created_by) || 'Integrante', formatDate(row.created_at), formatResult(row.kind, row.result), actions];
  })));
  root.replaceChildren(tabs, panelsRoot, toolbar, sketchContainer, historyCard); showPanel(active);
  const lastSketchIndex = sketches.findLastIndex(message => message.role === 'assistant' && message.metadata?.sketch);
  if (lastSketchIndex >= 0) {
    const saved = sketches[lastSketchIndex];
    const request = sketches.slice(0, lastSketchIndex).findLast(message => message.role === 'user' && message.metadata?.calculation?.kind === 'area');
    if (request) {
      try {
        const { inputs } = calculate('area', request.metadata.calculation.inputs);
        showSketch(saved.metadata.sketch, saved.content, inputs);
      } catch { sketchContainer.replaceChildren(ui.empty('O último esboço salvo está inválido. Gere um novo esboço com medidas válidas.')); }
    }
  }
}
