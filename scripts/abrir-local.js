// Executado apenas quando o HTML de origem é aberto sem o Vite.
(() => {
  const local = location.protocol === 'file:' || ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  const card = document.querySelector('#app-content [role="status"]');
  const obra = document.querySelector('#obra');
  obra.disabled = true;
  obra.options[0].textContent = 'Obras indisponíveis';
  document.querySelector('.page-heading').hidden = true;
  if (!local) {
    card.textContent = 'Esta página precisa da versão publicada do Edifica. Gere a aplicação com npm run build e publique a pasta dist.';
    return;
  }

  const target = new URL(document.body.dataset.page + '.html', 'http://127.0.0.1:5173/');
  const action = new URLSearchParams(location.search).get('action');
  if (['new', 'inspection'].includes(action)) target.searchParams.set('action', action);
  const link = document.createElement('a');
  link.href = target.href;
  link.textContent = 'Abrir o Edifica';
  link.className = 'btn';
  const message = document.createElement('p');
  message.textContent = 'Abrindo o Edifica pelo servidor local…';
  card.replaceChildren(message, link);

  const help = () => {
    message.textContent = 'Abra o Docker Desktop. No terminal da pasta edificafront, execute npm run db:start e depois npm run dev. Quando o servidor estiver pronto, clique abaixo.';
  };
  if (location.origin === target.origin) {
    message.textContent = 'A porta 5173 está servindo o HTML sem o Vite. Feche o Live Server e execute npm run dev na pasta edificafront.';
    return;
  }
  // Uma página file:// não pode ler a resposta do servidor. Só precisamos
  // confirmar que a porta responde antes de sair da página de ajuda.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  fetch(target, { method: 'HEAD', mode: 'no-cors', credentials: 'omit', cache: 'no-store', signal: controller.signal })
    .then(() => location.replace(target.href), help)
    .finally(() => clearTimeout(timer));
})();
