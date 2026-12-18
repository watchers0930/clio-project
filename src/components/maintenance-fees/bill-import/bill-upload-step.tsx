'use client';

import { useRef, useState } from 'react';
import { FileUp } from 'lucide-react';

interface Props {
  analyzing: boolean;
  onFile: (file: File) => void;
}

/** 고지서 PDF 고르기(클릭·끌어 놓기) / 분석 중 표시 */
export function BillUploadStep({ analyzing, onFile }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  if (analyzing) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-surface-secondary px-6 py-12" role="status">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        <p className="text-[14px] font-medium text-foreground">고지서를 분석하는 중입니다…</p>
        <p className="text-[12px] text-foreground-tertiary">글자를 읽을 수 없는 스캔 PDF는 1분 이상 걸릴 수 있습니다.</p>
      </div>
    );
  }

  const pick = (files: FileList | null) => {
    const file = files?.[0];
    if (file) onFile(file);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          pick(e.dataTransfer.files);
        }}
        className={`flex w-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-12 transition-colors ${
          dragOver ? 'border-primary bg-blue-50/40' : 'border-border hover:border-primary hover:bg-blue-50/30'
        }`}
      >
        <FileUp size={32} strokeWidth={1.5} className="text-foreground-tertiary" />
        <span className="text-[14px] font-medium text-foreground">관리비 고지서 PDF를 클릭하거나 끌어다 놓으세요</span>
        <span className="text-[12px] text-foreground-quaternary">PDF 1개 · 4MB 이하 · 파일은 저장하지 않고 분석에만 씁니다</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        aria-label="고지서 PDF 선택"
        onChange={(e) => {
          pick(e.target.files);
          e.target.value = ''; // 같은 파일을 다시 골라도 반응하게
        }}
      />
    </>
  );
}
