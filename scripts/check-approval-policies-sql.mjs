// 077(결재 조회 정책) 실행 검증 — 실제 Postgres(PGlite).
//   1) 040 원문 정책 그대로면 사용자 세션 조회가 무한 재귀(42P17)로 실패함을 재현
//   2) 077 적용 후 요청자·결재자·관리자·무관한 사용자가 각각 맞는 행만 본다(재귀 없음), 재적용(멱등)
//   3) 다른 결재 건 교차 조회(IDOR) 없음, 3단계 결재선, 071 RESTRICTIVE(비활성 사용자·비활성 관리자 0건)
//   4) 도우미 함수 소유자가 RLS 를 우회하지 못하면 077 이 조용히 틀리지 않고 적용을 중단
// 실행: PGLITE_MODULE_PATH=<@electric-sql/pglite 설치 경로>/dist/index.js node scripts/check-approval-policies-sql.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE_PATH).href);
const text = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const [REQUESTER, APPROVER, ADMIN, STRANGER, APPROVER2, INACTIVE, INACTIVE_ADMIN] = [U(1), U(2), U(3), U(4), U(5), U(6), U(7)];
const [REQ_A, REQ_B, REQ_C] = [U(50), U(51), U(52)];
let checks = 0;

const m040 = await text('supabase/migrations/040_approval_workflow.sql');
const m077 = await text('supabase/migrations/077_approval_read_policies.sql');

async function freshDb() {
  const db = new PGlite();
  await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to authenticated;
grant execute on function auth.uid() to authenticated;
create table public.users(id uuid primary key, role text, is_active boolean default true);
create table public.approval_requests(id uuid primary key, requester_id uuid references public.users(id), status text);
create table public.approval_steps(id uuid primary key default gen_random_uuid(), request_id uuid references public.approval_requests(id), approver_id uuid references public.users(id), step_order int);
alter table public.approval_requests enable row level security;
alter table public.approval_steps enable row level security;
grant select on public.users, public.approval_requests, public.approval_steps to authenticated;
insert into public.users values
  ('${REQUESTER}','user',true),('${APPROVER}','manager',true),('${ADMIN}','admin',true),('${STRANGER}','user',true),
  ('${APPROVER2}','manager',true),('${INACTIVE}','user',false),('${INACTIVE_ADMIN}','admin',false);
-- A: 요청자 → 3단계(요청자·결재자·결재자2) / B: 무관한 사용자의 건(결재자2만) / C: 비활성 사용자의 건(결재자)
insert into public.approval_requests values ('${REQ_A}','${REQUESTER}','pending'),('${REQ_B}','${STRANGER}','pending'),('${REQ_C}','${INACTIVE}','pending');
insert into public.approval_steps(request_id, approver_id, step_order) values
  ('${REQ_A}','${REQUESTER}',1),('${REQ_A}','${APPROVER}',2),('${REQ_A}','${APPROVER2}',3),
  ('${REQ_B}','${APPROVER2}',1),
  ('${REQ_C}','${APPROVER}',1);
`);
  for (const name of ['approval_requests_read', 'approval_steps_read']) {
    const start = m040.indexOf(`CREATE POLICY "${name}"`);
    await db.exec(m040.slice(start, m040.indexOf(');', start) + 2));
  }
  return db;
}

const asUser = (db) => async (sub, sql) => {
  await db.exec(`begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${sub}', true);`);
  try { return (await db.query(sql)).rows; } finally { await db.exec('rollback'); }
};

// ── 1) 040 원문: 세션 조회가 재귀로 실패
const db = await freshDb();
const as = asUser(db);
await assert.rejects(as(APPROVER, 'select id from public.approval_requests'), (e) => e.code === '42P17', '040 은 무한 재귀'); checks++;

// ── 2) 077 적용 + 재적용(멱등)
await db.exec(m077); await db.exec(m077); checks += 2;

const ids = async (sub, table, col = 'id') => (await as(sub, `select ${col} as v from public.${table} order by 1`)).map((r) => r.v);
const count = async (sub, table) => (await as(sub, `select count(*)::int as n from public.${table}`))[0].n;

