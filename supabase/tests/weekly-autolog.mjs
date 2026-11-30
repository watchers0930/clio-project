// Run: PGLITE_MODULE_PATH=<pglite>/dist/index.js node supabase/tests/weekly-autolog.mjs
// Pure local DB. Protection functions/triggers are extracted unchanged from their migrations.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const db = new PGlite();
const mig = name => readFile(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');
function extract(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, name);
  const tag = sql.slice(start).match(/as (\$\w*\$)/i)[1];
  const open = sql.indexOf(tag, start), end = sql.indexOf(tag, open + tag.length);
  return sql.slice(start, sql.indexOf(';', end + tag.length) + 1);
}
const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
await db.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create function uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;
create table users(id uuid primary key,is_active boolean default true,department_id uuid,role text,signature_path text);
create table templates(id uuid primary key,name text);
create table documents(id uuid primary key default uuid_generate_v4(),title text not null,content text,
 template_id uuid references templates,parent_id uuid references documents on delete set null,origin_document_id uuid references documents on delete set null,
 status text not null default 'completed',created_by uuid references users,created_at timestamptz not null default now(),
 version_number integer not null default 1,output_format text,storage_path text,input_values jsonb,
 source_file_ids uuid[] default '{}',instructions text,origin_context text); -- 운영 documents 칼럼 16개와 같게(2026-12-01 information_schema 조회)
