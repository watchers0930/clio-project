// 보안 마이그레이션 070~075(+076 순서) 실행 검증 — 실제 Postgres 엔진(PGlite)에서 돌린다.
//   운영 적용 전 supabase/operations/security-hardening-1130.md "미실행 DB 검증" 항목 중 단일 세션으로 가능한 것을 대신한다.
//   0) Supabase 흉내: anon·authenticated·service_role(BYPASSRLS), auth.uid(), public 기본 권한(테이블·함수 ALL → 세 역할)
//   1) 070→075 순서 적용 → 재적용(멱등 주장 파일) → 076 적용·재적용
//   2) preflight 거부(FK deferrable·중첩 버전·본문 드리프트·정책 충돌·테이블 드리프트·users 칼럼 추가·FK 중복)
//   3) delete_document_chain / 4) submit_document_approval(076 기준) / 5) 071 활성 사용자 RLS
//   6) 072 요청 한도 / 7) 073 청크 교체 / 8) 074 users 칼럼 권한 / 9) 075 RESTRICT / 10) 리허설 SQL 통째 실행
// 실행: PGLITE_MODULE_PATH=<@electric-sql/pglite 설치 경로>/dist/index.js node scripts/check-security-migrations-sql.mjs
// (pglite 는 앱 의존성이 아니다 — supabase/tests/attendance-leave.mjs·scripts/check-template-resolution-sql.mjs 와 같은 방식)
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { text, mig, U, OWNER, OTHER, ADMIN, BOSS, INACTIVE, LEDGER, VEC, buildFixture, makeHelpers } from '../supabase/tests/security-migrations-fixture.mjs';

const MODULE = process.env.PGLITE_MODULE_PATH;
assert.ok(MODULE, 'PGLITE_MODULE_PATH 가 필요합니다');
const { PGlite } = await import(pathToFileURL(MODULE).href);
const { vector } = await import(new URL('./vector/index.js', pathToFileURL(MODULE)).href);
const { uuid_ossp } = await import(new URL('./contrib/uuid_ossp.js', pathToFileURL(MODULE)).href);

// 마이그레이션 자체의 begin/commit 을 떼어 바깥 트랜잭션 안에서 실행(거부 사례 후 rollback 으로 원상복구)
const stripTx = (sql) => sql.split('\n').filter((l) => !/^\s*(begin|commit)\s*;\s*$/i.test(l)).join('\n');

const dbs = [];
let checks = 0;
const failures = [];
const ok = () => { checks++; };
// 한 항목 실패가 나머지 검증을 막지 않도록 — 실패는 모아서 마지막에 보고하고 exit 1
async function check(label, fn) {
  try { await fn(); } catch (e) {
    // 실패한 케이스가 열린 트랜잭션을 남기지 않게(다음 케이스 격리)
    for (const d of dbs) await d.exec('rollback').catch(() => {});
    failures.push(`${label}: ${e.code ? `[${e.code}${e.detail ? ` / ${e.detail}` : ''}] ` : ''}${e.message}`);
  }
}

const db = new PGlite({ extensions: { vector, uuid_ossp } });
dbs.push(db);
await buildFixture(db);
const { tx, q, fails, one } = makeHelpers(db, ok);
const M = {};
for (const n of ['070_delete_document_chain', '071_active_user_rls', '072_ai_rate_limits', '073_atomic_chunk_replacement',
  '074_users_column_privileges', '075_bulk_transfer_ledger_restrict', '076_document_template_resolution']) M[n.slice(0, 3)] = await mig(n);

// 앱 쪽 code:detail 매핑(현재 파일에서 읽음) — DB DETAIL 이 매핑표에 있는지 대조
const submitKeys = new Set([...(await text('src/lib/approval/submit-guard.ts')).matchAll(/'(\w+:\w+)'\s*:/g)].map((m) => m[1]));
const deleteKeys = new Set([...(await text('src/lib/documents/delete-chain.ts')).matchAll(/'(\w+:\w+)'\s*:/g)].map((m) => m[1]));
const mapped = (keys, e, label) => { assert.ok(keys.has(`${e.code}:${e.detail}`), `${label}: 앱 매핑표에 ${e.code}:${e.detail} 없음`); ok(); };

// ════════ 1) 순서 적용·재적용 ════════
await check('1 적용 070→075', async () => {
  for (const k of ['070', '071', '072', '073', '074', '075']) {
    try { await db.exec(M[k]); ok(); } catch (e) { await db.exec('rollback').catch(() => {}); throw Object.assign(e, { message: `${k}: ${e.message}` }); }
  }
});
// 070 preflight 의 submit_document_approval 기대 해시가 070 자기 본문 해시와 같아야 재실행·부분 재적용이 가능하다
await check('1 재적용 070(preflight 해시 = 070 자기 본문)', async () => { await db.exec(M['070']); ok(); });
await check('1 재적용 071', async () => { await db.exec(M['071']); ok(); });
await check('1 재적용 072', async () => { await db.exec(M['072']); ok(); });
await check('1 재적용 073(create function — 멱등 아님 확인)', async () => {
  // 073 은 create function(or replace 아님) — 두 번째 실행은 42723 으로 멈춘다(멱등 주장 없음, 기록용)
  await fails(db.exec(M['073']), { code: '42723' }, '073 재실행'); await db.exec('rollback');
});
await check('1 재적용 074', async () => { await db.exec(M['074']); ok(); });
const notices = [];
await check('1 재적용 075(이미 RESTRICT — notice 5개, 변경 없음)', async () => {
  const before = (await db.query(`select conname, oid from pg_constraint where contype='f' and confrelid='public.users'::regclass order by 1`)).rows;
  await db.exec(M['075'], { onNotice: (n) => notices.push(n.message) });
  const after = (await db.query(`select conname, oid from pg_constraint where contype='f' and confrelid='public.users'::regclass order by 1`)).rows;
  assert.deepEqual(after, before, '재실행으로 제약이 다시 만들어지면 안 됨'); ok();
  assert.equal(notices.filter((m) => /이미 RESTRICT/.test(m)).length, 5, `notice: ${JSON.stringify(notices)}`); ok();
});
await check('1 076 적용(070 이후 순서)·재적용', async () => { await db.exec(M['076']); ok(); await db.exec(M['076']); ok(); });
await check('1 076 이후 070 재실행은 preflight 가 거부(본문이 076 판정식으로 바뀜 — 되돌림 방지)', async () => {
  await fails(db.exec(M['070']), { message: /contract mismatch: public\.submit_document_approval/ }, '076 후 070');
  await db.exec('rollback');
});

