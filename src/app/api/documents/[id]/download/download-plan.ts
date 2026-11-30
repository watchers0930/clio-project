// 문서 다운로드 라우트 전용 — "무엇을 할지"(거부/저장 파일/재렌더)만 결정하는 순수 함수(설계 §2.7 P1~P7).
// 실행(Storage·렌더러 호출)은 download-render.ts.
import type { DownloadFormat } from '@/lib/documents/download-format';
import {
  allowedDownloadFormats,
  defaultDownloadFormat,
  downloadFormatRejection,
  type DownloadFormatFacts,
} from '@/lib/templates/output-format-rules';

export type DownloadPlan =
  | { kind: 'reject'; status: 400; code: 'invalid_format' | 'format_not_allowed'; error: string; allowedFormats: DownloadFormat[] }
  | { kind: 'stored'; format: DownloadFormat | 'inline' }
  | { kind: 'render'; format: DownloadFormat | 'inline' };

export function planDownload(input: {
  requested: { ok: true; format: DownloadFormat | null } | { ok: false };
  inline: boolean;
  facts: DownloadFormatFacts;
  outputFormat: string | null;
  /**
   * 본문으로 다시 그릴 수 있는가(라벨 아님 + 본문 50자 초과 — 기존 규칙). PDF 는 저장 PDF가 있어도 다시 그린다
   * (생성 당시 폰트 수정 전 PDF는 한글이 비어 보였다 — download-format 이력).
   */
  rerenderable: boolean;
}): DownloadPlan {
  const { requested, inline, facts } = input;
  const allowedFormats = allowedDownloadFormats(facts);
  const isBuiltin = facts.resolved.kind === 'builtin' && !facts.isLabelContent;
  const hasStored = facts.storageExt !== null;

  // P1
  if (!requested.ok) {
    return { kind: 'reject', status: 400, code: 'invalid_format', error: '지원하지 않는 다운로드 형식입니다.', allowedFormats };
  }
  // P2 — 미리보기는 항상 HTML, 형식 허용 검사를 하지 않는다
  if (inline) {
    if (isBuiltin) return { kind: 'render', format: 'inline' };
    // 비빌트인은 현행 순서 유지(저장 파일 기반 미리보기 → 없으면 본문 렌더)
    return hasStored ? { kind: 'stored', format: 'inline' } : { kind: 'render', format: 'inline' };
  }
  // P3
  if (requested.format && !(allowedFormats as string[]).includes(requested.format)) {
    return { kind: 'reject', status: 400, code: 'format_not_allowed', error: downloadFormatRejection(facts), allowedFormats };
  }
  // P4 — 형식 미지정은 문서 기본 형식(거부하지 않음)
  const format = requested.format ?? defaultDownloadFormat(facts, input.outputFormat);
  // P5 — 빌트인 저장 파일은 생성 시점 스냅샷이라 입력값 편집 후 낡는다 → 항상 최신 입력값으로
  if (isBuiltin) return { kind: 'render', format };
  // P6
  if (hasStored && facts.storageExt === format && !(format === 'pdf' && input.rerenderable)) {
    return { kind: 'stored', format };
  }
  // P6' 비빌트인의 저장 양식 HTML(v7.68 이전 PDF 문서·커스텀 html 양식)은 PDF 요청에도 현행대로 그대로 — 본문 재렌더는 양식이 빠진
  // 텍스트가 된다. 화면은 PDF 요청에 HTML 이 오면 인쇄 창으로 연다(제안서 예외와 같은 처리)
  if (hasStored && facts.storageExt === 'html' && format === 'pdf') return { kind: 'stored', format };
  // P7 — 저장 확장자 ≠ 요청 포맷이면 저장 파일을 주지 않는다
  return { kind: 'render', format };
}