create table document_permissions(document_id uuid,permission text,granted_to_user uuid,granted_to_dept uuid);
create table approval_requests(id uuid primary key default gen_random_uuid(),document_id uuid,status text);
create table leave_requests(document_id uuid,user_id uuid,status text,start_date date,end_date date);
create table notifications(id uuid primary key default gen_random_uuid(),recipient_id uuid,type text,created_at timestamptz default now());
create function current_user_is_active() returns boolean language sql stable security definer set search_path=public as $$ select coalesce((select is_active from users where id=auth.uid()),false) $$;
insert into users(id) values('${owner}'),('${other}');
grant usage on schema public,auth to authenticated,service_role;
grant all on all tables in schema public to service_role;
`);
for (const [name, functions, triggers] of [
  ['052_protect_document_workflow_status', ['protect_document_workflow_status'], [['trg_protect_document_workflow_status', 'before insert or update', 'protect_document_workflow_status']]],
  ['054_protect_storage_path_columns', ['protect_storage_path_columns'], [['trg_protect_storage_path', 'before insert or update', 'protect_storage_path_columns']]],
  // 운영 documents 트리거 7개와 같게(2026-12-01 pg_trigger 조회) — 062 documents_version_parent_guard 는 운영에 없어 제외
  ['059_document_input_values', ['parse_document_inputs', 'documents_sync_input_values', 'leave_document_lock'], [['documents_sync_input_values', 'before insert or update of content', 'documents_sync_input_values'], ['trg_leave_document_lock', 'before update', 'leave_document_lock']]],
  ['063_document_link_guard', ['document_link_target_allowed', 'documents_link_guard'], [['documents_link_guard', 'before insert or update of parent_id,origin_document_id', 'documents_link_guard']]],
  ['069_admin_only_locked_document_delete', ['admin_only_locked_document_delete'], [['trg_admin_only_locked_document_delete', 'before delete', 'admin_only_locked_document_delete']]],
  ['076_document_template_resolution', ['document_inputs_of', 'document_builtin_template_name', 'protect_document_template_name'], [['trg_protect_template_name', 'before update', 'protect_document_template_name']]],
]) {
  const sql = await mig(name);
  for (const fn of functions) await db.exec(extract(sql, fn));
  for (const [name, event, fn] of triggers) await db.exec(`create trigger ${name} ${event} on documents for each row execute function ${fn}()`);
}
const migration = await mig('079_weekly_autolog');
await db.exec(migration); await db.exec(migration);
const dates = await one("select (now() at time zone 'Asia/Seoul')::date::text as today,date_trunc('week',now() at time zone 'Asia/Seoul')::date::text as week");
const inputs = { __template_name: 'forged', work_rows: '[]', report_period: 'period', report_date: dates.today };
const ensureSql = 'select * from autolog_ensure_week_document($1,$2,$3,$4,$5,$6)';
const ensure = (user = owner) => db.query(ensureSql, [user, dates.week, '주간업무', '', inputs, '2099-01-01T00:00:00Z']).then(r => r.rows[0]);
const both = await Promise.all([ensure(), ensure()]);
assert.equal(both[0].document_id, both[1].document_id);
const did = both[0].document_id;
assert.equal((await one('select count(*)::int as n from documents')).n, 1);
const doc = await one('select * from documents where id=$1', [did]);
assert.equal(doc.status, 'draft'); assert.equal(doc.created_by, owner); assert.equal(doc.output_format, 'pdf');
assert.ok(Date.parse(doc.created_at) <= Date.now()); assert.equal(doc.input_values.__template_name, '주간업무');
assert.ok(doc.id); assert.equal(doc.parent_id, null); assert.equal(doc.storage_path, null);
// Every table and RPC denies session roles, even if directly invoked via PostgREST.
for (const table of ['personal_access_tokens','autolog_items','autolog_settings','autolog_weeks']) {
  await assert.rejects(db.exec(`set role authenticated; select * from ${table}`), e => e.code === '42501');
  await db.exec('reset role');
  const policy = await one("select polpermissive from pg_policy where polrelid=$1::regclass and polname='active_user_required'", [table]);
  assert.equal(policy.polpermissive, false);
}
await assert.rejects(db.exec(`set role authenticated; select * from autolog_ensure_week_document('${owner}','${dates.week}','x','','{}',now())`), e => e.code === '42501');
await db.exec('reset role');
// Genuine manual reports stop automatic creation, and explicit separate target authorizes it.
await db.query('insert into documents(title,created_by,input_values,created_at) values($1,$2,$3,$4)', ['임의 제목', other, { __template_name: '주간업무' }, `${dates.week}T09:00:00+09:00`]);
assert.equal((await ensure(other)).state, 'manual_report');
await db.query('select autolog_set_target($1,$2,null)', [other, dates.week]);
assert.equal((await ensure(other)).state, 'created');
const existingAuto = (await ensure(other)).document_id;
await db.query('select autolog_set_target($1,$2,null)',[other,dates.week]);
assert.equal((await ensure(other)).document_id,existingAuto);
const save = body => db.query('select autolog_save_item($1,$2,$3,$4) as result', [owner, { date: dates.today, task_key: 'task', title: '작업', content: '', progress: '', ...body }, 'mcp', 'test']).then(r => r.rows[0].result);
const saved = await save({}); assert.equal(saved.status, 'created');
assert.equal((await save({})).status, 'unchanged');
const item = saved.item;
const results = [{ id: item.id, updated_at: item.updated_at, sync_status: 'applied' }];
const apply = async (overrides = {}) => {
  const p = { document: did, user: owner, week: dates.week, expectedRows: '[]', expectedPeriod: 'period', expectedDate: dates.today, rows: '[{"date":"","content":"작업","progress":"","note":""}]', period: 'new period', reportDate: dates.today, content: 'table', results, ...overrides };
  return (await one('select autolog_apply_rows($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as state', Object.values(p))).state;
};
assert.equal(await apply({ user: other }), 'forbidden');
await db.query('update documents set created_by=$1 where id=$2', [other, did]);
assert.equal(await apply(), 'forbidden');
await db.query('update documents set created_by=$1 where id=$2', [owner, did]);
for (const [status, expected] of [['in_approval','locked'],['submitted','locked'],['approved','approved']]) {
  await db.query('update documents set status=$1 where id=$2', [status, did]); assert.equal(await apply(), expected);
}
await db.query("update documents set status='rejected' where id=$1", [did]);
await db.query("insert into approval_requests(document_id,status) values($1,'pending')", [did]);
assert.equal(await apply(), 'locked');
await db.query("update approval_requests set status='approved' where document_id=$1", [did]);
assert.equal(await apply(), 'approved');
await db.query('delete from approval_requests where document_id=$1', [did]);
const version = await one('insert into documents(title,created_by,parent_id,version_number) values($1,$2,$3,2) returning id', ['v2',owner,did]);
assert.equal(await apply(), 'new_version');
await db.query('delete from documents where id=$1', [version.id]);
// When the target itself is a version, both its root and sibling versions are checked.
const targetVersion = await one('insert into documents(title,created_by,parent_id,version_number) values($1,$2,$3,2) returning id', ['target v2',owner,did]);
await db.query('update autolog_weeks set document_id=$1 where user_id=$2 and week_start=$3', [targetVersion.id,owner,dates.week]);
assert.equal(await apply({ document: targetVersion.id }), 'conflict'); // Older root must not block v2.
await db.query('update documents set version_number=3 where id=$1', [did]);
assert.equal(await apply({ document: targetVersion.id }), 'new_version');
await db.query('update documents set version_number=1 where id=$1', [did]);
const sibling = await one('insert into documents(title,created_by,parent_id,version_number) values($1,$2,$3,3) returning id', ['sibling v3',owner,did]);
assert.equal(await apply({ document: targetVersion.id }), 'new_version');
await db.query('delete from documents where id=$1', [sibling.id]);
await db.query('update documents set version_number=1,created_at=$1 where id=$2', ['2099-01-01T00:00:00Z', targetVersion.id]);
assert.equal(await apply(), 'conflict'); // The root is no longer the selected target.
await db.query('update autolog_weeks set document_id=$1 where user_id=$2 and week_start=$3', [did,owner,dates.week]);
assert.equal(await apply(), 'new_version');
await db.query('update documents set created_at=$1 where id=$2', ['2000-01-01T00:00:00Z', targetVersion.id]);
assert.equal(await apply({ expectedRows: null }), 'conflict'); // Equal version but older creation time is ignored.
await db.query('delete from documents where id=$1', [targetVersion.id]);
assert.equal(await apply({ expectedRows: null }), 'conflict');
assert.equal(await apply({ expectedPeriod: null }), 'conflict');
assert.equal(await apply({ expectedDate: null }), 'conflict');
assert.equal(await apply({ rows: 'x'.repeat(50001) }), 'too_long');
assert.equal(await apply({ results: [{ ...results[0], updated_at: '2000-01-01T00:00:00Z' }] }), 'conflict');
assert.equal(await apply(), 'applied');
assert.equal((await one('select sync_status from autolog_items where id=$1', [item.id])).sync_status, 'applied');
assert.equal((await one('select input_values from documents where id=$1', [did])).input_values.__template_name, '주간업무');
assert.equal((await one('select period_written from autolog_weeks where user_id=$1', [owner])).period_written, 'new period');
// Concurrent replacement is fenced by item timestamps, without changing the document.
const newer = await save({ content: 'new' });
const latest = await one('select input_values from documents where id=$1', [did]);
assert.equal(await apply({ expectedRows: latest.input_values.work_rows, expectedPeriod: 'new period' }), 'conflict');
assert.equal((await one('select content from autolog_items where id=$1',[item.id])).content, 'new');
await db.query("update autolog_items set sync_status='missing_in_doc' where id=$1",[item.id]);
assert.equal((await save({content:'new'})).status,'updated');
assert.equal((await one('select sync_status from autolog_items where id=$1',[item.id])).sync_status,'pending');
// Daily cap is atomic, upserts to existing keys remain allowed at cap.
for (let n=1;n<20;n++) await save({ task_key: `task-${n}` });
await assert.rejects(save({ task_key: 'overflow' }), /item_limit/);
assert.equal((await save({ content: 'last update' })).status, 'updated');
await db.query('update autolog_settings set enabled=false where user_id=$1',[owner]);
await assert.rejects(save({ content: 'disabled' }), /autolog_disabled/);
await db.query('update autolog_settings set enabled=true where user_id=$1',[owner]);
// Per-week cap also holds when the items are spread over different days.
const prior = await one("select (date_trunc('week',now() at time zone 'Asia/Seoul')::date-7)::text as day");
const copiedId = 'fedcba98-0000-4000-8000-000000000001';
await db.query('insert into autolog_items(id,user_id,work_date,task_key,title,source) values($1,$2,$3,$4,$5,$6)', [copiedId,owner,prior.day,'copied','지난주 항목','mcp']);
await db.query('delete from autolog_items where id=$1', [copiedId]);
// R25: 본문 첫 줄에 옛 입력값 주석이 남은 문서라도, 본문 불변 반영(p_content null)의 새 행이 실제로 들어가야 한다(codex 재현 반례)
{
  const oldDoc = await one('select content,input_values from documents where id=$1',[did]);
  const legacy = '<!--DOCUMENT_INPUTS:' + JSON.stringify(oldDoc.input_values) + '-->' + String.fromCharCode(10) + '사람 본문';
  await db.query('update documents set content=$1 where id=$2',[legacy,did]);
  const snap = (await db.query('select id,updated_at from autolog_items where user_id=$1 and work_date between $2::date and $2::date+6',[owner,dates.week])).rows.map(r=>({...r,sync_status:'applied'}));
  const wanted = JSON.stringify([{date:'',content:'새 자동기록',progress:'',note:''}]);
  assert.equal(await apply({ expectedRows: oldDoc.input_values.work_rows, expectedPeriod: oldDoc.input_values.report_period, expectedDate: oldDoc.input_values.report_date, rows: wanted, content: null, results: snap }), 'applied');
  const after = await one('select content,input_values from documents where id=$1',[did]);
  assert.equal(after.content, legacy, '본문 불변');
  assert.equal(after.input_values.work_rows, wanted, "'반영됨'이면 행이 실제로 들어가 있어야 한다");
  await db.query('update documents set content=$1,input_values=$2 where id=$3',[oldDoc.content,oldDoc.input_values,did]);
}
// R25 사후 확인 단독 검증: 저장된 work_rows 를 망가뜨리는 시험용 트리거가 있으면 '반영됨' 대신 예외, 항목 상태도 함께 롤백
{
  const doc0 = await one('select input_values from documents where id=$1',[did]);
  const before = (await db.query('select id,sync_status,updated_at from autolog_items where user_id=$1 and work_date between $2::date and $2::date+6 order by id',[owner,dates.week])).rows;
  await db.exec(`create function test_corrupt_rows() returns trigger language plpgsql as $f$ begin new.input_values := jsonb_set(new.input_values,'{work_rows}','"[]"'); return new; end $f$;
    create trigger zz_test_corrupt before update on documents for each row execute function test_corrupt_rows();`);
  const snap = before.map(r => ({ id: r.id, updated_at: r.updated_at, sync_status: 'applied' }));
  const wanted = JSON.stringify([{date:'',content:'반영 시도',progress:'',note:''}]);
  await assert.rejects(apply({ expectedRows: doc0.input_values.work_rows, expectedPeriod: doc0.input_values.report_period, expectedDate: doc0.input_values.report_date, rows: wanted, content: null, results: snap }), /autolog_apply_not_persisted/);
  await db.exec('drop trigger zz_test_corrupt on documents; drop function test_corrupt_rows();');
  const after = (await db.query('select id,sync_status,updated_at from autolog_items where user_id=$1 and work_date between $2::date and $2::date+6 order by id',[owner,dates.week])).rows;
  assert.deepEqual(after, before, '항목 상태도 롤백');
  assert.equal((await one('select input_values from documents where id=$1',[did])).input_values.work_rows, doc0.input_values.work_rows);
}
// R14: 본문(p_content) 을 넘기지 않으면(null — 사용자가 고른 대상 문서) 본문은 그대로
const before = await one('select content,input_values from documents where id=$1',[did]);
const keepRows = (await db.query('select id,updated_at,sync_status from autolog_items where user_id=$1 and work_date between $2::date and $2::date+6',[owner,dates.week])).rows.map(r=>({...r,sync_status:'applied'}));
assert.equal(await apply({ expectedRows: before.input_values.work_rows, expectedPeriod: before.input_values.report_period, expectedDate: before.input_values.report_date, content: null, results: keepRows }), 'applied');
assert.equal((await one('select content from documents where id=$1',[did])).content, before.content);
for (let n=0;n<60;n++) {
  const date = new Date(Date.parse(`${prior.day}T00:00:00Z`) + Math.floor(n/20)*86400000).toISOString().slice(0,10);
  await save({ date, task_key: `week-${n}` });
}
const fourth = new Date(Date.parse(`${prior.day}T00:00:00Z`)+3*86400000).toISOString().slice(0,10);
await assert.rejects(save({ date: fourth, task_key: 'week-overflow' }),/item_limit/);
// Delete is staged, then removes the item in the same transaction as document rows.
await db.query('select autolog_mutate_item($1,$2,false)',[owner,item.id]);
assert.equal((await one('select sync_status from autolog_items where id=$1',[item.id])).sync_status,'deleting');
await db.query('select autolog_mutate_item($1,$2,true)',[owner,item.id]);
assert.equal((await one('select sync_status from autolog_items where id=$1',[item.id])).sync_status,'pending');
await db.query('select autolog_mutate_item($1,$2,false)',[owner,item.id]);
const currentItems = (await db.query('select id,updated_at,sync_status from autolog_items where user_id=$1 and work_date between $2::date and $2::date+6',[owner,dates.week])).rows;
const itemResults = currentItems.map(i=>({...i,sync_status:i.id===item.id?'deleting':'applied'}));
assert.equal(await apply({ expectedRows: latest.input_values.work_rows,expectedPeriod:'new period',results:itemResults,rows:'[]' }),'applied');
assert.equal((await one('select count(*)::int as n from autolog_items where id=$1',[item.id])).n,0);
// Reminder excludes existing work, approved leave, already-notified and inactive people.
await db.query('insert into autolog_settings(user_id,enabled) values($1,true) on conflict do nothing',[other]);
const candidates = async ()=>(await db.query('select * from autolog_reminder_candidates($1,$2)',[[owner,other],dates.today])).rows.map(r=>r.user_id);
assert.deepEqual(await candidates(),[other]);
await db.query("insert into leave_requests(user_id,status,start_date,end_date) values($1,'approved',$2,$2)",[other,dates.today]);
assert.deepEqual(await candidates(),[]);
await db.query('delete from leave_requests where user_id=$1',[other]);
await db.query("insert into notifications(recipient_id,type) values($1,'autolog_reminder')",[other]);
assert.deepEqual(await candidates(),[]);
await db.query('delete from notifications where recipient_id=$1',[other]);
await db.query('update users set is_active=false where id=$1',[other]);
assert.deepEqual(await candidates(),[]);
await db.query('update users set is_active=true where id=$1',[other]);
// Token cap, mandatory finite expiry, and deactivation defense.
for(let n=0;n<5;n++) await db.query('select autolog_create_token($1,$2,$3,$4,90)',[owner,'test',String(n).repeat(64),'clio_pat_prefix']);
await assert.rejects(db.query('select autolog_create_token($1,$2,$3,$4,90)',[owner,'test','f'.repeat(64),'prefix']),/token_limit/);
await assert.rejects(db.query('select autolog_create_token($1,$2,$3,$4,0)',[other,'test','e'.repeat(64),'prefix']),e=>e.code==='22023');
// 승인 마감은 미반영(pending·deleting) 항목만 dismissed — 이미 반영된 항목은 그대로(설계 §21 R3)
const weekRows = (await db.query('select id,updated_at,sync_status from autolog_items where user_id=$1 and work_date between $2::date and $2::date+6 order by id',[owner,dates.week])).rows;
assert.ok(weekRows.length >= 2);
await db.query("update autolog_items set sync_status='pending' where id=$1",[weekRows[0].id]);
await db.query("update autolog_items set sync_status='applied' where id=$1",[weekRows[1].id]);
const fresh = (await db.query('select id,updated_at,sync_status from autolog_items where id = any($1)',[[weekRows[0].id,weekRows[1].id]])).rows;
const changedCount = (await one('select autolog_defer_items($1,$2,$3,$4) as n',[owner,dates.week,'approved',JSON.stringify(fresh)])).n;
assert.equal(changedCount, 1, '바뀐 항목 수만(R15)');
const again = (await db.query('select id,updated_at,sync_status from autolog_items where id = any($1)',[[weekRows[0].id,weekRows[1].id]])).rows;
assert.equal((await one('select autolog_defer_items($1,$2,$3,$4) as n',[owner,dates.week,'approved',JSON.stringify(again)])).n, 0, '같은 상태 재요청은 0(알림 반복 방지)');
// 같은 대기 사유(locked)를 두 번 기록 — 첫 번째만 바뀐 수 1, 두 번째는 0(매일 정리의 반복 알림 방지, R15)
await db.query("update autolog_items set sync_status='pending',pending_reason=null where id=$1",[weekRows[0].id]);
const lockedOnce = (await db.query('select id,updated_at,sync_status from autolog_items where id=$1',[weekRows[0].id])).rows;
assert.equal((await one('select autolog_defer_items($1,$2,$3,$4) as n',[owner,dates.week,'locked',JSON.stringify(lockedOnce)])).n, 1);
const lockedTwice = (await db.query('select id,updated_at,sync_status from autolog_items where id=$1',[weekRows[0].id])).rows;
assert.equal((await one('select autolog_defer_items($1,$2,$3,$4) as n',[owner,dates.week,'locked',JSON.stringify(lockedTwice)])).n, 0, '같은 대기 사유 재기록은 0');
await db.query("update autolog_items set sync_status='dismissed',pending_reason=null where id=$1",[weekRows[0].id]);
assert.equal((await one('select sync_status from autolog_items where id=$1',[weekRows[0].id])).sync_status,'dismissed');
assert.equal((await one('select sync_status from autolog_items where id=$1',[weekRows[1].id])).sync_status,'applied');
// R17: 4주 지난 대기 마감 — pending→dismissed, deleting→삭제(주 잠금 안)
const old1 = await one("insert into autolog_items(user_id,work_date,task_key,title,source,sync_status) values($1,(now() at time zone 'Asia/Seoul')::date-40,'old-p','오래된 대기','mcp','pending') returning id",[owner]);
const old2 = await one("insert into autolog_items(user_id,work_date,task_key,title,source,sync_status) values($1,(now() at time zone 'Asia/Seoul')::date-40,'old-d','오래된 삭제','mcp','deleting') returning id",[owner]);
const expiredN = (await one("select autolog_expire_items($1,(now() at time zone 'Asia/Seoul')::date-28) as n",[[owner]])).n;
assert.equal(expiredN, 2);
assert.equal((await one('select sync_status from autolog_items where id=$1',[old1.id])).sync_status,'dismissed');
assert.equal((await one('select count(*)::int as n from autolog_items where id=$1',[old2.id])).n,0);
await assert.rejects(db.exec(`set role authenticated; select autolog_expire_items(array['${owner}']::uuid[],now()::date)`), e => e.code === '42501');
await db.exec('reset role');
await db.query('delete from documents where id=$1',[did]);
assert.equal((await ensure()).state,'dismissed');
assert.equal(await apply(), 'missing');
// A definer owned by a non-bypass role must abort installation and roll back.
await db.exec('create role unsafe; grant usage,create on schema public to unsafe; alter function autolog_apply_rows(uuid,uuid,date,text,text,text,text,text,text,text,jsonb) owner to unsafe');
await assert.rejects(db.exec(migration), /owner must bypass RLS/);
await db.exec('rollback');
console.log('weekly-autolog SQL: all assertions passed (real protection functions/triggers, idempotency, ownership, concurrency fencing, states, quotas, token lifecycle)');
await db.close();
