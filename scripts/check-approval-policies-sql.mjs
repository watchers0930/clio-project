// 077(결재 조회 정책) 실행 검증 — 실제 Postgres(PGlite).
//   1) 040 원문 정책 그대로면 사용자 세션 조회가 무한 재귀(42P17)로 실패함을 재현
//   2) 077 적용 후 요청자·결재자·관리자·무관한 사용자가 각각 맞는 행만 본다(재귀 없음), 재적용(멱등)
// 실행: PGLITE_MODULE_PATH=<@electric-sql/pglite 설치 경로>/dist/index.js node scripts/check-approval-policies-sql.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE_PATH).href);
const db = new PGlite();
const text = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const [REQUESTER, APPROVER, ADMIN, STRANGER] = [U(1), U(2), U(3), U(4)];
let checks = 0;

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
insert into public.users values ('${REQUESTER}','user',true),('${APPROVER}','manager',true),('${ADMIN}','admin',true),('${STRANGER}','user',true);
insert into public.approval_requests values ('${U(50)}','${REQUESTER}','pending');
insert into public.approval_steps(request_id, approver_id, step_order) values ('${U(50)}','${REQUESTER}',1),('${U(50)}','${APPROVER}',2);
`);
// 040 원문 정책(저장소 그대로)
const m040 = await text('supabase/migrations/040_approval_workflow.sql');
for (const name of ['approval_requests_read', 'approval_steps_read']) {
  const start = m040.indexOf(`CREATE POLICY "${name}"`);
  await db.exec(m040.slice(start, m040.indexOf(');', start) + 2));
}

async function asUser(sub, sql) {
  await db.exec(`begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${sub}', true);`);
  try { return (await db.query(sql)).rows; } finally { await db.exec('rollback'); }
}

// 1) 040 원문: 세션 조회가 재귀로 실패
await assert.rejects(asUser(APPROVER, 'select id from public.approval_requests'), (e) => e.code === '42P17', '040 은 무한 재귀'); checks++;

// 2) 077 적용 + 재적용
const m077 = await text('supabase/migrations/077_approval_read_policies.sql');
await db.exec(m077); await db.exec(m077); checks += 2;

const count = async (sub, table) => (await asUser(sub, `select count(*)::int as n from public.${table}`))[0].n;
assert.equal(await count(REQUESTER, 'approval_requests'), 1, '요청자는 자기 결재 건'); checks++;
assert.equal(await count(APPROVER, 'approval_requests'), 1, '결재자도 결재 건(040 은 s.request_id = s.id 로 못 봤음)'); checks++;
assert.equal(await count(ADMIN, 'approval_requests'), 1, '관리자'); checks++;
assert.equal(await count(STRANGER, 'approval_requests'), 0, '무관한 사용자는 못 봄'); checks++;
assert.equal(await count(REQUESTER, 'approval_steps'), 2, '요청자는 자기 건의 단계 전부'); checks++;
assert.equal(await count(APPROVER, 'approval_steps'), 1, '결재자는 자기 단계'); checks++;
assert.equal(await count(STRANGER, 'approval_steps'), 0, '무관한 사용자는 단계도 못 봄'); checks++;
// 도우미 함수는 anon 실행 불가
const { rows } = await db.query(`select has_function_privilege('anon','public.approval_is_approver(uuid)','execute') as a`);
assert.equal(rows[0].a, false); checks++;

console.log(`check-approval-policies-sql: ${checks} checks passed`);
