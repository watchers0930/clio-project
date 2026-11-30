// 빌트인 7종 렌더 전후 비교(설계 §4 단계 0·12, 결정 D1) — 실제 다운로드 라우트 GET 을 가짜 DB 로 호출해 결과를 남긴다.
// 같은 스크립트를 "착수 직전 커밋"(git worktree)과 현재 작업본에서 각각 돌리고 --diff 로 비교한다.
//   1) 기준선: git worktree add ~/.worktrees/clio-project-render-base <커밋> → node_modules 심링크 → 이 파일 복사 →
//      (worktree 에서) node --import tsx --experimental-test-module-mocks scripts/compare-builtin-renders.mjs --out /tmp/renders-base.json
//   2) 현재:  (작업본에서) 같은 명령 --out /tmp/renders-head.json
//   3) 비교:  node scripts/compare-builtin-renders.mjs --diff /tmp/renders-base.json /tmp/renders-head.json
// 사례: 7종 × {빈 입력, 샘플 입력} × {미리보기 inline, PDF 다운로드, DOCX 다운로드}.
// PDF 는 chromium 변환 직전 HTML 을 비교한다(변환기는 바뀌지 않음). DOCX 는 word/document.xml 텍스트.
// 작성자 칸 차이를 드러내려고 문서 작성자 이름(users.name)과 입력값 author 를 서로 다르게 둔다.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const args = process.argv.slice(2);

if (args[0] === '--diff') {
  const [base, head] = await Promise.all(args.slice(1, 3).map(async (f) => JSON.parse(await readFile(f, 'utf8'))));
  const keys = [...new Set([...Object.keys(base), ...Object.keys(head)])].sort();
  let changed = 0;
  for (const key of keys) {
    const a = base[key];
    const b = head[key];
    if (a?.hash === b?.hash) continue;
    changed++;
    console.log(`\n■ ${key}: ${a?.status ?? '없음'} → ${b?.status ?? '없음'}`);
    const aw = new Set((a?.text ?? '').split(/\s+/));
    const bw = new Set((b?.text ?? '').split(/\s+/));
    const removed = [...aw].filter((w) => w && !bw.has(w)).slice(0, 20);
    const added = [...bw].filter((w) => w && !aw.has(w)).slice(0, 20);
    if (removed.length) console.log(`  - 사라진 낱말: ${removed.join(' ')}`);
    if (added.length) console.log(`  + 생긴 낱말: ${added.join(' ')}`);
    if (!removed.length && !added.length) console.log(`  (낱말 같음 — 태그·속성·순서 차이. 길이 ${a?.text.length ?? 0} → ${b?.text.length ?? 0})`);
  }
  console.log(`\n비교 ${keys.length}건 중 차이 ${changed}건`);
  process.exit(0);
}

const outIndex = args.indexOf('--out');
if (outIndex < 0) throw new Error('--out <파일> 또는 --diff <기준> <현재>');
const outFile = args[outIndex + 1];

const { mock } = await import('node:test');
const USER = '00000000-0000-4000-8000-000000000001';
const SIGNER_NAME = '홍서명(작성자 계정)';
const STORED_AUTHOR = '김입력(입력값 author)';
let currentDoc = null;

