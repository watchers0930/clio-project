'use client';

import { Users } from 'lucide-react';
import type { PresenceViewer } from '@/hooks/use-document-presence';

/**
 * '다른 곳에서 이 문서를 보는 중' 안내 줄 — 다른 사람(이름)·내 다른 창을 나눠 보여 준다.
 * 저장 충돌은 서버가 막으므로(082) 여기서는 알리기만 한다. 아무도 없으면 그리지 않는다.
 * framed: 화면 안 카드로(문서 상세) — 기본은 창 머리 아래 구분선 줄(문서 창)
 */
export function DocumentPresenceBanner({ viewers, framed = false }: { viewers: PresenceViewer[]; framed?: boolean }) {
  if (!viewers.length) return null;

  // 같은 사람이 여러 창이면 한 번만, 한 창이라도 편집 중이면 편집 중
  const people = new Map<string, { name: string; editing: boolean }>();
  for (const v of viewers) {
    if (v.self) continue;
    const prev = people.get(v.userId);
    people.set(v.userId, { name: v.name, editing: (prev?.editing ?? false) || v.editing });
  }
  const others = [...people.values()];
  const editors = others.filter((p) => p.editing);
  const selfTabs = viewers.filter((v) => v.self);

  const messages: string[] = [];
  if (editors.length) {
    messages.push(`${editors.map((p) => `${p.name}님`).join(', ')}이 이 문서를 편집 중입니다. 저장이 겹치면 나중 저장은 막힙니다.`);
  }
  const viewersOnly = others.filter((p) => !p.editing);
  if (viewersOnly.length) messages.push(`${viewersOnly.map((p) => `${p.name}님`).join(', ')}이 이 문서를 보고 있습니다.`);
  if (selfTabs.length) {
    messages.push(selfTabs.some((v) => v.editing)
      ? '내 다른 창에서도 이 문서를 편집 중입니다. 한 곳에서만 저장해 주세요.'
      : '이 문서가 내 다른 창에서도 열려 있습니다.');
  }

  const warn = editors.length > 0 || selfTabs.some((v) => v.editing);
  return (
    <div
      role="status"
      className={`flex shrink-0 items-start gap-2.5 px-4 py-2.5 text-[12px] ${framed ? 'rounded-xl border' : 'border-b sm:px-6'} ${
        warn ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-border bg-surface-secondary text-foreground-secondary'
      }`}
    >
      <Users size={14} className="shrink-0 translate-y-[1px]" aria-hidden="true" />
      <div className="flex flex-col gap-1">
        {messages.map((m) => <span key={m}>{m}</span>)}
      </div>
    </div>
  );
}
