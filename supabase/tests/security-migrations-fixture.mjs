// scripts/check-security-migrations-sql.mjs 의 고정 환경(fixture)·도우미 — Supabase 흉내 + 운영 테이블 정의(FK 동작 원본과 같게)
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);
export const text = (p) => readFile(new URL(p, root), 'utf8');
export const mig = (n) => text(`supabase/migrations/${n}.sql`);
export const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
export const OWNER = U(1), OTHER = U(2), ADMIN = U(3), BOSS = U(4), INACTIVE = U(5), LEDGER = U(6);
export const VEC = (x) => `[${Array(1536).fill(x).join(',')}]`;

export async function buildFixture(db) {
  await db.exec(`
create extension if not exists vector;
create extension if not exists "uuid-ossp";
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema public to anon, authenticated, service_role;
-- Supabase 기본 권한: public 의 새 테이블·함수·시퀀스는 anon·authenticated·service_role 에 ALL
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

create function public.handle_updated_at() returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
create table public.departments(id uuid primary key default uuid_generate_v4(), name text);
-- users: 074 preflight 가 기대하는 운영 칼럼 20개(schema.sql + 006·007·015·016·026·030·039 + 운영에서 추가된 is_active·memo_lock_hash)
create table public.users (
  id uuid primary key references auth.users on delete cascade,
  email text unique not null, name text not null,
  department_id uuid references public.departments(id) on delete set null,
  role text not null default 'user', avatar_url text, created_at timestamptz not null default now(),
  position text not null default '', signature_path text, hire_date date, phone text,
  resident_no text, address text, sidebar_menus jsonb default '[]', account_lock_hash text,
  manager_user_id uuid references public.users(id) on delete set null, rank_level int, rank_title text,
  is_active boolean default true, memo_lock_hash text
);
alter table public.users enable row level security;
create policy users_select on public.users for select to authenticated using (true);
create policy users_update_self on public.users for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create table public.audit_logs(id uuid primary key default gen_random_uuid(), user_id uuid, action text, target_type text, target_id uuid, details jsonb);
create table public.templates(id uuid primary key default uuid_generate_v4(), name text not null, content text);
create table public.files (
  id uuid primary key default uuid_generate_v4(), name text not null, type text, size bigint default 0,
  department_id uuid references public.departments(id) on delete set null,
  uploaded_by uuid references public.users(id) on delete set null,
  status text not null default 'completed', storage_path text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.file_chunks (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.files(id) on delete cascade,
  content text not null, chunk_index integer not null default 0, embedding vector(1536),
  token_count integer default 0, created_at timestamptz not null default now()
);
-- documents: schema.sql + 008(parent_id SET NULL) + 025(origin_document_id SET NULL) + storage_path(054 보호 대상)
create table public.documents (
  id uuid primary key default uuid_generate_v4(), title text not null, content text,
  template_id uuid references public.templates(id) on delete set null,
  source_file_ids uuid[] default '{}', instructions text,
  status text not null default 'completed',
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  parent_id uuid references public.documents(id) on delete set null,
  version_number int not null default 1,
  origin_document_id uuid references public.documents(id) on delete set null,
  origin_context text, storage_path text
);
alter table public.documents enable row level security;
create policy documents_select on public.documents for select to authenticated using (created_by = auth.uid());
create policy documents_insert on public.documents for insert to authenticated with check (created_by = auth.uid());
-- 대표 RLS 테이블(071 회귀 확인용): 기존 permissive 소유자 정책
create table public.rls_probe(id serial primary key, owner uuid not null, note text);
alter table public.rls_probe enable row level security;
create policy rls_probe_owner on public.rls_probe for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
`);
  // 실제 마이그레이션 원문
  for (const n of ['013_meeting_todos', '028_local_file_sync', '034_bulk_transfer', '041_fixed_expenses',
    '043_fixed_expense_balance', '044_monthly_expenses', '040_approval_workflow', '045_attendance_leave',
    '046_leave_policy', '047_leave_workflow', '048_leave_approval_commands', '049_attendance_heartbeat_version',
    '059_document_input_values', '066_leave_functions_read_input_values', '069_admin_only_locked_document_delete']) {
    try { await db.exec(await mig(n)); } catch (e) { throw new Error(`fixture ${n}: ${e.message}`); }
  }
  // 기본 사용자
  await db.exec(`
insert into auth.users values ('${OWNER}'),('${OTHER}'),('${ADMIN}'),('${BOSS}'),('${INACTIVE}'),('${LEDGER}');
insert into public.users(id,email,name,role,is_active,phone,resident_no,hire_date,account_lock_hash,memo_lock_hash) values
 ('${OWNER}','o@x','작성자','user',true,'010','900101-1******','2020-01-01','h1','h2'),
 ('${OTHER}','t@x','타인','user',true,null,null,null,null,null),
 ('${ADMIN}','a@x','관리자','admin',true,null,null,null,null,null),
 ('${BOSS}','b@x','팀장','user',true,null,null,null,null,null),
 ('${INACTIVE}','i@x','퇴사자','user',false,null,null,null,null,null),
 ('${LEDGER}','l@x','장부주인','admin',true,null,null,null,null,null);
`);
}

export function makeHelpers(db, ok) {
  // 트랜잭션 한 건 — 무엇을 하든 rollback(케이스 격리)
  async function tx(fn) {
    await db.exec('begin');
    try { return await fn(); } finally { await db.exec('rollback'); }
  }
  // tx 안에서 역할·JWT sub 를 바꿔 실행. 실패해도 savepoint 로 트랜잭션을 살린다
  async function q(sql, params = [], { role, sub = '' } = {}) {
    await db.exec('savepoint sp');
    try {
      await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [sub]);
      if (role) await db.exec(`set local role ${role}`);
      const r = await db.query(sql, params);
      await db.exec('reset role; release savepoint sp');
      return r;
    } catch (e) {
      await db.exec('rollback to savepoint sp; reset role');
      throw e;
    }
  }
  async function fails(promise, { code, detail, message }, label) {
    let err;
    try { await promise; } catch (e) { err = e; }
    assert.ok(err, `${label}: 거부되어야 하는데 통과`);
    if (code) assert.equal(err.code, code, `${label}: code ${err.code} (${err.message}) ≠ ${code}`);
    if (detail !== undefined) assert.equal(err.detail ?? null, detail, `${label}: detail ${err.detail} ≠ ${detail}`);
    if (message) assert.match(err.message, message, `${label}: message ${err.message}`);
    ok();
    return err;
  }
  const one = async (sql, params, opts) => (await q(sql, params, opts)).rows[0];
  return { tx, q, fails, one };
}
