import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createMemo, MEMO_LIMITS } from './memo-service';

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
