# IA no servidor

`supabase/functions/ai-assistant` atende o chat, o resumo da semana/mês e os esboços conceituais. A função usa a [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create) com [saída estruturada por JSON Schema](https://developers.openai.com/api/docs/guides/structured-outputs). O navegador chama apenas a Edge Function autenticada; a chave da OpenAI e a chave administrativa do Supabase permanecem no servidor.

## Configuração local

1. Instale as dependências do projeto e inicie o Supabase local conforme o README principal.
2. Copie `supabase/functions/.env.example` para `supabase/functions/.env` e preencha `OPENAI_API_KEY`. Esse arquivo está ignorado pelo Git.
3. Configure `OPENAI_MODEL` com um modelo compatível com Responses e Structured Outputs. O padrão é `gpt-4.1-mini`.
4. Ajuste `ALLOWED_ORIGINS` com as origens exatas do front-end separadas por vírgula, sem barra final. O exemplo permite `http://localhost:5173` e `http://127.0.0.1:5173`.
5. Execute `npx supabase functions serve ai-assistant --env-file supabase/functions/.env` e `npm run dev` em terminais separados.

O Supabase injeta `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` no ambiente da função. Também são aceitas as variantes `SUPABASE_PUBLISHABLE_KEY`/`SUPABASE_SECRET_KEY` e os dicionários `SUPABASE_PUBLISHABLE_KEYS`/`SUPABASE_SECRET_KEYS` com a entrada `default`. [Referência oficial de segredos das funções](https://supabase.com/docs/guides/functions/secrets).

Nenhuma variável de servidor pode receber o prefixo `VITE_`; esse prefixo publica valores no bundle do navegador.

Se a OpenAI retornar `expired_secret_key`, a chave venceu. No projeto usado pelo Edifica, abra [API Keys](https://platform.openai.com/api-keys) e clique em **Create new secret key**. Substitua apenas o valor de `OPENAI_API_KEY` em `supabase/functions/.env` e salve. Se houver um terminal executando `npm run functions:serve`, interrompa esse processo com Ctrl+C. Execute `npm run functions:serve` na pasta do projeto para carregar o novo valor. O Vite pode continuar aberto. Para um projeto publicado, atualize o segredo da função no Supabase.

## Publicação

Depois de criar/vincular o projeto Supabase e aplicar as migrações do repositório:

```sh
npx supabase secrets set --env-file supabase/functions/.env
npx supabase functions deploy ai-assistant
```

Antes de enviar os segredos ao projeto remoto, configure `ALLOWED_ORIGINS` com a origem HTTPS da aplicação publicada. Não publique o arquivo `.env`. A publicação exige uma sessão autorizada no Supabase e as credenciais reais, que não acompanham este repositório.

O `verify_jwt = false` em `config.toml` deixa a verificação explícita com o próprio handler, que exige um Bearer token e consulta `/auth/v1/user` antes de qualquer acesso aos dados. Ele verifica a participação na obra, consulta os registros com o JWT do usuário e verifica novamente a participação antes de gravar o histórico. As chaves `apikey` e o JWT de usuário têm funções distintas; consulte a [referência oficial de cabeçalhos de autenticação](https://supabase.com/docs/guides/functions/auth-headers).

## Contrato

`POST /functions/v1/ai-assistant` recebe JSON, o JWT do usuário no cabeçalho `Authorization: Bearer …` e a chave pública do projeto em `apikey`.

```json
{
  "project_id": "UUID da obra",
  "kind": "chat",
  "message": "Quais materiais ainda faltam?",
  "period": "week"
}
```

`kind` aceita `chat`, `summary` e `sketch`. `period` aceita `week` (últimos sete dias, incluindo hoje) e `month` (mês atual). O período é calculado no fuso `America/Sao_Paulo` e filtra o resumo. O chat consulta os registros recentes disponíveis de toda a obra e recebe até oito mensagens anteriores do próprio usuário naquela obra. Materiais são sempre consultados como situação atual, inclusive itens pendentes sem data de compra.

O esboço exige uma descrição dos ambientes/aberturas em `message` e:

```json
{
  "calculation": {
    "kind": "area",
    "inputs": { "length": 5, "width": 4 }
  }
}
```

Comprimento e largura estão em metros, devem ser maiores que zero e não podem exceder 10.000 m. Proprietários podem consultar chat/resumos; arquitetos/engenheiros e trabalhadores também podem gerar esboços.

Resposta de sucesso:

```json
{
  "content": "Resposta em texto simples.",
  "sources": [
    { "type": "materials", "id": "UUID do registro", "label": "Material: Tijolo" }
  ],
  "sketch": {
    "width": 100,
    "height": 100,
    "rooms": [{ "label": "Sala", "x": 0, "y": 0, "width": 100, "height": 100 }],
    "openings": [{ "label": "Janela", "x1": 30, "y1": 0, "x2": 50, "y2": 0 }]
  }
}
```

`sketch` aparece somente em esboços. As coordenadas são normalizadas entre 0 e 100, com até 12 ambientes e 24 aberturas; não são cotas técnicas. O front-end cria os elementos SVG a partir desses números e usa texto escapado para rótulos. A função nunca devolve SVG/HTML executável. O aviso de estudo conceitual e revisão profissional é anexado pelo servidor.

As fontes possíveis são `projects`, `materials`, `diary_entries`, `inspections`, `calculations` e `files`. IDs não presentes no contexto autorizado invalidam a resposta. Respostas factuais sem fontes são substituídas por uma mensagem de informação não encontrada. Isso reduz respostas sem fundamento, mas não garante a correção semântica de todas as conclusões do modelo.

O servidor grava a pergunta e a resposta em um único lote em `ai_messages`, com horários distintos para preservar a ordem. O histórico só pode ser consultado pelo seu autor, enquanto ele participa da obra. Apenas o servidor pode criar mensagens; clientes não podem forjar respostas do assistente. A geometria fica em `metadata.sketch`, e as medidas de entrada ficam em `metadata.calculation` na mensagem do usuário.

Erros retornam `{ "error": "Mensagem em português", "code": "código" }`, com HTTP 400/413/415 para entrada inválida, 401 para sessão inválida, 403 para acesso negado, 429 para limite, 502 para falha do provedor/saída inválida, 503 para configuração/banco indisponível e 504 para timeout. Detalhes internos e chaves não são devolvidos.

Os erros da OpenAI são classificados pelo status e pelos campos `error.code`/`error.type`, nunca pela mensagem bruta do provedor:

| Código devolvido | HTTP | Como resolver |
| --- | --- | --- |
| `provider_quota_exceeded` | 429 | Confira créditos, faturamento e limites de uso da conta, organização, projeto ou chave no painel da OpenAI. Repetir a solicitação sem corrigir o limite não resolve. Não inclui `Retry-After`. |
| `provider_rate_limited` | 429 | Limite temporário de solicitações. Aguarde o intervalo indicado antes de tentar novamente. |
| `provider_key_expired` | 503 | A chave da OpenAI expirou. Crie uma nova chave e atualize o segredo da função. |
| `provider_auth_error` | 503 | Confira a chave da OpenAI e as permissões do projeto. A sessão do usuário no Edifica continua válida. |
| `provider_model_error` | 503 | Confira o modelo configurado e as permissões da conta/chave para acessá-lo. |
| `provider_config_error` | 503 | Confira o modelo e os parâmetros enviados pela integração. |
| `provider_error` | 502 | Falha do provedor não identificada, inclusive resposta de erro inválida. Não presume que aguardar resolverá o problema. |
| `rate_limited` | 429 | Limite próprio do Edifica de 20 solicitações por usuário por hora; é separado dos limites da OpenAI. |

Quota inclui `insufficient_quota`, `billing_hard_limit_reached`, `credit_balance_exhausted` e limites de uso/gasto da organização, projeto ou chave. O tipo `insufficient_quota` também é reconhecido quando o código específico muda. Limites temporários reconhecem `rate_limit_exceeded`, `slow_down` ou o tipo `rate_limit_error`. Essa distinção segue a [documentação de erros da OpenAI](https://developers.openai.com/api/docs/guides/error-codes).

Para limites temporários, a função preserva `Retry-After` inteiro de 1 a 86.400 segundos. Se o cabeçalho estiver ausente, usa 60 segundos; valores inválidos, datas HTTP ou intervalos acima desse teto são omitidos, sem reduzir o intervalo recomendado pelo provedor. Não há novas tentativas automáticas. Veja a [orientação oficial sobre limites e novas tentativas](https://developers.openai.com/api/docs/guides/rate-limits).

## Limites e validação

- Limite atômico de 20 solicitações por usuário por hora, compartilhado por todas as obras. Falhas posteriores à reserva do limite também consomem uma solicitação.
- Corpo de até 16 KiB, mensagem de até 2.000 caracteres, 45 segundos para o provedor e 10 segundos por consulta ao Supabase.
- Até 40 registros recentes por tipo e aproximadamente 28 mil caracteres de contexto. Há aviso explícito quando a consulta é parcial; valores parciais não devem ser apresentados como totais da obra.
- Arquivos entram apenas com nome, descrição e tipo. Não existe leitura/OCR de PDFs ou fotos nesta versão.
- Não existem ferramentas externas de busca ou execução à disposição do modelo. As instruções separam os dados da obra das regras do assistente para reduzir injeções em descrições ou mensagens.
- A chamada à OpenAI usa `store: false`. Isso não substitui a política de retenção contratada com o provedor.

Execute os testes locais, sem chamadas pagas:

```sh
npm run test:ai
```

Equivalente direto: `node --test supabase/functions/ai-assistant/handler.test.mjs`. Os testes usam HTTP simulado e cobrem autenticação, acesso entre obras, troca de perfil, revogação durante a geração, limite de uso, fontes, esboços, persistência atômica, datas e falhas do provedor. A chamada real à OpenAI e a função publicada precisam ser verificadas após configurar as credenciais.
