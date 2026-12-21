# Banco de dados e permissões

A migração `supabase/migrations/202611260001_edifica.sql` cria o banco PostgreSQL do Edifica. A obra (`project_id`) é a fronteira de acesso. Não são cadastradas obras, pessoas, compras ou resultados fictícios.

## Tabelas

Todas as chaves `id` são UUIDs. `created_at` e `updated_at` são `timestamptz`. Datas do diário, inspeção e compra são `date`; o cliente informa o dia civil escolhido pelo usuário. Todas as tabelas públicas têm RLS habilitado.

| Tabela | Campos | Regras principais |
| --- | --- | --- |
| `profiles` | `id`, `full_name`, `created_at` | `id` referencia `auth.users`. Criado pelo gatilho de cadastro. O nome exibido pode vir de `full_name` nos metadados; permissões nunca vêm desses metadados. |
| `projects` | `id`, `name`, `category`, `stage`, `created_by`, `created_at`, `updated_at` | Criação por RPC, vinculando o criador como administrador na mesma transação. Alterações nos registros atualizam `updated_at`. |
| `project_members` | `project_id`, `user_id`, `role`, `created_at` | Chave composta; papel por obra: `admin`, `worker`, `owner`. Escritas somente pelas RPCs de equipe. |
| `materials` | `id`, `project_id`, `product`, `planned_quantity`, `purchased_quantity`, `unit`, `supplier`, `unit_price`, `status`, `purchase_date`, `created_by`, `created_at` | Quantidade com 3 casas decimais, valor unitário com 2. Unidades livres da interface, como `saco`, `m`, `un`. Situações `Pendente`, `Comprado`, `Entregue`. |
| `diary_entries` | `id`, `project_id`, `entry_date`, `stage`, `description`, `status`, `pending_issue`, `created_by`, `created_at` | Situações `Em andamento` ou `Concluída`; pendência é texto separado da descrição. |
| `inspections` | `id`, `project_id`, `title`, `scheduled_date`, `status`, `notes`, `completed_by`, `completed_at`, `created_by`, `created_at` | Situações `Pendente`, `Concluída`, `Com problema`. O banco determina quem concluiu e quando; voltar para pendente limpa esses campos. |
| `owner_comments` | `id`, `project_id`, `diary_entry_id`, `content`, `created_by`, `created_at` | Observação do proprietário separada do registro do diário. O vínculo composto impede comentários em diário de outra obra. |
| `folders` | `id`, `project_id`, `name`, `created_by`, `created_at` | Nome único dentro de cada obra. Pasta com arquivos não pode ser excluída. |
| `files` | `id`, `project_id`, `folder_id`, `diary_entry_id`, `material_id`, `name`, `description`, `storage_path`, `mime_type`, `size_bytes`, `created_by`, `created_at` | Metadados de documentos, fotos do diário e comprovantes. Pasta, diário e material precisam pertencer à mesma obra. Não associa simultaneamente diário e compra. |
| `calculations` | `id`, `project_id`, `title`, `environment`, `kind`, `inputs`, `result`, `created_by`, `created_at` | JSONs de entrada/resultado; o banco valida as medidas e recalcula o resultado. |
| `ai_messages` | `id`, `project_id`, `user_id`, `role`, `kind`, `content`, `sources`, `metadata`, `created_at` | Histórico privado de cada usuário dentro de uma obra. `role`: `user`/`assistant`; `kind`: `chat`/`summary`/`sketch`. Somente a função de servidor grava respostas. `metadata` guarda dados estruturados, como geometria do esboço. |
| `ai_rate_limits` | `user_id`, `window_start`, `request_count` | Contador atômico, sem acesso direto pelo navegador. Limite de 20 solicitações por usuário por hora, somando todas as obras. |

`created_by` tem valor padrão `auth.uid()`. Políticas rejeitam autoria de outro usuário na criação. Gatilhos impedem alterar `id`, `project_id`, `created_by` e `created_at` de registros existentes. Campos numéricos e textos têm limites no banco, além da validação de interface.

Uma compra pendente tem quantidade comprada zero. Uma compra com situação `Comprado` ou `Entregue` exige quantidade comprada positiva e data da compra. O gasto é `purchased_quantity × unit_price`, preservando a distinção entre planejado e comprado da interface.

## Perfis e autorização

| Ação | Arquiteto/Engenheiro (`admin`) | Trabalhador (`worker`) | Proprietário (`owner`) |
| --- | --- | --- | --- |
| Consultar dados e arquivos da obra | Sim | Sim | Sim |
| Cadastrar/editar/excluir compras, diário, inspeções, cálculos, pastas e arquivos | Sim | Sim | Não |
| Adicionar observação do proprietário | Não | Não | Sim |
| Editar a própria observação | Não | Não | Sim |
| Excluir observação | Qualquer observação da obra | Não | Somente a própria |
| Alterar nome, categoria e etapa da obra | Sim | Não | Não |
| Gerenciar a equipe da obra | Sim | Não | Não |
| Resumo e conversa com IA | Sim | Sim | Sim |
| Criar esboço com IA | Sim | Sim | Não (validado pela função de servidor) |
| Consultar histórico de IA de outra pessoa | Não | Não | Não |

