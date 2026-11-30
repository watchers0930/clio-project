'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronRight, NotebookPen, X } from 'lucide-react';
import { Button, ConfirmDialog, Spinner } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useAutologSettings } from '@/hooks/use-autolog-settings';
import { useAutologItems } from '@/hooks/use-autolog-items';
import { useConfirmDialog } from '@/hooks/use-confirm-dialog';
import { AUTOLOG_LIMITS } from '@/lib/autolog/client-contract';
import type { AutologActionResult, AutologItemView } from '@/types/autolog';
import { useKstToday } from '@/hooks/use-kst-today';
import { AutologMissingNotice, AutologStatusBadge } from '@/components/autolog/autolog-status-badge';
import { autologDeleteConfirm, autologRestoreConfirm, autologRestoreLabel } from '@/lib/autolog/item-view';
import { useAutologResultToast } from '@/hooks/use-autolog-result-toast';

// 대시보드 '오늘 한 일'(설계서 §11) — 켠 사람: 오늘 항목·한 줄 추가·삭제·상태·되돌리기/다시 넣기(D4) / 끈 사람: '켜기' 카드 / 조회 실패: 위젯 숨김

const EMPTY_DRAFT = { title: '', progress: '' };

const inputClass = 'h-9 rounded-lg border border-border bg-white px-3 text-[13px] text-foreground placeholder:text-foreground-quaternary focus:outline-none focus:ring-2 focus:ring-primary/30';

