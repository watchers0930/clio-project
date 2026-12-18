'use client';

// 관리비 고지서 PDF 불러오기 상태 — 단계: idle → analyzing → review → saving (오류 시 이전 단계 유지)
// 저장 가능 판단은 서버와 같은 공용 함수(checkDecisions)로 하고, 최종 판단은 서버가 다시 한다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiMutate, csrfFetch } from './csrf-client';
import { checkDecisions } from '@/lib/maintenance-fees/bill-match';
import type { BillCommitInput, BillCommitResult, BillImportPreview, DecisionCheck, RowDecision } from '@/lib/maintenance-fees/bill-import-types';

export type BillImportStep = 'idle' | 'analyzing' | 'review' | 'saving';

const ANALYZE_URL = '/api/maintenance-fees/import';
const COMMIT_URL = '/api/maintenance-fees/import/commit';
// 서버 상한(설계 §4.1)과 같은 값 — 큰 파일을 보내기 전에 알려 주는 안내용, 최종 판단은 서버
const MAX_BYTES = 4 * 1024 * 1024;

/** 보내기 전 안내 — 서버와 같은 문구 */
function precheck(file: File): string | null {
  if (!/\.pdf$/i.test(file.name)) return 'PDF 파일만 불러올 수 있습니다.';
  if (file.size > MAX_BYTES) return '파일이 4MB를 넘습니다.';
  return null;
}

/** 자동 연결은 matched 행만 — 모호·구분 불일치·미일치는 사용자가 고른다 */
function initialDecisions(preview: BillImportPreview): Record<number, RowDecision> {
  const out: Record<number, RowDecision> = {};
  for (const m of preview.matches) {
    if (m.status === 'matched' && m.itemId) out[m.rowIndex] = { rowIndex: m.rowIndex, mode: 'existing', itemId: m.itemId, rename: false };
  }
  return out;
}

// Vercel 본문 한도 초과(413)는 함수 밖에서 JSON 이 아닌 응답으로 올 수 있어 상태 코드로도 문구를 정한다
function analyzeError(status: number, error?: string): string {
  if (error) return error;
  if (status === 413) return '파일이 4MB를 넘습니다.';
  return '고지서를 분석하지 못했습니다.';
}

// 동의는 "어느 줄이 어느 기존 기록을 덮어쓰는가"에 대한 것 — 항목 집합이 같아도 줄을 맞바꿔 연결하면 덮어쓸 금액·사용량이
// 달라지므로 줄·항목 쌍으로 묶는다. 한 분석 안에서 줄의 값과 항목의 기존 기록은 고정이라 쌍이 같으면 덮어쓸 내용도 같다.
const targetsKey = (check: DecisionCheck) =>
  check.overwriteTargets
    .map((t) => `${t.rowIndex}:${t.itemId}`)
    .sort()
    .join(',');

// 응답을 받지 못한 저장(연결 끊김, 플랫폼 시간 초과처럼 서버 JSON 이 없는 5xx)은 서버에서 끝났을 수 있다.
// 서버가 JSON 으로 거절한 경우(4xx·롤백된 500)만 확실한 실패다.
const outcomeUnknown = (status: number, error?: string) => status === 0 || (status >= 500 && !error);

