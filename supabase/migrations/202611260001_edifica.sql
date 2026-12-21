-- Edifica: projects are the tenant boundary. No demonstration records are inserted.
begin;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) between 1 and 120),
  created_at timestamptz not null default now()
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 160),
  category text not null default 'Obra residencial' check (char_length(btrim(category)) between 1 and 100),
  stage text not null default 'Planejamento' check (char_length(btrim(stage)) between 1 and 100),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('admin', 'worker', 'owner')),
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index project_members_user_idx on public.project_members(user_id, project_id);

create table public.materials (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  product text not null check (char_length(btrim(product)) between 1 and 200),
  planned_quantity numeric(14,3) not null check (planned_quantity > 0 and planned_quantity <= 1000000000),
  purchased_quantity numeric(14,3) not null default 0 check (purchased_quantity >= 0 and purchased_quantity <= 1000000000),
  unit text not null check (char_length(btrim(unit)) between 1 and 30),
  supplier text not null default '' check (char_length(supplier) <= 200),
  unit_price numeric(14,2) not null default 0 check (unit_price >= 0 and unit_price <= 1000000000),
  status text not null default 'Pendente' check (status in ('Pendente', 'Comprado', 'Entregue')),
  purchase_date date,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (id, project_id),
  check ((status = 'Pendente' and purchased_quantity = 0) or
         (status in ('Comprado', 'Entregue') and purchased_quantity > 0 and purchase_date is not null))
);
create index materials_project_idx on public.materials(project_id, created_at desc);

create table public.diary_entries (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  entry_date date not null default current_date,
  stage text not null check (char_length(btrim(stage)) between 1 and 100),
  description text not null check (char_length(btrim(description)) between 1 and 10000),
  status text not null default 'Em andamento' check (status in ('Em andamento', 'Concluída')),
  pending_issue text not null default '' check (char_length(pending_issue) <= 2000),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (id, project_id)
);
create index diary_project_date_idx on public.diary_entries(project_id, entry_date desc);

create table public.inspections (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 300),
  scheduled_date date not null default current_date,
  status text not null default 'Pendente' check (status in ('Pendente', 'Concluída', 'Com problema')),
  notes text not null default '' check (char_length(notes) <= 5000),
  completed_by uuid references public.profiles(id),
  completed_at timestamptz,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now()
);
create index inspections_project_date_idx on public.inspections(project_id, scheduled_date);

create table public.owner_comments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  diary_entry_id uuid not null,
  content text not null check (char_length(btrim(content)) between 1 and 3000),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  foreign key (diary_entry_id, project_id) references public.diary_entries(id, project_id) on delete cascade
);
create index comments_diary_idx on public.owner_comments(project_id, diary_entry_id, created_at);

create table public.folders (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (id, project_id),
  unique (project_id, name)
);

create table public.files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  folder_id uuid,
  diary_entry_id uuid,
  material_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 255),
  description text not null default '' check (char_length(description) <= 3000),
  storage_path text not null unique check (char_length(storage_path) <= 600),
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain', 'text/csv')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 20971520),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  foreign key (folder_id, project_id) references public.folders(id, project_id),
  foreign key (diary_entry_id, project_id) references public.diary_entries(id, project_id),
  foreign key (material_id, project_id) references public.materials(id, project_id),
  check (not (diary_entry_id is not null and material_id is not null)),
  check (split_part(storage_path, '/', 1) = project_id::text and
         split_part(storage_path, '/', 2) = created_by::text and
         storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}_[^/]+$')
);
create index files_project_idx on public.files(project_id, created_at desc);
create index files_folder_idx on public.files(folder_id);
create index files_diary_idx on public.files(diary_entry_id);
create index files_material_idx on public.files(material_id);

