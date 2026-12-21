# Edifica

Gestão de obras em português, preservando as seis páginas, a navegação e o CSS do front-end original. A aplicação usa JavaScript com Vite, Supabase Auth, PostgreSQL com Row Level Security, Storage privado e uma Edge Function para IA.

## Executar localmente

Requisitos: Node.js 22.12 ou superior e Docker Desktop (ou outro ambiente compatível com Docker) em execução. A CLI do Supabase está nas dependências do projeto.

```sh
npm ci
npm run db:start
npm run db:migrate
npm run db:configure
npm run dev
```

Abra **http://127.0.0.1:5173**. `db:configure` consulta a instalação local e grava apenas a URL e a chave pública em `.env.local`. Ele preserva outras variáveis e recusa substituir uma conexão remota existente.

Depois da primeira configuração, mantenha o Docker Desktop aberto. Se o Supabase estiver parado, execute `npm run db:start`. Se o site estiver desligado, execute `npm run dev` na pasta do projeto e deixe esse terminal aberto. Quando a porta 5173 já estiver servindo o Edifica, basta abrir o endereço acima.

Abrir o HTML de origem diretamente ou pelo Live Server local leva à página correspondente no Vite. Se o Vite estiver desligado, a página mostra instruções e um botão para abrir o Edifica. Para publicar, use a pasta `dist` gerada pelo build.

Alternativa manual: copie `.env.example` para `.env.local`, preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` com os dados do seu Supabase e reinicie o Vite. A chave pública `anon` legada também é aceita. Nenhuma chave privada deve usar o prefixo `VITE_`. Sem configuração, a aplicação mostra instruções em vez de dados fictícios.

O Supabase local disponibiliza Studio em **http://127.0.0.1:54323** e a caixa de e-mails de teste em **http://127.0.0.1:54324**. A confirmação por e-mail está habilitada: crie sua conta pela aplicação e abra o link de confirmação na caixa local. Os e-mails locais não são enviados para destinatários externos.

Depois de entrar, crie uma obra. O criador recebe o perfil Arquiteto/Engenheiro e as cinco pastas já presentes na interface. Para adicionar alguém, essa pessoa precisa criar uma conta; depois use **Equipe**, informe seu e-mail e escolha o perfil. As permissões são por obra, verificadas no banco. Não há usuários ou obras de demonstração inseridos automaticamente.

Para parar os serviços locais sem apagar os dados:

```sh
npm run db:stop
```

`npx supabase db reset --local` recria o banco local e apaga seus registros; use apenas quando quiser começar de novo. Para aplicar novas migrações preservando os dados, use `npm run db:migrate`.

## Habilitar a IA local

Copie `supabase/functions/.env.example` para `supabase/functions/.env`, preencha `OPENAI_API_KEY` e execute em outro terminal:

```sh
npm run functions:serve
```

A IA passa a atender chat, resumo semanal/mensal e esboço conceitual. O restante da aplicação funciona sem a chave da OpenAI; a tela apresenta um erro de configuração quando a IA é solicitada sem ela. Requisições reais ao modelo podem gerar custos na conta configurada.

A função valida a sessão e o vínculo com a obra, consulta dados usando as permissões do usuário e retorna fontes conferidas pelo servidor. As conversas são privadas por usuário. Arquivos entram no contexto apenas pelos metadados: leitura de PDF, OCR e interpretação de fotos não foram implementados. Esboços são propostas conceituais com geometria validada, sujeitos à revisão profissional.

Veja [configuração e contrato da IA](docs/AI.md) para variáveis, limites e comportamento de erros.

## Fluxos conectados

| Página | Recursos |
| --- | --- |
| Visão geral | Obras acessíveis, indicadores calculados dos registros, pendências, fotos recentes e atalhos. Criação/edição de obra e equipe. |
| Materiais | Planejado/comprado, unidade, fornecedor, valor em R$, data, situação, comprovantes privados, busca, filtro, edição e exclusão. |
| Inspeções e diário | Atualizações por data/etapa/responsável, conclusão ou problema em inspeções, fotos e observações do proprietário. |
| Cálculos | Área/perímetro, concreto, piso/revestimento e pintura; validação no cliente e recálculo obrigatório no banco; histórico e esboço com IA. |
| Levantamentos | Pastas, envio, categoria, descrição, busca, visualização/download por URL assinada e exclusão de arquivos. |
| Assistente IA | Resumo da semana/mês, perguntas, histórico privado e referências para os registros utilizados. |

Arquitetos/engenheiros gerenciam obra e equipe. Trabalhadores registram e editam o conteúdo da obra. Proprietários consultam e deixam observações no diário. Todos podem usar chat e resumos; apenas a equipe pode gerar esboços. As restrições não dependem de esconder botões.

O bucket `project-files` é privado, aceita PDF/JPG/PNG/WebP/TXT/CSV de até 20 MiB e gera links válidos por 60 segundos. Cada caminho inclui a obra e o remetente. A exclusão remove o objeto pelo Storage antes de apagar seus metadados.

Os totais usam quantidade comprada × valor unitário. A leitura percorre páginas de 500 registros para evitar truncamento silencioso pelo limite da API. Consultas superiores a 20.000 registros são interrompidas com erro explícito; para bases maiores, acrescente paginação/filtros no servidor antes de operar nesse volume.

Veja [estrutura do banco e regras de acesso](docs/SCHEMA.md).

## Verificar

```sh
npm run check
npm run test:e2e
npm run test:db
```

- `check`: build das seis páginas e testes de cálculos, IA e migração PostgreSQL via PGlite. Não precisa de Docker nem de credenciais.
- `test:e2e`: Chrome headless com o cliente Supabase real e respostas HTTP interceptadas. Valida navegação, formulários, erros e controles por perfil. Não substitui um teste contra Supabase real. Por padrão usa Google Chrome instalado; alternativamente execute `npx playwright install chromium` e use `PLAYWRIGHT_CHROMIUM_CHANNEL=chromium npm run test:e2e`.
- `test:db`: pgTAP contra Supabase local em execução, após as migrações. Usa uma transação revertida no final.
- `test:ai`: testes do handler com provedor e HTTP simulados, sem chamadas pagas.

Após configurar o ambiente real, valide também: cadastro/confirmação/recuperação de senha; criação de obra; acesso com contas dos três perfis; upload/download/exclusão; recusa de acesso a outra obra; e chamada real de chat/resumo/esboço. Os testes simulados não comprovam disponibilidade de Docker, entrega de e-mail ou credenciais do provedor.

## Publicar

1. Crie um projeto Supabase. Autentique a CLI e vincule este diretório:

   ```sh
   npx supabase login
   npx supabase link --project-ref SEU_PROJECT_REF
   npx supabase db push
   ```

2. No Supabase Auth, configure a **Site URL** com a origem HTTPS da aplicação e adicione a URL `https://seu-dominio/index.html` à lista de redirecionamentos permitidos. Configure o serviço de e-mail para confirmação e recuperação de senha. `supabase/config.toml` controla o ambiente local; essas URLs e o e-mail do projeto remoto precisam ser ajustados no painel.

