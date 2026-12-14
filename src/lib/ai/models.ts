// src/lib/ai/models.ts — 작업 종류 → OpenAI 모델·추론 강도 표와 호출 파라미터 (서버 전용, 단일 출처)
// gpt-4o·gpt-4o-mini 는 2027-01-14 API 종료(공식 대체 gpt-6-luna) — https://developers.openai.com/api/docs/deprecations
// 12-14 실제 운영 요청으로 블라인드 비교: 계약 위험 분석 솔 43 / 루나 42 / 테라 37 / gpt-4o 27,
// 업무 채팅 솔 44 / 테라 43 / 루나 40 / 4o-mini 27 → 판단·작성은 솔, 추출·번역·요약은 루나.
// 모델을 바꿀 때는 이 파일만 고친다(호출부는 작업 종류만 넘긴다).
import { openai } from './budgeted-models';

export type AiTask = 'analysis' | 'chat' | 'longform' | 'mechanical';
type Effort = 'none' | 'low' | 'medium';

/**
 * - analysis: 계약 분석·문서 작성·수정 제안·문서 글자 읽기·계좌 추출처럼 정확도가 결과를 좌우하는 작업
 * - chat: AI 상담 답변
 * - longform: 수천~1만6천 토큰짜리 문서 생성. 솔은 출력 속도가 gpt-4o 의 약 1/2.4(12-14 실측 77 대 184 토큰/초)라
 *   라우트 시간 한도(최대 300초) 안에 못 끝난다 → 루나(실측 약 125 토큰/초)
 * - mechanical: 필드 추출·번역·요약·이름 붙이기·문서 글자 옮겨 적기(OCR) 등 판단이 단순한 작업
 */
export const AI_TASKS: Record<AiTask, { model: string; effort: Effort }> = {
  analysis: { model: 'gpt-6.2-sol', effort: 'medium' },
  chat: { model: 'gpt-6.2-sol', effort: 'low' },
  longform: { model: 'gpt-6-luna', effort: 'low' },
  mechanical: { model: 'gpt-6-luna', effort: 'none' },
};

/** 추론 토큰이 출력 상한을 먼저 써 버려 빈 답이 되지 않도록 추론이 켜진 작업에 더해 주는 여유분. */
export const REASONING_HEADROOM_TOKENS = 4000;

const outputLimit = (task: AiTask, maxOutput: number) =>
  maxOutput + (AI_TASKS[task].effort === 'none' ? 0 : REASONING_HEADROOM_TOKENS);

/**
 * OpenAI SDK chat.completions 파라미터.
 * - max_tokens 대신 max_completion_tokens(추론 토큰 포함)
 * - temperature 는 추론 강도 none 일 때만(솔은 기본값 1만 허용 — 12-14 실측 400)
 */
export function chatParams(task: AiTask, opts: { maxOutput: number; temperature?: number }) {
  const { model, effort } = AI_TASKS[task];
  return {
    model,
    reasoning_effort: effort,
    max_completion_tokens: outputLimit(task, opts.maxOutput),
    ...(effort === 'none' && opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
  };
}

/**
 * OpenAI SDK responses.create 파라미터 — Responses API 는 chat 과 이름이 다르다(reasoning.effort, max_output_tokens).
 * chatParams 를 여기에 넣으면 400 이 난다(12-14 검토에서 발견: OCR·계좌 추출).
 */
export function responsesParams(task: AiTask, opts: { maxOutput: number }) {
  const { model, effort } = AI_TASKS[task];
  return { model, reasoning: { effort }, max_output_tokens: outputLimit(task, opts.maxOutput) };
}

/**
 * Vercel AI SDK(generateText·streamText) 옵션. @ai-sdk/openai 3.0.48 은 gpt-6 계열을 추론 모델로 알아보지 못해
 * (dist/index.js isReasoningModel 은 o·gpt-5 만) 추론 강도를 보내지 않는다 → forceReasoning 으로 강제한다.
 * 추론 모델로 보내면 SDK 가 temperature 를 빼고 경고만 남긴다.
 */
export function sdkParams(task: AiTask, opts: { maxOutput: number }) {
  const { model, effort } = AI_TASKS[task];
  return {
    model: openai(model),
    maxOutputTokens: outputLimit(task, opts.maxOutput),
    providerOptions: { openai: { forceReasoning: true, reasoningEffort: effort } },
  };
}
