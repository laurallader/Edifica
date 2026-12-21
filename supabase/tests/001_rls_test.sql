-- Run with `supabase test db`. This test runs inside a rollback-only transaction.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(24);

insert into auth.users(id, email, raw_user_meta_data) values
  ('f0000000-0000-4000-8000-000000000001','edifica-test-admin@example.test','{"full_name":"Teste administrador"}'),
  ('f0000000-0000-4000-8000-000000000002','edifica-test-worker@example.test','{"full_name":"Teste trabalhador","role":"admin"}'),
  ('f0000000-0000-4000-8000-000000000003','edifica-test-owner@example.test','{"full_name":"Teste proprietário"}'),
  ('f0000000-0000-4000-8000-000000000004','edifica-test-other@example.test','{"full_name":"Outra obra"}');

select set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000001', true);
set local role authenticated;
create temporary table test_project as select * from public.create_project('Obra de teste','Residencial','Alvenaria');
grant select on test_project to authenticated;
select public.add_project_member((select id from test_project),'edifica-test-worker@example.test','worker');
select public.add_project_member((select id from test_project),'edifica-test-owner@example.test','owner');
select is((select count(*)::int from public.folders), 5, 'new project has the five interface folders');
select is((select count(*)::int from public.project_members), 3, 'members are created explicitly');
select throws_ok(
  $$select public.remove_project_member((select id from test_project),'f0000000-0000-4000-8000-000000000001')$$,
  '23514', 'A obra precisa de pelo menos um arquiteto/engenheiro.', 'last admin cannot be removed');
select throws_ok(
  $$select public.update_project_member((select id from test_project),'f0000000-0000-4000-8000-000000000001','worker')$$,
  '23514', 'A obra precisa de pelo menos um arquiteto/engenheiro.', 'last admin cannot be demoted');

select set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000002', true);
select is((select role from public.project_members where user_id=auth.uid()), 'worker', 'signup metadata cannot grant admin');
select throws_ok(
  $$select public.add_project_member((select id from test_project),'edifica-test-other@example.test','admin')$$,
  '42501', 'Somente o arquiteto/engenheiro pode gerenciar a equipe.', 'workers cannot add members');
select ok((select email is null from public.list_project_members((select id from test_project)) where role='admin'), 'worker cannot see teammate email');
select lives_ok(
  $$insert into public.materials(project_id,product,planned_quantity,unit) select id,'Cimento',40,'saco' from test_project$$,
  'workers can register materials');
select throws_ok(
  $$insert into public.materials(project_id,product,planned_quantity,unit,created_by)
    select id,'Falso',1,'un','f0000000-0000-4000-8000-000000000001' from test_project$$,
  '42501', 'new row violates row-level security policy for table "materials"', 'worker cannot forge author');
insert into public.calculations(project_id,title,environment,kind,inputs,result)
select id,'Área retangular','Sala','area','{"length":4.5,"width":3.2}','{"area":999}' from test_project;
select is((select (result->>'area')::numeric from public.calculations), 14.4::numeric, 'area calculated by database');
select is((select (result->>'perimeter')::numeric from public.calculations), 15.4::numeric, 'perimeter calculated by database');
select throws_ok(
  $$insert into public.calculations(project_id,title,environment,kind,inputs)
    select id,'Pintura','Sala','paint','{"walls":10,"openings":11}' from test_project$$,
  '23514', 'Portas e janelas não podem superar a área das paredes.', 'invalid measurements rejected');
select ok((select public.consume_ai_rate_limit(id) from test_project), 'first AI request allowed');
select throws_ok($$select * from public.ai_rate_limits$$, '42501', 'permission denied for table ai_rate_limits', 'client cannot tamper with AI counters');
select throws_ok(
  $$insert into public.ai_messages(project_id,user_id,role,kind,content)
    select id,auth.uid(),'assistant','chat','Resposta falsa' from test_project$$,
  '42501', 'permission denied for table ai_messages', 'client cannot forge assistant history');

select set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000003', true);
select is((select count(*)::int from public.materials), 1, 'owner can read materials');
select throws_ok(
  $$insert into public.materials(project_id,product,planned_quantity,unit) select id,'Não',1,'un' from test_project$$,
  '42501', 'new row violates row-level security policy for table "materials"', 'owner cannot register purchases');
with changed as (update public.materials set product='Não' returning id)
select is((select count(*)::int from changed), 0, 'owner cannot change records');

select set_config('request.jwt.claim.sub', 'f0000000-0000-4000-8000-000000000004', true);
select is((select count(*)::int from public.projects), 0, 'outsider cannot see project');
select is((select count(*)::int from public.materials), 0, 'outsider cannot see material');
select is((select count(*)::int from public.profiles), 1, 'outsider can only see own profile');
select throws_ok(
  $$select public.consume_ai_rate_limit((select id from test_project))$$,
  '42501', 'Você não participa desta obra.', 'outsider cannot invoke AI for project');

reset role;
select is((select public from storage.buckets where id='project-files'), false, 'storage bucket is private');
select is((select file_size_limit from storage.buckets where id='project-files'), 20971520::bigint, 'storage limit is 20 MiB');
select * from finish();
rollback;
