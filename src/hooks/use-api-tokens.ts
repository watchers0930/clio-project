'use client';

// 개인 접근 토큰(AI 연결용) 목록·발급·폐기 (설계서 §4.1·§9: /api/settings/api-tokens(/[id]))
//
// 발급은 로그인 비밀번호 재확인과 함께 한 번에 보낸다(설계 D8 — 서버가 verifyCurrentPassword 로 확인).
// 비밀번호·평문 토큰은 이 훅이 보관하지 않는다(평문은 호출부에 한 번 넘기기만).

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiMutate } from './csrf-client';
import { extractPlainToken, parseToken, parseTokenList } from '@/lib/autolog/client-contract';
import type { ApiTokenView } from '@/types/autolog';

export type CreateTokenResult =
  | { kind: 'created'; token: string }
  | { kind: 'wrong_password'; error: string }
  | { kind: 'error'; error: string };

export function useApiTokens() {
  const [tokens, setTokens] = useState<ApiTokenView[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [creating, setCreating] = useState(false);
  const [revokingIds, setRevokingIds] = useState<ReadonlySet<string>>(new Set());
  const seq = useRef(0);
  const statusRef = useRef(status);
  useEffect(() => { statusRef.current = status; }, [status]);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const res = await apiGet<unknown>('/api/settings/api-tokens');
    if (mine !== seq.current) return;
    if (!res.ok) { setStatus('error'); return; }
    setTokens(parseTokenList(res.data));
    setStatus('ready');
  }, []);

  useEffect(() => { void load(); }, [load]);

  const create = useCallback(async (name: string, expiresInDays: number, password: string): Promise<CreateTokenResult> => {
    setCreating(true);
    try {
      const res = await apiMutate<unknown>('/api/settings/api-tokens', 'POST', { name: name.trim(), expiresInDays, password });
      if (!res.ok) {
        // 400 wrong_password = 비밀번호 틀림(입력칸 아래에 표시), 429 = 시도 초과 — 그 밖은 일반 오류
        if (res.status === 400 && res.code === 'wrong_password') return { kind: 'wrong_password', error: res.error ?? '로그인 비밀번호가 올바르지 않습니다.' };
        return { kind: 'error', error: res.error ?? '토큰을 발급하지 못했습니다.' };
      }
      const token = extractPlainToken(res.data);
      // 발급 응답 자체가 목록 메타데이터({id,name,token_prefix,…,token})다 — 재조회를 기다리지 않고 평문을 바로 넘긴다.
      // parseToken 은 token 필드를 옮기지 않으므로 평문은 목록 상태에 남지 않는다.
      const meta = res.data && typeof res.data === 'object' ? parseToken(res.data as Record<string, unknown>) : null;
      if (meta?.id && statusRef.current === 'ready') {
        seq.current++; // 진행 중이던 목록 조회가 이 항목을 덮지 않게 무효화
        setTokens((prev) => [meta, ...prev.filter((t) => t.id !== meta.id)]);
      } else {
        // 목록이 아직 로딩·실패 상태이거나 응답 형태가 다르면 목록만 따로 다시 읽는다(발급 뒤 시작한 조회라 새 토큰 포함).
        // 평문 표시는 이 조회를 기다리지 않는다.
        void load();
      }
      if (!token) return { kind: 'error', error: '토큰은 만들어졌지만 값을 받지 못했습니다. 목록에서 폐기 후 다시 발급해 주세요.' };
      return { kind: 'created', token };
    } finally {
      setCreating(false);
    }
  }, [load]);

  const revoke = useCallback(async (id: string): Promise<string | null> => {
    setRevokingIds((prev) => new Set(prev).add(id));
    try {
      const res = await apiMutate<unknown>(`/api/settings/api-tokens/${encodeURIComponent(id)}`, 'DELETE');
      // 404 = 이미 폐기됨(다른 탭 등) — 목록에서 뺀다
      if (!res.ok && res.status !== 404) return res.error ?? '토큰을 폐기하지 못했습니다.';
      seq.current++;
      setTokens((prev) => prev.filter((t) => t.id !== id));
      return null;
    } finally {
      setRevokingIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
    }
  }, []);

  return { tokens, status, creating, revokingIds, reload: load, create, revoke };
}
