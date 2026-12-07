'use client';

import { useState, useEffect, useCallback } from 'react';
import type {
  DocumentItem as Document,
  SourceFile,
  TemplateItem as Template,
  TemplateFile,
} from '@/components/documents/page-types';
import { TEMPLATE_DISPLAY_ORDER } from '@/components/documents/document-page-constants';

/** 문서 화면의 서버 데이터(문서·템플릿·원본 파일·참고 문서) 상태와 로더, 최초 로드 effect. */
export function useDocumentsData() {
  const [docs, setDocs] = useState<Document[]>([]);
  const [loading, setLoading] = useState(true);
  const [referenceDocuments, setReferenceDocuments] = useState<Document[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [sourceFiles, setSourceFiles] = useState<SourceFile[]>([]);
  // 원본 파일 목록을 (실패 포함) 한 번 불러왔는지 — '0건'과 '아직 안 불러옴'을 구분한다
  const [sourceFilesLoaded, setSourceFilesLoaded] = useState(false);

  /** 문서 목록을 다시 불러온다. 받은 목록을 돌려준다(실패면 null) — 호출부가 열린 문서를 새 값으로 바꿀 때 쓴다 */
  const loadDocs = useCallback(async (): Promise<Document[] | null> => {
    try {
      // 문서 화면은 만들고·지우고·고치는 곳이라 늘 최신 목록 — API 의 브라우저 캐시(private, max-age=30)를 쓰면
      // 방금 만든 회의록이 목록에 없어 바로 열리지 않고, 다른 화면에서 지운 문서가 30초간 다시 보였다(12-07 운영 실측).
      // 읽기만 하는 회의록·파일 화면은 캐시를 그대로 쓴다
      const res = await fetch('/api/documents', { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      const list: Document[] = data.documents ?? [];
      setDocs(list);
      return list;
    } catch {
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTemplates = useCallback(async () => {
    try {
      const res = await fetch('/api/templates');
      if (res.ok) {
        const data = await res.json();
        const templateData = data.data ?? data.templates ?? [];
        // 새 문서 생성에서 노출할 템플릿 (DB 데이터는 보존)
        const ALLOWED_TEMPLATES = ['재직증명서', '회의록', '휴가원', '품의서', '표준근로계약서', '주식양수도계약서', '견적서', '주간업무'];
        const mapped = templateData
          .filter((template: Record<string, unknown>) => ALLOWED_TEMPLATES.includes(template.name as string))
          .map((template: Record<string, unknown>) => ({
            id: template.id as string,
            name: template.name as string,
            description: template.description as string,
            templateMode: (template.templateMode as Template['templateMode']) ?? 'html-template',
            templateHtml: (template.templateHtml as string | undefined) ?? '',
            templateFile: (template.templateFile as TemplateFile | null) ?? null,
            templateFields: (template.templateFields as Template['templateFields']) ?? [],
            templateSections: (template.templateSections as Template['templateSections']) ?? [],
          }));
        mapped.sort((a: { name: string }, b: { name: string }) => {
          const ai = TEMPLATE_DISPLAY_ORDER.indexOf(a.name);
          const bi = TEMPLATE_DISPLAY_ORDER.indexOf(b.name);
          return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
        });
        setTemplates(mapped);
      }
    } catch {
    }
  }, []);

  const loadFiles = useCallback(async () => {
    try {
      const res = await fetch('/api/files?limit=500');
      if (res.ok) {
        const data = await res.json();
        const fileData = data.data ?? data.files ?? [];
        setSourceFiles(fileData.filter((file: Record<string, unknown>) => file.status !== '오류').map((file: Record<string, unknown>) => ({
          id: file.id as string,
          name: (file.name as string) ?? '',
          type: (file.type as string) ?? 'FILE',
          department: (file.department as string) ?? '미분류',
          size: (file.size as string) ?? '',
          uploadDate: (file.uploadDate as string) ?? '',
          status: (file.status as string) ?? '',
        })));
      }
    } catch {
    } finally {
      setSourceFilesLoaded(true);
    }
  }, []);

  const loadReferenceDocuments = useCallback(async (templateId: string) => {
    try {
      const res = await fetch(`/api/documents?templateId=${templateId}&status=completed&limit=20`);
      if (res.ok) {
        const data = await res.json();
        setReferenceDocuments(data.documents ?? []);
      }
    } catch {
      setReferenceDocuments([]);
    }
  }, []);

  useEffect(() => {
    loadDocs();
    loadTemplates();
    loadFiles();
  }, [loadDocs, loadTemplates, loadFiles]);

  return {
    docs, setDocs, loading, templates, sourceFiles, sourceFilesLoaded, referenceDocuments, setReferenceDocuments,
    loadDocs, loadFiles, loadReferenceDocuments,
  };
}
