import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// users↔departments 는 관계가 여럿(users.department_id·departments.manager_id·events/files/templates 등 연결 테이블)이라
// 관계를 지정하지 않은 departments(...) 조인은 PostgREST 가 HTTP 300(PGRST201)으로 거절한다(2026-12-01 운영 자동기록 반영 실패).
const ROOT = join(process.cwd(), 'src');
function sources(dir: string, out: string[] = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) sources(full, out);
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

test('departments 조인은 FK 를 지정한다', () => {
  const offenders = sources(ROOT).flatMap(file => readFileSync(file, 'utf8').split('\n')
    // 별칭(dept:departments(...))·FK 아닌 힌트(departments!inner(...))도 관계 미지정이다 — 허용은 !<FK이름>_fkey 뿐
    .map((line, i) => ([...line.matchAll(/\bdepartments(!\w+)?\(/g)].some(m => !m[1]?.endsWith('_fkey')) ? `${file.slice(ROOT.length + 1)}:${i + 1}` : null))
    .filter((hit): hit is string => hit !== null));
  assert.deepEqual(offenders, []);
});