// ════════ 2) preflight 거부 ════════
const preflightRejects = async (label, setup, body, message) => check(`2 ${label}`, async () => {
  await fails(db.exec(`begin; ${setup}; ${stripTx(body)}`), { message }, label);
  await db.exec('rollback');
});
await preflightRejects('070 leave_requests.document_id FK deferrable',
  `drop function public.submit_document_approval(uuid,uuid,jsonb,text); alter table public.leave_requests alter constraint leave_requests_document_id_fkey deferrable`, M['070'],
  /validated immediate document FK required: leave_requests\.document_id/);
await preflightRejects('070 parent_id FK 미검증(not valid)',
  `drop function public.submit_document_approval(uuid,uuid,jsonb,text); alter table public.documents drop constraint documents_parent_id_fkey; alter table public.documents add constraint documents_parent_id_fkey foreign key(parent_id) references public.documents(id) on delete set null not valid`,
  M['070'], /validated immediate document FK required: documents\.parent_id/);
await preflightRejects('070 중첩 버전',
  `drop function public.submit_document_approval(uuid,uuid,jsonb,text); insert into public.documents(id,title,created_by) values('${U(90)}','a','${OWNER}'); insert into public.documents(id,title,created_by,parent_id) values('${U(91)}','b','${OWNER}','${U(90)}'); insert into public.documents(id,title,created_by,parent_id) values('${U(92)}','c','${OWNER}','${U(91)}')`,
  M['070'], /nested document version chains/);
await preflightRejects('070 delete_document_chain security invoker 드리프트',
  `drop function public.submit_document_approval(uuid,uuid,jsonb,text); alter function public.delete_document_chain(uuid,uuid,boolean) security invoker`, M['070'], /contract mismatch: public\.delete_document_chain/);
await preflightRejects('070 delete_document_chain authenticated 권한 드리프트',
  `drop function public.submit_document_approval(uuid,uuid,jsonb,text); grant execute on function public.delete_document_chain(uuid,uuid,boolean) to authenticated`, M['070'], /contract mismatch: public\.delete_document_chain/);
await preflightRejects('071 permissive 로 만든 같은 이름 정책',
  `drop policy active_user_required on public.rls_probe; create policy active_user_required on public.rls_probe for all to authenticated using (true)`,
  M['071'], /incompatible active_user_required policy on rls_probe/);
await preflightRejects('071 current_user_is_active 본문 드리프트',
  `create or replace function public.current_user_is_active() returns boolean language sql stable security definer set search_path = public as $$ select true $$`,
  M['071'], /contract mismatch: public\.current_user_is_active/);
await preflightRejects('072 api_rate_limits 에 authenticated 권한',
  `grant select on public.api_rate_limits to authenticated`, M['072'], /api_rate_limits table contract mismatch/);
await preflightRejects('072 api_rate_limits 칼럼 추가',
  `alter table public.api_rate_limits add column note text`, M['072'], /api_rate_limits table contract mismatch/);
await preflightRejects('072 정리 인덱스 정의 다름',
  `drop index public.api_rate_limits_reset_at_idx; create index api_rate_limits_reset_at_idx on public.api_rate_limits(updated_at)`,
  M['072'], /cleanup index contract mismatch/);
await preflightRejects('074 users 칼럼 추가', `alter table public.users add column extra text`, M['074'], /users 칼럼 구성이 예상과 다릅니다/);
await preflightRejects('075 created_by FK 2개',
  `alter table public.transfer_items add constraint transfer_items_created_by_dup foreign key(created_by) references public.users(id)`,
  M['075'], /transfer_items: created_by → users FK 가 2 개/);

// ════════ 3) delete_document_chain ════════
const DEL = `select * from public.delete_document_chain($1,$2,$3)`;
const svc = { role: 'service_role' };
const addDoc = (id, { owner = OWNER, status = 'draft', parent = null, origin = null, title = '문서' } = {}) =>
  q(`insert into public.documents(id,title,created_by,status,parent_id,origin_document_id,storage_path) values($1,$2,$3,$4,$5,$6,$7)`,
    [id, title, owner, status, parent, origin, `docs/${id}.pdf`]);
const R1 = U(10), V1 = U(11), V2 = U(12), X1 = U(13), D2 = U(14);
const chain = async () => { await addDoc(R1); await addDoc(V1, { parent: R1 }); await addDoc(V2, { parent: R1 }); };
const count = async (sql, p = []) => Number((await one(sql, p)).n);

