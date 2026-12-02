'use client';

import { useMemo, useState } from 'react';
// 서버 PATCH 검증도 같은 파서를 쓰므로 lib에 둔다(work_rows 구조 계약 단일 출처)
import { parseWorkRows, workRowsHaveProgress } from '@/lib/documents/weekly-work-rows';
import { AutoGrowTextarea } from '@/components/ui/auto-grow-textarea';

export interface WorkRow {
  date: string;
  content: string;
  progress: string;
  note: string;
}

const EMPTY: WorkRow = { date: '', content: '', progress: '', note: '' };
const isBlank = (r: WorkRow) =>
  !r.date?.trim() && !r.content?.trim() && !r.progress?.trim() && !r.note?.trim();

/**
 * 주간업무 '금주 업무' 표의 동적 행 에디터.
 * 표에서 날짜/내용/진행율/비고를 직접 인라인 편집한다. 타이핑 즉시 상위
 * documentInputs.work_rows(JSON 문자열)에 반영되며, 마지막 빈 행에 입력하면
 * 새 빈 행이 자동으로 생긴다. (과거 draft→[＋추가] 방식은 버튼을 안 누르면
 * 입력이 통째로 유실되어 금주 업무가 저장되지 않는 함정이 있었다.)
 */
export function WeeklyWorkRowsEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (json: string) => void;
}) {
  const parsed = useMemo(() => parseWorkRows(value), [value]);
  // 진행율 칸 표시는 편집기를 연 시점에 고정 — 마지막 진행율을 지우고 다시 쓰는 중에 칸이 사라지지 않게(반증 검토 MED)
  const [showProgress] = useState(() => parsed.ok && workRowsHaveProgress(parsed.rows));

  // 손상 데이터는 표로 편집하지 않는다(덮어쓰기·크래시 방지). 원문 유지 + 명시적 복구만 허용.
  if (!parsed.ok) {
    return (
      <div>
        <p className="text-sm font-medium text-foreground" style={{ marginBottom: 8 }}>금주 업무</p>
        <div className="rounded-xl border border-danger/40 bg-danger/5 px-4 py-3">
          <p className="text-sm font-medium text-danger">금주 업무 데이터가 손상되어 표로 편집할 수 없습니다.</p>
          <p className="text-xs text-foreground-secondary" style={{ marginTop: 4 }}>
            기존 값을 덮어쓰지 않도록 편집을 막았습니다. <strong>원문 편집</strong>에서 직접 확인하거나,
            아래 버튼으로 표를 비우고 다시 입력하세요.
          </p>
          <button
            type="button"
            onClick={() => onChange('[]')}
            className="rounded-lg border border-danger px-3 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger/10"
            style={{ marginTop: 8 }}
          >
            금주 업무 표 비우고 다시 입력
          </button>
        </div>
      </div>
    );
  }

  const rows = parsed.rows;
  // 진행율 칸은 진행율을 쓴 기존 문서에서만(표 렌더와 같은 규칙) — 새 문서는 진행율 없이(12-01 대장)
  const gridCls = showProgress ? 'grid-cols-[1.1fr_4fr_0.9fr_1.3fr_auto]' : 'grid-cols-[1.1fr_4.9fr_1.3fr_auto]';
  // 편집용: 저장된 행 + 항상 마지막에 빈 입력 행 1개.
  const editRows = [...rows, { ...EMPTY }];

  // 완전히 빈 행은 제외하고 저장(렌더 측 buildWorkRowsHtml 필터와 일치).
  const commit = (next: WorkRow[]) => onChange(JSON.stringify(next.filter((r) => !isBlank(r))));

  const updateCell = (index: number, key: keyof WorkRow, v: string) =>
    commit(editRows.map((r, i) => (i === index ? { ...r, [key]: v } : r)));
  const removeRow = (index: number) => commit(editRows.filter((_, i) => i !== index));

  const cellCls =
    'w-full px-3 py-2.5 border-0 bg-transparent text-sm text-foreground placeholder:text-foreground-quaternary focus:outline-none focus:ring-2 focus:ring-primary focus:bg-white rounded';
  // 내용·비고는 길어지면 칸 높이가 글 길이만큼 늘어난다(출력 표는 줄바꿈을 안 그리므로 줄바꿈 입력은 막음)
  const growCls = `${cellCls} block`;
  // 전역 textarea 규칙(@layer 밖)을 이기려면 inline — 옆 input 칸(py-2.5 px-3)과 같은 여백
  const growStyle = { padding: '10px 12px', lineHeight: 1.5 };

  return (
    <div>
      <p className="text-sm font-medium text-foreground" style={{ marginBottom: 8 }}>금주 업무</p>

      <div className="rounded-xl border border-border overflow-hidden">
        {/* 헤더 */}
        <div className={`grid ${gridCls} bg-surface-secondary text-xs font-medium text-foreground-secondary`}>
          <div className="px-3 py-2">날짜</div>
          <div className="px-3 py-2">내용</div>
          {showProgress && <div className="px-3 py-2">진행율</div>}
          <div className="px-3 py-2">비고</div>
          <div className="px-3 py-2" style={{ width: 36 }} />
        </div>

        {/* 인라인 편집 행 (마지막은 빈 입력 행) */}
        {editRows.map((row, index) => {
          const isLast = index === editRows.length - 1;
          return (
            <div key={index} className={`grid ${gridCls} border-t border-border items-center`}>
              <input className={cellCls} placeholder={isLast ? '예: 10/21 (화)' : ''} value={row.date} onChange={(e) => updateCell(index, 'date', e.target.value)} />
              <AutoGrowTextarea singleLine className={growCls} style={growStyle} placeholder={isLast ? '업무 내용' : ''} value={row.content} onChange={(v) => updateCell(index, 'content', v)} />
              {showProgress && <input className={cellCls} placeholder={isLast ? '예: 50%' : ''} value={row.progress} onChange={(e) => updateCell(index, 'progress', e.target.value)} />}
              <AutoGrowTextarea singleLine className={growCls} style={growStyle} placeholder={isLast ? '비고' : ''} value={row.note} onChange={(v) => updateCell(index, 'note', v)} />
              {isLast ? (
                <span style={{ width: 36 }} />
              ) : (
                <button
                  type="button"
                  onClick={() => removeRow(index)}
                  aria-label="행 삭제"
                  className="px-3 py-2 text-foreground-quaternary hover:text-danger"
                  style={{ width: 36 }}
                >
                  ×
                </button>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-xs text-foreground-quaternary" style={{ marginTop: 6 }}>표에 직접 입력하면 자동 저장되고, 마지막 줄에 입력하면 새 행이 추가됩니다.</p>
    </div>
  );
}
