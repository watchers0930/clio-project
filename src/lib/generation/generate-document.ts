import { assertAiBudgetAvailable, runAiBudget } from '@/lib/http/ai-budget-context';
import { ApiError, errorResponse } from '@/lib/http/api-error';
import { saveMarkdown } from './save-markdown';
import { buildDocumentInputInstructions, VALID_FORMATS } from './form-overrides';
import { serverLeaveInputs } from '@/lib/leave/leave-document';
import { respondContractDirect } from './contract-direct';
import { respondDocxFormData, respondHwpxFormData, respondDocxTemplate, respondStructured, type OutputContext, type PersistContext } from './output-paths';
import { withMutation } from '@/lib/http/mutation-guard';
import { canAccessDocument, canEditDocument, getUserRoleInfo } from '@/lib/permissions';
import { resolveDocumentLinks } from '@/lib/documents/document-links';
/**
 * POST /api/generate
 * 멀티포맷 문서 생성 통합 엔드포인트
 *
 * 요청: { templateId, sourceFileIds[], instructions, outputFormat }
 * 응답:
 *   - DOCX/HWPX: 마크다운 콘텐츠 + 문서 DB 저장
 *   - XLSX/PPTX: 구조화 JSON + 파일 생성 → Supabase Storage 업로드 → URL 반환
 *   - PDF: HTML 콘텐츠 반환 (클라이언트 print-to-pdf)
 */

import { NextRequest, NextResponse } from 'next/server';
import { generateForFormat } from '@/lib/ai/generate-for-format';
import type { OutputFormat } from '@/lib/renderers/types';
import {
  buildInstructionMeta,
  buildTheme,
  loadReferenceContent,
  loadCompanyLogoWatermarkContext,
  loadSourceChunks,
  loadTemplateContext,
  loadUserGenerationContext,
} from './context';
import { getWorklogDocumentTitle, isWorklogTemplateName } from '@/lib/templates/worklog';
import { isProposalTemplateName } from '@/lib/templates/proposal';
import { signatureBufferToDataUrl } from '@/lib/utils/signature-data-url';
import { isPdfOnlyTemplateName } from '@/lib/templates/output-format-rules';
import { isCompanyIssuedTemplateName, loadCompanySeal, pickSignatureSlotImage } from '@/lib/settings/company-seal';
import { serverQuoteInputs } from '@/lib/documents/quote-number';
import { builtinById } from '@/lib/templates/builtin-registry';
import { isWeeklyReportTemplateName } from '@/lib/templates/weekly-report';
import { WORK_LAYOUT_KEY } from '@/lib/documents/weekly-work-rows';
import { parseGenerationBody, validateGenerationInputs } from './validate-generation-inputs';