await check('3 정상 삭제(작성자, 루트+버전, todo 함께)', () => tx(async () => {
  await chain();
  await q(`insert into public.todo_extractions(document_id,extracted_by) values($1,$2),($3,$2)`, [R1, OWNER, V1]);
  await addDoc(X1, { origin: R1 }); // 잠기지 않은 참조 문서 — SET NULL 로 남는다
  const { rows } = await q(DEL, [R1, OWNER, false], svc);
  assert.deepEqual(rows.map((r) => r.id).sort(), [R1, V1, V2].sort(), '반환 id = 삭제한 행'); ok();
  assert.equal(rows[rows.length - 1].id, R1, '루트는 마지막'); ok();
  assert.deepEqual(rows.map((r) => r.storage_path).sort(), [R1, V1, V2].map((i) => `docs/${i}.pdf`).sort()); ok();
  assert.equal(await count(`select count(*) n from public.documents where id = any($1)`, [[R1, V1, V2]]), 0); ok();
  assert.equal(await count(`select count(*) n from public.todo_extractions where document_id = any($1)`, [[R1, V1]]), 0); ok();
  assert.equal((await one(`select origin_document_id from public.documents where id=$1`, [X1])).origin_document_id, null, '참조 문서는 SET NULL'); ok();
}));
await check('3 타인 → not_owner', () => tx(async () => {
  await chain();
  const e = await fails(q(DEL, [R1, OTHER, false], svc), { code: '42501', detail: 'not_owner' }, '타인'); mapped(deleteKeys, e, '타인');
}));
await check('3 관리자 플래그 불일치 → not_owner', () => tx(async () => {
  await chain();
  await fails(q(DEL, [R1, OTHER, true], svc), { code: '42501', detail: 'not_owner' }, '일반 사용자가 admin=true');
  await fails(q(DEL, [R1, ADMIN, false], svc), { code: '42501', detail: 'not_owner' }, '관리자가 admin=false');
}));
await check('3 비활성·없는 사용자 → actor_inactive', () => tx(async () => {
  await chain();
  const e = await fails(q(DEL, [R1, INACTIVE, false], svc), { code: '42501', detail: 'actor_inactive' }, '비활성'); mapped(deleteKeys, e, '비활성');
  await fails(q(DEL, [R1, U(99), false], svc), { code: '42501', detail: 'actor_inactive' }, '없는 사용자');
}));
await check('3 없는 문서·버전 직접 지정·null 인자', () => tx(async () => {
  await chain();
  const e1 = await fails(q(DEL, [U(98), OWNER, false], svc), { code: 'P0002', detail: 'document_not_found' }, '없는 문서'); mapped(deleteKeys, e1, '없는 문서');
  const e2 = await fails(q(DEL, [V1, OWNER, false], svc), { code: '22023', detail: 'invalid_argument' }, '버전 id'); mapped(deleteKeys, e2, '버전 id');
  await fails(q(DEL, [R1, OWNER, null], svc), { code: '22023', detail: 'invalid_argument' }, 'null admin');
}));
for (const [label, setup] of [
  ['루트 in_approval', async () => { await addDoc(R1, { status: 'in_approval' }); }],
  ['버전 approved', async () => { await addDoc(R1); await addDoc(V1, { parent: R1, status: 'approved' }); }],
  ['진행 결재 건', async () => { await addDoc(R1); await q(`insert into public.approval_requests(document_id,requester_id,status) values($1,$2,'pending')`, [R1, OWNER]); }],
]) {
  await check(`3 일반 사용자 잠금 → workflow_locked (${label})`, () => tx(async () => {
    await setup();
    const e = await fails(q(DEL, [R1, OWNER, false], svc), { code: '42501', detail: 'workflow_locked' }, label); mapped(deleteKeys, e, label);
    assert.equal(await count(`select count(*) n from public.documents where id=$1`, [R1]), 1, '거부 후 남아 있음'); ok();
  }));
}
await check('3 관리자는 잠긴 루트(결재 건 포함) 삭제 가능, 결재 건 CASCADE', () => tx(async () => {
  await addDoc(R1, { status: 'approved' });
  await q(`insert into public.approval_requests(document_id,requester_id,status) values($1,$2,'approved')`, [R1, OWNER]);
  const { rows } = await q(DEL, [R1, ADMIN, true], svc);
  assert.deepEqual(rows.map((r) => r.id), [R1]); ok();
  assert.equal(await count(`select count(*) n from public.approval_requests where document_id=$1`, [R1]), 0); ok();
}));
await check('3 잠긴 외부 참조 → locked_reference(관리자 포함)', () => tx(async () => {
  await chain();
  await addDoc(X1, { origin: R1, status: 'approved', owner: OTHER });
  const e = await fails(q(DEL, [R1, OWNER, false], svc), { code: '23001', detail: 'locked_reference' }, '작성자'); mapped(deleteKeys, e, '작성자');
  await fails(q(DEL, [R1, ADMIN, true], svc), { code: '23001', detail: 'locked_reference' }, '관리자');
}));
await check('3 잠긴 외부 참조(결재 건으로 잠김, origin→버전)', () => tx(async () => {
  await chain();
  await addDoc(X1, { origin: V1, owner: OTHER });
  await q(`insert into public.approval_requests(document_id,requester_id,status) values($1,$2,'pending')`, [X1, OTHER]);
  await fails(q(DEL, [R1, ADMIN, true], svc), { code: '23001', detail: 'locked_reference' }, '결재 건 잠금 참조');
}));
await check('3 체인 안 잠긴 버전 — 관리자도 locked_reference(설계 의도: "체인 안의 잠긴 버전이 루트를 참조해도 409")', () => tx(async () => {
  await addDoc(R1); await addDoc(V1, { parent: R1, status: 'approved' });
  await fails(q(DEL, [R1, ADMIN, true], svc), { code: '23001', detail: 'locked_reference' }, '체인 내 잠긴 버전');
}));
await check('3 휴가 연결 → leave_linked(현재·이력)', () => tx(async () => {
  await addDoc(R1);
  const leave = `insert into public.leave_requests(user_id,document_id,leave_type,start_date,end_date,requested_days,deduct_days,policy_version,idempotency_key)
    values($1,$2,'annual','2026-12-01','2026-12-01',1,1,'anniversary-v1',$3) returning id`;
  await q(leave, [OWNER, R1, 'k1']);
  const e = await fails(q(DEL, [R1, OWNER, false], svc), { code: '23001', detail: 'leave_linked' }, '현재 연결'); mapped(deleteKeys, e, '현재 연결');
  // 이력만: 휴가는 다른 문서(D2)에 연결, 예전 결재 건이 이 문서(R1)를 가리킴
  await q(`delete from public.leave_requests`);
  await addDoc(D2);
  const L = (await one(leave, [OWNER, D2, 'k2'])).id;
  const R = (await one(`insert into public.approval_requests(document_id,requester_id,status) values($1,$2,'rejected') returning id`, [R1, OWNER])).id;
  await q(`insert into public.leave_approval_history values($1,$2)`, [L, R]);
  await fails(q(DEL, [R1, OWNER, false], svc), { code: '23001', detail: 'leave_linked' }, '이력 연결');
}));
await check('3 원자성 — 문서 삭제 실패 시 todo_extractions 도 남는다', () => tx(async () => {
  await chain();
  await q(`insert into public.todo_extractions(document_id,extracted_by) values($1,$2)`, [R1, OWNER]);
  await q(`create function public.t_boom() returns trigger language plpgsql as $$ begin if old.id = '${R1}' then raise exception 'injected'; end if; return old; end $$`);
  await q(`create trigger t_boom before delete on public.documents for each row execute function public.t_boom()`);
  await fails(q(DEL, [R1, OWNER, false], svc), { message: /injected/ }, '루트 삭제 실패 주입');
  assert.equal(await count(`select count(*) n from public.todo_extractions where document_id=$1`, [R1]), 1, 'todo 유지'); ok();
  assert.equal(await count(`select count(*) n from public.documents where id = any($1)`, [[R1, V1, V2]]), 3, '버전도 유지'); ok();
}));
await check('3 다른 FK 참조(23503) → 앱 linked_resource', () => tx(async () => {
  await chain();
  await q(`create table public.t_ref(id uuid references public.documents(id))`);
  await q(`insert into public.t_ref values($1)`, [V1]);
  await fails(q(DEL, [R1, OWNER, false], svc), { code: '23503' }, 'FK 참조');
}));
await check('3 권한 — authenticated·anon 실행 불가, service_role 가능', () => tx(async () => {
  await chain();
  await fails(q(DEL, [R1, OWNER, false], { role: 'authenticated', sub: OWNER }), { code: '42501', message: /permission denied for function/ }, 'authenticated');
  await fails(q(DEL, [R1, OWNER, false], { role: 'anon' }), { code: '42501', message: /permission denied for function/ }, 'anon');
}));

