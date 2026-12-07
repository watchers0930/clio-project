import test from 'node:test';
import assert from 'node:assert/strict';
import { generationValidationFields, normalizeExtractedValue } from './generation-input-rules';
import type { TemplateFieldDefinition } from '@/lib/templates/template-schema';

const f = (over: Partial<TemplateFieldDefinition>): TemplateFieldDefinition => ({ key: 'k', label: '칸', type: 'text', ...over });

test('자동입력 값 정리: 금액·정수는 숫자·쉼표(+원)만, 바꿀 수 없으면 비움(틀린 숫자 금지)', () => {
  const money = f({ format: 'currency' });
  assert.equal(normalizeExtractedValue(money, '3,000,000원'), '3000000');
  assert.equal(normalizeExtractedValue(money, ' 1500 '), '1500');
  for (const bad of ['약 300만원', '300만원', '1억', '-5', '3.5']) assert.equal(normalizeExtractedValue(money, bad), '', bad);
  assert.equal(normalizeExtractedValue(f({ format: 'integer' }), '12명'), '');
});

test('자동입력 값 정리: 전화는 국가번호 떼고 숫자만, 0으로 시작 9~11자리만(모호하면 비움) / 선택지는 일치할 때만', () => {
  const phone = f({ format: 'phone' });
  for (const [raw, want] of [
    ['+82 10-1234-5678', '01012345678'], ['+82-2-123-4567', '021234567'], ['(02) 123-4567', '021234567'],
    ['+82 (0)10-1234-5678', '01012345678'], ['+82-0-2-123-4567', '021234567'], ['0082-10-1234-5678', '01012345678'],
    ['010-8490-9271', '01084909271'], ['821-555-1234', ''], ['114', ''], ['대표번호', ''], ['010-1234-5678 (내선 2)', ''],
  ] as const) assert.equal(normalizeExtractedValue(phone, raw), want, raw);
  const sel = f({ type: 'select', options: ['정규직', ' 계약직 '] });
  assert.equal(normalizeExtractedValue(sel, '계약직'), '계약직');
  assert.equal(normalizeExtractedValue(sel, '파트타임'), '');
  const chk = f({ type: 'checkbox', options: ['A', 'B'] });
  assert.equal(normalizeExtractedValue(chk, 'A, C, B'), 'A,B');
  assert.equal(normalizeExtractedValue(f({}), '  그대로  '), '그대로');
});

test('생성 검증 필드: 자동입력·AI 보강 칸과 계약서 양식은 필수 아님, 형식은 유지', () => {
  const fields = [f({ key: 'a', required: true }), f({ key: 'b', required: true, autoFill: 'user' }), f({ key: 'c', required: true, aiAssist: true, format: 'phone' })];
  assert.deepEqual(generationValidationFields(fields, '사용자 양식').map((x) => x.required), [true, false, false]);
  assert.equal(generationValidationFields(fields, '사용자 양식')[2].format, 'phone');
  assert.equal(generationValidationFields(fields, '용역계약서')[0].required, false);
});
