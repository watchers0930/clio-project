import { ApiError } from './api-error';
export async function boundedText(request: Request, limit = 65536) {
  const declared = request.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) throw new ApiError('요청 본문은 64KB 이하여야 합니다.', 413);
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0, result = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) { await reader.cancel(); throw new ApiError('요청 본문은 64KB 이하여야 합니다.', 413); }
      result += decoder.decode(value, { stream: true });
    }
    return result + decoder.decode();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('올바른 UTF-8 요청 본문이 필요합니다.');
  } finally { reader.releaseLock(); }
}
export async function boundedJson(request: Request): Promise<unknown> {
  const text = await boundedText(request);
  try { return JSON.parse(text); } catch { throw new ApiError('올바른 JSON이 필요합니다.'); }
}