// ════════ 4) submit_document_approval (076 기준) ════════
const SUB = `select public.submit_document_approval($1,$2,$3::jsonb,$4) as id`;
const line = (...steps) => JSON.stringify(steps.map(([o, a]) => ({ step_order: o, approver_id: a, rank_title: o === 1 ? '담당' : '팀장' })));
const okLine = line([1, OWNER], [2, BOSS]);
await check('4 정상 상신 — 요청·단계·상태 함께', () => tx(async () => {
  await addDoc(R1);
  const { id } = await one(SUB, [R1, OWNER, okLine, 'sig/o.png'], svc);
  const req = await one(`select status,current_step,requester_id from public.approval_requests where id=$1`, [id]);
  assert.deepEqual(req, { status: 'pending', current_step: 2, requester_id: OWNER }); ok();
  const steps = (await q(`select step_order,approver_id,status,signature_path,decided_at is not null d from public.approval_steps where request_id=$1 order by step_order`, [id])).rows;
  assert.deepEqual(steps, [
    { step_order: 1, approver_id: OWNER, status: 'approved', signature_path: 'sig/o.png', d: true },
    { step_order: 2, approver_id: BOSS, status: 'waiting', signature_path: null, d: false }]); ok();
  assert.equal((await one(`select status from public.documents where id=$1`, [R1])).status, 'in_approval'); ok();
  const e = await fails(q(SUB, [R1, OWNER, okLine, null], svc), { code: '23001', detail: 'workflow_locked' }, '이중 상신'); mapped(submitKeys, e, '이중 상신');
  assert.equal(await count(`select count(*) n from public.approval_requests where document_id=$1`, [R1]), 1, '요청 1건'); ok();
}));
await check('4 거부 사유 DETAIL = submit-guard 매핑', () => tx(async () => {
  await addDoc(R1);
  for (const [label, args, code, detail] of [
    ['타인', [R1, OTHER, line([1, OTHER], [2, BOSS]), null], '42501', 'not_owner'],
    ['비활성 작성자', [R1, INACTIVE, okLine, null], '42501', 'actor_inactive'],
    ['없는 문서', [U(98), OWNER, okLine, null], 'P0002', 'document_not_found'],
    ['line 이 배열 아님', [R1, OWNER, '{}', null], '22023', 'invalid_argument'],
    ['1단계가 작성자 아님', [R1, OWNER, line([1, BOSS], [2, OTHER]), null], '22023', 'invalid_approval_line'],
    ['비활성 결재자', [R1, OWNER, line([1, OWNER], [2, INACTIVE]), null], '22023', 'invalid_approval_line'],
    ['없는 결재자', [R1, OWNER, line([1, OWNER], [2, U(97)]), null], '22023', 'invalid_approval_line'],
    ['단계 중복', [R1, OWNER, line([1, OWNER], [1, BOSS]), null], '22023', 'invalid_approval_line'],
    ['단계 1개', [R1, OWNER, line([1, OWNER]), null], '22023', 'invalid_approval_line'],
    ['작성자가 2단계', [R1, OWNER, line([1, OWNER], [2, OWNER]), null], '22023', 'invalid_approval_line'],
    ['단계 번호 범위 밖', [R1, OWNER, line([1, OWNER], [3, BOSS]), null], '22023', 'invalid_approval_line'],
  ]) {
    const e = await fails(q(SUB, args, svc), { code, detail }, label); mapped(submitKeys, e, label);
  }
  assert.equal(await count(`select count(*) n from public.approval_requests`), 0, '거부 후 요청 0건'); ok();
  assert.equal((await one(`select status from public.documents where id=$1`, [R1])).status, 'draft'); ok();
}));
await check('4 휴가 연결 문서 → leave_linkage_required', () => tx(async () => {
  await addDoc(R1);
  await q(`insert into public.leave_requests(user_id,document_id,leave_type,start_date,end_date,requested_days,deduct_days,policy_version,idempotency_key)
    values($1,$2,'annual','2026-12-01','2026-12-01',1,1,'anniversary-v1','k')`, [OWNER, R1]);
  const e = await fails(q(SUB, [R1, OWNER, okLine, null], svc), { code: '23001', detail: 'leave_linkage_required' }, '휴가 연결'); mapped(submitKeys, e, '휴가 연결');
}));
await check('4 잠긴 문서 상태(approved) → workflow_locked', () => tx(async () => {
  await addDoc(R1, { status: 'approved' });
  await fails(q(SUB, [R1, OWNER, okLine, null], svc), { code: '23001', detail: 'workflow_locked' }, 'approved');
}));
await check('4 원자성 — 단계 INSERT 실패 주입 시 요청·상태 모두 롤백', () => tx(async () => {
  await addDoc(R1);
  await q(`create function public.t_step_boom() returns trigger language plpgsql as $$ begin raise exception 'step injected'; end $$`);
  await q(`create trigger t_step_boom before insert on public.approval_steps for each row execute function public.t_step_boom()`);
  await fails(q(SUB, [R1, OWNER, okLine, null], svc), { message: /step injected/ }, '단계 실패 주입');
  assert.equal(await count(`select count(*) n from public.approval_requests where document_id=$1`, [R1]), 0); ok();
  assert.equal((await one(`select status from public.documents where id=$1`, [R1])).status, 'draft'); ok();
}));
await check('4 권한 — authenticated 실행 불가', () => tx(async () => {
  await addDoc(R1);
  await fails(q(SUB, [R1, OWNER, okLine, null], { role: 'authenticated', sub: OWNER }), { code: '42501', message: /permission denied for function/ }, 'authenticated');
}));

