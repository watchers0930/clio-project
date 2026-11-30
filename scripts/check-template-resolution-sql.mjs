// 076(문서 양식 판정 DB 쪽) 실행 검증 — 실제 Postgres(PGlite)에서 돌린다(설계 §4 단계 5).
//   1) 059 + 066·070 원본 함수 위에 076 적용 → 재적용(멱등)
//   2) preflight 거부: 본문 드리프트 / security definer 드리프트
//   3) TS 사례표(src/lib/templates/__fixtures__/template-resolution-cases.json)의 sqlName = SQL 판정 결과
//   4) 양식명 보호 트리거: 변경·삭제·추가 되돌림, 비문자열 값 거부(새로 넣거나 바꾼 것만), 서버 세션은 손대지 않음
//   5) 상신 함수의 휴가원 판정: 저장 양식명 휴가원 → 거부, 제목만 휴가원인 직접 작성 문서 → 통과
// 실행: PGLITE_MODULE_PATH=<@electric-sql/pglite 설치 경로>/dist/index.js node scripts/check-template-resolution-sql.mjs
// (supabase/tests/attendance-leave.mjs 와 같은 방식 — pglite 는 앱 의존성이 아니라 외부 설치본을 쓴다)
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const db = new PGlite();
const migration = (name) => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');
const user = '00000000-0000-4000-8000-000000000001';
const boss = '00000000-0000-4000-8000-000000000002';
let checks = 0;

// 마이그레이션 파일에서 함수 정의 한 개를 그대로 떼어낸다(본문 해시를 preflight 가 검사하므로 원문 그대로여야 함)
function extractFunction(sql, name) {
  const start = sql.indexOf(`create or replace function ${name}(`);
  assert.ok(start >= 0, `함수 정의 없음: ${name}`);
  const open = sql.indexOf('$$', start);
  const close = sql.indexOf('$$', open + 2);
  return sql.slice(start, sql.indexOf(';', close) + 1);
}

async function rejects(sql, pattern, label) {
  await assert.rejects(db.exec(sql), (e) => pattern.test(`${e.code} ${e.message}`), label);
  await db.exec('rollback').catch(() => {});
  checks++;
}

await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create table users(id uuid primary key, is_active boolean default true);
create table templates(id uuid primary key, name text, approval_depth int);
create table documents(id uuid primary key default gen_random_uuid(), created_by uuid references users(id), template_id uuid references templates(id),
  title text, content text, status text default 'draft');