export function TodayAutologWidget() {
  const toast = useToast();
  const { today, sync: syncToday } = useKstToday(); // 화면을 켜 둔 채 자정을 넘기면 '오늘'도 바뀐다
  const settingsState = useAutologSettings();
  const { items, status, busyKeys, add, remove, restore } = useAutologItems(today, today);
  const { confirmState, openConfirm, closeConfirm } = useConfirmDialog();
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const showResult = useAutologResultToast();
  // 결과 안내 + 다른 탭·AI 쪽에서 기능이 꺼졌다면 설정을 다시 읽어 '켜기' 카드로 바꾼다(R23 — 추가·삭제·되돌리기 공통)
  const report = (result: AutologActionResult) => {
    showResult(result);
    if (result.code === 'autolog_disabled') void settingsState.reload();
    return !result.error;
  };

  const { settings } = settingsState;
  // 설정 조회 실패면 숨김. 꺼진 사람은 항목 조회 결과와 무관하게 '켜기' 카드를 보인다
  if (settingsState.status === 'error') return null;

  const header = (
    <div className="flex items-center justify-between border-b border-border px-5 py-4">
      <h2 className="flex items-center gap-2 text-[15px] font-bold text-foreground"><NotebookPen size={16} className="text-primary" />오늘 한 일</h2>
      <Link href="/settings?tab=autolog" className="inline-flex items-center gap-0.5 text-[12px] font-medium text-primary hover:underline">
        설정 <ChevronRight size={14} />
      </Link>
    </div>
  );

  if (settingsState.status === 'loading' || !settings) {
    return <section className="rounded-2xl border border-border bg-white shadow-sm">{header}<div className="flex justify-center py-6"><Spinner /></div></section>;
  }

  if (settings.enabled === false) {
    return (
      <section className="rounded-2xl border border-border bg-white shadow-sm">
        {header}
        <div className="flex flex-wrap items-center gap-3 px-5 py-4">
          <p className="min-w-0 flex-1 text-[13px] text-foreground-secondary">주간업무 자동기록이 꺼져 있습니다. 켜면 여기 적은 한 줄이 이번 주 주간업무에 자동으로 들어갑니다.</p>
          <Button size="sm" loading={settingsState.saving} onClick={async () => { const r = await settingsState.save({ enabled: true }); if (r) toast.error(r); }}>켜기</Button>
        </div>
      </section>
    );
  }

  if (status === 'error') return null;
  if (status === 'loading') {
    return <section className="rounded-2xl border border-border bg-white shadow-sm">{header}<div className="flex justify-center py-6"><Spinner /></div></section>;
  }

  const adding = busyKeys.has('add');
  const submit = async () => {
    if (!draft.title.trim() || adding) return;
    const sent = draft;
    // 오래 열어 둔 화면이라도 제출 순간의 KST 날짜로 쓴다(바뀌었으면 목록도 새 날짜로 다시 읽힌다)
    const result = await add({ date: syncToday(), title: sent.title, progress: sent.progress });
    if (!report(result)) return;
    // 저장을 기다리는 동안 다음 작업을 적기 시작했다면 그 입력은 지우지 않는다
    setDraft((cur) => (cur.title === sent.title && cur.progress === sent.progress ? EMPTY_DRAFT : cur));
    // 첫 항목 저장 시 서버가 자동기록을 켠다 — 설정 상태를 맞춘다
    if (settings.enabled === null) void settingsState.reload();
  };

  const confirmRemove = (item: AutologItemView) => {
    const { title, description } = autologDeleteConfirm(item);
    openConfirm(title, description, async () => {
      closeConfirm();
      report(await remove(item));
    }, { confirmLabel: '삭제' });
  };

  // 직접 고친 행 되돌리기는 사람의 편집을 덮으므로 확인을 거친다 — 다시 넣기는 바로 실행
  const requestRestore = (item: AutologItemView) => {
    const runRestore = async () => {
      report(await restore(item));
    };
    const confirm = autologRestoreConfirm(item);
    if (!confirm) { void runRestore(); return; }
    openConfirm(confirm.title, confirm.description, async () => { closeConfirm(); await runRestore(); }, { confirmLabel: '되돌리기', variant: 'primary' });
  };

  const missingCount = items.filter((i) => i.syncStatus === 'missing_in_doc').length;

  return (
    <section className="rounded-2xl border border-border bg-white shadow-sm">
      {header}
      <div className="flex flex-col gap-3 px-5 py-4">
        <AutologMissingNotice count={missingCount} />
        {items.length === 0 && <p className="text-[12px] text-foreground-tertiary">오늘 올린 작업이 없습니다. AI 에게 “주간업무에 올려”라고 하거나 아래에 한 줄 적어 주세요.</p>}
        {items.length > 0 && (
          <ul className="flex flex-col divide-y divide-border">
            {items.map((it) => {
              const restoreLabel = autologRestoreLabel(it);
              const busy = busyKeys.has(`item:${it.id}`);
              return (
                <li key={it.id} className="flex items-center gap-2.5 py-2">
                  <span className="flex min-w-0 flex-1 items-baseline gap-2 text-[13px] text-foreground">
                    <span className="truncate">{it.title}</span>
                    {it.progress && <span className="shrink-0 text-[12px] text-foreground-secondary">{it.progress}</span>}
                  </span>
                  <AutologStatusBadge item={it} />
                  {restoreLabel && (
                    <Button variant="outlinePrimary" size="sm" loading={busy} onClick={() => requestRestore(it)}>{restoreLabel}</Button>
                  )}
                  {it.syncStatus !== 'deleting' && (
                    <button type="button" aria-label={`${it.title} 삭제`} disabled={busy} onClick={() => confirmRemove(it)} className="rounded-md p-1 text-foreground-tertiary hover:bg-surface-secondary hover:text-danger disabled:opacity-40">
                      <X size={14} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <form className="flex flex-wrap gap-2.5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <input value={draft.title} onChange={(e) => { const title = e.target.value; setDraft((d) => ({ ...d, title })); }} maxLength={AUTOLOG_LIMITS.title} placeholder="오늘 한 일 (결과 중심 한 줄)" aria-label="오늘 한 일" className={`${inputClass} min-w-[200px] flex-1`} />
          <input value={draft.progress} onChange={(e) => { const progress = e.target.value; setDraft((d) => ({ ...d, progress })); }} maxLength={AUTOLOG_LIMITS.progress} placeholder="완료 / 진행 60%" aria-label="진행률" className={`${inputClass} w-[130px]`} />
          <Button type="submit" size="sm" loading={adding} disabled={!draft.title.trim()}>추가</Button>
        </form>
      </div>
      <ConfirmDialog
        open={confirmState.open}
        title={confirmState.title}
        description={confirmState.description}
        confirmLabel={confirmState.confirmLabel ?? '삭제'}
        variant={confirmState.variant ?? 'danger'}
        onConfirm={confirmState.onConfirm}
        onCancel={closeConfirm}
      />
    </section>
  );
}
