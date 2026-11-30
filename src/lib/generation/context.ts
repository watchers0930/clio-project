import { assertAiBudgetAvailable } from '@/lib/http/ai-budget-context';
import { embedLeaveInputs, linkGeneratedLeave, LeaveDocumentLinkError } from '@/lib/leave/leave-document';
import { checkRowStoragePath, filesBucket } from '@/lib/storage/files-bucket';
import { isLeaveApplicationTemplateName } from '@/lib/templates/leave-application';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { extractText, extractXlsxStructured } from '@/lib/ai/extract-text';
import type { DbFileRecord, DbTemplate, DbUser } from '@/lib/supabase/types';
import type { CorporateTheme, OutputFormat, RenderOutput } from '@/lib/renderers/types';
import { DEFAULT_THEME } from '@/lib/renderers/types';
import { parseTemplateBundle, type TemplateBundle } from '@/lib/templates/template-schema';
import { loadCompanyLogoContext } from '@/lib/settings/company-logo';
import { resolveBuiltinTemplate } from '@/lib/templates/builtin';
import { kstDateStr, kstTimeStr } from '@/lib/utils/date-kst';
import { filterAccessibleSourceFiles } from '@/lib/generation/source-access';
import { serverTemplateNameFor, splitInputsContent, stripEmbeddedInputs, withServerTemplateName } from '@/lib/documents/embedded-inputs';
import { scheduleDocumentEmbedding } from '@/lib/ai/embed-document';

const FONT_MAP: Record<string, string> = {
  '맑은 고딕': 'Malgun Gothic',
  '나눔고딕': 'NanumGothic',
  '바탕': 'Batang',
  '돋움': 'Dotum',
  '굴림': 'Gulim',
  '나눔명조': 'NanumMyeongjo',
  'Arial': 'Arial',
  'Times New Roman': 'Times New Roman',
};

type SupabaseClient = NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>;
export type VersionFields = { parent_id?: string; version_number?: number };
type DocumentInsertPayload = {
  title: string;
  content: string;
  template_id?: string;
  source_file_ids: string[];
  instructions: string | null;
  status: string;
  created_by: string;
  storage_path?: string;
  parent_id?: string;
  version_number?: number;
  origin_document_id?: string;
  origin_context?: string;
  output_format?: string;
  input_values?: Record<string, string>;
};

type FileChunkRow = {
  file_id: string;
  content: string;
  chunk_index: number;
};


export function buildTheme(font: unknown): CorporateTheme {
  const fontParam = typeof font === 'string' ? font : '맑은 고딕';
  return {
    ...DEFAULT_THEME,
    fontFamily: fontParam,
    fontFamilyEn: FONT_MAP[fontParam] ?? 'Malgun Gothic',
  };
}

export async function loadUserGenerationContext(supabase: SupabaseClient, authUserId: string) {
  const { data: userData } = await supabase
    .from('users')
    .select('name, position, rank_title, signature_path, departments:department_id(name)')
    .eq('id', authUserId)
    .single();
  const userRow = userData as (DbUser & { departments?: { name: string } | null }) | null;
  const userName = userRow?.name ?? '';
  // 직급: position이 비어 있으면 직급명(rank_title "팀장" 등)으로 대체.
  // 운영 사용자 다수가 position 공란이라 이 fallback이 없으면 문서 직급이 빈칸으로 들어간다.
  const userPosition = (userRow?.position?.trim() || userRow?.rank_title || '') ?? '';
  const userDept = userRow?.departments?.name ?? '';
  const signaturePath = userRow?.signature_path ?? null;
  let signatureBuffer: Buffer | null = null;

  if (checkRowStoragePath(signaturePath, 'signature', 'generate', authUserId, { userId: authUserId })) {
    try {
      const adminClient = createAdminSupabaseClient();
      const { data: sigBlob } = await adminClient.storage.from('files').download(signaturePath);
      if (sigBlob) signatureBuffer = Buffer.from(await sigBlob.arrayBuffer());
    } catch (e) {
      assertAiBudgetAvailable(e);
      console.error('[generate] signature download error:', e);
    }
  }

  return { userName, userPosition, userDept, signatureBuffer };
}

export async function loadCompanyLogoWatermarkContext() {
  const adminClient = createAdminSupabaseClient();
  return loadCompanyLogoContext(adminClient);
}

