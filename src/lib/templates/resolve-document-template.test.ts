import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveDocumentTemplate, type ResolvedDocumentTemplate } from './resolve-document-template';
import { BUILTIN_TEMPLATES, builtinByExactName } from './builtin-registry';
import { resolveBuiltinTemplateBundle } from './builtin';

type Case = {
  name: string;
  input: Parameters<typeof resolveDocumentTemplate>[0];
  expected: { kind: string; key?: string; source?: string; reason?: string };
  sqlName?: string | null;
  builtinIdOnly?: boolean;
};
const { cases } = JSON.parse(readFileSync(new URL('./__fixtures__/template-resolution-cases.json', import.meta.url), 'utf-8')) as { cases: Case[] };

function pick(r: ResolvedDocumentTemplate) {
  if (r.kind === 'builtin') return { kind: r.kind, key: r.key, source: r.source };
  if (r.kind === 'none') return { kind: r.kind, reason: r.reason };
  return { kind: r.kind };
}

for (const c of cases) {
  test(`판정 사례표: ${c.name}`, () => {
    assert.deepEqual(pick(resolveDocumentTemplate(c.input)), c.expected);
  });
}

test('사례표의 SQL 기대값(sqlName)은 TS 판정과 같은 의미다 — 076 SQL 비교의 기준', () => {
  for (const c of cases.filter((x) => !x.builtinIdOnly)) {
    const r = resolveDocumentTemplate(c.input);
    const tsName = r.kind === 'builtin' && !c.input.template_id ? r.name : null;
    assert.equal(tsName, c.sqlName ?? null, c.name);
  }
});

test('빌트인 7종 모두 id로 번들을 만들 수 있고 이름이 정식 이름과 같다', () => {
  assert.equal(BUILTIN_TEMPLATES.length, 7);
  for (const t of BUILTIN_TEMPLATES) {
    assert.equal(resolveBuiltinTemplateBundle(t.id)?.name, t.name, t.key);
    assert.equal(builtinByExactName(t.name)?.key, t.key);
    assert.equal(t.matchesLegacyName(t.name), true, `${t.key} 정식 이름은 레거시 판정기에도 걸린다`);
  }
});

test('화면 항목(주석 합성 content)과 서버 행(input_values)이 같은 결과', () => {
  const inputs = { __template_name: '휴가원', leave_type: 'annual' };
  const server = resolveDocumentTemplate({ title: '내 휴가', template_id: null, content: '# 본문', input_values: inputs });
  const screen = resolveDocumentTemplate({ title: '내 휴가', template_id: null, content: `<!--DOCUMENT_INPUTS:${JSON.stringify(inputs)}-->\n# 본문` });
  assert.deepEqual(server, screen);
});