// ════════ 5) 071 활성 사용자 RLS ════════
const AUTH = (sub) => ({ role: 'authenticated', sub });
await check('5 모든 RLS 테이블에 restrictive 정책(api_rate_limits 제외)', async () => {
  const missing = (await db.query(`select tablename from pg_tables t where schemaname='public' and rowsecurity and tablename<>'api_rate_limits'
    and not exists(select 1 from pg_policies p where p.schemaname='public' and p.tablename=t.tablename and p.policyname='active_user_required' and p.permissive='RESTRICTIVE')`)).rows;
  assert.deepEqual(missing, []); ok();
  const n = Number((await db.query(`select count(*) n from pg_policies where policyname='active_user_required'`)).rows[0].n);
  assert.ok(n >= 15, `정책 수 ${n}`); ok();
  assert.equal(Number((await db.query(`select count(*) n from pg_policies where tablename='api_rate_limits'`)).rows[0].n), 0, 'api_rate_limits 정책 없음'); ok();
});
await check('5 활성 사용자 — 기존 permissive 정책 그대로', () => tx(async () => {
  await q(`insert into public.rls_probe(owner,note) values($1,'mine')`, [OWNER], AUTH(OWNER)); ok();
  await q(`insert into public.rls_probe(owner,note) values($1,'theirs')`, [OTHER]);
  assert.deepEqual((await q(`select note from public.rls_probe`, [], AUTH(OWNER))).rows, [{ note: 'mine' }], '본인 행만'); ok();
  await fails(q(`insert into public.rls_probe(owner,note) values($1,'x')`, [OTHER], AUTH(OWNER)), { code: '42501' }, '남의 owner 삽입은 기존 정책대로 거부');
  assert.equal((await q(`select id,name from public.users`, [], AUTH(OWNER))).rows.length, 6, 'users 조회(정책 재귀 없음)'); ok();
}));
await check('5 비활성·없는 사용자 — SELECT 0행, INSERT 거부', () => tx(async () => {
  await q(`insert into public.rls_probe(owner,note) values($1,'old')`, [INACTIVE]);
  for (const sub of [INACTIVE, U(96)]) {
    assert.equal((await q(`select * from public.rls_probe`, [], AUTH(sub))).rows.length, 0); ok();
    assert.equal((await q(`select id from public.users`, [], AUTH(sub))).rows.length, 0); ok();
    await fails(q(`insert into public.rls_probe(owner,note) values($1,'x')`, [sub], AUTH(sub)), { code: '42501', message: /row-level security/ }, `비활성 삽입 ${sub}`);
    const upd = await q(`update public.rls_probe set note='y' where owner=$1`, [sub], AUTH(sub));
    assert.equal(upd.affectedRows ?? 0, 0, '비활성 UPDATE 0행'); ok();
  }
  assert.equal((await one(`select public.current_user_is_active() v`, [], AUTH(INACTIVE))).v, false); ok();
  assert.equal((await one(`select public.current_user_is_active() v`, [], AUTH(''))).v, false, 'sub 없음 → false'); ok();
}));
await check('5 service_role 영향 없음', () => tx(async () => {
  await q(`insert into public.rls_probe(owner,note) values($1,'a'),($2,'b')`, [OWNER, INACTIVE]);
  assert.equal((await q(`select * from public.rls_probe`, [], { role: 'service_role', sub: INACTIVE })).rows.length, 2); ok();
}));
await check('5 EXPLAIN 에 InitPlan(행마다 재평가 안 함)', () => tx(async () => {
  const plan = (await q(`explain select * from public.rls_probe`, [], AUTH(OWNER))).rows.map((r) => r['QUERY PLAN']).join('\n');
  assert.match(plan, /InitPlan/); ok();
}));
await check('5 074 이후 로드된 RLS 테이블 전부 authenticated 조회 시 권한 오류 없음', () => tx(async () => {
  const tables = (await db.query(`select tablename from pg_tables where schemaname='public' and rowsecurity and tablename<>'api_rate_limits' order by 1`)).rows.map((r) => r.tablename);
  // approval_requests·approval_steps 는 040 정책끼리 서로 참조해 071 이전부터 42P17(무한 재귀) — 아래 10절에서 071 전 DB 로 따로 확인
  for (const t of tables.filter((x) => !['approval_requests', 'approval_steps'].includes(x))) { await q(`select count(*) from public.${t}`, [], AUTH(ADMIN)); ok(); }
}));

