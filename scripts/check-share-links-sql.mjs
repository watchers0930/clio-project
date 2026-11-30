// 078(shared_links 서버 전용) 실행 검증 — 실제 Postgres(PGlite).
//   운영과 같은 정책·권한(2026-11-30 조회)을 재현한 뒤:
//   1) 078 전: 직원 세션이 남의 문서 id 로 링크를 직접 insert 할 수 있음(우회 재현)
//   2) 078 후: 직원 세션 insert·select·update·delete 전부 42501, anon 도 42501, 재적용(멱등)
//   3) 서버(service role 역할 = 테이블 소유자 쪽) 쓰기·읽기는 그대로
// 실행: PGLITE_MODULE_PATH=<@electric-sql/pglite 설치 경로>/dist/index.js node scripts/check-share-links-sql.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE_PATH).href);
const db = new PGlite();
const m078 = await readFile(new URL('../supabase/migrations/078_shared_links_server_only.sql', import.meta.url), 'utf8');
const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const [STAFF, OTHER_DOC] = [U(1), U(90)];
let checks = 0;

await db.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated;
create table public.shared_links(
  id uuid primary key default gen_random_uuid(), token text unique not null, resource_type text not null, resource_id uuid not null,
  title text, expires_at timestamptz, password_hash text, view_count int default 0, created_by uuid, created_at timestamptz default now());
alter table public.shared_links enable row level security;
-- 운영 정책 그대로
create policy "shared_links_owner" on public.shared_links for all using (created_by = auth.uid());
create policy shared_links_insert_own on public.shared_links for insert to authenticated with check (created_by = auth.uid());
create policy shared_links_select_own on public.shared_links for select to authenticated using (created_by = auth.uid());
create policy shared_links_delete_own on public.shared_links for delete to authenticated using (created_by = auth.uid());
grant all on public.shared_links to anon, authenticated, service_role;
`);

async function as(role, sub, sql) {
  await db.exec(`begin; set local role ${role}; select set_config('request.jwt.claim.sub', '${sub}', true);`);
  try { return (await db.query(sql)).rows; } finally { await db.exec('rollback'); }
}
const insertSql = (t) => `insert into public.shared_links(token, resource_type, resource_id, created_by) values ('${t}', 'document', '${OTHER_DOC}', '${STAFF}') returning id`;
const denied = (e) => e.code === '42501';

// 1) 078 전: 우회 재현
assert.equal((await as('authenticated', STAFF, insertSql('a'.repeat(32)))).length, 1, '078 전엔 직원 세션이 남의 문서로 링크 생성 가능'); checks++;

// 2) 078 적용 + 재적용
await db.exec(m078); await db.exec(m078); checks += 2;

await assert.rejects(as('authenticated', STAFF, insertSql('b'.repeat(32))), denied, '직원 세션 insert 거부'); checks++;
await assert.rejects(as('authenticated', STAFF, 'select id from public.shared_links'), denied, '직원 세션 select 거부(토큰·비번 해시 노출 차단)'); checks++;
await assert.rejects(as('authenticated', STAFF, "update public.shared_links set expires_at = null"), denied, '직원 세션 update 거부'); checks++;
await assert.rejects(as('authenticated', STAFF, 'delete from public.shared_links'), denied, '직원 세션 delete 거부'); checks++;
await assert.rejects(as('anon', '', 'select id from public.shared_links'), denied, 'anon select 거부'); checks++;

// 3) 서버 경로(service role)는 그대로
assert.equal((await as('service_role', '', insertSql('c'.repeat(32)))).length, 1, 'service role insert 가능'); checks++;
await db.exec(`insert into public.shared_links(token, resource_type, resource_id, created_by) values ('${'d'.repeat(32)}', 'document', '${OTHER_DOC}', '${STAFF}')`);
assert.equal((await as('service_role', '', 'select id from public.shared_links')).length, 1, 'service role select 가능'); checks++;

const { rows } = await db.query(`select count(*)::int as n from unnest(array['anon','authenticated']) r, unnest(array['SELECT','INSERT','UPDATE','DELETE']) p
  where has_table_privilege(r, 'public.shared_links', p)`);
assert.equal(rows[0].n, 0, '확인 SQL: anon·authenticated 실효 권한 없음'); checks++;

console.log(`check-share-links-sql: ${checks} checks passed`);