Qualquer conta autenticada pode criar sua própria obra e se torna administradora somente dessa nova obra. Não existe administrador global no navegador. O proprietário pode conferir valores, arquivos, inspeções e cálculos, mas não alterar o registro de outra pessoa.

Nomes de integrantes são visíveis para quem compartilha uma obra. E-mails são retornados pela RPC somente para administradores ou para o próprio titular. Os dados da sessão do Supabase Auth determinam a identidade; mudar controles visuais ou `localStorage` não concede acesso.

## RPCs públicas

| Função | Parâmetros | Retorno / comportamento |
| --- | --- | --- |
| `create_project` | `p_name text`, `p_category text = 'Obra residencial'`, `p_stage text = 'Planejamento'` | Registro `projects`; cria a obra, o vínculo de administrador e as cinco pastas iniciais na mesma transação. |
| `list_project_members` | `p_project_id uuid` | Lista `{ user_id, full_name, email, role }`; exige participação. E-mail pode ser `null`. |
| `add_project_member` | `p_project_id uuid`, `p_email text`, `p_role text` | `void`; exige administrador e conta já cadastrada com esse e-mail. Não envia e-mail nem convite externo. |
| `update_project_member` | `p_project_id uuid`, `p_user_id uuid`, `p_role text` | `void`; exige administrador e preserva ao menos um administrador. |
| `remove_project_member` | `p_project_id uuid`, `p_user_id uuid` | `void`; exige administrador e preserva ao menos um administrador. A remoção revoga acesso às tabelas e a novas leituras do Storage. |
| `consume_ai_rate_limit` | `p_project_id uuid` | `boolean`; exige participação, consome uma solicitação e retorna `false` se o limite horário foi atingido. |

As operações de equipe bloqueiam a linha da obra antes de alterar vínculos, serializando alterações concorrentes. Clientes não podem escrever diretamente em `project_members`. `anon` não recebe acesso às tabelas ou RPCs. As funções `SECURITY DEFINER` têm `search_path` fixo e acesso de execução restrito. Helpers de RLS ficam no schema `private`, que não é exposto pela API.

As pastas iniciais preservam os nomes da interface: Medidas dos ambientes; Levantamentos do terreno; Plantas e referências; Fotos; Outros documentos.

## Cálculos

| `kind` | `inputs` | `result` calculado no banco |
| --- | --- | --- |
| `area` | `{ "length": 4.5, "width": 3.2 }` | `{ "area": 14.4, "perimeter": 15.4, "unit": "m²" }` |
| `concrete` | `{ "length": 5, "width": 0.2, "height": 0.4 }` | `{ "volume": 0.4, "unit": "m³" }` |
| `floor` | `{ "area": 14.4, "loss": 10 }` | `{ "area": 15.84, "unit": "m²" }` |
| `paint` | `{ "walls": 38, "openings": 5.6 }` | `{ "area": 32.4, "unit": "m²" }` |

O gatilho descarta resultados enviados pelo navegador, exige números JSON finitos, medidas principais positivas, perda de 0 a 100% e vãos menores ou iguais à área das paredes. Valores máximos de entrada são 1.000.000. Campos adicionais em `inputs` são removidos. Os resultados são estimativas geométricas e de material da interface, sem dimensionamento estrutural.

## Storage privado

O bucket `project-files` é privado, limitado a 20 MiB por arquivo, aceitando JPEG, PNG, WebP, PDF, TXT e CSV. O caminho é `projectId/userId/uuid_nome-do-arquivo`. Apenas administradores e trabalhadores da obra podem enviar, sempre no prefixo do próprio usuário. Qualquer participante atual pode ler; administradores e trabalhadores podem excluir arquivos da obra. Não existe política de sobrescrita (`UPDATE`); cada envio recebe caminho novo.

O fluxo é upload no Storage → inserção em `files`. Um gatilho recusa metadados sem objeto existente. Se a inserção falhar, o cliente deve remover o upload para compensar. Para excluir, o cliente remove primeiro o objeto e depois os metadados; se a segunda etapa falhar, repetir a exclusão conclui a limpeza. Exclua anexos antes de apagar seu diário, compra ou pasta. Não se apagam linhas de `storage.objects` diretamente pela aplicação: uploads e exclusões passam pela API do Storage, que também gerencia o objeto físico.

Downloads usam URL assinada de curta duração, produzida após a autorização atual do Storage. Uma URL já assinada pode continuar válida até expirar, mesmo após remoção da equipe; por isso a validade deve ser curta. Nunca use `getPublicUrl` para esses arquivos.

## Verificação

- `node --test tests/db.test.js` executa a migração real em PostgreSQL via PGlite, com schemas `auth`/`storage` de teste. Verifica políticas por papel, isolamento de obras, autoria, histórico privado, revogação de acesso, uploads, vínculos de arquivos, integridade da equipe e fórmulas.
- `supabase test db` executa `supabase/tests/001_rls_test.sql` contra a instalação real do Supabase, em transação revertida ao final.
- O teste PGlite não substitui a verificação das APIs HTTP de Auth e Storage. Os testes SQL não chamam o provedor de IA.

Referências oficiais usadas: [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security), [Storage Access Control](https://supabase.com/docs/guides/storage/security/access-control), [Database Functions](https://supabase.com/docs/guides/database/functions) e [CLI Config](https://supabase.com/docs/guides/local-development/cli/config).