// ════════ 6) 072 요청 한도 ════════
const RL = `select allowed, remaining, reset from public.consume_rate_limit($1,$2,$3,$4)`;
await check('6 한도까지 허용 → 거부 → 창 경과 후 초기화', () => tx(async () => {
  const got = [];
  for (let i = 0; i < 4; i++) got.push(await one(RL, [OWNER, 'ai:test', 3, 60], svc));
  assert.deepEqual(got.map((r) => [r.allowed, r.remaining]), [[true, 2], [true, 1], [true, 0], [false, 0]]); ok();
  assert.ok(got.every((r) => +r.reset === +got[0].reset), 'reset 동일'); ok();
  // reset_at 만 과거로 — 초기화는 window_start 기준이라 여전히 거부(설계: 시간 창 고정)
  await q(`update public.api_rate_limits set reset_at = now() - interval '1 second' where user_id=$1`, [OWNER]);
  assert.equal((await one(RL, [OWNER, 'ai:test', 3, 60], svc)).allowed, false, 'reset_at 만 조작하면 초기화 안 됨'); ok();
  await q(`update public.api_rate_limits set window_start = window_start - interval '60 seconds' where user_id=$1`, [OWNER]);
  const r = await one(RL, [OWNER, 'ai:test', 3, 60], svc);
  assert.deepEqual([r.allowed, r.remaining], [true, 2], '창이 바뀌면 1부터'); ok();
  assert.ok(+r.reset > Date.now() - 60000, '새 reset'); ok();
}));
await check('6 50회 연속 호출 중 정확히 limit 개 허용 + 버킷·사용자 독립', () => tx(async () => {
  let allowed = 0;
  for (let i = 0; i < 50; i++) if ((await one(RL, [OTHER, 'ai:burst', 10, 3600], svc)).allowed) allowed++;
  assert.equal(allowed, 10); ok();
  assert.equal((await one(RL, [OTHER, 'ai:other', 10, 3600], svc)).allowed, true, '다른 버킷'); ok();
  assert.equal((await one(RL, [BOSS, 'ai:burst', 10, 3600], svc)).allowed, true, '다른 사용자'); ok();
  assert.equal((await one(`select used from public.api_rate_limits where user_id=$1 and bucket='ai:burst'`, [OTHER])).used, 10, 'used 가 limit 를 넘지 않음'); ok();
}));
await check('6 오래된 트랜잭션(앞선 창)이 새 창 카운터를 초기화하지 않음', () => tx(async () => {
  // 행이 이미 "다음 창"에 있는 상황 = 호출 트랜잭션의 now() 가 더 오래됨
  await q(`insert into public.api_rate_limits(user_id,bucket,window_start,used,reset_at)
    values($1,'ai:old', to_timestamp(floor(extract(epoch from now())/60)*60) + interval '60 seconds', 3, to_timestamp(floor(extract(epoch from now())/60)*60) + interval '120 seconds')`, [OWNER]);
  const r = await one(RL, [OWNER, 'ai:old', 3, 60], svc);
  assert.equal(r.allowed, false); ok();
  const row = await one(`select used, window_start > now() future from public.api_rate_limits where user_id=$1 and bucket='ai:old'`, [OWNER]);
  assert.deepEqual(row, { used: 3, future: true }, '카운터·창 유지'); ok();
  assert.ok(+r.reset > Date.now() + 60000, '실제 reset(새 창) 반환'); ok();
}));
await check('6 잘못된 인자 22023', () => tx(async () => {
  for (const args of [[null, 'b', 1, 60], [OWNER, '', 1, 60], [OWNER, ' ', 1, 60], [OWNER, 'x'.repeat(65), 1, 60], [OWNER, 'b', 0, 60], [OWNER, 'b', 1, 0], [OWNER, 'b', 1, 86401]]) {
    await fails(q(RL, args, svc), { code: '22023' }, JSON.stringify(args));
  }
}));
await check('6 권한 — authenticated·anon 실행·테이블 접근 불가, purge 동작', () => tx(async () => {
  await fails(q(RL, [OWNER, 'b', 1, 60], AUTH(OWNER)), { code: '42501', message: /permission denied for function/ }, 'authenticated');
  await fails(q(RL, [OWNER, 'b', 1, 60], { role: 'anon' }), { code: '42501' }, 'anon');
  await fails(q(`select * from public.api_rate_limits`, [], AUTH(OWNER)), { code: '42501', message: /permission denied for table/ }, '테이블 직접 조회');
  await fails(q(`select public.purge_rate_limits()`, [], AUTH(OWNER)), { code: '42501' }, 'purge authenticated');
  await q(`insert into public.api_rate_limits(user_id,bucket,window_start,used,reset_at) values($1,'p',now()-interval '9 days',1,now()-interval '8 days'),($1,'q',now(),1,now()+interval '1 hour')`, [BOSS]);
  assert.equal((await one(`select public.purge_rate_limits() n`, [], svc)).n, 1); ok();
}));

// ════════ 7) 073 청크 교체 ════════
const F1 = U(20), F2 = U(21);
const chunks = (n, v = 0.01, dims = 1536) => JSON.stringify(Array.from({ length: n }, (_, i) => ({
  content: `c${i}`, chunk_index: i, token_count: 5, embedding: `[${Array(dims).fill(v).join(',')}]` })));