export async function loadSourceChunks(supabase: SupabaseClient, sourceFileIds?: string[]) {
  const sourceChunks: string[] = [];
  if (!sourceFileIds?.length) {
    return { sourceChunks, sourceFileNames: [], sourceFileSummary: '', sourceFileCount: 0 };
  }

  // file_chunks와 Storage는 admin client로 접근 (RLS bypass)
  const admin = createAdminSupabaseClient();

  const { data: fileRows, error: srcFilesErr } = await admin.from('files').select('id, name, type, storage_path, uploaded_by, department_id').in('id', sourceFileIds);
  if (srcFilesErr) console.error('[loadSourceChunks] files query error:', srcFilesErr.message);
  // 파일 목록 API 와 같은 규칙으로 볼 수 있는 파일만 — 나머지 id 는 조용히 제외
  const srcFiles = await filterAccessibleSourceFiles(supabase, (fileRows ?? []) as DbFileRecord[]);
  if (srcFiles.length === 0) return { sourceChunks, sourceFileNames: [], sourceFileSummary: '', sourceFileCount: 0 };
  const { data: chunkRows, error: chunkErr } = await admin
    .from('file_chunks')
    .select('file_id, content, chunk_index')
    .in('file_id', srcFiles.map((f) => f.id))
    .order('chunk_index', { ascending: true })
    .limit(5000);
  if (chunkErr) console.error('[loadSourceChunks] chunks query error:', chunkErr.message);

  const chunkMap = new Map<string, string[]>();
  for (const chunk of ((chunkRows ?? []) as FileChunkRow[])) {
    const current = chunkMap.get(chunk.file_id) ?? [];
    current.push(chunk.content);
    chunkMap.set(chunk.file_id, current);
  }

  const sourceFileNames: string[] = [];

  for (const sf of srcFiles) {
    sourceFileNames.push(sf.name);
    const indexedText = chunkMap.get(sf.id)?.join('\n').trim();
    if (indexedText) {
      sourceChunks.push(indexedText.slice(0, 8000));
      continue;
    }

    if (!checkRowStoragePath(sf.storage_path, 'file', 'loadSourceChunks', sf.id)) continue;
    try {
      const { data: blob, error: dlErr } = await admin.storage.from('files').download(sf.storage_path);
      if (dlErr || !blob) {
        console.error(`[loadSourceChunks] ${sf.name}: download failed`, dlErr?.message);
        continue;
      }
      const text = await extractText(await blob.arrayBuffer(), sf.type ?? '', sf.name);
      if (text.trim()) sourceChunks.push(text.slice(0, 8000));
      else console.warn(`[loadSourceChunks] ${sf.name}: extracted text is empty`);
    } catch (e) {
      assertAiBudgetAvailable(e);
      console.error(`[loadSourceChunks] ${sf.name}: extract error`, e);
    }
  }

  const sourceFileSummary = sourceChunks
    .map((chunk, index) => `### ${sourceFileNames[index] ?? `참조자료 ${index + 1}`}\n${chunk.slice(0, 1200)}`)
    .join('\n\n');

  return {
    sourceChunks,
    sourceFileNames,
    sourceFileSummary,
    sourceFileCount: sourceFileNames.length,
  };
}

export const loadSourceChunksFromFiles = loadSourceChunks;