export async function generateDocument(request: NextRequest) {
  const mutation = await withMutation(request);
  if (mutation.error) return mutation.error;
  return runAiBudget({ admin: mutation.admin, actorId: mutation.userId, bucket: 'ai:generate', internal: false }, async () => {
  try {
    // 본문 전체 형태 검사(양식 id·지시사항·계약서 입력·입력값 등) — 양식 규칙 검사는 양식을 불러온 뒤(아래)
    const {
      templateId,
      sourceFileIds,
      instructions,
      outputFormat,
      font,
      customStructure,
      contractFormData,
      parentId,
      originDocumentId: rawOriginDocumentId,
      originContext: rawOriginContext,
      documentInputs,
      aiAssist,
      aiAssistPrompt,
      referenceDocId,
    } = parseGenerationBody(await request.json());

    const theme = buildTheme(font);

    if (!templateId && !customStructure) {
      return NextResponse.json({ error: '템플릿을 선택하거나 문서 구조를 입력해주세요.' }, { status: 400 });
    }

    let format = outputFormat as OutputFormat;
    if (!VALID_FORMATS.includes(format)) {
      return NextResponse.json({ error: `지원하지 않는 포맷: ${outputFormat}` }, { status: 400 });
    }

    const supabase = mutation.supabase;
    if (!supabase) {
      return NextResponse.json({ error: '데이터베이스가 설정되지 않았습니다.' }, { status: 503 });
    }

    const authUserId = mutation.userId;
    if (!authUserId) {
      return NextResponse.json({ error: '인증이 필요합니다.' }, { status: 401 });
    }

    const roleInfo = await getUserRoleInfo(supabase, authUserId);
    if (!roleInfo) {
      return NextResponse.json({ error: '사용자 정보가 없습니다.' }, { status: 403 });
    }
    // 새 버전의 부모·후속 문서의 원본은 볼 수 있는 문서만(남의 문서 묶음 끼어들기·삭제 불가 만들기 차단) — AI 생성 전에 거부
    const links = await resolveDocumentLinks(mutation.admin, { parentId, originDocumentId: rawOriginDocumentId, originContext: rawOriginContext }, {
      canEdit: (docId) => canEditDocument(authUserId, roleInfo.role, roleInfo.department_id, docId),
      canAccess: (docId) => canAccessDocument(supabase, authUserId, roleInfo.role, roleInfo.department_id, docId),
    });
    if (!links.ok) return NextResponse.json({ error: links.error }, { status: links.status });
    const { originDocumentId, originContext } = links;
    const versionFields = links.versionFields;
    const { userName, userPosition, userDept, signatureBuffer } = await loadUserGenerationContext(supabase, authUserId);
    const companyLogoContext = await loadCompanyLogoWatermarkContext();
    // 재직증명서 등 회사 발급 문서의 직인은 회사 공용 직인을 사용
    const companySealBuffer = await loadCompanySeal();
    const templateContext = await loadTemplateContext(supabase, templateId, customStructure, format);
    const { tmpl, templateBundle, templateName, templateFileText, templateBuffer, templateFileName } = templateContext;
    format = templateContext.format;
    // 입력값 서버 검증 — 참조 파일 읽기(스캔 PDF 는 유료 OCR)·AI 호출 전에 거부. 사용자가 보낸 값만 본다
    // (휴가 입사일 등 서버가 덮어쓰는 값은 서버 책임 — 그 값으로 필수 검사하면 화면에서 고칠 수 없는 400이 났다)
    const inputsViolation = validateGenerationInputs({ templateId, templateName, fields: templateBundle?.fields, values: documentInputs });
    if (inputsViolation) return NextResponse.json(inputsViolation, { status: 400 });
    const sourceContext = await loadSourceChunks(supabase, sourceFileIds);
    const { sourceChunks, sourceFileNames, sourceFileSummary, sourceFileCount } = sourceContext;
    const isProposalTemplate = isProposalTemplateName(templateName);
    const leaveOverrides = await serverLeaveInputs(authUserId,templateName,documentInputs);
    const leaveInputs = {...documentInputs,...leaveOverrides};

    // 참조 제안서 콘텐츠 로드
    let referenceSections: Map<string, string> | null = null;
    if (referenceDocId && isProposalTemplate) {
      referenceSections = await loadReferenceContent(supabase, referenceDocId);
    }

    // PDF 전용 빌트인 양식(재직증명서·주식양수도계약서) — 화면 규칙과 같은 공용 함수로 서버에서도 거부
    if (isPdfOnlyTemplateName(templateName) && format !== 'pdf') {
      return NextResponse.json({ error: `${templateName}은(는) PDF로만 생성할 수 있습니다.` }, { status: 400 });
    }

    if (templateFileName) {
      const ext = templateFileName.split('.').pop()?.toLowerCase() ?? '';
      const allowedFormats = ext === 'docx' || ext === 'dotx'
        ? ['docx', 'pdf']
        : ext === 'hwpx' || ext === 'hwp'
        ? ['hwpx', 'pdf']
        : ext === 'xlsx' || ext === 'xls'
        ? ['xlsx']
        : ext === 'pptx' || ext === 'ppt'
        ? ['pptx']
        : null;

      if (allowedFormats && !allowedFormats.includes(format)) {
        return NextResponse.json({
          error: `선택한 템플릿 파일(${templateFileName})은 ${allowedFormats.map((item) => item.toUpperCase()).join(', ')} 포맷으로만 생성할 수 있습니다.`,
        }, { status: 400 });
      }
    }

    const { todayStr, timeStr, reportNo, enrichedInstructions } = buildInstructionMeta(userName, userDept, instructions);
    // 견적번호 자동 부여(무작위 8-3-3) — 형식 거부를 모두 지난 뒤에(빈칸일 때만)
    const quoteOverrides = await serverQuoteInputs(templateName, documentInputs);
    // 새 주간업무는 프로젝트별 표(12-07 대장) — 서버 소유 키라 이후 저장에도 유지(이전 문서는 키가 없어 날짜별 그대로)
    const layoutOverrides: Record<string, string> = isWeeklyReportTemplateName(templateName) ? { [WORK_LAYOUT_KEY]: 'project' } : {};
    const storedInputs = { ...leaveInputs, ...quoteOverrides, ...layoutOverrides };

    // ── 계약서 직접 치환 경로 (AI 미사용) ──
    const persistContext: PersistContext = { supabase, authUserId, templateId, templateName, sourceFileIds, versionFields, originDocumentId, originContext, format };
    const contractResponse = await respondContractDirect(persistContext, contractFormData, templateBuffer, todayStr);
    if (contractResponse) return contractResponse;
    console.log('[generate] 계약서 경로 미진입. contractFormData:', !!contractFormData, 'templateBuffer:', !!templateBuffer, 'templateName:', templateName);

    // 담당자(author) — 빌트인 양식에서 자동입력이 아닌 입력칸이면(견적서) 사용자가 쓴 값, 비었으면 로그인 직원. 그 밖은 늘 로그인 직원.
    // 빌트인만: 다운로드 렌더(template-render-inputs)가 빌트인만 저장된 담당자를 쓰므로 같은 기준(DB 사용자 양식은 생성·다운로드가 어긋나지 않게)
    const authorEditable = !!builtinById(templateId) && (templateBundle?.fields.some((field) => field.key === 'author' && !field.autoFill) ?? false);
    const author = authorEditable && documentInputs.author?.trim() ? documentInputs.author.trim() : userName;

    // AI 콘텐츠 생성 (포맷별 분기)
    const resolvedDocumentInputs = {
      ...documentInputs,
      ...leaveOverrides,
      ...layoutOverrides,
      ...quoteOverrides,
      author,
      author_department: userDept,
      author_position: userPosition,
      report_date: todayStr,
      report_time: timeStr,
      report_no: reportNo,
      signature_image_src: signatureBufferToDataUrl(
        pickSignatureSlotImage(isCompanyIssuedTemplateName(templateName), companySealBuffer, signatureBuffer),
      ),
      employee_signature_src: signatureBufferToDataUrl(signatureBuffer),
      company_logo_src: signatureBufferToDataUrl(companyLogoContext.buffer),
      company_logo_pattern_size: companyLogoContext.patternSize,
      source_file_names: sourceFileNames.join(', '),
      source_file_count: String(sourceFileCount),
      source_file_summary: sourceFileSummary || (sourceFileCount > 0 ? `${sourceFileNames.join(', ')} 참조` : ''),
    };
    const documentInputInstructions = buildDocumentInputInstructions(resolvedDocumentInputs);
    const generationInstructions = [
      enrichedInstructions,
      documentInputInstructions,
      isProposalTemplate ? '## 제안서 작성 규칙\n입력된 기본정보를 최우선 사실로 사용합니다. 참조 자료를 근거로 공공기관 제출용 제안서를 작성합니다. 확인되지 않은 비용, 일정, 인력 실명은 [확인필요]로 남깁니다.' : '',
      aiAssist ? '## AI 보강 요청\n사용자가 직접 입력하지 않은 항목은 참조 자료와 템플릿 문맥을 바탕으로 자연스럽게 보강합니다. 사실이 불명확한 값은 [확인필요]로 남깁니다.' : '',
      aiAssistPrompt ? `## 추가 AI 보강 지시\n${String(aiAssistPrompt)}` : '',
    ].filter(Boolean).join('\n\n');

    const generationResult = await generateForFormat({
      format,
      templateName,
      templateContent: customStructure ? customStructure : templateBundle?.outline ?? ((typeof tmpl?.description === 'string' && tmpl.description.trim()) ? tmpl.description : null),
      templateBundle,
      templateFileText,
      templateBuffer,
      sourceChunks,
      instructions: generationInstructions,
      documentInputs: resolvedDocumentInputs,
      referenceSections: referenceSections ?? undefined,
    });

    const dateStr = todayStr;
    // 제목은 사용자 입력값에서만 온다(휴가·견적 서버값은 제목을 덮어쓰지 않음)
    const preferredTitle = documentInputs.report_title?.trim()
      ? documentInputs.report_title.trim()
      : isWorklogTemplateName(templateName)
      ? getWorklogDocumentTitle(dateStr, templateName)
      : templateName;
    const title = isWorklogTemplateName(templateName) && !documentInputs.report_title?.trim()
      ? preferredTitle
      : `${preferredTitle} (${dateStr} 생성)`;
    generationResult.title = title;


    const outputContext: OutputContext = { ...persistContext, instructions, title, dateStr, leaveInputs: storedInputs };
    const runtimeMeta = { userName, userPosition, userDept, todayStr, templateName };
    // 양식 채우기(DOCX→HWPX) → DOCX 템플릿 순으로 해당 경로가 있으면 그 응답을 반환 (await 로 예외를 아래 catch 로 전달)
    const formResponse = await respondDocxFormData(outputContext, generationResult, theme, runtimeMeta, resolvedDocumentInputs)
      ?? await respondHwpxFormData(outputContext, generationResult, theme, runtimeMeta, resolvedDocumentInputs)
      ?? await respondDocxTemplate(outputContext, generationResult, theme);
    if (formResponse) return formResponse;

    // 마크다운 기반 포맷(DOCX새로생성/HWPX/PDF)은 기존처럼 documents 테이블에도 저장
    if (generationResult.markdown) return saveMarkdown({supabase, authUserId, generationResult, theme, isProposalTemplate, templateName, resolvedDocumentInputs, title, templateId, sourceFileIds, instructions, versionFields, originDocumentId, originContext, format, leaveInputs: storedInputs, dateStr});

    return await respondStructured(outputContext, generationResult, theme);
  } catch (err) {
    assertAiBudgetAvailable(err);
    if(err instanceof ApiError) return errorResponse(err);
    const errMsg = err instanceof Error ? err.message : '문서 생성 실패';
    const errStack = err instanceof Error ? err.stack?.split('\n').slice(0, 5).join('\n') : '';
    console.error('[generate] error:', errMsg, errStack);
    return NextResponse.json({ error: '문서 생성 중 오류가 발생했습니다. 다시 시도해 주세요.' }, { status: 500 });
  }
  });
}
