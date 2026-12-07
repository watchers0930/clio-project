'use client';

import { csrfFetch } from '@/hooks/csrf-client';
import { useState, useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { isWorklogTemplateName, WORKLOG_FIELDS } from '@/lib/templates/worklog';
import type { TemplateFieldDefinition } from '@/lib/templates/template-schema';
import { normalizeExtractedValue } from '@/lib/documents/generation-input-rules';
import type { TemplateItem as Template } from '@/components/documents/page-types';
import type { useToast } from '@/components/ui/toast';

interface UseFieldExtractionParams {
  selectedFiles: Set<string>;
  templates: Template[];
  selectedTemplate: string | null;
  setDocumentInputs: Dispatch<SetStateAction<Record<string, string>>>;
  toast: ReturnType<typeof useToast>;
}

export function useFieldExtraction({
  selectedFiles,
  templates,
  selectedTemplate,
  setDocumentInputs,
  toast,
}: UseFieldExtractionParams) {
  const [extractingFields, setExtractingFields] = useState(false);
  const [extractedFieldKeys, setExtractedFieldKeys] = useState<Set<string>>(new Set());
  // 요청 번호 — 요청 중 양식을 바꾸면(A→B→A·창 다시 열기 포함) 번호가 올라가 이전 응답을 새 입력에 섞지 않는다
  const requestSeqRef = useRef(0);
  useEffect(() => { requestSeqRef.current += 1; }, [selectedTemplate]);

  const extractFieldsFromSources = useCallback(async () => {
    if (selectedFiles.size === 0) return;
    const selectedTemplateItem = templates.find((t) => t.id === selectedTemplate);
    if (!selectedTemplateItem) return;
    const resolvedFields = (selectedTemplateItem.templateFields
      ?? (isWorklogTemplateName(selectedTemplateItem.name) ? [...WORKLOG_FIELDS] : [
        { key: 'report_title', label: '문서 제목', type: 'text' as const, required: true, placeholder: '예: 2026년 2분기 사업 보고서' },
        { key: 'subtitle', label: '소제목', type: 'text' as const, placeholder: '예: 경영회의 보고용' },
      ])) as TemplateFieldDefinition[];

    const AUTO_INPUT_KEYS = new Set(['author', 'author_department', 'author_position', 'report_date', 'report_time']);
    // 표 편집기가 JSON 배열로 채우는 칸 — AI 가 일반 글을 넣으면 표가 '손상'으로 잠기므로 추출 대상에서 뺀다
    const ROW_DATA_KEYS = new Set(['work_rows', 'quote_items']);
    const targetFields = resolvedFields.filter((f) => !f.autoFill && !f.aiAssist && !AUTO_INPUT_KEYS.has(f.key) && !ROW_DATA_KEYS.has(f.key));
    if (targetFields.length === 0) return;

    const requestSeq = ++requestSeqRef.current;
    setExtractingFields(true);
    try {
      const res = await csrfFetch('/api/generate/extract-fields', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceFileIds: Array.from(selectedFiles),
          fields: targetFields.map((f) => ({ key: f.key, label: f.label, placeholder: f.placeholder })),
          templateName: selectedTemplateItem.name,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        console.error('[extract-fields] API error:', res.status, errData);
        toast.error(`참조파일 분석 실패: ${errData?.error ?? res.statusText}`);
        return;
      }
      const data = await res.json();
      if (data.reason === 'no_text') {
        toast.info('선택한 참조파일에서 텍스트를 추출할 수 없습니다.');
        return;
      }
      if (requestSeqRef.current !== requestSeq) return; // 요청 중 양식이 바뀜 — 결과 버림
      // 칸 형식에 맞춘 값만('3,000,000원'→'3000000', 확실히 못 바꾸면 비움) — 생성 서버 검증과 같은 규칙으로 통과하게
      const fieldsByKey = new Map(targetFields.map((f) => [f.key, f]));
      const extracted = Object.fromEntries(
        Object.entries((data.extractedInputs ?? {}) as Record<string, unknown>).flatMap(([key, value]) => {
          const field = fieldsByKey.get(key);
          if (!field || typeof value !== 'string') return [];
          return [[key, normalizeExtractedValue(field, value)]];
        }),
      ) as Record<string, string>;
      const filledCount = Object.values(extracted).filter((v) => v).length;
      const newKeys = new Set<string>();
      setDocumentInputs((prev) => {
        const next = { ...prev };
        for (const [key, value] of Object.entries(extracted)) {
          if (value && !prev[key]?.trim()) {
            next[key] = value;
            newKeys.add(key);
          }
        }
        return next;
      });
      setExtractedFieldKeys(newKeys);
      if (filledCount > 0) {
        toast.success(`참조파일에서 ${filledCount}개 항목을 자동 입력했습니다.`);
      } else {
        toast.info('참조파일에서 자동 입력할 항목을 찾지 못했습니다.');
      }
    } catch (err) {
      console.error('[extract-fields] fetch error:', err);
      toast.error('참조파일 분석 중 오류가 발생했습니다.');
    } finally {
      setExtractingFields(false);
    }
  }, [selectedFiles, templates, selectedTemplate, toast]);

  return {
    extractingFields,
    extractedFieldKeys,
    setExtractedFieldKeys,
    extractFieldsFromSources,
  };
}
