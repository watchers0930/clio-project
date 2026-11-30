import { assertAiBudgetAvailable } from '@/lib/http/ai-budget-context';
import { NextResponse } from "next/server";
import { filesBucket } from "@/lib/storage/files-bucket";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import type {
  GenerationResult,
  CorporateTheme,
  OutputFormat,
} from "@/lib/renderers/types";
import { renderDocument } from "@/lib/renderers";
import { buildDocumentInsertPayload, type VersionFields } from "./context";
import { buildDocumentSummary } from "./form-overrides";
import { isLeaveApplicationTemplateName } from "@/lib/templates/leave-application";
import { serializeInputsComment, serverTemplateNameFor } from "@/lib/documents/embedded-inputs";
import { scheduleDocumentEmbedding } from "@/lib/ai/embed-document";
import {
  linkGeneratedLeave,
  leaveLinkFailure,
  embedLeaveInputs,
} from "@/lib/leave/leave-document";
interface SaveMarkdownInput {
  supabase: SupabaseClient<Database>;
  authUserId: string;
  generationResult: GenerationResult;
  theme: CorporateTheme;
  isProposalTemplate: boolean;
  templateName: string;
  resolvedDocumentInputs: Record<string, string>;
  title: string;
  templateId?: string;
  sourceFileIds?: string[];
  instructions?: string;
  versionFields: VersionFields;
  originDocumentId?: string | null;
  originContext?: string | null;
  format: OutputFormat;
  leaveInputs: Record<string, string>;
  dateStr: string;
}
export async function saveMarkdown(input: SaveMarkdownInput) {
  const {
    supabase,
    authUserId,
    generationResult,
    theme,
    templateName,
    resolvedDocumentInputs,
    title,
    templateId,
    sourceFileIds,
    instructions,
    versionFields,
    originDocumentId,
    originContext,
    format,
    leaveInputs,
    dateStr,
  } = input;

  // 모든 양식: documentInputs를 콘텐츠 앞 HTML 코멘트로 저장(다운로드 재렌더 시 입력값 복원).
  // 과거엔 일부 양식만 저장해 주간업무·회의록 등은 재다운로드 시 내용이 비었다.
  // 서명/로고 base64는 다운로드 시 재생성되므로 embed에서 제외 (DB content 비대화 방지).
  const embeddableDocumentInputs = Object.fromEntries(
    Object.entries(resolvedDocumentInputs).filter(
      ([key]) =>
        key !== "signature_image_src" &&
        key !== "employee_signature_src" &&
        key !== "company_logo_src",
    ),
  );
  // 빌트인 양식은 양식명을 함께 저장한다. 제목은 사용자가 입력한 보고서 제목으로 바뀌므로
  // 제목만으로는 양식(예: 주간업무)을 판별할 수 없다(입력값 편집·주간업무 목록이 이 값을 우선 사용).
  if (templateName && (!templateId || templateId.startsWith("__builtin_"))) {
    embeddableDocumentInputs.__template_name = templateName;
  }
  const markdownContent = isLeaveApplicationTemplateName(templateName)
    ? embedLeaveInputs(
        generationResult.markdown ?? "",
        embeddableDocumentInputs,
      )
    : `${serializeInputsComment(embeddableDocumentInputs)}\n${generationResult.markdown ?? ""}`;

  const payload = buildDocumentInsertPayload({
    title,
    content: markdownContent,
    templateId,
    sourceFileIds,
    instructions,
    status: "draft",
    createdBy: authUserId,
    versionFields,
    originDocumentId,
    originContext,
    outputFormat: format,
    // 위와 같은 규칙으로 서버가 양식명을 확정(AI 본문·입력값에 섞인 값은 무시)
    serverTemplateName: serverTemplateNameFor(templateId, templateName),
  });
  const { data: newDoc, error } = await supabase
    .from("documents")
    .insert(payload)
    .select()
    .single();

  if (error) {
    console.error("[generate] DB insert error:", error.message);
    return NextResponse.json(
      { error: "문서 생성에 실패했습니다." },
      { status: 500 },
    );
  }
  scheduleDocumentEmbedding(newDoc.id, authUserId); // 검색 벡터 — 응답 후 생성(이전엔 이 주 경로가 벡터를 만들지 않았다)

  try {
    await linkGeneratedLeave(authUserId, newDoc.id, templateName, leaveInputs);
  } catch (error) {
    assertAiBudgetAvailable(error);
    return NextResponse.json(leaveLinkFailure(error, newDoc.id), {
      status: 409,
    });
  }

  // audit
  await supabase
    .from("audit_logs")
    .insert({
      user_id: authUserId,
      action: "document.create",
      target_type: "document",
      target_id: newDoc.id,
      details: { title, format },
    })
    .then(
      () => {},
      () => {},
    );

  // PDF/DOCX/HWPX 마크다운 → 파일 렌더링 → Storage 업로드
  if (format === "pdf" || format === "hwpx" || format === "docx") {
    let rendered = await renderDocument(generationResult, theme);
    // PDF: renderDocument는 HTML을 반환 → 서버에서 실제 PDF로 변환 (인쇄창 불필요, 미리보기와 100% 동일)
    if (format === "pdf" && rendered.extension === "html") {
      const { htmlToPdf } = await import("@/lib/renderers/html-to-pdf");
      const pdfBuffer = await htmlToPdf(rendered.buffer.toString("utf-8"));
      rendered = {
        buffer: pdfBuffer,
        mimeType: "application/pdf",
        extension: "pdf",
        fileName: rendered.fileName.replace(/\.html$/, ".pdf"),
      };
    }
    const filePath = `generated/${authUserId}/${crypto.randomUUID()}.${rendered.extension}`;
    const { error: upErr } = await filesBucket()
      .upload(filePath, rendered.buffer, {
        contentType: rendered.mimeType,
        upsert: false,
      });
    if (upErr) {
      console.error(
        `[generate] ${format.toUpperCase()} Storage upload error:`,
        upErr.message,
      );
    } else {
      // storage_path 는 사용자 세션 쓰기가 막혀 있어(054) 방금 만든 본인 문서에 한해 service role 로 갱신한다
      await createAdminSupabaseClient()
        .from("documents")
        .update({ storage_path: filePath })
        .eq("id", newDoc.id)
        .eq("created_by", authUserId)
        .then(
          () => {},
          () => {},
        );
    }
    const { data: fileUrl } = await filesBucket()
      .createSignedUrl(filePath, 3600);

    return NextResponse.json(
      {
        document: buildDocumentSummary({
          id: newDoc.id,
          title,
          templateName,
          createdAt: dateStr,
          status: "초안",
          sourceCount: (sourceFileIds ?? []).length,
          content: markdownContent,
          versionNumber:
            (newDoc as { version_number?: number | null }).version_number ?? 1,
          parentId: (newDoc as { parent_id?: string | null }).parent_id ?? null,
          originDocumentId:
            (newDoc as { origin_document_id?: string | null })
              .origin_document_id ?? null,
          originContext:
            (newDoc as { origin_context?: string | null }).origin_context ??
            null,
          outputFormat: format,
        }),
        format,
        downloadUrl: fileUrl?.signedUrl ?? null,
        downloadFileName: rendered.fileName,
        downloadExtension: rendered.extension,
        downloadMimeType: rendered.mimeType,
      },
      { status: 201 },
    );
  }

  return NextResponse.json(
    {
      document: buildDocumentSummary({
        id: newDoc.id,
        title,
        templateName,
        createdAt: dateStr,
        status: "초안",
        sourceCount: (sourceFileIds ?? []).length,
        content: markdownContent,
        versionNumber:
          (newDoc as { version_number?: number | null }).version_number ?? 1,
        parentId: (newDoc as { parent_id?: string | null }).parent_id ?? null,
        originDocumentId:
          (newDoc as { origin_document_id?: string | null })
            .origin_document_id ?? null,
        originContext:
          (newDoc as { origin_context?: string | null }).origin_context ?? null,
        outputFormat: format,
      }),
      format,
    },
    { status: 201 },
  );
}