create table public.calculations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  environment text not null check (char_length(btrim(environment)) between 1 and 120),
  kind text not null check (kind in ('area', 'concrete', 'floor', 'paint')),
  inputs jsonb not null check (jsonb_typeof(inputs) = 'object'),
  result jsonb not null default '{}'::jsonb,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now()
);
create index calculations_project_idx on public.calculations(project_id, created_at desc);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  kind text not null check (kind in ('chat', 'summary', 'sketch')),
  content text not null check (char_length(content) between 1 and 100000),
  sources jsonb not null default '[]'::jsonb check (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources) <= 100),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object' and octet_length(metadata::text) <= 65536),
  created_at timestamptz not null default now()
);
create index ai_messages_user_project_idx on public.ai_messages(user_id, project_id, created_at desc);

create table public.ai_rate_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  request_count integer not null check (request_count between 1 and 20)
);

-- Membership helpers deliberately bypass RLS to avoid recursive policies. They
-- always derive the actor from the JWT, never from a caller-supplied user ID.
create function private.project_role(p_project_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select role from public.project_members where project_id = p_project_id and user_id = (select auth.uid());
$$;
create function private.can_edit(p_project_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.project_role(p_project_id) in ('admin', 'worker'), false);
$$;
create function private.visible_profile(p_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user_id = (select auth.uid()) or exists (
    select 1 from public.project_members mine join public.project_members theirs using (project_id)
    where mine.user_id = (select auth.uid()) and theirs.user_id = p_user_id
  );
$$;

-- Provision only a display name from signup metadata; metadata never assigns permissions.
create function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id, full_name)
  values (new.id, left(coalesce(nullif(btrim(new.raw_user_meta_data->>'full_name'), ''),
                               nullif(split_part(new.email, '@', 1), ''), 'Usuário'), 120));
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
for each row execute function private.handle_new_user();
insert into public.profiles(id, full_name)
select id, left(coalesce(nullif(btrim(raw_user_meta_data->>'full_name'), ''), nullif(split_part(email, '@', 1), ''), 'Usuário'), 120)
from auth.users on conflict (id) do nothing;

create function private.guard_record_identity()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.id is distinct from old.id or new.project_id is distinct from old.project_id or
     new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at then
    raise exception 'A obra e a autoria do registro não podem ser alteradas.' using errcode = '23514';
  end if;
  return new;
end;
$$;
create function private.guard_project_identity()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.id is distinct from old.id or new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at then
    raise exception 'A autoria da obra não pode ser alterada.' using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger guard_project_identity before update on public.projects
for each row execute function private.guard_project_identity();

create function private.touch_project()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.projects set updated_at = now() where id = coalesce(new.project_id, old.project_id);
  return null;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['materials','diary_entries','inspections','owner_comments','folders','files','calculations'] loop
    execute format('create trigger guard_identity before update on public.%I for each row execute function private.guard_record_identity()', t);
    execute format('create trigger touch_project after insert or update or delete on public.%I for each row execute function private.touch_project()', t);
  end loop;
end;
$$;

create function private.stamp_inspection()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'Pendente' then
    new.completed_by := null;
    new.completed_at := null;
  elsif tg_op = 'INSERT' or old.status is distinct from new.status then
    new.completed_by := auth.uid();
    new.completed_at := now();
  else
    new.completed_by := old.completed_by;
    new.completed_at := old.completed_at;
  end if;
  return new;
end;
$$;
create trigger stamp_inspection before insert or update on public.inspections
for each row execute function private.stamp_inspection();

-- Recompute all estimates in PostgreSQL, ignoring any result supplied by a client.
create function private.calculate_result()
returns trigger language plpgsql set search_path = '' as $$
declare
  a numeric; b numeric; c numeric;
  keys text[];
  k text;
begin
  keys := case new.kind
    when 'area' then array['length','width']
    when 'concrete' then array['length','width','height']
    when 'floor' then array['area','loss']
    when 'paint' then array['walls','openings']
    else null end;
  if keys is null or jsonb_typeof(new.inputs) <> 'object' then
    raise exception 'Tipo de cálculo inválido.' using errcode = '23514';
  end if;
  foreach k in array keys loop
    if not (new.inputs ? k) or jsonb_typeof(new.inputs->k) <> 'number' then
      raise exception 'Informe uma medida numérica para %.', k using errcode = '23514';
    end if;
    if (new.inputs->>k)::numeric < 0 or (new.inputs->>k)::numeric > 1000000 then
      raise exception 'Medida fora do intervalo permitido.' using errcode = '23514';
    end if;
  end loop;
  a := (new.inputs->>keys[1])::numeric;
  b := (new.inputs->>keys[2])::numeric;
  if a <= 0 then raise exception 'A medida principal deve ser maior que zero.' using errcode = '23514'; end if;
  if new.kind in ('area','concrete') and b <= 0 then
    raise exception 'A largura deve ser maior que zero.' using errcode = '23514';
  end if;
  case new.kind
    when 'area' then new.result := jsonb_build_object('area', a*b, 'perimeter', 2*(a+b), 'unit', 'm²');
    when 'concrete' then
      c := (new.inputs->>'height')::numeric;
      if c <= 0 then raise exception 'A altura deve ser maior que zero.' using errcode = '23514'; end if;
      new.result := jsonb_build_object('volume', a*b*c, 'unit', 'm³');
    when 'floor' then
      if b > 100 then raise exception 'A perda deve estar entre 0 e 100%%.' using errcode = '23514'; end if;
      new.result := jsonb_build_object('area', a*(1+b/100), 'unit', 'm²');
    when 'paint' then
      if b > a then raise exception 'Portas e janelas não podem superar a área das paredes.' using errcode = '23514'; end if;
      new.result := jsonb_build_object('area', a-b, 'unit', 'm²');
  end case;
  -- Keep only canonical numeric input fields.
  select jsonb_object_agg(key, value) into new.inputs from jsonb_each(new.inputs) where key = any(keys);
  return new;
end;
$$;
create trigger calculate_result before insert or update on public.calculations
for each row execute function private.calculate_result();

create function private.guard_file()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.storage_path is distinct from old.storage_path or
     new.mime_type is distinct from old.mime_type or new.size_bytes is distinct from old.size_bytes) then
    raise exception 'O arquivo enviado é imutável; envie um novo arquivo.' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' and not exists (
    select 1 from storage.objects where bucket_id = 'project-files' and name = new.storage_path
  ) then
    raise exception 'Envie o arquivo ao armazenamento antes de registrar seus dados.' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger guard_file before insert or update on public.files
