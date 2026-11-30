// 문서 다운로드 라우트 전용 — 문서 조회·접근 판정, 서명/직인·템플릿 컨텍스트 준비
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { checkRowStoragePath } from '@/lib/storage/files-bucket';
import { canViewAllWeeklyReports } from '@/lib/permissions';
import { isCompanyIssuedTemplateName, isPartySignedTemplateName, loadCompanySealBuffer } from '@/lib/settings/company-seal';
import { parseTemplateBundle, type TemplateBundle } from '@/lib/templates/template-schema';
import { resolveBuiltinTemplateBundle } from '@/lib/templates/builtin';
import { resolveDocumentTemplate, type ResolvedDocumentTemplate } from '@/lib/templates/resolve-document-template';
import type { DownloadFormatFacts } from '@/lib/templates/output-format-rules';
import { storageExtOf } from '@/lib/documents/download-format';
import { renderProposalDocumentHtml } from '@/lib/templates/proposal-render';
import { isProposalTemplateName } from '@/lib/templates/proposal';
import { loadCompanyLogoContext } from '@/lib/settings/company-logo';
import { readDocumentInputs } from '@/lib/documents/embedded-inputs';
import { isWeeklyReportDocument } from '@/lib/documents/weekly-report-document';

export type DownloadDoc = {
  id: string;
  title: string;
  content: string | null;
  storage_path: string | null;
  parent_id: string | null;
  template_id?: string | null;
  created_by?: string | null;
  input_values?: unknown; // 양식 입력값(059) — 미리보기 양식 판별·렌더가 쓴다(select 에서 빠지면 휴가원이 옛 경로로 떨어진다)
  output_format?: string | null; // 형식 미지정 다운로드의 기본 형식(defaultDownloadFormat)
};

export type DownloadContext = {
  resolved: ResolvedDocumentTemplate; // 양식 판정(단일 함수) — 번들·서명 정책·포맷 규칙이 모두 이 결과를 따른다
  signatureBuffer: Buffer | null;
  signerName: string;
  templateBundle: TemplateBundle | null;
  templateName: string;
  storedTemplateName: string;
  companyLogoContext: Awaited<ReturnType<typeof loadCompanyLogoContext>>;
  isProposalDocument: boolean;
  isCompanyIssuedDocument: boolean;
  companySealBuffer: Buffer | null;
  proposalPreviewHtml: string;
};

// 접근 가능한 문서를 조회한다. 없거나 권한이 없으면 null(라우트에서 404).
export async function loadDownloadDocument(
  id: string,
  authUserId: string,
  canAccess: boolean,
): Promise<DownloadDoc | null> {
  // 본인 문서 조회, 없으면 결재자인지 확인 후 admin으로 조회
  let doc: DownloadDoc | null = null;
  if (canAccess) {
    const admin = createAdminSupabaseClient();
    const { data: accessibleDoc } = await admin
      .from('documents')
      .select('id, title, content, input_values, storage_path, parent_id, template_id, created_by, output_format')
      .eq('id', id)
      .single();
    doc = accessibleDoc;
  } else {
    const admin = createAdminSupabaseClient();
    const { data: approval } = await admin
      .from('approvals')
      .select('id')
      .eq('document_id', id)
      .eq('approver_id', authUserId)
      .limit(1)
      .maybeSingle();
    if (approval) {
      const { data: adminDoc } = await admin
        .from('documents')
        .select('id, title, content, input_values, storage_path, parent_id, template_id, created_by, output_format')
        .eq('id', id)
        .single();
      doc = adminDoc;
    } else {
      // 전사 주간업무 조회 권한자(대표/관리자)는 주간업무 빌트인 문서를 inline 양식으로 열람 허용.
      // overview 조회와 동일 판별(isWeeklyReportDocument + template_id NULL)이라 접근 권한이 일관된다.
      const { data: wr } = await admin
        .from('documents')
        .select('id, title, content, input_values, storage_path, parent_id, template_id, created_by, output_format')
        .eq('id', id)
        .single();
      if (wr && wr.template_id === null && isWeeklyReportDocument({ title: wr.title ?? '', content: wr.content, input_values: wr.input_values })) {
        const { data: me } = await admin
          .from('users')
          .select('role, rank_level')
          .eq('id', authUserId)
          .single();
        if (me && canViewAllWeeklyReports(me.role, (me as { rank_level?: number | null }).rank_level)) {
          doc = wr;
        }
      }
    }
  }

  if (!doc) return null;

  // storage_path가 없는 스냅샷 문서: 부모(루트) 문서의 storage_path로 대체
  if (!doc.storage_path && doc.parent_id) {
    const content = doc.content ?? '';
    // 입력값이 있는 양식 문서는 라벨 문서가 아니다(본문 주석이 있던 때와 같은 판정 유지)
    const isLabel = content.startsWith('[') && content.length < 200 && !readDocumentInputs(doc).hasInputs;
    if (isLabel) {
      const adminFallback = createAdminSupabaseClient();
      const { data: parentDoc } = await adminFallback
        .from('documents')
        .select('storage_path')
        .eq('id', doc.parent_id)
        .single();
      if (checkRowStoragePath(parentDoc?.storage_path, 'document', 'download/parent', doc.parent_id)) {
        doc = { ...doc, storage_path: parentDoc.storage_path };
      }
    }
  }

  return doc;
}

