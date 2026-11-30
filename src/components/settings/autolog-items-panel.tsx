'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ListChecks, RefreshCw } from 'lucide-react';
import { Button, Spinner } from '@/components/ui';
import { useAutologItems } from '@/hooks/use-autolog-items';
import { useAutologResultToast } from '@/hooks/use-autolog-result-toast';
import { addDays, dateLabel, weekStart } from '@/lib/autolog/week';
import type { AutologItemView, AutologWeekView } from '@/types/autolog';
import type { ConfirmOptions } from '@/hooks/use-confirm-dialog';
import { useKstToday } from '@/hooks/use-kst-today';
import { AutologMissingNotice, AutologStatusBadge } from '@/components/autolog/autolog-status-badge';
import { autologDeleteConfirm, autologRestoreConfirm, autologRestoreLabel } from '@/lib/autolog/item-view';
import { AutologTargetModal } from '@/components/settings/autolog-target-modal';

// 최근 14일 항목·상태 — 주 단위로 묶고 [지금 반영]·[반영 대상 바꾸기], 항목별 [되돌리기]·[다시 넣기]·삭제 (설계서 §11)

interface Props {
  openConfirm: (title: string, description: string | undefined, onConfirm: () => void, options?: ConfirmOptions) => void;
  closeConfirm: () => void;
}

export function AutologItemsPanel({ openConfirm, closeConfirm }: Props) {
  const { today } = useKstToday(); // 자정을 넘기면 최근 14일 범위도 따라 옮겨진다
  const { items, weeks, status, busyKeys, reload, remove, restore, syncWeek, setTarget } = useAutologItems(addDays(today, -13), today);
  const [targetWeek, setTargetWeek] = useState<AutologWeekView | null>(null);

  const groups = useMemo(() => {
    const byWeek = new Map<string, AutologItemView[]>();
    for (const it of items) {
      const ws = weekStart(it.workDate);
      byWeek.set(ws, [...(byWeek.get(ws) ?? []), it]);
    }
    return [...byWeek.entries()].sort(([a], [b]) => b.localeCompare(a));
  }, [items]);
  const weekInfo = useMemo(() => new Map(weeks.map((w) => [w.weekStart, w])), [weeks]);
  const missingCount = items.filter((i) => i.syncStatus === 'missing_in_doc').length;

  // 성공 문구·색은 서버 결과 상태(반영됨·결재 대기·직접 고친 행 등)로 — 고정 문구로 '반영했다'고 단정하지 않는다(설계 §21 R11·R22)
  const report = useAutologResultToast();

  const confirmRemove = (item: AutologItemView) => {
    const { title, description } = autologDeleteConfirm(item);
    openConfirm(title, description, async () => {
      closeConfirm();
      report(await remove(item), '삭제를 요청했습니다.');
    }, { confirmLabel: '삭제' });
  };

  // 직접 고친 행을 되돌리면 사람의 편집이 덮인다 — 확인을 거친다(다시 넣기는 바로 실행)
  const requestRestore = (item: AutologItemView) => {
    const runRestore = async () => report(await restore(item), '다시 반영을 요청했습니다.');
    const confirm = autologRestoreConfirm(item);
    if (!confirm) { void runRestore(); return; }
    openConfirm(confirm.title, confirm.description, async () => { closeConfirm(); await runRestore(); }, { confirmLabel: '되돌리기', variant: 'primary' });
  };

  const submitTarget = async (documentId: string | null) => {
    if (!targetWeek) return;
    const week = targetWeek.weekStart;
    const result = await setTarget(week, documentId);
    report(result, '반영 대상을 바꿨습니다.');
    // 기다리는 사이 다른 주의 창을 열었다면 그 창은 닫지 않는다
    if (!result.error) setTargetWeek((cur) => (cur?.weekStart === week ? null : cur));
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <ListChecks size={16} className="text-primary" />
        <h3 className="flex-1 text-[14px] font-semibold text-foreground">최근 14일 기록</h3>
        <button type="button" onClick={() => void reload()} aria-label="새로고침" className="rounded-md p-1 text-foreground-secondary hover:bg-surface-secondary">
          <RefreshCw size={14} />
        </button>
      </div>

      <AutologMissingNotice count={missingCount} />

      {status === 'loading' && <div className="flex justify-center py-6"><Spinner /></div>}
      {status === 'error' && (
        <p className="text-[12px] text-danger">기록을 불러오지 못했습니다. <button type="button" className="p-0 font-medium underline" onClick={() => void reload()}>다시 시도</button></p>
      )}
      {status === 'ready' && groups.length === 0 && <p className="text-[12px] text-foreground-tertiary">최근 14일 동안 올린 작업이 없습니다.</p>}

      {status === 'ready' && groups.map(([ws, list]) => {
        const info = weekInfo.get(ws);
        const weekBusy = busyKeys.has(`week:${ws}`);
        return (
          <section key={ws} className="rounded-xl border border-border">
            <header className="flex flex-wrap items-center gap-2.5 border-b border-border bg-surface-secondary px-4 py-2.5">
              <span className="text-[13px] font-semibold text-foreground">{dateLabel(ws)} 주</span>
              {info?.documentId && (
                <Link href={`/documents/${info.documentId}`} className="truncate text-[12px] text-primary hover:underline">
                  {info.documentTitle ?? '반영 문서 열기'}
                </Link>
              )}
              <div className="flex flex-1 justify-end gap-2.5">
                {info && (
                  <Button variant="secondary" size="sm" disabled={weekBusy} onClick={() => setTargetWeek(info)}>반영 대상 바꾸기</Button>
                )}
                <Button variant="outlinePrimary" size="sm" loading={weekBusy} onClick={async () => report(await syncWeek(ws), '반영을 요청했습니다.')}>지금 반영</Button>
              </div>
            </header>
            <ul className="divide-y divide-border">
              {list.map((it) => {
                const restoreLabel = autologRestoreLabel(it);
                const busy = busyKeys.has(`item:${it.id}`);
                return (
                  <li key={it.id} className="flex flex-wrap items-start gap-x-3 gap-y-1.5 px-4 py-3">
                    <span className="w-[72px] shrink-0 text-[12px] text-foreground-tertiary">{dateLabel(it.workDate)}</span>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex flex-wrap items-baseline gap-x-2 text-[13px] font-medium text-foreground">
                        <span>{it.title}</span>
                        {it.progress && <span className="text-[12px] font-normal text-foreground-secondary">{it.progress}</span>}
                      </span>
                      {it.content && <span className="text-[12px] text-foreground-secondary">{it.content}</span>}
                    </div>
                    <AutologStatusBadge item={it} />
                    <div className="flex gap-2.5">
                      {restoreLabel && (
                        <Button variant="outlinePrimary" size="sm" loading={busy} onClick={() => requestRestore(it)}>{restoreLabel}</Button>
                      )}
                      {it.syncStatus !== 'deleting' && (
                        <Button variant="ghost" size="sm" disabled={busy} onClick={() => confirmRemove(it)}>삭제</Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <AutologTargetModal key={targetWeek?.weekStart ?? 'none'} week={targetWeek} busy={!!targetWeek && busyKeys.has(`week:${targetWeek.weekStart}`)} onClose={() => setTargetWeek(null)} onSubmit={(id) => void submitTarget(id)} />
    </div>
  );
}
