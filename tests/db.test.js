import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Execute the actual PostgreSQL migration in a real WASM PostgreSQL engine.
// auth/storage here model only the DB contracts. Run `supabase test db` as well
// against the full Supabase stack to validate the real platform integration.
const bootstrap = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create schema storage;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth, storage to authenticated, anon, service_role;
  grant execute on function auth.uid() to authenticated, anon, service_role;
  create table storage.buckets (id text primary key, name text not null, public boolean default false,
    file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
    name text not null, owner_id text, metadata jsonb default '{}', unique(bucket_id,name));
  alter table storage.objects enable row level security;
  grant select, insert, update, delete on storage.objects to authenticated;
  grant all on storage.objects, storage.buckets to service_role;
`;

const users = {
  admin: '10000000-0000-4000-8000-000000000001',
  worker: '10000000-0000-4000-8000-000000000002',
  owner: '10000000-0000-4000-8000-000000000003',
  outsider: '10000000-0000-4000-8000-000000000004',
};

async function login(db, name, role = 'authenticated') {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [name ? users[name] : '']);
  await db.exec(`set role ${role}`);
}
async function sqlFails(db, sql, params, code) {
  await assert.rejects(db.query(sql, params), (error) => {
    assert.equal(error.code, code, error.message);
    return true;
  });
}
const first = async (db, sql, params) => (await db.query(sql, params)).rows[0];

test('PostgreSQL migration, tenant boundaries, roles, storage and authoritative calculations', async (t) => {
  const db = new PGlite();
  try {
    await db.exec(bootstrap);
    await db.exec(await readFile(new URL('../supabase/migrations/202611260001_edifica.sql', import.meta.url), 'utf8'));
    for (const [name, id] of Object.entries(users)) {
      await db.query('insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,$3)',
        [id, `${name}@example.test`, { full_name: name, role: 'admin' }]);
    }
    await login(db, 'admin');
    const a = await first(db, "select * from public.create_project('Residência Alves','Obra residencial','Alvenaria')");
    await db.query("select public.add_project_member($1,'worker@example.test','worker')", [a.id]);
    await db.query("select public.add_project_member($1,'owner@example.test','owner')", [a.id]);
    await login(db, 'outsider');
    const b = await first(db, "select * from public.create_project('Reforma Edifício Centro','Reforma comercial','Elétrica')");

    await t.test('signup metadata never grants role; project creation is atomic', async () => {
      await login(db, 'worker');
      const memberships = (await db.query('select role from public.project_members where user_id = $1', [users.worker])).rows;
      assert.deepEqual(memberships, [{ role: 'worker' }]);
      assert.equal((await first(db, 'select count(*)::int as n from public.folders where project_id=$1', [a.id])).n, 5);
      assert.equal((await first(db, 'select count(*)::int as n from public.projects')).n, 1);
    });

    await t.test('anonymous callers cannot read tables or create projects', async () => {
      await login(db, null, 'anon');
      await sqlFails(db, 'select * from public.projects', [], '42501');
      await sqlFails(db, "select public.create_project('No','No','No')", [], '42501');
    });

    await t.test('membership and profile reads stay inside the actor’s projects', async () => {
      await login(db, 'worker');
      assert.equal((await first(db, 'select count(*)::int as n from public.projects where id=$1', [b.id])).n, 0);
      assert.equal((await first(db, 'select count(*)::int as n from public.profiles where id=$1', [users.outsider])).n, 0);
      const members = (await db.query('select * from public.list_project_members($1)', [a.id])).rows;
      assert.equal(members.length, 3);
      assert.equal(members.find(m => m.user_id === users.admin).email, null);
      assert.equal(members.find(m => m.user_id === users.worker).email, 'worker@example.test');
      await sqlFails(db, 'select * from public.list_project_members($1)', [b.id], '42501');
    });

    await t.test('workers and owners cannot grant or change membership', async () => {
      await login(db, 'worker');
      await sqlFails(db, "select public.add_project_member($1,'outsider@example.test','admin')", [a.id], '42501');
      await sqlFails(db, "update public.project_members set role='admin' where user_id=$1", [users.worker], '42501');
      await login(db, 'owner');
      await sqlFails(db, "select public.update_project_member($1,$2,'admin')", [a.id, users.owner], '42501');
    });

    await t.test('the final administrator cannot be demoted or removed', async () => {
      await login(db, 'admin');
      await sqlFails(db, "select public.update_project_member($1,$2,'worker')", [a.id, users.admin], '23514');
      await sqlFails(db, 'select public.remove_project_member($1,$2)', [a.id, users.admin], '23514');
      await sqlFails(db, "select public.add_project_member($1,'worker@example.test','superadmin')", [a.id], '23514');
    });

    let material, diary;
    await t.test('workers can write their own project but cannot spoof authors or another project', async () => {
      await login(db, 'worker');
      material = await first(db, `insert into public.materials(project_id, product, planned_quantity, unit)
        values ($1,'Tijolo 8 furos',3000,'un') returning *`, [a.id]);
      diary = await first(db, `insert into public.diary_entries(project_id,stage,description)
        values ($1,'Alvenaria','Levantadas as paredes da sala até 1,20 m.') returning *`, [a.id]);
      assert.equal(diary.created_by, users.worker);
      await sqlFails(db, "insert into public.materials(project_id,product,planned_quantity,unit) values ($1,'Fio',200,'m')", [b.id], '42501');
      await sqlFails(db, "insert into public.materials(project_id,product,planned_quantity,unit,created_by) values ($1,'Fio',200,'m',$2)", [a.id, users.admin], '42501');
      await sqlFails(db, 'update public.materials set created_by=$1 where id=$2', [users.admin, material.id], '23514');
      await sqlFails(db, 'update public.materials set project_id=$1 where id=$2', [b.id, material.id], '23514');
    });

    await t.test('owners read records, cannot mutate them, and may add only their own observations', async () => {
      await login(db, 'owner');
      assert.equal((await first(db, 'select count(*)::int as n from public.materials')).n, 1);
      await sqlFails(db, "insert into public.materials(project_id,product,planned_quantity,unit) values ($1,'Cimento',40,'saco')", [a.id], '42501');
      const update = await db.query("update public.diary_entries set description='Mudança' where id=$1 returning id", [diary.id]);
      assert.equal(update.rows.length, 0);
      const comment = await first(db, "insert into public.owner_comments(project_id,diary_entry_id,content) values ($1,$2,'Podemos conferir a altura da janela?') returning *", [a.id, diary.id]);
      assert.equal(comment.created_by, users.owner);
      await sqlFails(db, "insert into public.owner_comments(project_id,diary_entry_id,content,created_by) values ($1,$2,'Falso',$3)", [a.id, diary.id, users.admin], '42501');
      await db.query('delete from public.owner_comments where id=$1', [comment.id]);
    });

    await t.test('inspection completion identity and time are server-controlled', async () => {
      await login(db, 'worker');
      const inspection = await first(db, "insert into public.inspections(project_id,title) values ($1,'Prumo e nível das paredes') returning id", [a.id]);
      const completed = await first(db, "update public.inspections set status='Concluída',completed_by=$1,completed_at='2000-01-01' where id=$2 returning *", [users.admin, inspection.id]);
      assert.equal(completed.completed_by, users.worker);
      assert.ok(new Date(completed.completed_at).getFullYear() > 2020);
      const pending = await first(db, "update public.inspections set status='Pendente' where id=$1 returning completed_by,completed_at", [inspection.id]);
      assert.deepEqual(pending, { completed_by: null, completed_at: null });
    });

    await t.test('all four formulas are recomputed and forged results discarded', async () => {
      await login(db, 'worker');
      const cases = [
        ['area', { length: 4.5, width: 3.2 }, { area: 14.4, perimeter: 15.4, unit: 'm²' }],
        ['concrete', { length: 5, width: 0.2, height: 0.4 }, { volume: 0.4, unit: 'm³' }],
        ['floor', { area: 14.4, loss: 10 }, { area: 15.84, unit: 'm²' }],
        ['paint', { walls: 38, openings: 5.6 }, { area: 32.4, unit: 'm²' }],
      ];
      for (const [kind, inputs, expected] of cases) {
        const actual = await first(db, `insert into public.calculations(project_id,title,environment,kind,inputs,result)
          values ($1,'Cálculo','Sala',$2,$3,'{"forged":true}') returning result`, [a.id, kind, inputs]);
        assert.deepEqual(actual.result, expected);
      }
      for (const [kind, inputs] of [
        ['area', { length: -1, width: 2 }], ['area', { length: 3 }],
        ['area', { length: 'Infinity', width: 2 }], ['area', { length: 0, width: 3 }],
        ['floor', { area: 14.4, loss: 101 }], ['paint', { walls: 10, openings: 11 }],
      ]) {
        await sqlFails(db, `insert into public.calculations(project_id,title,environment,kind,inputs)
          values ($1,'Inválido','Sala',$2,$3)`, [a.id, kind, inputs], '23514');
      }
    });

    let objectPath, file;
    await t.test('storage enforces membership, current uploader, and immutable objects', async () => {
      await login(db, 'worker');
      objectPath = `${a.id}/${users.worker}/20000000-0000-4000-8000-000000000001_medidas-sala.jpg`;
      await db.query("insert into storage.objects(bucket_id,name) values ('project-files',$1)", [objectPath]);
      await sqlFails(db, "insert into storage.objects(bucket_id,name) values ('project-files',$1)", [`${b.id}/${users.worker}/20000000-0000-4000-8000-000000000002_fora.jpg`], '42501');
      await sqlFails(db, "insert into storage.objects(bucket_id,name) values ('project-files',$1)", [`${a.id}/${users.admin}/20000000-0000-4000-8000-000000000002_falso.jpg`], '42501');
      assert.equal((await db.query('update storage.objects set metadata=\'{"changed":true}\' where name=$1 returning id', [objectPath])).rows.length, 0);
      await login(db, 'owner');
      assert.equal((await first(db, 'select count(*)::int as n from storage.objects')).n, 1);
      await sqlFails(db, "insert into storage.objects(bucket_id,name) values ('project-files',$1)", [`${a.id}/${users.owner}/20000000-0000-4000-8000-000000000003_no.jpg`], '42501');
      await login(db, 'outsider');
      assert.equal((await first(db, 'select count(*)::int as n from storage.objects')).n, 0);
    });

    await t.test('file metadata requires a real upload and rejects links across projects', async () => {
      await login(db, 'outsider');
      const foreignFolder = await first(db, 'select id from public.folders where project_id=$1 limit 1', [b.id]);
      await login(db, 'worker');
      await sqlFails(db, `insert into public.files(project_id,name,storage_path,mime_type,size_bytes)
        values ($1,'missing.jpg',$2,'image/jpeg',100)`, [a.id, `${a.id}/${users.worker}/20000000-0000-4000-8000-000000000099_missing.jpg`], '23514');
      await sqlFails(db, `insert into public.files(project_id,folder_id,name,storage_path,mime_type,size_bytes)
        values ($1,$2,'medidas.jpg',$3,'image/jpeg',100)`, [a.id, foreignFolder.id, objectPath], '23503');
      file = await first(db, `insert into public.files(project_id,diary_entry_id,name,storage_path,mime_type,size_bytes)
        values ($1,$2,'medidas-sala.jpg',$3,'image/jpeg',100) returning *`, [a.id, diary.id, objectPath]);
      await sqlFails(db, 'delete from public.diary_entries where id=$1', [diary.id], '23503');
      await sqlFails(db, "update public.files set storage_path=storage_path || '.pdf' where id=$1", [file.id], '23514');
    });

    await t.test('AI history cannot be forged, is private per actor, and counters are server-only', async () => {
      await login(db, 'worker');
      await sqlFails(db, "insert into public.ai_messages(project_id,user_id,role,kind,content) values ($1,$2,'assistant','chat','Fake')", [a.id, users.worker], '42501');
      await sqlFails(db, 'select * from public.ai_rate_limits', [], '42501');
      await login(db, null, 'service_role');
      await db.query("insert into public.ai_messages(project_id,user_id,role,kind,content) values ($1,$2,'assistant','chat','Resposta')", [a.id, users.worker]);
      await login(db, 'worker');
      assert.equal((await first(db, 'select count(*)::int as n from public.ai_messages')).n, 1);
      await login(db, 'admin');
      assert.equal((await first(db, 'select count(*)::int as n from public.ai_messages')).n, 0);
    });

    await t.test('AI limits permit 20 requests then reject, and do not leak across tenants', async () => {
      await login(db, 'worker');
      for (let i = 0; i < 20; i++) {
        assert.equal((await first(db, 'select public.consume_ai_rate_limit($1) as allowed', [a.id])).allowed, true);
      }
      assert.equal((await first(db, 'select public.consume_ai_rate_limit($1) as allowed', [a.id])).allowed, false);
      await sqlFails(db, 'select public.consume_ai_rate_limit($1)', [b.id], '42501');
      await login(db, 'owner');
      assert.equal((await first(db, 'select public.consume_ai_rate_limit($1) as allowed', [a.id])).allowed, true);
    });

    await t.test('removing membership immediately revokes records, AI history and object access', async () => {
      await login(db, 'admin');
      await db.query('select public.remove_project_member($1,$2)', [a.id, users.worker]);
      await login(db, 'worker');
      for (const table of ['projects', 'materials', 'diary_entries', 'files', 'ai_messages']) {
        assert.equal((await first(db, `select count(*)::int as n from public.${table}`)).n, 0, table);
      }
      assert.equal((await first(db, 'select count(*)::int as n from storage.objects')).n, 0);
      await sqlFails(db, 'select public.consume_ai_rate_limit($1)', [a.id], '42501');
    });

    await t.test('editors delete storage before metadata and then dependent records', async () => {
      await login(db, 'admin');
      await db.query('delete from storage.objects where name=$1', [objectPath]);
      await db.query('delete from public.files where id=$1', [file.id]);
      await db.query('delete from public.diary_entries where id=$1', [diary.id]);
      assert.equal((await first(db, 'select count(*)::int as n from public.files')).n, 0);
    });
  } finally {
    await db.close();
  }
});
