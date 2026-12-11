import { useMemo } from 'react';
import { EmptyState } from '@/components/ui';
import type { DocumentItem } from '@/components/documents/page-types';
import { pickDownloadFormat } from '@/components/documents/use-download-formats';
import { useDocumentListTabs } from '@/components/documents/use-document-list-tabs';
import { ALL_TAB, UNKNOWN_AUTHOR } from '@/lib/documents/document-list-tabs';

interface DocumentsListSectionProps {
  docs: DocumentItem[];
  selectedDocIds: Set<string>;
  statusDot: Record<string, string>;
  /** 아래 셋은 지금 보이는 문서(종류·작성자 탭) id 만 받는다 */
  onToggleSelectAll: (visibleIds: string[]) => void;
  onBulkDelete: (visibleIds: string[]) => void;
  onDeleteAll: (visibleIds: string[], scopeLabel?: string) => void;
  onToggleDocSelect: (id: string) => void;
  onOpenDocument: (doc: DocumentItem) => void;
  onDownload: (doc: DocumentItem) => void;
  onOpenShare: (doc: DocumentItem) => void;
  onOpenVersionPanel: (docId: string) => void;
  onDelete: (id: string) => void;
  onOpenCreate: () => void;
}

export function DocumentsListSection({
  docs,
  selectedDocIds,
  statusDot,
  onToggleSelectAll,
  onBulkDelete,
  onDeleteAll,
  onToggleDocSelect,
  onOpenDocument,
  onDownload,
  onOpenShare,
  onOpenVersionPanel,
  onDelete,
  onOpenCreate,
}: DocumentsListSectionProps) {
  // 종류 > 작성자 탭 — 선택·삭제도 여기서 보이는 문서만 대상으로 한다
  const tabs = useDocumentListTabs(docs);
  const visibleIds = useMemo(() => tabs.visible.map((d) => d.id), [tabs.visible]);
  const selectedVisibleCount = visibleIds.filter((id) => selectedDocIds.has(id)).length;
  const scopeLabel = tabs.isFiltered
    ? [tabs.category, tabs.author].filter((label) => label !== ALL_TAB).join(' · ')
    : undefined;

  // 행마다 실제로 받게 될 포맷(handleDownload와 같은 규칙). 판정이 입력값 주석 JSON을 파싱하므로
  // 목록(docs)이 바뀔 때만 계산한다 — 탭 전환·선택 체크 등 재렌더마다 반복하지 않게
  const downloadLabels = useMemo(
    () => new Map(docs.map((d) => [d.id, pickDownloadFormat(d).toUpperCase()])),
    [docs],
  );

  if (docs.length === 0) {
    return (
      <EmptyState
        iconType="file"
        title="생성된 문서가 없습니다"
        description="새 문서 생성 버튼을 눌러 첫 문서를 만들어 보세요"
        action={{ label: '새 문서 생성', onClick: onOpenCreate }}
      />
    );
  }

  return (
    <>
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <p className="text-[14px] font-semibold text-foreground">문서 목록</p>
          <p className="mt-1 text-[12px] text-foreground-secondary">열기, 공유, 버전 확인</p>
        </div>
        <div className="flex items-center gap-[10px]">
          <label className="flex items-center whitespace-nowrap text-[12px] text-foreground-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={visibleIds.length > 0 && selectedVisibleCount === visibleIds.length}
              onChange={() => onToggleSelectAll(visibleIds)}
              className="shrink-0 rounded border-border accent-[#0071e3] cursor-pointer"
              style={{ width: 16, height: 16, marginRight: 7 }}
            />
            전체 선택
          </label>
          {selectedVisibleCount > 0 && (
            <button onClick={() => onBulkDelete(visibleIds)} className="px-3.5 py-2 rounded-xl text-[13px] text-danger border border-danger hover:bg-red-50 transition-colors">
              선택 삭제 ({selectedVisibleCount})
            </button>
          )}
          <button onClick={() => onDeleteAll(visibleIds, scopeLabel)} className="px-3.5 py-2 rounded-xl text-[13px] text-foreground-secondary border border-border hover:bg-surface-secondary transition-colors">
            {scopeLabel ? `보이는 ${visibleIds.length}개 삭제` : '전체 삭제'}
          </button>
        </div>
      </div>

      {/* 종류 탭 */}
      <div className="mt-4 flex items-center gap-2 overflow-x-auto pb-1" role="tablist" aria-label="문서 종류">
        <TypeTab label={ALL_TAB} count={docs.length} active={tabs.category === ALL_TAB} onClick={() => tabs.selectCategory(ALL_TAB)} />
        {tabs.categoryTabs.map((tab) => (
          <TypeTab key={tab.label} label={tab.label} count={tab.count} active={tabs.category === tab.label} onClick={() => tabs.selectCategory(tab.label)} />
        ))}
      </div>

      {/* 작성자 탭 — 고른 종류 안의 작성자만 */}
      <div className="mt-2 flex items-center gap-2 overflow-x-auto pb-1" role="tablist" aria-label="작성자">
        <span className="shrink-0 text-[12px] text-foreground-secondary" style={{ marginRight: 2 }}>작성자</span>
        <TypeTab label={ALL_TAB} count={tabs.inCategoryCount} active={tabs.author === ALL_TAB} onClick={() => tabs.selectAuthor(ALL_TAB)} small />
        {tabs.authorTabs.map((tab) => (
          <TypeTab key={tab.label} label={tab.label} count={tab.count} active={tabs.author === tab.label} onClick={() => tabs.selectAuthor(tab.label)} small />
        ))}
      </div>

      {/* 리스트 */}
      <div className="mt-3 flex flex-col gap-2">
        {tabs.visible.map((doc) => {
          const dotColor = statusDot[doc.status] ?? '#7C8494';
          const isSelected = selectedDocIds.has(doc.id);

          return (
            <div
              key={doc.id}
              className="flex items-center gap-3 rounded-xl border bg-white px-4 py-3 transition-all hover:shadow-md"
              style={{
                borderColor: isSelected ? '#2E6FF2' : '#E2E5EA',
                boxShadow: isSelected ? '0 0 0 1px #2E6FF2' : undefined,
              }}
            >
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => onToggleDocSelect(doc.id)}
                className="w-[15px] h-[15px] rounded border-border accent-[#2E6FF2] shrink-0 cursor-pointer"
              />
              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: dotColor }} title={doc.status} />

              {/* 제목 + 메타 (클릭 시 열기) */}
              <button onClick={() => onOpenDocument(doc)} className="flex-1 min-w-0 text-left">
                <p className="truncate text-[13.5px] font-semibold text-foreground">{doc.title}</p>
                <p className="mt-0.5 truncate text-[11px] text-foreground-secondary">
                  <span style={{ color: dotColor }}>{doc.status}</span>
                  {' · '}{doc.category ?? doc.template}
                  {' · '}{doc.author ?? UNKNOWN_AUTHOR}
                  {' · '}{doc.createdAt}
                  {doc.sourceCount > 0 ? ` · 소스 ${doc.sourceCount}개` : ''}
                  {(doc.versionNumber ?? 1) > 1 ? ` · v${doc.versionNumber}` : ''}
                </p>
              </button>

              {/* 액션 */}
              <div className="flex items-center gap-1 shrink-0">
                <RowAction onClick={() => onOpenDocument(doc)} primary>{doc.status === '초안' ? '검토' : '열기'}</RowAction>
                <RowAction onClick={() => onDownload(doc)}>{downloadLabels.get(doc.id) ?? '다운로드'}</RowAction>
                <RowAction onClick={() => onOpenShare(doc)}>공유</RowAction>
                <RowAction onClick={() => onOpenVersionPanel(doc.id)}>버전</RowAction>
                <RowAction onClick={() => onDelete(doc.id)} danger>삭제</RowAction>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function TypeTab({ label, count, active, onClick, small }: { label: string; count: number; active: boolean; onClick: () => void; small?: boolean }) {
  // small = 작성자 줄 — 종류 줄보다 한 단계 작게, 선택 색은 테두리로 구분
  const activeStyle = small ? 'border border-[#2E6FF2] bg-[#2E6FF2]/10 text-[#2E6FF2]' : 'bg-[#2E6FF2] text-white';
  const idleStyle = small ? 'border border-border bg-white text-foreground-secondary hover:bg-surface-secondary' : 'bg-surface-secondary text-foreground-secondary hover:bg-border/50';
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`shrink-0 rounded-full font-medium transition-colors ${small ? 'px-3 py-1 text-[11.5px]' : 'px-3.5 py-1.5 text-[12px]'} ${active ? activeStyle : idleStyle}`}
    >
      {label}
      <span className={`ml-1.5 ${active ? (small ? 'text-[#2E6FF2]/70' : 'text-white/80') : 'text-foreground-secondary/70'}`}>{count}</span>
    </button>
  );
}

function RowAction({ children, onClick, primary, danger }: { children: React.ReactNode; onClick: () => void; primary?: boolean; danger?: boolean }) {
  const base = 'rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap';
  const style = primary
    ? 'text-[#2E6FF2] hover:bg-primary/10'
    : danger
    ? 'text-foreground/60 hover:bg-red-50 hover:text-danger'
    : 'text-foreground-secondary hover:bg-surface-secondary';
  return (
    <button onClick={onClick} className={`${base} ${style}`}>
      {children}
    </button>
  );
}
