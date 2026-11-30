import { budgetedFetch } from '@/lib/http/ai-budget-context';
/**
 * OpenAI 임베딩 생성 + Supabase file_chunks 저장
 */

import OpenAI from 'openai';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { TextChunk } from './chunk-text';

const EMBEDDING_MODEL = 'text-embedding-3-small';
const BATCH_SIZE = 20;
const BATCH_DELAY_MS = 100;

let _openaiClient: OpenAI | null = null;
function getOpenAIClient(): OpenAI {
  if (_openaiClient) return _openaiClient;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY가 설정되지 않았습니다.');
  _openaiClient = new OpenAI({ maxRetries: 0, fetch: budgetedFetch, apiKey });
  return _openaiClient;
}

/** 단일 텍스트의 임베딩 생성 */
export async function generateEmbedding(text: string): Promise<number[]> {
  const openai = getOpenAIClient();
  const response = await openai.embeddings.create({
    model: EMBEDDING_MODEL,
    input: text,
  });
  return response.data[0].embedding;
}

/** 배치 임베딩 생성 */
export async function generateBatchEmbeddings(texts: string[]): Promise<number[][]> {
  const openai = getOpenAIClient();
  const response = await openai.embeddings.create({
    model: EMBEDDING_MODEL,
    input: texts,
  });
  return response.data
    .sort((a, b) => a.index - b.index)
    .map((d) => d.embedding);
}

export type EmbeddedChunkRow = { content: string; chunk_index: number; embedding: string; token_count: number };

/** Finish and validate every provider batch before touching existing search data. */
export async function prepareChunkRows(
  chunks: TextChunk[],
  embed: (texts: string[]) => Promise<number[][]> = generateBatchEmbeddings,
): Promise<EmbeddedChunkRow[]> {
  const rows: EmbeddedChunkRow[] = [];
  for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
    const batch = chunks.slice(i, i + BATCH_SIZE);
    const embeddings = await embed(batch.map(c => c.content));
    if (embeddings.length !== batch.length || embeddings.some(v => !Array.isArray(v) || v.length !== 1536 || v.some(n => !Number.isFinite(n))))
      throw new Error('Invalid embedding batch');
    rows.push(...batch.map((chunk, j) => ({
      content: chunk.content.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ''),
      chunk_index: chunk.index, embedding: JSON.stringify(embeddings[j]), token_count: chunk.tokenCount,
    })));
    if (i + BATCH_SIZE < chunks.length) await new Promise(r => setTimeout(r, BATCH_DELAY_MS));
  }
  return rows;
}

/** Replacement is atomic: provider, insert, or constraint failure preserves all old chunks. */
export async function generateAndStoreChunks(
  supabase: SupabaseClient, fileId: string, chunks: TextChunk[],
): Promise<{ stored: number; errors: number }> {
  const rows = await prepareChunkRows(chunks);
  const { error } = await supabase.rpc('replace_file_chunks', { p_file: fileId, p_chunks: rows });
  if (error) throw error;
  return { stored: rows.length, errors: 0 };
}