assert.deepEqual(await ids(REQUESTER, 'approval_requests'), [REQ_A], '요청자는 자기 결재 건만'); checks++;
assert.deepEqual(await ids(APPROVER, 'approval_requests'), [REQ_A, REQ_C], '결재자는 자기가 결재선에 있는 건(040 은 s.request_id = s.id 로 못 봤음)'); checks++;
assert.deepEqual(await ids(APPROVER2, 'approval_requests'), [REQ_A, REQ_B], '3단계 결재자도 자기 건'); checks++;
assert.deepEqual(await ids(STRANGER, 'approval_requests'), [REQ_B], '무관한 사용자는 자기 건만(교차 IDOR 없음)'); checks++;
assert.equal(await count(ADMIN, 'approval_requests'), 3, '관리자는 전체'); checks++;

assert.equal(await count(REQUESTER, 'approval_steps'), 3, '요청자는 자기 건의 단계 전부(3단계)'); checks++;
assert.deepEqual(await ids(APPROVER, 'approval_steps', 'request_id'), [REQ_A, REQ_C], '결재자는 자기 단계만'); checks++;
assert.equal(await count(APPROVER2, 'approval_steps'), 2, '결재자2는 자기 단계만(A 의 다른 단계는 못 봄)'); checks++;
assert.deepEqual(await ids(STRANGER, 'approval_steps', 'request_id'), [REQ_B], '무관한 사용자는 자기 건 단계만'); checks++;
assert.equal(await count(ADMIN, 'approval_steps'), 5, '관리자는 단계 전체'); checks++;

const { rows } = await db.query(`select has_function_privilege('anon','public.approval_is_approver(uuid)','execute') as a,
  has_function_privilege('anon','public.approval_is_requester(uuid)','execute') as b`);
assert.equal(rows[0].a, false, 'anon 은 approval_is_approver 실행 불가'); checks++;
assert.equal(rows[0].b, false, 'anon 은 approval_is_requester 실행 불가'); checks++;

// ── 3) 071 RESTRICTIVE(활성 사용자) 와 AND
await db.exec(`
create function public.current_user_is_active() returns boolean language sql stable security definer set search_path = public
as $$ select coalesce((select u.is_active from public.users u where u.id = auth.uid()), false) is true $$;
grant execute on function public.current_user_is_active() to authenticated;
create policy active_user_required on public.approval_requests as restrictive for all to authenticated using ((select public.current_user_is_active()));
create policy active_user_required on public.approval_steps as restrictive for all to authenticated using ((select public.current_user_is_active()));
`);
assert.equal(await count(INACTIVE, 'approval_requests'), 0, '비활성 사용자는 자기 건도 못 봄'); checks++;
assert.equal(await count(INACTIVE_ADMIN, 'approval_requests'), 0, '비활성 관리자도 0건'); checks++;
assert.equal(await count(INACTIVE_ADMIN, 'approval_steps'), 0, '비활성 관리자 단계 0건'); checks++;
assert.deepEqual(await ids(APPROVER, 'approval_requests'), [REQ_A, REQ_C], '활성 결재자는 071 과 함께여도 그대로'); checks++;
await db.close();

// ── 4) 함수 소유자가 RLS 를 우회하지 못하면 적용 중단(조용히 0건이 되지 않게)
const db2 = await freshDb();
await db2.exec(`
create role owner_nobypass nologin;
create function public.approval_is_approver(p_request uuid) returns boolean language sql as $$ select false $$;
create function public.approval_is_requester(p_request uuid) returns boolean language sql as $$ select false $$;
alter function public.approval_is_approver(uuid) owner to owner_nobypass;
alter function public.approval_is_requester(uuid) owner to owner_nobypass;
`);
await assert.rejects(db2.exec(m077), /owner must bypass/, '우회 못 하는 소유자면 077 중단'); checks++;
await db2.exec('rollback').catch(() => {});
const { rows: pol } = await db2.query(`select qual from pg_policies where policyname = 'approval_requests_read'`);
assert.match(pol[0].qual, /approval_steps/, '중단되면 정책은 바뀌지 않는다(트랜잭션)'); checks++;
await db2.close();

console.log(`check-approval-policies-sql: ${checks} checks passed`);