export function useFeeBillImport() {
  const [step, setStep] = useState<BillImportStep>('idle');
  const [file, setFile] = useState<File | null>(null); // 마지막으로 분석에 성공한 파일 — "다시 분석"용
  const [preview, setPreview] = useState<BillImportPreview | null>(null);
  const [decisions, setDecisions] = useState<Record<number, RowDecision>>({});
  // 덮어쓰기 동의는 "그때 본 대상 목록"에 대한 동의 — 대상이 바뀌면 동의가 풀린다
  const [consentKey, setConsentKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false); // 409 — 분석 뒤 데이터가 바뀌었거나 만료, 다시 분석해야 저장 가능
  // 저장 결과 미확정 — 같은 토큰으로 다시 저장하면 이미 바뀐 기록 때문에 엉뚱한 충돌(409)이 나므로 다시 분석으로 확인하게 막는다
  const [uncertain, setUncertain] = useState(false);
  // 한 번이라도 결과 미확정이 있었으면 모달을 닫을 때 목록을 다시 불러온다 (다시 분석·다른 파일 선택으로도 풀리지 않음)
  const [maybeSaved, setMaybeSaved] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  // 저장 버튼을 빠르게 두 번 누르면 상태 반영 전에 commit 이 두 번 불린다 — 두 번째가 첫 요청을 끊으면
  // 서버는 첫 요청으로 저장을 마쳤는데 화면은 두 번째의 충돌(409)을 보여주게 되므로 ref 로 한 번만 보낸다
  const savingRef = useRef(false);

  // 언마운트(모달 닫기) 시 진행 중 요청 취소
  useEffect(() => () => abortRef.current?.abort(), []);

  // 새 요청을 시작하면 이전 요청은 취소 — 늦게 온 이전 응답이 화면을 덮지 않게
  const begin = useCallback(() => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    return ctrl;
  }, []);

  const analyze = useCallback(
    async (next: File) => {
      const pre = precheck(next);
      if (pre) {
        setError(pre);
        return;
      }
      const ctrl = begin();
      const prevStep: BillImportStep = preview ? 'review' : 'idle';
      setStep('analyzing');
      setError(null);
      const form = new FormData();
      form.append('file', next);
      try {
        const res = await csrfFetch(ANALYZE_URL, { method: 'POST', body: form, signal: ctrl.signal, headers: { Accept: 'application/json' } });
        const json = (await res.json().catch(() => ({}))) as { success?: boolean; data?: BillImportPreview; error?: string };
        if (ctrl.signal.aborted) return;
        if (!res.ok || !json.success || !json.data) {
          setError(analyzeError(res.status, json.error));
          setStep(prevStep);
          return;
        }
        setFile(next);
        setPreview(json.data);
        setDecisions(initialDecisions(json.data));
        setConsentKey(null);
        setStale(false);
        setUncertain(false);
        setStep('review');
      } catch {
        if (ctrl.signal.aborted) return;
        setError('네트워크 오류가 발생했습니다. 다시 시도해 주세요.');
        setStep(prevStep);
      }
    },
    [preview, begin],
  );

  const reanalyze = useCallback(() => {
    if (file) void analyze(file);
  }, [file, analyze]);

  /** 다른 파일 고르기 — 분석 결과를 버리고 처음 단계로 */
  const reset = useCallback(() => {
    abortRef.current?.abort();
    setStep('idle');
    setFile(null);
    setPreview(null);
    setDecisions({});
    setConsentKey(null);
    setError(null);
    setStale(false);
    setUncertain(false);
  }, []);

  /** value: 'new' = 새 항목으로 추가, '' = 선택 해제, 그 외 = 기존 항목 id */
  const decide = useCallback((rowIndex: number, value: string) => {
    setDecisions((prev) => {
      const next = { ...prev };
      if (value === '') delete next[rowIndex];
      else if (value === 'new') next[rowIndex] = { rowIndex, mode: 'new' };
      else next[rowIndex] = { rowIndex, mode: 'existing', itemId: value, rename: false };
      return next;
    });
  }, []);

  const setRename = useCallback((rowIndex: number, rename: boolean) => {
    setDecisions((prev) => {
      const d = prev[rowIndex];
      if (!d || d.mode !== 'existing') return prev;
      return { ...prev, [rowIndex]: { ...d, rename } };
    });
  }, []);

  const decisionList = useMemo(() => Object.values(decisions), [decisions]);

  // 덮어쓰기 대상은 동의 여부와 무관 → 동의한 것으로 계산해 대상 목록을 얻고, 동의가 그 목록과 맞을 때만 overwrite=true
  const { check, overwrite } = useMemo(() => {
    if (!preview) return { check: null, overwrite: false };
    const assumed = checkDecisions(preview, decisionList, true);
    const agreed = consentKey !== null && consentKey === targetsKey(assumed);
    return { check: agreed ? assumed : checkDecisions(preview, decisionList, false), overwrite: agreed };
  }, [preview, decisionList, consentKey]);

  const agreeOverwrite = useCallback(
    (agree: boolean) => {
      if (!preview) return;
      setConsentKey(agree ? targetsKey(checkDecisions(preview, decisionList, true)) : null);
    },
    [preview, decisionList],
  );

  const checksOk = !!preview && preview.checks.length > 0 && preview.checks.every((c) => c.ok);
  const canSave = step === 'review' && !stale && !uncertain && !!preview?.token && checksOk && !!check?.ok;

  /** 저장 — 성공하면 결과, 실패하면 null(오류 문구는 error 에) */
  const commit = useCallback(async (): Promise<BillCommitResult | null> => {
    if (!canSave || !preview?.token || savingRef.current) return null;
    const ordered = preview.rows.map((r) => decisions[r.index]).filter((d): d is RowDecision => !!d);
    const body: BillCommitInput = { token: preview.token, decisions: ordered, overwrite };
    const ctrl = begin();
    savingRef.current = true;
    setStep('saving');
    setError(null);
    const res = await apiMutate<BillCommitResult>(COMMIT_URL, 'POST', body, ctrl.signal);
    savingRef.current = false;
    if (ctrl.signal.aborted) return null;
    if (!res.ok || !res.data) {
      // 성공 응답인데 결과가 비었어도 저장 여부는 모른다
      if (res.ok || outcomeUnknown(res.status, res.error)) {
        setUncertain(true);
        setMaybeSaved(true);
        setError('저장 결과를 확인하지 못했습니다. 이미 저장됐을 수 있으니 다시 분석해 이 달 기록을 확인해 주세요.');
      } else {
        setError(res.error || '관리비를 저장하지 못했습니다. 변경은 모두 취소됐습니다.');
        if (res.status === 409) setStale(true);
      }
      setStep('review');
      return null;
    }
    return res.data;
  }, [canSave, preview, decisions, overwrite, begin]);

  return { step, file, preview, decisions, check, overwrite, error, stale, uncertain, maybeSaved, canSave, analyze, reanalyze, reset, decide, setRename, agreeOverwrite, commit };
}
