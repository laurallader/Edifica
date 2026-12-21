# Publicação do Edifica

1. Crie um projeto no Supabase. Na pasta do Edifica, execute os comandos abaixo para vincular o projeto e aplicar as migrações. Substitua `SEU_PROJECT_REF` pelo identificador do projeto.

   ```sh
   npx supabase login
   npx supabase link --project-ref SEU_PROJECT_REF
   npx supabase db push
   ```

2. No painel do Supabase Auth, configure a **Site URL** com o endereço HTTPS do site. Adicione `https://seu-dominio/index.html` aos redirecionamentos permitidos e configure o envio de e-mails de confirmação e recuperação de senha.

3. Para ativar a IA, crie `supabase/functions/.env.production` com `OPENAI_API_KEY`, `OPENAI_MODEL` e `ALLOWED_ORIGINS=https://seu-dominio`. Use o domínio real do site, sem barra no final. Execute os dois comandos para configurar os segredos e publicar a função.

   ```sh
   npx supabase secrets set --env-file supabase/functions/.env.production
   npx supabase functions deploy ai-assistant
   ```

4. Na hospedagem do site, configure `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` com os dados do projeto remoto. Use `npm ci && npm run build` para gerar o site e publique a pasta `dist`. Preserve os seis caminhos `.html`.

   Para gerar o build remoto localmente, use `.env.production.local` com as duas variáveis públicas. Esse arquivo tem precedência sobre `.env.local` no build de produção. Não publique um build ainda configurado para `127.0.0.1`.

5. Na URL publicada, teste o login, a recuperação de senha, o acesso às obras, o envio de arquivos e a IA. Mantenha os arquivos `.env*` privados, exceto os exemplos. Refaça o build ao mudar a configuração pública.
