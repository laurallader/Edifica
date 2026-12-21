# Edifica

Aplicação web para gerenciar obras, compras, inspeções, cálculos e arquivos, com um assistente de IA opcional.

## Onde encontrar cada parte

| Arquivo ou pasta | Função |
| --- | --- |
| [index.html](index.html) e [app.js](app.js) | Visão geral, login, seleção de obras e gestão da equipe. |
| [materiais.html](materiais.html) e [diario.html](diario.html) | Compras, comprovantes, inspeções e diário da obra. |
| [calculos.html](calculos.html), [levantamentos.html](levantamentos.html) e [ia.html](ia.html) | Cálculos, arquivos e assistente de IA. |
| [src/pages/](src/pages/) | Lógica das cinco telas além da visão geral. Cada módulo tem o nome da página correspondente. |
| [style.css](style.css) e [src/integration.css](src/integration.css) | Layout, cores e adaptação para celular. |
| [src/ui.js](src/ui.js) | Formulários, tabelas, janelas e mensagens. |
| [src/api.js](src/api.js) | Acesso ao Supabase, envio de arquivos e chamadas à IA. |
| [supabase/migrations/](supabase/migrations/) | Tabelas, regras de acesso e armazenamento privado. |
| [supabase/functions/ai-assistant/](supabase/functions/ai-assistant/) | Chat, resumos e esboços gerados no servidor. |
| [package.json](package.json) e [package-lock.json](package-lock.json) | Comandos do projeto, dependências e versões fixadas para instalação. |
| [scripts/](scripts/) | Abertura do site e configuração do Supabase local. |
| [vite.config.js](vite.config.js) e [supabase/config.toml](supabase/config.toml) | Configuração do site e dos serviços locais. |
| [tests/](tests/) e [supabase/tests/](supabase/tests/) | Testes da aplicação e do banco de dados. |

## Como rodar no computador

Use **Node.js 22.12 ou superior** e mantenha o **Docker Desktop** aberto. Na primeira execução, rode estes comandos na pasta do projeto.

```sh
npm ci
npm run db:start
npm run db:migrate
npm run db:configure
npm run dev
```

Abra o [Edifica](http://127.0.0.1:5173). Para confirmar o cadastro ou recuperar a senha, consulte a [caixa de e-mails local](http://127.0.0.1:54324). Para gerenciar usuários, acesse o [Supabase Studio](http://127.0.0.1:54323) em **Authentication → Users**.

Nas próximas vezes, se os serviços estiverem parados, execute `npm run db:start` e depois `npm run dev`.

## Arquivos de configuração

- **`.env.local`** guarda a URL e a chave pública do Supabase. O comando `npm run db:configure` gera esse arquivo. Para configurar manualmente, use o [modelo do front-end](.env.example).
- **`supabase/functions/.env`** guarda a chave privada da OpenAI. Para ativar a IA, copie o [modelo do servidor](supabase/functions/.env.example) se o arquivo ainda não existir, preencha `OPENAI_API_KEY` e execute `npm run functions:serve` em outro terminal.

Não publique arquivos com chaves reais.

[Banco de dados e permissões](docs/SCHEMA.md) · [Configuração da IA](docs/AI.md) · [Publicação](docs/PUBLICACAO.md)
