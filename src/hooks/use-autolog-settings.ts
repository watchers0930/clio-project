'use client';

// 주간업무 자동기록 설정 조회·저장 (설계서 §3.2·§9: GET·PUT /api/autolog/settings)

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiMutate } from './csrf-client';
import { parseSettings } from '@/lib/autolog/client-contract';
import type { AutologSettingsView } from '@/types/autolog';

export function useAutologSettings() {
  const [settings, setSettings] = useState<AutologSettingsView | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [saving, setSaving] = useState(false);
  // 늦게 도착한 옛 조회 응답이 방금 저장한 값을 덮지 않게 마지막 요청만 반영
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const res = await apiGet<unknown>('/api/autolog/settings');
    if (mine !== seq.current) return;
    const next = res.ok ? parseSettings(res.data) : null;
    if (next) { setSettings(next); setStatus('ready'); } else { setStatus('error'); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  /** 저장 — 성공하면 null, 실패하면 화면에 보일 사유 */
  const save = useCallback(async (patch: Partial<{ enabled: boolean; reminder: boolean }>): Promise<string | null> => {
    setSaving(true);
    seq.current++;
    try {
      const res = await apiMutate<unknown>('/api/autolog/settings', 'PUT', patch);
      if (!res.ok) return res.error ?? '설정을 저장하지 못했습니다.';
      const next = parseSettings(res.data);
      setSettings((prev) => next ?? { enabled: patch.enabled ?? prev?.enabled ?? null, reminder: patch.reminder ?? prev?.reminder ?? true });
      setStatus('ready');
      return null;
    } finally {
      setSaving(false);
    }
  }, []);

  return { settings, status, saving, reload: load, save };
}