const RFC = `select public.replace_file_chunks($1,$2::jsonb)`;
await check('7 replace_file_chunks — 교체·빈 배열·없는 파일·실패 시 보존', () => tx(async () => {
  await q(`insert into public.files(id,name) values($1,'a'),($2,'b')`, [F1, F2]);
  await q(`insert into public.file_chunks(file_id,content,chunk_index,embedding) values($1,'old0',0,$3),($1,'old1',1,$3),($2,'keep',0,$3)`, [F1, F2, VEC(0.5)]);
  await q(RFC, [F1, chunks(3)], svc);
  assert.deepEqual((await q(`select content from public.file_chunks where file_id=$1 order by chunk_index`, [F1])).rows.map((r) => r.content), ['c0', 'c1', 'c2']); ok();
  await fails(q(RFC, [F1, chunks(1, 0.1, 3)], svc), { code: '22000' }, '차원 틀린 임베딩'); // pgvector: expected 1536 dimensions
  assert.equal(await count(`select count(*) n from public.file_chunks where file_id=$1`, [F1]), 3, '실패 시 기존 청크 보존'); ok();
  await fails(q(RFC, [U(95), chunks(1)], svc), { code: 'P0002' }, '없는 파일');
  await fails(q(RFC, [F1, '{}'], svc), { code: '22023' }, '배열 아님');
  await q(RFC, [F1, '[]'], svc);
  assert.equal(await count(`select count(*) n from public.file_chunks where file_id=$1`, [F1]), 0, '빈 배열 → 비움'); ok();
  assert.equal(await count(`select count(*) n from public.file_chunks where file_id=$1`, [F2]), 1, '다른 파일 영향 없음'); ok();
  await fails(q(RFC, [F1, '[]'], AUTH(OWNER)), { code: '42501', message: /permission denied for function/ }, 'authenticated');
}));
const RLC = `select public.replace_local_file_chunks($1::jsonb,$2::jsonb) as id`;
const meta = (p) => JSON.stringify({ file_name: 'a.txt', file_path: p, file_type: 'TXT', file_hash: 'h', file_size: 10, last_modified: 1 });
const localChunks = (n) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ chunk_index: i, content: `l${i}`, embedding: VEC(0.02) })));
await check('7 replace_local_file_chunks — 본인 RLS·재동기화·비활성·무인증', () => tx(async () => {
  const { id } = await one(RLC, [meta('/a.txt'), localChunks(2)], AUTH(OWNER));
  const again = await one(RLC, [meta('/a.txt'), localChunks(1)], AUTH(OWNER));
  assert.equal(again.id, id, '같은 경로 → 같은 행'); ok();
  assert.equal(await count(`select count(*) n from public.local_file_chunks where local_file_id=$1`, [id]), 1); ok();
  assert.equal((await one(`select chunk_count, user_id from public.local_file_index where id=$1`, [id])).chunk_count, 1); ok();
  const other = await one(RLC, [meta('/a.txt'), localChunks(1)], AUTH(OTHER));
  assert.notEqual(other.id, id, '다른 사용자는 별도 행'); ok();
  assert.equal(await count(`select count(*) n from public.local_file_chunks where local_file_id=$1`, [id]), 1, '남의 청크 영향 없음'); ok();
  await fails(q(RLC, [meta('/b.txt'), localChunks(1)], AUTH(INACTIVE)), { code: '42501', message: /row-level security/ }, '비활성');
  await fails(q(RLC, [meta('/b.txt'), localChunks(1)], AUTH('')), { code: '42501' }, 'sub 없음');
  await fails(q(RLC, [meta('/b.txt'), localChunks(1)], { role: 'anon' }), { code: '42501', message: /permission denied for function/ }, 'anon');
}));
await check('7 권한 표(runbook)', async () => {
  const r = (await db.query(`select
    has_function_privilege('anon','public.replace_file_chunks(uuid,jsonb)','EXECUTE') a1,
    has_function_privilege('authenticated','public.replace_file_chunks(uuid,jsonb)','EXECUTE') a2,
    has_function_privilege('service_role','public.replace_file_chunks(uuid,jsonb)','EXECUTE') a3,
    has_function_privilege('anon','public.replace_local_file_chunks(jsonb,jsonb)','EXECUTE') b1,
    has_function_privilege('authenticated','public.replace_local_file_chunks(jsonb,jsonb)','EXECUTE') b2,
    (select prosecdef from pg_proc where oid='public.replace_local_file_chunks(jsonb,jsonb)'::regprocedure) b_sd`)).rows[0];
  assert.deepEqual(r, { a1: false, a2: false, a3: true, b1: false, b2: true, b_sd: false }); ok();
});

// ════════ 8) 074 users 칼럼 권한 ════════
await check('8 authenticated: 허용 칼럼만, 민감 칼럼·select * 거부, service_role 전체', () => tx(async () => {
  assert.equal((await q(`select id,name,email,role,is_active,rank_title from public.users`, [], AUTH(OWNER))).rows.length, 6); ok();
  for (const c of ['phone', 'address', 'resident_no', 'hire_date', 'account_lock_hash', 'memo_lock_hash']) {
    await fails(q(`select ${c} from public.users where id=$1`, [OWNER], AUTH(OWNER)), { code: '42501', message: /permission denied/ }, `본인 ${c}`);
    await fails(q(`select id from public.users where ${c} is not null`, [], AUTH(OWNER)), { code: '42501' }, `WHERE ${c}`);
  }
  await fails(q(`select * from public.users`, [], AUTH(OWNER)), { code: '42501' }, 'select *');
  await fails(q(`select id from public.users`, [], { role: 'anon' }), { code: '42501' }, 'anon');
  assert.equal((await q(`select phone from public.users where id=$1`, [OWNER], svc)).rows[0].phone, '010', 'service_role'); ok();
  // 본인 UPDATE(쓰기 권한은 그대로) — PostgREST return=representation(=RETURNING *)는 막힘
  await q(`update public.users set name='새이름' where id=$1`, [OWNER], AUTH(OWNER)); ok();
  await fails(q(`update public.users set name='x' where id=$1 returning *`, [OWNER], AUTH(OWNER)), { code: '42501' }, 'update returning *');
}));

