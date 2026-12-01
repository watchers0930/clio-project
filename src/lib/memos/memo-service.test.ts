import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createMemo, MEMO_LIMITS, memoUpdateSchema, parseMemoInput } from './memo-service';

function fakeAdmin(fail = false) {
  const inserted: Record<string, unknown>[] = [];
  const admin = { from(table: string) {
    assert.equal(table, 'memos');
    return { insert(row: Record<string, unknown>) {
      inserted.push(row);
      return { select: () => ({ single: async () => (fail ? { data: null, error: { code: 'X', message: 'boom' } } : { data: { id: 'm1', ...row }, error: null }) }) };
    } };
  } } as unknown as SupabaseClient;
  return { admin, inserted };
}

test('메모 저장: 본인 소유·제목 앞뒤 공백 정리·빈 내용은 null·기본 색상', async () => {
  const f = fakeAdmin();
  const m = await createMemo(f.admin, 'owner', { title: '  아이디어  ', content: '   ' });
  assert.deepEqual(f.inserted[0], { title: '아이디어', content: null, color: 'default', created_by: 'owner' });
  assert.equal(m.title, '아이디어');
});

test('메모 저장 거부: 제목 없음·길이 초과·모르는 색상·객체 아님 — DB 에 쓰지 않는다', async () => {
  for (const bad of [null, {}, { title: '   ' }, { title: 'a'.repeat(MEMO_LIMITS.title + 1) }, { title: 't', content: 'a'.repeat(MEMO_LIMITS.content + 1) }, { title: 't', color: 'black' }]) {
    const f = fakeAdmin();
    await assert.rejects(createMemo(f.admin, 'owner', bad), { status: 400 });
    assert.equal(f.inserted.length, 0);
  }
});

test('메모 저장 DB 오류는 500 으로 감싸고 원문을 노출하지 않는다', async (t) => {
  t.mock.method(console, 'error', () => {});
  await assert.rejects(createMemo(fakeAdmin(true).admin, 'owner', { title: 't' }), { status: 500, message: '메모를 저장하지 못했습니다.' });
});

test('검증 오류는 한글 문구 — 제목 없음·색상·제어 문자·폭 없는 공백 제목', async () => {
  const cases: Array<[unknown, RegExp]> = [
    [{ content: '내용만' }, /제목 필수/], [{ title: '​​' }, /제목 필수/],
    [{ title: 't', color: 'black' }, /지원하지 않는 색상/], [{ title: 't', content: 'a\u0000b' }, /쓸 수 없는 문자/],
  ];
  for (const [bad, msg] of cases) await assert.rejects(createMemo(fakeAdmin().admin, 'owner', bad), { status: 400, message: msg });
  const f = fakeAdmin();
  await createMemo(f.admin, 'owner', { title: '줄바꿈\t탭', content: '첫 줄\n둘째 줄\r\n셋째' });
  assert.equal(f.inserted.length, 1, '줄바꿈·탭은 허용');
});

test('수정(PATCH) 검증도 같은 규칙 — 부분 수정 허용, 길이·색상·빈 제목은 거부', () => {
  assert.deepEqual(parseMemoInput(memoUpdateSchema, { is_pinned: true }), { is_pinned: true });
  assert.deepEqual(parseMemoInput(memoUpdateSchema, { color: 'blue', extra: 1 }), { color: 'blue' });
  for (const bad of [{ title: '' }, { title: 'a'.repeat(MEMO_LIMITS.title + 1) }, { color: 'black' }, { content: 'a'.repeat(MEMO_LIMITS.content + 1) }, { is_pinned: 'yes' }]) {
    assert.throws(() => parseMemoInput(memoUpdateSchema, bad), { status: 400 });
  }
});
