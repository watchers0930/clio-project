import { validateAudioDuration } from './audio-duration';
import { budgetedFetch } from '@/lib/http/ai-budget-context';
/**
 * OpenAI Whisper API를 통한 음성 텍스트 변환
 */

import OpenAI from 'openai';

export async function transcribeAudio(
  buffer: ArrayBuffer,
  fileName: string,
): Promise<string> {
  validateAudioDuration(buffer);
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY가 설정되지 않았습니다.');

  const openai = new OpenAI({ maxRetries: 0, fetch: budgetedFetch, apiKey });

  const file = new File([buffer], fileName, { type: 'audio/mp4' });

  const response = await openai.audio.transcriptions.create({
    model: 'whisper-1',
    file,
    language: 'ko',
    response_format: 'text',
    // 무음/노이즈에서 유튜브 아웃트로("시청해주셔서 감사합니다" 등) 환각을 억제
    temperature: 0,
  });

  return response as unknown as string;
}