export async function loadTemplateContext(
  supabase: SupabaseClient,
  templateId: string | undefined,
  customStructure: unknown,
  format: OutputFormat,
): Promise<{
  tmpl: Pick<DbTemplate, 'name' | 'content' | 'description' | 'placeholders' | 'template_file_id'> | null;
  templateBundle: TemplateBundle | null;
  templateName: string;
  templateFileText: string | null;
  templateBuffer: Buffer | null;
  templateFileName: string | null;
  format: OutputFormat;
}> {
  // 빌트인 템플릿(코드 내장)이면 공유 모듈에서 해석, 아니면 DB templates 조회.
  let tmpl: Pick<DbTemplate, 'name' | 'content' | 'description' | 'placeholders' | 'template_file_id'> | null =
    resolveBuiltinTemplate(templateId);
  if (!tmpl && templateId) {
    const { data } = await supabase
      .from('templates')
      .select('name, content, description, placeholders, template_file_id')
      .eq('id', templateId)
      .single();
    tmpl = data as Pick<DbTemplate, 'name' | 'content' | 'description' | 'placeholders' | 'template_file_id'> | null;
  }

  const templateName = tmpl?.name ?? (customStructure ? '직접 작성 문서' : '문서');
  const templateBundle: TemplateBundle | null = tmpl
    ? parseTemplateBundle(tmpl.content, {
        name: tmpl.name,
        description: tmpl.description,
        placeholders: tmpl.placeholders,
      })
    : null;
  let templateFileText: string | null = null;
  let templateBuffer: Buffer | null = null;
  let templateFileName: string | null = null;
  let resolvedFormat = format;

  if (tmpl?.template_file_id) {
    const { data: tplFile } = await supabase
      .from('files')
      .select('name, type, storage_path')
      .eq('id', tmpl.template_file_id)
      .single();
    const templateFileRow = tplFile as DbFileRecord | null;

    if (checkRowStoragePath(templateFileRow?.storage_path, 'file', 'generate/template', tmpl.template_file_id)) {
      try {
        templateFileName = templateFileRow.name;
        const { data: blob } = await filesBucket().download(templateFileRow.storage_path);
        if (blob) {
          const buf = await blob.arrayBuffer();
          templateBuffer = Buffer.from(new Uint8Array(buf));
          const extractBuf = new Uint8Array(buf).buffer;
          const ext = templateFileRow.name.split('.').pop()?.toLowerCase() ?? '';
          templateFileText = ext === 'xlsx' && resolvedFormat === 'xlsx'
            ? await extractXlsxStructured(extractBuf)
            : await extractText(extractBuf, templateFileRow.type ?? '', templateFileRow.name);

          if (ext === 'hwpx' && resolvedFormat === 'docx') resolvedFormat = 'hwpx';
          if ((ext === 'docx' || ext === 'dotx') && resolvedFormat === 'hwpx') resolvedFormat = 'docx';
        }
      } catch (e) {
        assertAiBudgetAvailable(e);
        console.error('[generate] extract template:', e);
      }
    }
  }

  return { tmpl, templateBundle, templateName, templateFileText, templateBuffer, templateFileName, format: resolvedFormat };
}

/**
 * 참조 제안서의 마크다운 콘텐츠를 ## 기준으로 섹션 분리하여 반환.
 * 섹션당 최대 3,000자로 절삭하여 토큰 예산을 관리합니다.
 */