// 가짜 Supabase — 어떤 체인이든 받고, 테이블별 고정값을 돌려준다
function fakeClient() {
  const rowsOf = (table) => {
    if (table === 'documents') return [currentDoc];
    if (table === 'users') return [{ id: USER, name: SIGNER_NAME, signature_path: null, role: 'user', rank_level: 5, department_id: null }];
    return [];
  };
  const builder = (table) => {
    const result = (single) => {
      const rows = rowsOf(table);
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    const chain = new Proxy({}, {
      get(_t, prop) {
        if (prop === 'then') return (resolve, reject) => Promise.resolve(result(false)).then(resolve, reject);
        if (prop === 'single' || prop === 'maybeSingle') return () => Promise.resolve(result(true));
        return () => chain;
      },
    });
    return chain;
  };
  return {
    from: builder,
    auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
    storage: { from: () => ({ download: async () => ({ data: null, error: { message: 'not found' } }), list: async () => ({ data: [], error: null }) }) },
  };
}

mock.module('@/lib/supabase/server', { exports: { createServerSupabaseClient: async () => fakeClient(), isSupabaseConfigured: () => true } });
mock.module('@/lib/supabase/admin', { exports: { createAdminSupabaseClient: () => fakeClient() } });
mock.module('@/lib/auth-helper', { exports: { getAuthUserId: async () => USER } });
const realPermissions = await import('@/lib/permissions');
mock.module('@/lib/permissions', { exports: {
  ...realPermissions,
  getUserRoleInfo: async () => ({ role: 'user', department_id: null, rank_level: 5 }),
  canAccessDocument: async () => true,
} });
// chromium 변환 대신 변환 직전 HTML 을 그대로 돌려준다
mock.module('@/lib/renderers/html-to-pdf', { exports: { htmlToPdf: async (html) => Buffer.from(html, 'utf-8') } });

const { GET } = await import('../src/app/api/documents/[id]/download/route.ts');
const builtin = await import('@/lib/templates/builtin');
const PizZip = (await import('pizzip')).default;

const BUILTIN_IDS = [
  'BUILTIN_EMPLOYMENT_CERTIFICATE_TEMPLATE_ID', 'BUILTIN_LEAVE_APPLICATION_TEMPLATE_ID', 'BUILTIN_APPROVAL_REQUEST_TEMPLATE_ID',
  'BUILTIN_STANDARD_LABOR_CONTRACT_TEMPLATE_ID', 'BUILTIN_WORKLOG_TEMPLATE_ID', 'BUILTIN_WEEKLY_REPORT_TEMPLATE_ID', 'BUILTIN_SHARE_TRANSFER_TEMPLATE_ID',
].map((k) => builtin[k]);

function sampleValue(field) {
  if (field.options?.length) return field.options[0];
  if (field.format === 'currency' || field.format === 'integer') return '1000';
  if (field.format === 'phone') return '010-1234-5678';
  if (field.type === 'date') return '2026-11-30';
  if (field.key === 'work_rows') return '[]';
  return `샘플-${field.key}`;
}

const normalize = (text) => text
  .replace(/data:[a-z/+.-]+;base64,[A-Za-z0-9+/=]+/g, 'data:…')
  .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z?/g, '<시각>');

async function capture(response) {
  const buffer = Buffer.from(await response.arrayBuffer());
  const type = response.headers.get('content-type') ?? '';
  let text;
  if (type.includes('wordprocessingml')) {
    const xml = new PizZip(buffer).file('word/document.xml')?.asText() ?? '';
    text = xml.replace(/<w:p[ >]/g, '\n$&').replace(/<[^>]+>/g, '');
  } else {
    text = buffer.toString('utf-8');
  }
  text = normalize(text);
  return { status: `${response.status} ${type.split(';')[0]}`, hash: createHash('sha256').update(`${response.status}|${type}|${text}`).digest('hex'), text };
}

const results = {};
for (const id of BUILTIN_IDS) {
  const bundle = builtin.resolveBuiltinTemplateBundle(id);
  if (!bundle) throw new Error(`빌트인 번들 없음: ${id}`);
  const name = bundle.name;
  const fields = bundle.bundle?.fields ?? [];
  const variants = {
    empty: { __template_name: name },
    sample: { __template_name: name, author: STORED_AUTHOR, ...Object.fromEntries(fields.map((f) => [f.key, sampleValue(f)])) },
  };
  for (const [variant, inputValues] of Object.entries(variants)) {
    currentDoc = {
      id: '00000000-0000-4000-8000-0000000000aa', title: name, template_id: null, created_by: USER, parent_id: null,
      content: `# ${name}\n\n본문 샘플 문단입니다. 비교용 고정 텍스트로 충분히 길게 적어 둡니다(50자 이상).`,
      input_values: inputValues, storage_path: null, output_format: 'pdf', status: 'draft',
    };
    for (const [mode, query] of [['inline', 'inline=true'], ['pdf', 'format=pdf'], ['docx', 'format=docx']]) {
      const request = new Request(`http://localhost/api/documents/${currentDoc.id}/download?${query}`);
      const response = await GET(request, { params: Promise.resolve({ id: currentDoc.id }) });
      results[`${name}|${variant}|${mode}`] = await capture(response);
    }
  }
}
await writeFile(outFile, JSON.stringify(results, null, 1));
console.log(`compare-builtin-renders: ${Object.keys(results).length}건 → ${outFile}`);
for (const [key, value] of Object.entries(results)) console.log(`  ${key}: ${value.status}`);