// ════════ 9) 075 RESTRICT ════════
await check('9 대량이체 5개 테이블 RESTRICT·삭제 거부', () => tx(async () => {
  const r = (await db.query(`select c.conrelid::regclass::text t, c.confdeltype d from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=any(c.conkey)
    where c.contype='f' and c.confrelid='public.users'::regclass and a.attname='created_by'
      and c.conrelid::regclass::text in ('transfer_payees','transfer_items','fixed_expenses','fixed_expense_settings','monthly_expenses') order by 1`)).rows;
  assert.equal(r.length, 5); ok();
  assert.ok(r.every((x) => x.d === 'r'), JSON.stringify(r)); ok();
  const cols = async (t) => (await db.query(`select column_name, is_nullable, column_default from information_schema.columns where table_name=$1 and column_name<>'created_by'`, [t])).rows;
  // 각 테이블에 장부 주인 행 1개(필수 칼럼만 채움)
  for (const t of ['transfer_payees', 'transfer_items', 'fixed_expenses', 'fixed_expense_settings', 'monthly_expenses']) {
    const req = (await cols(t)).filter((c) => c.is_nullable === 'NO' && !c.column_default);
    const types = (await db.query(`select column_name, data_type from information_schema.columns where table_name=$1`, [t])).rows;
    const val = (c) => { const ty = types.find((x) => x.column_name === c.column_name).data_type;
      return /int|numeric|bigint/.test(ty) ? '1' : /date/.test(ty) ? `'2026-11-01'` : /bool/.test(ty) ? 'true' : `'2026-11'`; };
    await q(`insert into public.${t}(created_by${req.map((c) => ',' + c.column_name).join('')}) values($1${req.map((c) => ',' + val(c)).join('')})`, [LEDGER]);
  }
  await fails(q(`delete from public.users where id=$1`, [LEDGER]), { code: '23503' }, 'users 삭제');
  await fails(q(`delete from auth.users where id=$1`, [LEDGER]), { code: '23503' }, 'auth.users 삭제(대시보드 경로, CASCADE 연쇄)');
  assert.equal(await count(`select count(*) n from public.transfer_items where created_by=$1`, [LEDGER]), 1, '장부 유지'); ok();
}));

// ════════ 10) 리허설 SQL 통째(새 DB) ════════
const rehearsal = await text('supabase/operations/security-hardening-1130-rehearsal.sql');
await check('10 리허설 본문 = 070~075 파일(begin/commit 제외) 기계 생성 일치', async () => {
  const norm = (s) => s.split('\n').filter((l) => !/^\s*(begin|commit)\s*;\s*$/i.test(l) && !/^\s*set local lock_timeout/i.test(l) && l.trim() !== '').join('\n');
  for (const k of ['070', '071', '072', '073', '074', '075']) {
    const start = rehearsal.indexOf(`-- ===== ${k}_`);
    const end = rehearsal.indexOf('-- =====', start + 10);
    const section = rehearsal.slice(rehearsal.indexOf('\n', start) + 1, end);
    assert.equal(norm(section), norm(M[k]), `리허설 ${k} 구간이 마이그레이션 원문과 다름`); ok();
  }
});
const db2 = new PGlite({ extensions: { vector, uuid_ossp } });
dbs.push(db2);
await buildFixture(db2);
const snapshot = async () => (await db2.query(`select
  (select count(*) from pg_proc where proname in ('delete_document_chain','submit_document_approval','current_user_is_active','consume_rate_limit','purge_rate_limits','replace_file_chunks','replace_local_file_chunks'))::int procs,
  (select count(*) from pg_policies where policyname='active_user_required')::int pols,
  to_regclass('public.api_rate_limits') is null no_table,
  has_table_privilege('authenticated','public.users','SELECT') users_select,
  (select string_agg(confdeltype::text,'' order by conrelid::regclass::text) from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=any(c.conkey)
    where c.contype='f' and c.confrelid='public.users'::regclass and a.attname='created_by' and c.conrelid::regclass::text in ('transfer_payees','transfer_items','fixed_expenses','fixed_expense_settings','monthly_expenses')) fks`)).rows[0];
const before = await snapshot();
await check('10 (참고) 040 결재 정책 상호 재귀는 071·074 이전부터 존재', async () => {
  for (const t of ['approval_requests', 'approval_steps']) {
    await assert.rejects(db2.exec(`begin; select set_config('request.jwt.claim.sub','${ADMIN}',true); set local role authenticated; select count(*) from public.${t};`),
      (e) => e.code === '42P17'); await db2.exec('rollback'); ok();
  }
});
await check('10 리허설 SQL 원문 실행 — 오류 없이 끝나야 함', async () => {
  try { await db2.exec(rehearsal); ok(); } catch (e) { await db2.exec('rollback').catch(() => {}); throw e; }
});
await check('10 리허설 후 남은 객체 없음', async () => { assert.deepEqual(await snapshot(), before); ok(); });
await check('10 (참고) 리허설 확인1 의 replace_local_file_chunks 서명만 (jsonb,jsonb) 로 바꿔 실행하면 나머지 확인 통과', async () => {
  const patched = rehearsal.replace(`to_regprocedure('public.replace_local_file_chunks(uuid,jsonb)')`, `to_regprocedure('public.replace_local_file_chunks(jsonb,jsonb)')`);
  try { await db2.exec(patched); ok(); } catch (e) { await db2.exec('rollback').catch(() => {}); throw e; }
  assert.deepEqual(await snapshot(), before); ok();
});

console.log(`check-security-migrations-sql: ${checks} checks passed, ${failures.length} failed`);
for (const f of failures) console.log(`  ✗ ${f}`);
if (failures.length) process.exit(1);
