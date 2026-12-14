// 작업 종류별 모델 표(src/lib/ai/models.ts) 계약 — 12-14 실측한 OpenAI 호출 규칙과, 모든 호출이 표를 거치는지 고정한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AI_TASKS, chatParams, responsesParams, sdkParams, REASONING_HEADROOM_TOKENS } from './models';

test('추론이 켜진 작업은 max_completion_tokens 에 여유분을 더하고 temperature 를 넣지 않는다(솔은 기본값만 허용)', () => {
  const p = chatParams('analysis', { maxOutput: 1000, temperature: 0.2 });
  assert.equal(p.model, AI_TASKS.analysis.model);
  assert.equal(p.max_completion_tokens, 1000 + REASONING_HEADROOM_TOKENS);
  assert.equal('temperature' in p, false);
  assert.deepEqual(chatParams('mechanical', { maxOutput: 500, temperature: 0 }),
    { model: 'gpt-6-luna', reasoning_effort: 'none', max_completion_tokens: 500, temperature: 0 });
});

test('Responses API 는 이름이 다르다(reasoning.effort·max_output_tokens) — chat 파라미터를 넣으면 400', () => {
  const p = responsesParams('mechanical', { maxOutput: 16000 }) as Record<string, unknown>;
  assert.deepEqual(p, { model: 'gpt-6-luna', reasoning: { effort: 'none' }, max_output_tokens: 16000 });
  assert.equal('reasoning_effort' in p, false);
  assert.equal('max_completion_tokens' in p, false);
});

test('AI SDK 옵션은 추론을 강제하고 추론 강도를 넘긴다(@ai-sdk/openai 3.0.48 은 gpt-6 를 추론 모델로 못 알아봐 빼면 강도가 전송되지 않는다)', () => {
  for (const task of Object.keys(AI_TASKS) as (keyof typeof AI_TASKS)[]) {
    const p = sdkParams(task, { maxOutput: 1000 });
    assert.deepEqual(p.providerOptions, { openai: { forceReasoning: true, reasoningEffort: AI_TASKS[task].effort } });
    assert.equal(p.maxOutputTokens, 1000 + (AI_TASKS[task].effort === 'none' ? 0 : REASONING_HEADROOM_TOKENS));
  }
});

test('표 불변식: 솔은 추론 강도 none 을 받지 않는다(12-14 실측 400)', () => {
  for (const [task, v] of Object.entries(AI_TASKS)) if (v.model.includes('-sol')) assert.notEqual(v.effort, 'none', task);
});

const root = path.resolve(__dirname, '../../..');
function sources(dir: string): string[] {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) return /node_modules|\.next/.test(entry.name) ? [] : sources(rel);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [rel] : [];
  });
}
/** marker( 뒤 첫 인자 텍스트(괄호 짝 기준, 문자열 안 괄호는 무시). */
function callArgs(src: string, marker: string): string[] {
  const out: string[] = [];
  for (let at = src.indexOf(marker); at >= 0; at = src.indexOf(marker, at + 1)) {
    let i = at + marker.length, depth = 1, quote: string | null = null;
    const start = i;
    for (; i < src.length && depth > 0; i++) {
      const c = src[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'" || c === '`') quote = c;
      else if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth--;
    }
    out.push(src.slice(start, i - 1));
  }
  return out;
}

test('모든 OpenAI 호출이 작업 종류 표를 거친다(모델 이름 직접 지정 금지)', () => {
  let checked = 0;
  for (const file of sources('src')) {
    if (file === path.join('src', 'lib', 'ai', 'models.ts')) continue;
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(src, /openai\(\s*['"`]gpt-/, `${file}: openai('gpt-…') 대신 sdkParams(작업 종류)`);
    assert.doesNotMatch(src, /\bmodel\s*:\s*['"`]gpt-/, `${file}: model 을 직접 적지 말고 작업 종류 표로`);
    for (const body of callArgs(src, 'completions.create(')) { checked++; assert.match(body, /chatParams\(/, `${file}: chat 호출은 chatParams`); }
    for (const body of callArgs(src, 'responses.create(')) { checked++; assert.match(body, /responsesParams\(/, `${file}: Responses 호출은 responsesParams`); }
  }
  assert.ok(checked >= 17, `호출 지점을 너무 적게 찾았습니다(${checked}) — 검사기가 깨졌을 수 있습니다`);
});