// 서명 이미지·템플릿 번들·로고·직인·제안서 미리보기 HTML을 준비한다.
export async function loadDownloadContext(
  doc: DownloadDoc,
  authUserId: string,
): Promise<DownloadContext> {
  // 작성자 서명·이름 — 미리보기와 다운로드 모두 사용
  let signatureBuffer: Buffer | null = null;
  let signerName = '';
  let templateBundle: TemplateBundle | null = null;
  let templateName = '';
  let storedTemplateName = '';
  const resolved = resolveDocumentTemplate(doc);
  try {
    const adminClient = createAdminSupabaseClient();
    const signatureOwnerId = doc.created_by ?? authUserId;
    const { data: nameData } = await adminClient
      .from('users').select('name, signature_path').eq('id', signatureOwnerId).maybeSingle();
    signerName = nameData?.name ?? '';
    // 미리보기(inline)에도 담당란 작성자 서명을 표시하기 위해 서명 버퍼를 로드한다.
    if (checkRowStoragePath(nameData?.signature_path, 'signature', 'download/signature', signatureOwnerId, { userId: signatureOwnerId })) {
      const { data: sigBlob } = await adminClient.storage.from('files').download(nameData.signature_path);
      if (sigBlob) signatureBuffer = Buffer.from(await sigBlob.arrayBuffer());
    }
    if (resolved.kind === 'builtin') {
      // 빌트인 양식은 DB에 없고 코드에서 번들 생성 — 판정(저장 양식명 우선, 옛 문서만 제목)은 resolveDocumentTemplate 하나만.
      // 번들이 없으면 PDF가 양식(표·조항·결재란) 대신 마크다운 텍스트로 렌더된다.
      const builtin = resolveBuiltinTemplateBundle(resolved.id);
      if (builtin) {
        templateName = builtin.name;
        templateBundle = builtin.bundle;
      }
    } else if (resolved.kind === 'custom') {
      // 커스텀 DB 템플릿 문서는 이름·제목으로 빌트인을 추론하지 않는다(설계 R1')
      const { data: templateData } = await adminClient
        .from('templates')
        .select('name, description, content, placeholders')
        .eq('id', resolved.templateId)
        .maybeSingle();
      if (templateData) {
        templateName = templateData.name ?? '';
        storedTemplateName = templateName;
        templateBundle = parseTemplateBundle(templateData.content, {
          name: templateData.name,
          description: templateData.description,
          placeholders: templateData.placeholders,
        });
      }
    }
  } catch { /* 이름 없으면 그냥 진행 */ }
  const companyLogoContext = await loadCompanyLogoContext(createAdminSupabaseClient());

  const isProposalDocument = isProposalTemplateName(templateName);
  // 재직증명서·표준근로계약서 등 회사 발급 문서는 신청자가 누구든 회사 공용 직인을 쓴다.
  // (개인 문서는 아래에서 신청자 본인 서명 signatureBuffer 사용)
  // 미리보기도 다운로드와 같은 직인을 보여 준다(미리보기만 직인을 빼면 그 자리에 작성자 서명이 들어갔다)
  const isCompanyIssuedDocument = isCompanyIssuedTemplateName(templateName);
  const companySealBuffer = isCompanyIssuedDocument
    ? await loadCompanySealBuffer(createAdminSupabaseClient())
    : null;
  const proposalPreviewHtml = isProposalDocument
    ? renderProposalDocumentHtml({
        title: doc.title,
        content: readDocumentInputs(doc).body,
        documentInputs: readDocumentInputs(doc).inputs,
      })
    : '';

  return {
    resolved,
    // 당사자 서명 문서는 작성자 서명을 어떤 경로(PDF 덧붙임·DOCX/HWPX 주입·미리보기)에도 넣지 않는다 — 출발점에서 비운다
    signatureBuffer: isPartySignedTemplateName(templateName) ? null : signatureBuffer,
    signerName,
    templateBundle,
    templateName,
    storedTemplateName,
    companyLogoContext,
    isProposalDocument,
    isCompanyIssuedDocument,
    companySealBuffer,
    proposalPreviewHtml,
  };
}

/**
 * 포맷 규칙·분기 결정의 판단 재료. 화면(use-download-formats)과 같은 기준으로 만든다.
 * storageExt 는 허용된 생성 경로일 때만(위조 경로는 저장 파일 없음으로 본다 — serveStoredFile 과 같은 검사).
 */
export function downloadFactsOf(doc: DownloadDoc, context: Pick<DownloadContext, 'resolved' | 'storedTemplateName'>): {
  facts: DownloadFormatFacts;
  rerenderable: boolean;
} {
  const { body, hasInputs } = readDocumentInputs(doc);
  const isLabelContent = !hasInputs && body.startsWith('[') && body.length < 200;
  const storageExt = checkRowStoragePath(doc.storage_path, 'document', 'download/plan', doc.id) ? storageExtOf(doc.storage_path) : null;
  return {
    facts: { resolved: context.resolved, templateName: context.storedTemplateName || null, storageExt, isLabelContent },
    rerenderable: !isLabelContent && body.length > 50,
  };
}