for each row execute function private.guard_file();

-- All public application tables are protected; anon receives no table privileges.
do $$
declare t text;
begin
  foreach t in array array['profiles','projects','project_members','materials','diary_entries','inspections','owner_comments','folders','files','calculations','ai_messages','ai_rate_limits'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end;
$$;
grant select on public.profiles, public.projects, public.project_members, public.ai_messages to authenticated;
grant update (full_name) on public.profiles to authenticated;
grant update (name, category, stage) on public.projects to authenticated;
grant select, insert, update, delete on public.materials, public.diary_entries, public.inspections,
  public.owner_comments, public.folders, public.files, public.calculations to authenticated;

create policy profiles_read on public.profiles for select to authenticated using (private.visible_profile(id));
create policy profiles_update_self on public.profiles for update to authenticated
using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy projects_read on public.projects for select to authenticated using (private.project_role(id) is not null);
create policy projects_update_admin on public.projects for update to authenticated
using (private.project_role(id) = 'admin') with check (private.project_role(id) = 'admin');
create policy members_read on public.project_members for select to authenticated using (private.project_role(project_id) is not null);

do $$
declare t text;
begin
  foreach t in array array['materials','diary_entries','inspections','folders','files','calculations'] loop
    execute format('create policy member_read on public.%I for select to authenticated using (private.project_role(project_id) is not null)', t);
    execute format('create policy editor_insert on public.%I for insert to authenticated with check (private.can_edit(project_id) and created_by = (select auth.uid()))', t);
    execute format('create policy editor_update on public.%I for update to authenticated using (private.can_edit(project_id)) with check (private.can_edit(project_id))', t);
    execute format('create policy editor_delete on public.%I for delete to authenticated using (private.can_edit(project_id))', t);
  end loop;
end;
$$;
create policy comments_read on public.owner_comments for select to authenticated using (private.project_role(project_id) is not null);
create policy comments_insert_owner on public.owner_comments for insert to authenticated
with check (private.project_role(project_id) = 'owner' and created_by = (select auth.uid()));
create policy comments_update_self on public.owner_comments for update to authenticated
using (private.project_role(project_id) = 'owner' and created_by = (select auth.uid()))
with check (private.project_role(project_id) = 'owner' and created_by = (select auth.uid()));
create policy comments_delete_self_or_admin on public.owner_comments for delete to authenticated
using (private.project_role(project_id) = 'admin' or (private.project_role(project_id) = 'owner' and created_by = (select auth.uid())));
create policy ai_messages_read_self on public.ai_messages for select to authenticated
using (user_id = (select auth.uid()) and private.project_role(project_id) is not null);
-- No client write policy/grant for assistant messages or rate-limit counters.

create function public.create_project(p_name text, p_category text default 'Obra residencial', p_stage text default 'Planejamento')
returns public.projects language plpgsql security definer set search_path = '' as $$
declare result public.projects;
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  insert into public.projects(name, category, stage, created_by)
  values (btrim(p_name), btrim(p_category), btrim(p_stage), auth.uid()) returning * into result;
  insert into public.project_members(project_id, user_id, role) values (result.id, auth.uid(), 'admin');
  insert into public.folders(project_id, name, created_by)
  select result.id, n, auth.uid() from unnest(array['Medidas dos ambientes', 'Levantamentos do terreno', 'Plantas e referências', 'Fotos', 'Outros documentos']) n;
  return result;
end;
$$;

create function public.list_project_members(p_project_id uuid)
returns table(user_id uuid, full_name text, email text, role text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.project_role(p_project_id) is null then
    raise exception 'Você não participa desta obra.' using errcode = '42501';
  end if;
  return query select m.user_id, p.full_name,
    case when private.project_role(p_project_id) = 'admin' or m.user_id = auth.uid() then u.email::text else null::text end,
    m.role from public.project_members m join public.profiles p on p.id = m.user_id
    join auth.users u on u.id = m.user_id where m.project_id = p_project_id order by p.full_name;
end;
$$;

create function public.add_project_member(p_project_id uuid, p_email text, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare target_id uuid;
begin
  perform 1 from public.projects where id = p_project_id for update;
  if private.project_role(p_project_id) is distinct from 'admin' then
    raise exception 'Somente o arquiteto/engenheiro pode gerenciar a equipe.' using errcode = '42501';
  end if;
  if p_role not in ('admin', 'worker', 'owner') or p_role is null then
    raise exception 'Perfil inválido.' using errcode = '23514';
  end if;
  select id into target_id from auth.users where lower(email) = lower(btrim(p_email));
  if target_id is null then
    raise exception 'A pessoa precisa criar uma conta com este e-mail antes de entrar na equipe.' using errcode = 'P0001';
  end if;
  insert into public.project_members(project_id, user_id, role) values (p_project_id, target_id, p_role);
end;
$$;

create function public.update_project_member(p_project_id uuid, p_user_id uuid, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.projects where id = p_project_id for update;
  if private.project_role(p_project_id) is distinct from 'admin' then
    raise exception 'Somente o arquiteto/engenheiro pode gerenciar a equipe.' using errcode = '42501';
  end if;
  if p_role not in ('admin', 'worker', 'owner') or p_role is null then
    raise exception 'Perfil inválido.' using errcode = '23514';
  end if;
  if p_role <> 'admin' and exists (select 1 from public.project_members where project_id = p_project_id and user_id = p_user_id and role = 'admin')
    and (select count(*) from public.project_members where project_id = p_project_id and role = 'admin') <= 1 then
    raise exception 'A obra precisa de pelo menos um arquiteto/engenheiro.' using errcode = '23514';
  end if;
  update public.project_members set role = p_role where project_id = p_project_id and user_id = p_user_id;
  if not found then raise exception 'Pessoa não encontrada nesta obra.' using errcode = 'P0001'; end if;
end;
$$;

create function public.remove_project_member(p_project_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.projects where id = p_project_id for update;
  if private.project_role(p_project_id) is distinct from 'admin' then
    raise exception 'Somente o arquiteto/engenheiro pode gerenciar a equipe.' using errcode = '42501';
  end if;
  if exists (select 1 from public.project_members where project_id = p_project_id and user_id = p_user_id and role = 'admin')
    and (select count(*) from public.project_members where project_id = p_project_id and role = 'admin') <= 1 then
    raise exception 'A obra precisa de pelo menos um arquiteto/engenheiro.' using errcode = '23514';
  end if;
  delete from public.project_members where project_id = p_project_id and user_id = p_user_id;
  if not found then raise exception 'Pessoa não encontrada nesta obra.' using errcode = 'P0001'; end if;
end;
$$;

create function public.consume_ai_rate_limit(p_project_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare allowed boolean; bucket timestamptz := date_trunc('hour', clock_timestamp());
begin
  if auth.uid() is null or private.project_role(p_project_id) is null then
    raise exception 'Você não participa desta obra.' using errcode = '42501';
  end if;
  insert into public.ai_rate_limits(user_id, window_start, request_count)
  values (auth.uid(), bucket, 1)
  on conflict (user_id) do update set
    window_start = excluded.window_start,
    request_count = case when public.ai_rate_limits.window_start = excluded.window_start then public.ai_rate_limits.request_count + 1 else 1 end
  where public.ai_rate_limits.window_start <> excluded.window_start or public.ai_rate_limits.request_count < 20
  returning true into allowed;
  return coalesce(allowed, false);
end;
$$;

-- Private files: membership determines download access, not a public bucket URL.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('project-files', 'project-files', false, 20971520,
        array['image/jpeg','image/png','image/webp','application/pdf','text/plain','text/csv'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create function private.storage_project(p_path text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  return split_part(p_path, '/', 1)::uuid;
exception when invalid_text_representation then return null;
end;
$$;
create policy project_files_read on storage.objects for select to authenticated
using (bucket_id = 'project-files' and private.project_role(private.storage_project(name)) is not null);
create policy project_files_upload on storage.objects for insert to authenticated
with check (bucket_id = 'project-files' and private.can_edit(private.storage_project(name))
  and split_part(name, '/', 2) = (select auth.uid())::text
  and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}_[^/]+$');
create policy project_files_delete on storage.objects for delete to authenticated
using (bucket_id = 'project-files' and private.can_edit(private.storage_project(name)));
-- No UPDATE policy: use unique object paths, never upsert or overwrite an asset.

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.project_role(uuid), private.can_edit(uuid), private.visible_profile(uuid), private.storage_project(text) to authenticated, service_role;
revoke all on function public.create_project(text,text,text), public.list_project_members(uuid),
  public.add_project_member(uuid,text,text), public.update_project_member(uuid,uuid,text),
  public.remove_project_member(uuid,uuid), public.consume_ai_rate_limit(uuid) from public, anon;
grant execute on function public.create_project(text,text,text), public.list_project_members(uuid),
  public.add_project_member(uuid,text,text), public.update_project_member(uuid,uuid,text),
  public.remove_project_member(uuid,uuid), public.consume_ai_rate_limit(uuid) to authenticated;

commit;
