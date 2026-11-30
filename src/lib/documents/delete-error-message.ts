// 문서·파일 삭제 실패 응답을 사용자 안내 문구로 바꾼다.
// 서버가 보낸 error 문구를 우선 쓰고, 본문이 없을 때(HTML 오류 페이지 등)만 상태 코드별 기본 문구를 쓴다.

type DeleteErrorBody = { error?: unknown; code?: unknown } | null;

const RETRY_HINT = '잠시 후 다시 시도해 주세요.';

const STATUS_FALLBACK: Record<number, string> = {
  400: '입력값을 확인해 주세요.',
  401: '로그인이 필요합니다.',
  403: '삭제 권한이 없습니다.',
  404: '삭제할 항목을 찾을 수 없습니다.',
  409: `다른 작업과 충돌했습니다. ${RETRY_HINT}`,
  503: `일시적인 오류입니다. ${RETRY_HINT}`,
};

export async function readDeleteError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as DeleteErrorBody;
  const serverMessage = typeof body?.error === 'string' ? body.error.trim() : '';
  const message = serverMessage
    || STATUS_FALLBACK[res.status]
    || (res.status >= 500 ? STATUS_FALLBACK[503] : fallback);

  // 충돌(conflict)은 재시도로 풀리는 오류라 재시도 안내를 보장한다. 잠금 참조·휴가 연결은 재시도해도 같으므로 붙이지 않는다.
  if (res.status === 409 && body?.code === 'conflict' && !message.includes('잠시 후')) {
    return `${message} ${RETRY_HINT}`;
  }
  return message;
}

// 일괄 삭제 실패를 사유별로 묶는다. 예: "3개 삭제하지 못했습니다. 결재 중…(2건) / 휴가 신청에…(1건)"
// objectWithParticle: '문서를' · '파일을'처럼 조사까지 붙여 넘긴다
export function summarizeDeleteFailures(errors: string[], objectWithParticle: string): string {
  if (errors.length === 0) return '';
  const counts = new Map<string, number>();
  for (const error of errors) counts.set(error, (counts.get(error) ?? 0) + 1);

  const reasons = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  const shown = reasons.slice(0, 2).map(([reason, count]) => (reasons.length > 1 || count > 1 ? `${reason}(${count}건)` : reason));
  const rest = reasons.length > 2 ? ` 외 ${reasons.length - 2}가지 사유` : '';
  return `${errors.length}개 ${objectWithParticle} 삭제하지 못했습니다. ${shown.join(' / ')}${rest}`;
}
