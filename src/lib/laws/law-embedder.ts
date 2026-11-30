import { generateBatchEmbeddings } from '@/lib/ai/embeddings';
export { generateEmbedding } from '@/lib/ai/embeddings';
/** Paid calls are batches, not one request per article. */
export async function generateEmbeddingsBatch(texts: string[], batchSize = 20): Promise<number[][]> {
  const results: number[][] = [];
  const size = Math.max(1, Math.min(20, batchSize));
  for (let i = 0; i < texts.length; i += size)
    results.push(...await generateBatchEmbeddings(texts.slice(i, i + size).map(text => text.slice(0, 8000))));
  return results;
}
