'use client';

import { csrfFetch } from './csrf-client';
import { useCallback, useRef, useState } from 'react';

export interface Caption {
  id: string;        // 발화 고유 키
  name: string;      // 발화자 이름
  original: string;  // 원문
  translated: string; // 번역문 (도착 전엔 '')
}

const MAX_CAPTIONS = 4; // 화면에 유지할 최근 자막 수

/**
 * 라이브 자막 상태·번역 로직 훅.
 * pushFinal(id, name, text) 를 최종 발화마다 호출 → 번역 API 호출 후 자막 목록 갱신.
 */
export function useLiveCaptions(targetLang: string) {
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [translateError, setTranslateError] = useState<string | null>(null); // 번역 실패 사유(한도 초과 등). 성공하면 지움
  const targetRef = useRef(targetLang);
  targetRef.current = targetLang;
  // clear()·회의 종료 시 증가 → 이전 세대 요청의 늦은 응답은 무시
  const generationRef = useRef(0);
  // 요청 발신 순서. 오류 상태는 이미 반영된 것보다 최근 요청의 결과만 덮어쓴다(늦게 온 옛 성공이 최신 한도 오류를 지우지 않게)
  const seqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  const inflightRef = useRef(new Set<AbortController>());

  const pushFinal = useCallback(async (id: string, name: string, text: string) => {
    const clean = text.trim();
    if (!clean) return;

    // 원문 먼저 표시(번역 대기), 목록 최대 MAX 유지
    setCaptions((prev) => [...prev, { id, name, original: clean, translated: '' }].slice(-MAX_CAPTIONS));

    const generation = generationRef.current;
    const seq = ++seqRef.current;
    const lang = targetRef.current;
    const controller = new AbortController();
    inflightRef.current.add(controller);
    // 같은 세대이고 아직 더 최근 결과가 반영되지 않았을 때만 오류 상태를 갱신
    const applyError = (error: string | null) => {
      if (generation !== generationRef.current || seq < appliedSeqRef.current) return;
      appliedSeqRef.current = seq;
      setTranslateError(error);
    };

    try {
      const res = await csrfFetch('/api/meetings/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean, targetLang: lang }),
        signal: controller.signal,
      });
      const json = await res.json().catch(() => null);
      if (generation !== generationRef.current) return;
      const ok = res.ok && json?.success;
      applyError(ok ? null : (json?.error ?? '번역하지 못해 원문만 표시합니다.'));
      // 요청 중 대상 언어가 바뀌었으면 옛 언어 번역은 붙이지 않고 원문을 유지
      if (!ok || lang !== targetRef.current) return;
      const translated: string = json.data?.translated ?? '';
      setCaptions((prev) => prev.map((c) => (c.id === id ? { ...c, translated } : c)));
    } catch (e) {
      // 정리(clear)로 취소된 요청은 조용히 무시, 네트워크 실패는 원문 유지 + 안내
      if ((e as Error).name !== 'AbortError') applyError('네트워크 오류로 번역하지 못해 원문만 표시합니다.');
    } finally {
      inflightRef.current.delete(controller);
    }
  }, []);

  const clear = useCallback(() => {
    generationRef.current += 1;
    appliedSeqRef.current = seqRef.current;
    inflightRef.current.forEach((c) => c.abort());
    inflightRef.current.clear();
    setCaptions([]);
    setTranslateError(null);
  }, []);

  return { captions, translateError, pushFinal, clear };
}