3. Prepare os secrets do servidor num arquivo local ignorado pelo Git, como `supabase/functions/.env.production`, contendo `OPENAI_API_KEY`, `OPENAI_MODEL` e `ALLOWED_ORIGINS=https://seu-dominio`. Publique:

   ```sh
   npx supabase secrets set --env-file supabase/functions/.env.production
   npx supabase functions deploy ai-assistant
   ```

   As chaves internas do Supabase são fornecidas pelo ambiente das funções. A autenticação é verificada explicitamente pelo handler; não remova essa verificação ao alterar `verify_jwt`.

4. No serviço de hospedagem do front-end, configure `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` do projeto remoto. Use `npm ci && npm run build` como build e **dist** como diretório de publicação. Pode ser hospedado como arquivos estáticos em Vercel, Netlify, Cloudflare Pages ou equivalente. Preserve os seis caminhos `.html`; não redirecione todos para `index.html`.

   Para gerar o build remoto localmente, use `.env.production.local` com as duas variáveis públicas. Esse arquivo tem precedência sobre `.env.local` no build de produção. Não publique um build ainda configurado para `127.0.0.1`.

5. Verifique os fluxos acima na URL publicada. Mantenha os arquivos `.env*` privados, exceto os exemplos. Refaça o build ao mudar a configuração pública.

Nenhum projeto remoto é criado ou publicado pelos comandos de desenvolvimento.

## Arquivos principais

- `app.js`: sessão, obras, equipe, visão geral e roteamento das seis páginas existentes.
- `src/api.js`: integração Supabase, paginação, uploads privados e chamada da função de IA.
- `src/ui.js` e `src/integration.css`: formulários, mensagens, diálogos e ajustes ao layout existente.
- `src/pages/`: implementação dos fluxos de cada tela.
- `supabase/migrations/`: tabelas, validações, RPCs, RLS e bucket privado.
- `supabase/functions/ai-assistant/`: código de servidor e testes da IA.

Referências de integração: [Supabase Auth](https://supabase.com/docs/reference/javascript/auth), [URLs assinadas](https://supabase.com/docs/reference/javascript/storage-from-createsignedurl) e [variáveis do Vite](https://vite.dev/guide/env-and-mode).
