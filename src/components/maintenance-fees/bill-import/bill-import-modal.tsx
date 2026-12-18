'use client';

import { useCallback, useId } from 'react';
import { AlertCircle, FileText, RotateCcw } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { useFeeBillImport } from '@/hooks/use-fee-bill-import';
import type { BillCommitResult } from '@/lib/maintenance-fees/bill-import-types';
import { primaryBtn, secondaryBtn } from '../fee-modal-styles';
import { BillUploadStep } from './bill-upload-step';
import { BillCheckPanel } from './bill-check-panel';
import { BillMappingTable } from './bill-mapping-table';
import { BillOverwriteNotice } from './bill-overwrite-notice';

interface Props {
  /** maybeSaved: 저장 결과를 확인하지 못한 적이 있음 — 부모가 목록을 다시 불러와야 한다 */
  onClose: (maybeSaved: boolean) => void;
  onDone: (result: BillCommitResult) => void;
}

// 열릴 때만 렌더된다(부모가 조건부 마운트) — 닫히면 hook 이 진행 중 요청을 취소한다
export function BillImportModal({ onClose, onDone }: Props) {
  const imp = useFeeBillImport();
  const saving = imp.step === 'saving';
  const blockersId = useId();
  // 저장 중에는 닫지 않는다 — 요청을 끊어도 서버 저장은 끝까지 가므로 결과를 모르게 된다
  const close = useCallback(() => {
    if (!saving) onClose(imp.maybeSaved);
  }, [saving, onClose, imp.maybeSaved]);

  const save = async () => {
    const result = await imp.commit();
    if (result) onDone(result);
  };

  const showReview = imp.preview !== null && (imp.step === 'review' || imp.step === 'saving');
  // 행에 붙지 않는 사유(동의·상한·차단 이슈 등)는 저장 버튼 옆에 모아 보여준다
  const globalBlockers = imp.check?.blockers.filter((b) => b.rowIndex === null) ?? [];
  const rowBlockerCount = imp.check?.blockers.filter((b) => b.rowIndex !== null).length ?? 0;

  return (
    <Modal open onClose={close} size="xl" title="관리비 고지서 PDF 불러오기" description="고지서 PDF의 금액을 검산한 뒤, 항목을 연결해 한 번에 저장합니다.">
      {!showReview && <BillUploadStep analyzing={imp.step === 'analyzing'} onFile={(f) => void imp.analyze(f)} />}

      {showReview && imp.preview && (
        <>
          <div className="flex items-center gap-2.5 rounded-xl border border-border bg-surface-secondary px-4 py-2.5">
            <FileText size={16} strokeWidth={1.5} className="shrink-0 text-primary" />
            <span className="flex-1 truncate text-[13px] text-foreground">{imp.file?.name}</span>
            <button type="button" onClick={imp.reset} disabled={saving} className="shrink-0 text-[12px] text-foreground-secondary hover:text-foreground disabled:opacity-50">
              다른 파일 선택
            </button>
          </div>
          <BillCheckPanel preview={imp.preview} />
          {imp.preview.rows.length > 0 && imp.check && (
            <BillMappingTable
              preview={imp.preview}
              decisions={imp.decisions}
              blockers={imp.check.blockers}
              disabled={saving || !imp.preview.token}
              onDecide={imp.decide}
              onRename={imp.setRename}
            />
          )}
          {imp.check && imp.preview.token && (
            <BillOverwriteNotice preview={imp.preview} targets={imp.check.overwriteTargets} agreed={imp.overwrite} disabled={saving} onAgree={imp.agreeOverwrite} />
          )}
        </>
      )}

      {imp.error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3" role="alert">
          <AlertCircle size={15} className="shrink-0 text-red-500" />
          <p className="flex-1 text-[12px] text-red-600">{imp.error}</p>
          {(imp.stale || imp.uncertain) && (
            <button type="button" onClick={imp.reanalyze} className="flex shrink-0 items-center gap-2.5 text-[12px] font-medium text-primary hover:underline">
              <RotateCcw size={13} strokeWidth={1.8} />
              다시 분석
            </button>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2.5 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        {/* 저장이 막힌 이유 — 연결·동의를 바꿀 때마다 달라지므로 스크린리더에 알린다(live region 은 항상 렌더) */}
        <div id={blockersId} aria-live="polite" className="flex flex-col gap-2.5 text-[12px] text-foreground-tertiary">
          {showReview && imp.preview?.token && !imp.stale && !imp.uncertain && (
            <>
              {globalBlockers.map((b, n) => (
                <span key={n}>{b.message}</span>
              ))}
              {rowBlockerCount > 0 && <span>항목 연결에서 확인할 줄이 {rowBlockerCount}개 있습니다.</span>}
            </>
          )}
        </div>
        <div className="flex shrink-0 justify-end gap-2.5">
          <button type="button" onClick={close} disabled={saving} className={`${secondaryBtn} disabled:opacity-50`}>
            {showReview ? '취소' : '닫기'}
          </button>
          {showReview && (
            <button type="button" onClick={() => void save()} disabled={!imp.canSave} aria-describedby={blockersId} className={primaryBtn}>
              {saving ? '저장 중...' : '저장'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