export async function loadReferenceContent(
  supabase: SupabaseClient,
  referenceDocId: string,
): Promise<Map<string, string> | null> {
  const { data } = await supabase
    .from('documents')
    .select('content')
    .eq('id', referenceDocId)
    .single();

  if (!data?.content) return null;

  // PROPOSAL_INPUTS / DOCUMENT_INPUTS 코멘트 제거
  const content = stripEmbeddedInputs(data.content as string);
  const sections = new Map<string, string>();
  const lines = content.split('\n');
  let currentTitle = '';
  let currentBody: string[] = [];

  for (const line of lines) {
    const h2Match = line.match(/^##\s+(.+)/);
    if (h2Match) {
      if (currentTitle) {
        sections.set(currentTitle, currentBody.join('\n').slice(0, 3000));
      }
      currentTitle = h2Match[1].trim();
      currentBody = [];
    } else {
      currentBody.push(line);
    }
  }
  if (currentTitle) {
    sections.set(currentTitle, currentBody.join('\n').slice(0, 3000));
  }

  return sections.size > 0 ? sections : null;
}

export function buildInstructionMeta(userName: string, userDept: string, instructions?: string) {
  // 서버는 UTC로 동작 → KST 기준으로 생성일/시각 계산(새벽 날짜 밀림 방지)
  const todayStr = kstDateStr();
  const timeStr = kstTimeStr();
  const reportNo = `${todayStr.replace(/-/g, '')}-${String(Math.floor(Math.random() * 90) + 10)}-001`;
  const userMeta = `작성일: ${todayStr}\n작성시간: ${timeStr}\n보고번호: ${reportNo}\n작성자: ${userName}\n소속: ${userDept}`;
  return { todayStr, timeStr, reportNo, enrichedInstructions: instructions ? `${userMeta}\n\n${instructions}` : userMeta };
}

export function buildDocumentInsertPayload(params: {
  title: string;
  content: string;
  templateId?: string;
  sourceFileIds?: string[];
  instructions?: string | null;
  status: string;
  createdBy: string;
  storagePath?: string;
  versionFields?: VersionFields;
  originDocumentId?: string | null;
  originContext?: string | null;
  outputFormat?: string | null;
  /** 양식명은 서버가 확정(본문 주석 값 불신) — undefined 그대로 / null 삭제 / 문자열 그 값(withServerTemplateName) */
  serverTemplateName?: string | null;
}): DocumentInsertPayload {
  // 저장 경로가 만든 '입력값 주석 + 본문'을 DB 경계에서 본문과 입력값 칸으로 나눈다(본문에는 주석을 남기지 않음)
  const split = splitInputsContent(params.content);
  const inputValues = withServerTemplateName(split.inputValues, params.serverTemplateName);
  const payload: DocumentInsertPayload = {
    title: params.title,
    content: split.content,
    ...(inputValues ? { input_values: inputValues } : {}),
    source_file_ids: params.sourceFileIds ?? [],
    instructions: params.instructions ?? null,
    status: params.status,
    created_by: params.createdBy,
  };

  if (params.templateId && !params.templateId.startsWith('__builtin_')) payload.template_id = params.templateId;
  if (params.storagePath) payload.storage_path = params.storagePath;
  if (params.versionFields?.parent_id) payload.parent_id = params.versionFields.parent_id;
  if (typeof params.versionFields?.version_number === 'number') payload.version_number = params.versionFields.version_number;
  if (params.originDocumentId) payload.origin_document_id = params.originDocumentId;
  if (params.originContext) payload.origin_context = params.originContext;
  if (params.outputFormat) payload.output_format = params.outputFormat;

  return payload;
}

export async function persistCompletedRender(params: {
  supabase: SupabaseClient;
  authUserId: string;
  rendered: RenderOutput;
  title: string;
  content: string;
  templateId?: string;
  sourceFileIds?: string[];
  instructions?: string | null;
  versionFields: VersionFields;
  originDocumentId?: string | null;
  originContext?: string | null;
  auditDetails: Record<string, unknown>;
  leaveInputs?: Record<string,string>;
  templateName?: string;
}) {
  const { supabase, authUserId, rendered, title, content, templateId, sourceFileIds, instructions, versionFields, originDocumentId, originContext, auditDetails } = params;
  const storagePath = `generated/${authUserId}/${crypto.randomUUID()}.${rendered.extension}`;
  const { error: uploadErr } = await filesBucket().upload(storagePath, rendered.buffer, {
    contentType: rendered.mimeType,
    upsert: false,
  });
  if (uploadErr) throw new Error(uploadErr.message);

  const { data: urlData } = await filesBucket().createSignedUrl(storagePath, 3600);
  const payload = buildDocumentInsertPayload({
    title,
    content: isLeaveApplicationTemplateName(params.templateName) ? embedLeaveInputs(content,params.leaveInputs ?? {}) : content,
    templateId,
    sourceFileIds,
    instructions,
    status: 'completed',
    createdBy: authUserId,
    storagePath,
    versionFields,
    originDocumentId,
    originContext,
    // 양식명은 서버가 정한 값만 저장한다: 양식 없이 만든 문서(templateName 없음)는 null — AI 본문 주석에 든 양식명을 믿지 않는다.
    // (휴가원 양식명은 여기서가 아니라 serverLeaveInputs 가 입력값에 직접 넣는다)
    serverTemplateName: params.templateName === undefined ? null : serverTemplateNameFor(templateId, params.templateName),
  });
  // storage_path 는 사용자 세션 쓰기가 막혀 있어(054) 인증 확인을 마친 서버가 service role 로 넣는다 — created_by 는 인증 사용자 그대로
  const { data: newDoc, error: insertErr } = await createAdminSupabaseClient().from('documents').insert(payload).select().single();
  if (insertErr) throw new Error(insertErr.message);
  if (newDoc) scheduleDocumentEmbedding(newDoc.id, authUserId); // 검색 벡터 — 응답 후 생성

  if (newDoc && params.templateName) {
    try { await linkGeneratedLeave(authUserId,newDoc.id,params.templateName,params.leaveInputs ?? {}); }
    catch(error) { assertAiBudgetAvailable(error); throw new LeaveDocumentLinkError(newDoc.id,error); }
  }

  await supabase.from('audit_logs').insert({
    user_id: authUserId,
    action: 'document.create',
    target_type: 'document',
    target_id: newDoc?.id ?? '',
    details: { title, storagePath, ...auditDetails },
  }).then(() => {}, () => {});

  return {
    storagePath,
    signedUrl: urlData?.signedUrl ?? null,
    newDoc,
    downloadFileName: rendered.fileName,
    downloadExtension: rendered.extension,
    downloadMimeType: rendered.mimeType,
  };
}
