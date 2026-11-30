import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareChunkRows, generateAndStoreChunks } from './embeddings';
import { chunkText } from './chunk-text';
import type { SupabaseClient } from '@supabase/supabase-js';

const vector = () => Array<number>(1536).fill(0.01);
test('large documents exceeding both old text and chunk limits are fully embedded', async () => {
  const text = '계약서 조항을 확인합니다. '.repeat(20_000);
  const chunks = chunkText(text);
  assert.ok(text.length>200_000); assert.ok(chunks.length>100);
  let calls = 0;
  const rows = await prepareChunkRows(chunks, async texts => { calls++; assert.ok(texts.length<=20); return texts.map(vector); });
  assert.equal(rows.length,chunks.length); assert.equal(calls,Math.ceil(chunks.length/20));
  assert.equal(rows.at(-1)?.chunk_index,chunks.at(-1)?.index);
});
test('failed or incomplete provider batch aborts replacement preparation', async () => {
  const chunks = Array.from({length:21}, (_,index) => ({ index, content: 'content', tokenCount: 3 }));
  let calls=0;
  await assert.rejects(prepareChunkRows(chunks, async texts => { if (++calls===2) throw new Error('provider failed'); return texts.map(vector); }), /provider failed/);
  await assert.rejects(prepareChunkRows(chunks.slice(0,1), async () => []), /Invalid embedding/);
  await assert.rejects(prepareChunkRows(chunks.slice(0,1), async () => [[NaN]]), /Invalid embedding/);
});
test('empty replacement uses the atomic DB boundary and propagates storage failures', async () => {
  const admin = { rpc: async (name: string,args: unknown) => {
    assert.equal(name,'replace_file_chunks'); assert.deepEqual(args,{p_file:'file',p_chunks:[]});
    return { error: { message: 'transaction rolled back' } };
  } } as unknown as SupabaseClient;
  await assert.rejects(generateAndStoreChunks(admin,'file',[]), {message:'transaction rolled back'});
});
