'use client';

// 주간업무 자동기록 항목 조회·추가·삭제·되돌리기·지금 반영·반영 대상 바꾸기
// (설계서 §9: /api/autolog/items · /items/restore · /sync · /target — 본인 데이터만, 변이는 CSRF)
//
// 변이 뒤에는 목록을 한 번 다시 읽는다 — 한 항목 저장이 같은 주 다른 항목의 상태(대기·반영)까지 바꾸기 때문.

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiMutate } from './csrf-client';
import { parseItemsPayload } from '@/lib/autolog/client-contract';
import { summarizeItemResult, syncLine } from '@/lib/autolog/result-text';
import type { AutologItemView, AutologWeekView, ItemResult, SyncResult } from '@/types/autolog';

export interface AutologItemInput { date: string; title: string; content?: string; progress?: string; taskKey?: string }

// 실패면 error(화면에 보일 사유), 성공이면 message(서버 결과 상태로 만든 안내 — 반영됨·결재 대기·직접 고친 행 등, 설계 §21 R11)
export type Result = { error: string | null; message: string | null };
function describe(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  if ('status' in data) return summarizeItemResult(data as ItemResult);
  if ('state' in data) return syncLine(data as SyncResult);
  return null;
}

export function useAutologItems(from: string, to: string) {
  const [items, setItems] = useState<AutologItemView[]>([]);
  const [weeks, setWeeks] = useState<AutologWeekView[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(new Set());
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const qs = new URLSearchParams({ from, to });
    const res = await apiGet<unknown>(`/api/autolog/items?${qs}`);
    if (mine !== seq.current) return;
    if (!res.ok) { setStatus('error'); return; }
    const parsed = parseItemsPayload(res.data);
    setItems(parsed.items.sort((a, b) => b.workDate.localeCompare(a.workDate) || b.updatedAt.localeCompare(a.updatedAt)));
    setWeeks(parsed.weeks);
    setStatus('ready');
  }, [from, to]);

  useEffect(() => { void load(); }, [load]);

  // 변이 도중 조회 범위(날짜)가 바뀌면 끝난 뒤 재조회는 새 범위로 해야 한다 — 생성 시점 load 를 붙잡지 않는다
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; }, [load]);

  // 같은 버튼 연타(재전송)를 막고, 끝나면 목록을 다시 읽는다
  const inflight = useRef(new Set<string>());
  const run = useCallback(async (key: string, fallback: string, call: () => ReturnType<typeof apiMutate>): Promise<Result> => {
    if (inflight.current.has(key)) return { error: null, message: null };
    inflight.current.add(key);
    setBusyKeys(new Set(inflight.current));
    try {
      const res = await call();
      if (!res.ok) return { error: res.error ?? fallback, message: null };
      await loadRef.current();
      return { error: null, message: describe(res.data) };
    } finally {
      inflight.current.delete(key);
      setBusyKeys(new Set(inflight.current));
    }
  }, []);

  const add = useCallback((input: AutologItemInput) => run('add', '작업을 올리지 못했습니다.', () =>
    apiMutate('/api/autolog/items', 'POST', {
      date: input.date,
      title: input.title.trim(),
      content: input.content?.trim() || undefined,
      progress: input.progress?.trim() || undefined,
      task_key: input.taskKey || undefined,
    })), [run]);

  const remove = useCallback((item: AutologItemView) => run(`item:${item.id}`, '항목을 삭제하지 못했습니다.', () =>
    apiMutate(`/api/autolog/items?id=${encodeURIComponent(item.id)}`, 'DELETE', { id: item.id, date: item.workDate, task_key: item.taskKey })), [run]);

  /** 직접 고친 행 → 자동 기록으로 되돌리기 / 문서에서 빠진 행 → 다시 넣기 (서버 restoreItem 하나) */
  const restore = useCallback((item: AutologItemView) => run(`item:${item.id}`, '자동 기록을 다시 반영하지 못했습니다.', () =>
    apiMutate('/api/autolog/items/restore', 'POST', { id: item.id })), [run]);

  const syncWeek = useCallback((weekStart: string) => run(`week:${weekStart}`, '지금 반영하지 못했습니다.', () =>
    apiMutate('/api/autolog/sync', 'POST', { weekStart })), [run]);

  const setTarget = useCallback((weekStart: string, documentId: string | null) => run(`week:${weekStart}`, '반영 대상을 바꾸지 못했습니다.', () =>
    apiMutate('/api/autolog/target', 'POST', { weekStart, documentId })), [run]);

  return { items, weeks, status, busyKeys, reload: load, add, remove, restore, syncWeek, setTarget };
}