create table leave_requests(id uuid primary key default gen_random_uuid(), user_id uuid, document_id uuid, status text, approval_request_id uuid);
create table approval_requests(id uuid primary key default gen_random_uuid(), document_id uuid, requester_id uuid, status text, current_step int);
create table approval_steps(request_id uuid, step_order int, approver_id uuid, rank_title text, status text, signature_path text, decided_at timestamptz);
`);
await db.exec(await migration('059_document_input_values'));
const m066 = await migration('066_leave_functions_read_input_values');
const m070 = await migration('070_delete_document_chain');
await db.exec(extractFunction(m070, 'public.submit_document_approval'));
await db.exec(extractFunction(m066, 'public.leave_write'));
await db.exec(extractFunction(m066, 'public.leave_approval_sync'));

// ── 1) 적용·재적용 ──
const m076 = await migration('076_document_template_resolution');
await db.exec(m076); checks++;
await db.exec(m076); checks++;

// ── 2) preflight 거부 ──
await db.exec(`alter function public.leave_write(uuid,uuid,jsonb) security definer`);
await rejects(m076, /contract mismatch: public\.leave_write/, 'security definer 드리프트는 거부');
await db.exec(`alter function public.leave_write(uuid,uuid,jsonb) security invoker`);
await db.exec(`alter function public.submit_document_approval(uuid,uuid,jsonb,text) security invoker`);
await rejects(m076, /contract mismatch: public\.submit_document_approval/, 'submit 의 security definer 해제도 거부');
await db.exec(`alter function public.submit_document_approval(uuid,uuid,jsonb,text) security definer`);
const drifted = extractFunction(m066, 'public.leave_write').replace("raise exception 'leave locked'", "raise exception 'leave locked!'");
const original = extractFunction(m076, 'public.leave_write');
await db.exec(drifted);
await rejects(m076, /contract mismatch: public\.leave_write/, '본문 드리프트는 거부');
await db.exec(original);
await db.exec(m076); checks++; // 복원 후 다시 통과

// ── 3) TS 사례표 = SQL 판정 ──
const { cases } = JSON.parse(await readFile(new URL('../src/lib/templates/__fixtures__/template-resolution-cases.json', import.meta.url), 'utf8'));
const sqlCases = cases.filter((c) => !c.builtinIdOnly);
assert.ok(sqlCases.length >= 15, '사례표가 비어 있지 않다');
for (const c of sqlCases) {
  const { rows } = await db.query(
    'select public.document_builtin_template_name($1::uuid, $2, public.document_inputs_of($3::jsonb, $4)) as name',
    [c.input.template_id ?? null, c.input.title ?? '', c.input.input_values ? JSON.stringify(c.input.input_values) : null, c.input.content ?? null],
  );
  assert.equal(rows[0].name, c.sqlName ?? null, c.name);
  checks++;
}

// ── 4) 양식명 보호 트리거 ──
await db.query('insert into users(id) values($1),($2)', [user, boss]);
const asUser = () => db.exec(`select set_config('request.jwt.claim.sub', '${user}', false)`);
const asServer = () => db.exec(`select set_config('request.jwt.claim.sub', '', false)`);
const inputsOf = async (id) => (await db.query('select input_values from documents where id=$1', [id])).rows[0].input_values;
const insertDoc = async (inputValues, title = '문서', content = '본문') =>
  (await db.query('insert into documents(created_by,title,content,input_values) values($1,$2,$3,$4::jsonb) returning id',
    [user, title, content, inputValues === null ? null : JSON.stringify(inputValues)])).rows[0].id;

await asUser();
const leaveDoc = await insertDoc({ __template_name: '휴가원', leave_reason: 'a' });
await db.query(`update documents set input_values='{"__template_name":"품의서","leave_reason":"b"}' where id=$1`, [leaveDoc]);
assert.deepEqual(await inputsOf(leaveDoc), { __template_name: '휴가원', leave_reason: 'b' }, '양식명 변경 되돌림'); checks++;
await db.query(`update documents set input_values='{"leave_reason":"c"}' where id=$1`, [leaveDoc]);
assert.equal((await inputsOf(leaveDoc)).__template_name, '휴가원', '양식명 삭제 되돌림'); checks++;
await db.query(`update documents set input_values=null where id=$1`, [leaveDoc]);
assert.deepEqual(await inputsOf(leaveDoc), { __template_name: '휴가원' }, '칸 비우기 되돌림'); checks++;
const plainDoc = await insertDoc({ memo: 'x' });
await db.query(`update documents set input_values='{"__template_name":"휴가원","memo":"x"}' where id=$1`, [plainDoc]);
assert.deepEqual(await inputsOf(plainDoc), { memo: 'x' }, '양식명 추가 되돌림'); checks++;
await rejects(`update documents set input_values='{"__template_name":"휴가원","leave_reason":1}' where id='${leaveDoc}'`, /22023/, '비문자열 값 새로 넣기 거부');
await rejects(`update documents set input_values='{"memo":{"x":"1"}}' where id='${plainDoc}'`, /22023/, '객체 값 거부');

// MED-1: 이미 비문자열 값이 있던 옛 문서 — 그 값을 그대로 두면 다른 수정은 된다
await asServer();
const legacyDoc = await insertDoc({ amount: 3000000, note: 'x' });
await asUser();
await db.query(`update documents set title='새 제목' where id=$1`, [legacyDoc]); checks++;
await db.query(`update documents set input_values = input_values || '{"note":"y"}' where id=$1`, [legacyDoc]);
assert.deepEqual(await inputsOf(legacyDoc), { amount: 3000000, note: 'y' }, '옛 비문자열 값 유지 + 다른 칸 수정'); checks++;
await rejects(`update documents set input_values = input_values || '{"amount":4000000}' where id='${legacyDoc}'`, /22023/, '옛 비문자열 값을 다른 비문자열로 바꾸기 거부');
await rejects(`update documents set input_values = input_values || '{"extra":true}' where id='${legacyDoc}'`, /22023/, '옛 문서에도 새 비문자열 키 추가 거부');
await db.query(`update documents set input_values = input_values || '{"amount":"3000000"}' where id=$1`, [legacyDoc]);
assert.equal((await inputsOf(legacyDoc)).amount, '3000000', '문자열로 고치기는 허용'); checks++;

// 서버 세션(auth.uid() 없음)은 손대지 않는다
await asServer();
await db.query(`update documents set input_values='{"__template_name":"품의서"}' where id=$1`, [plainDoc]);
assert.deepEqual(await inputsOf(plainDoc), { __template_name: '품의서' }, '서버는 양식명 기록 가능'); checks++;

// ── 5) 상신 함수의 휴가원 판정 ──
const submit = (doc) => db.query(`select public.submit_document_approval($1,$2,'[]'::jsonb,null)`, [doc, user]);
const stampedLeave = await insertDoc({ __template_name: '휴가원', leave_reason: 'x' }, '연차 신청');
await assert.rejects(submit(stampedLeave), (e) => e.message === 'leave linkage required'); checks++;
const titleOnly = await insertDoc(null, '휴가원 작성 요령 정리', '# 메모');
await assert.rejects(submit(titleOnly), (e) => e.message === 'invalid approval line', '제목만 휴가원이면 휴가 연결 요구 없이 결재선 검사로'); checks++;

console.log(`check-template-resolution-sql: ${checks} checks passed (사례표 ${sqlCases.length}건)`);
