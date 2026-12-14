import { assertAiBudgetAvailable, runAiBudget } from '@/lib/http/ai-budget-context';
import { editVersionOf } from '@/lib/documents/edit-version';
import { deleteDocumentChain } from '@/lib/documents/delete-chain';
import { uuid } from '@/lib/attendance/date';
import { documentStatusLabel } from '@/lib/documents/document-status';
import { checkRowStoragePath, filesBucket, safeStorageExt } from '@/lib/storage/files-bucket';
import { usesParentStoragePath } from '@/lib/documents/download-facts';
import { ApiError, errorResponse } from '@/lib/http/api-error';
import { resolveBuiltinTemplate } from '@/lib/templates/builtin';
import { embedLeaveInputs, serverLeaveInputs, linkGeneratedLeave, leaveLinkFailure } from '@/lib/leave/leave-document';
import { isLeaveApplicationTemplateName } from '@/lib/templates/leave-application';
import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import { removeUnreferencedBlobs } from '@/lib/storage/blob-cleanup';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getAuthUserId } from '@/lib/auth-helper';
import { generateDocumentContent } from '@/lib/ai/generate-document';
import { extractText } from '@/lib/ai/extract-text';
import { scheduleDocumentEmbedding } from '@/lib/ai/embed-document';
import type { DbDocument, DbFileRecord, DbTemplate, DbUser } from '@/lib/supabase/types';
import { parseTemplateBundle } from '@/lib/templates/template-schema';
import { canAccessDocument, canEditDocument, filterAccessibleDocumentRows, getUserRoleInfo } from '@/lib/permissions';
import { resolveDocumentLinks } from '@/lib/documents/document-links';
import { buildDocumentInsertPayload, loadSourceChunksFromFiles } from '@/app/api/generate/route-helpers';
import { kstDateStr, kstDateFromISO } from '@/lib/utils/date-kst';
import { composeInputsContent } from '@/lib/documents/embedded-inputs';
import { documentCategoryLabel } from '@/lib/documents/document-list-tabs';

export const maxDuration = 300; // 추론 모델 호출(src/lib/ai/models.ts) — 12-14 모델 교체

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status');
    const templateId = searchParams.get('templateId');
    const limit = searchParams.get('limit');

    const supabase = await createServerSupabaseClient();
    if (!supabase) {
      return NextResponse.json({ documents: [], error: '데이터베이스가 설정되지 않았습니다.' }, { status: 503 });
    }

    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) {
      return NextResponse.json({ documents: [], error: '인증이 필요합니다.' }, { status: 401 });
    }

    const roleInfo = await getUserRoleInfo(supabase, authUserId);
    if (!roleInfo) {
      return NextResponse.json({ documents: [], error: '사용자 정보가 없습니다.' }, { status: 403 });
    }

    let query = createAdminSupabaseClient()
      .from('documents')
      .select('*, templates:template_id(name), author:created_by(name), version_number, parent_id, origin_document_id, origin_context, output_format')
      .order('created_at', { ascending: false });

    if (status) {
      query = query.eq('status', status);
    }
    if (templateId) {
      query = query.eq('template_id', templateId);
    }
    if (limit) {
      query = query.limit(Number(limit));
    }

    const { data: rows, error } = await query;
    if (error) {
      console.error('[documents/GET]', error.message);
      return NextResponse.json({ documents: [], error: '문서 목록 조회 중 오류가 발생했습니다.' }, { status: 500 });
    }

    type DocumentListRow = DbDocument & {
      version_number?: number | null;
      edit_version?: number | null;
      parent_id?: string | null;
      origin_document_id?: string | null;
      origin_context?: string | null;
      output_format?: string | null;
      templates?: { name: string } | null;
      author?: { name: string | null } | null;
    };

    const documentRows = (rows ?? []) as DocumentListRow[];
    const accessibleRows = await filterAccessibleDocumentRows(
      supabase,
      authUserId,
      roleInfo.role,
      roleInfo.department_id,
      documentRows,
    );

    const latestRowsByRoot = new Map<string, DocumentListRow>();
    for (const row of accessibleRows) {
      const rootId = row.parent_id ?? row.id;
      const existing = latestRowsByRoot.get(rootId);
      const currentVersion = row.version_number ?? 1;
      const existingVersion = existing?.version_number ?? 1;

      if (!existing || currentVersion > existingVersion) {
        latestRowsByRoot.set(rootId, row);
        continue;
      }

      if (currentVersion === existingVersion) {
        const currentCreatedAt = row.created_at ?? '';
        const existingCreatedAt = existing.created_at ?? '';
        if (currentCreatedAt > existingCreatedAt) {
          latestRowsByRoot.set(rootId, row);
        }
      }
    }

    const rowsById = new Map(accessibleRows.map((row) => [row.id, row]));
    const docs = Array.from(latestRowsByRoot.values()).map((d) => {
      const tmplJoin = d.templates ?? null;
      return {
        id: d.id,
        title: d.title,
        template: tmplJoin?.name ?? '기본',
        // 목록 '종류' 탭 표시 전용 — 빌트인 양식은 조인 이름이 비어 위 template 이 '기본'이 되므로 공용 양식 판정으로 정한다
        category: documentCategoryLabel(d, tmplJoin?.name),
        templateId: d.template_id ?? null,
        // 처음 만든 사람(버전 묶음의 첫 문서 기준) — ceo·admin 처럼 여러 계정이 같은 목록을 볼 때 누가 만들었는지 구분한다.
        // 첫 문서가 권한 밖이면 지금 보이는 문서의 작성자로 대신한다
        author: (rowsById.get(d.parent_id ?? '') ?? d).author?.name ?? d.author?.name ?? null,
        createdAt: kstDateFromISO(d.created_at),
        status: documentStatusLabel(d.status),
        sourceCount: d.source_file_ids?.length ?? 0,
        sourceFileIds: d.source_file_ids ?? [],
        // 문서함 편집 화면은 '입력값 주석 + 본문'으로 다룬다 — 칸 값을 주석으로 합쳐 내려준다(저장 시 PATCH 가 다시 나눔)
        content: composeInputsContent(d.content, d.input_values),
        versionNumber: d.version_number ?? 1,
        // 저장 충돌 확인 기준(082) — 화면이 저장할 때 그대로 돌려보낸다
        editVersion: editVersionOf(d),
        parentId: d.parent_id ?? null,
        originDocumentId: d.origin_document_id ?? null,
        originContext: d.origin_context ?? null,
        outputFormat: d.output_format ?? null,
        // 다운로드 포맷 선택지용 — 저장 경로 자체는 내려주지 않는다. 다운로드 서버와 같은 경로 검사(위조 경로는 없음)
        // 스냅숏 라벨 문서는 다운로드 서버처럼 부모 저장 파일 기준(usesParentStoragePath 공용 판정)
        storageExt: safeStorageExt(usesParentStoragePath(d) ? rowsById.get(d.parent_id ?? '')?.storage_path : d.storage_path),
      };
    }).sort((a, b) => `${b.createdAt}`.localeCompare(`${a.createdAt}`));

    return NextResponse.json({ documents: docs }, {
      headers: { 'Cache-Control': 'private, max-age=30, stale-while-revalidate=120' },
    });
  } catch {
    return NextResponse.json({ documents: [], error: '문서 목록 조회 중 오류가 발생했습니다.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const mutation = await withMutation(request);
  if (mutation.error) return mutation.error;
  return runAiBudget({ admin: mutation.admin, actorId: mutation.userId, bucket: 'ai:generate', internal: false }, async () => {
  try {
    const body = await request.json();
    const { templateId, sourceFileIds, instructions, content: providedContent, parentId, originDocumentId: rawOriginDocumentId, originContext: rawOriginContext, documentInputs } = body;

    if (sourceFileIds !== undefined && (!Array.isArray(sourceFileIds) || sourceFileIds.some((id: unknown) => typeof id !== 'string' || !uuid(id))))
      throw new ApiError('참조 파일 ID는 UUID 배열이어야 합니다.', 400);

    if (!templateId) {
      return NextResponse.json({ error: '템플릿을 선택해주세요.' }, { status: 400 });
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
    const { data: authorInfo } = await supabase.from('users').select('name').eq('id', authUserId).single();

    const admin = mutation.admin;
    // 새 버전의 부모·후속 문서의 원본은 볼 수 있는 문서만(남의 문서 묶음 끼어들기·삭제 불가 만들기 차단) — AI 생성 전에 거부
    const links = await resolveDocumentLinks(admin, { parentId, originDocumentId: rawOriginDocumentId, originContext: rawOriginContext }, {
      canEdit: (docId) => canEditDocument(authUserId, roleInfo.role, roleInfo.department_id, docId),
      canAccess: (docId) => canAccessDocument(supabase, authUserId, roleInfo.role, roleInfo.department_id, docId),
    });
    if (!links.ok) return NextResponse.json({ error: links.error }, { status: links.status });
    const { originDocumentId, originContext } = links;

    // 템플릿 조회 (양식 파일 포함)
    const builtinTemplate = resolveBuiltinTemplate(templateId);
    const { data: tmpl } = builtinTemplate ? {data:builtinTemplate} : await supabase
      .from('templates')
      .select('name, content, placeholders, template_file_id')
      .eq('id', templateId)
      .single();
    const templateRow = tmpl as DbTemplate | null;
    const templateBundle = templateRow ? parseTemplateBundle(templateRow.content, {
      name: templateRow.name,
      placeholders: templateRow.placeholders,
    }) : null;

    const templateName = templateRow?.name ?? '문서';
    const leaveOverrides = await serverLeaveInputs(authUserId,templateName,documentInputs);
    const leaveInputs = { ...(documentInputs ?? {}), ...leaveOverrides };
    const dateStr = kstDateStr();
    const preferredTitle = typeof documentInputs?.report_title === 'string' && documentInputs.report_title.trim()
      ? documentInputs.report_title.trim()
      : templateName;
    const title = `${preferredTitle} (${dateStr} 생성)`;

    let docContent: string;

    if (providedContent) {
      docContent = providedContent;
    } else {
      // source_file_ids는 가능하면 기존 file_chunks를 재사용하고, 없는 경우만 원본 파싱으로 폴백
      const { sourceChunks } = await loadSourceChunksFromFiles(supabase, sourceFileIds);

      // 템플릿 양식 파일에서 직접 텍스트 추출
      let templateFileText: string | null = null;
      if (templateRow?.template_file_id) {
        const { data: tplFile } = await supabase
          .from('files')
          .select('name, type, storage_path')
          .eq('id', templateRow.template_file_id)
          .single();
        const templateFileRow = tplFile as DbFileRecord | null;
        if (checkRowStoragePath(templateFileRow?.storage_path, 'file', 'documents/POST', templateRow.template_file_id)) {
          try {
            const { data: blob } = await filesBucket().download(templateFileRow.storage_path);
            if (blob) {
              const buf = await blob.arrayBuffer();
              templateFileText = await extractText(buf, templateFileRow.type ?? '', templateFileRow.name);
            }
          } catch (e) {
            assertAiBudgetAvailable(e);
            console.error(`[documents/POST] extract template:`, e);
          }
        }
      }

      // AI 문서 생성
      try {
        const resolvedDocumentInputs = {
          ...(typeof documentInputs === 'object' && documentInputs ? documentInputs : {}),
          ...leaveOverrides,
          author: (authorInfo as DbUser | null)?.name ?? '',
          report_date: dateStr,
        };
        docContent = await generateDocumentContent({
          templateName,
          templateContent: templateBundle?.outline ?? null,
          templateBundle,
          templateFileText,
          sourceChunks,
          instructions: instructions ?? undefined,
          documentInputs: resolvedDocumentInputs,
        });
      } catch (err) {
        assertAiBudgetAvailable(err);
        console.error('[documents/POST] AI generation failed:', err);
          return NextResponse.json({ error: '문서 생성에 실패했습니다. 다시 시도해 주세요.', aiError: true }, { status: 500 });
      }
    }

    if (isLeaveApplicationTemplateName(templateName)) docContent = embedLeaveInputs(docContent,leaveInputs);

    const payload = buildDocumentInsertPayload({
      title,
      content: docContent,
      templateId,
      sourceFileIds,
      instructions,
      status: 'draft',
      createdBy: authUserId,
      versionFields: links.versionFields,
      originDocumentId,
      originContext,
      // 사용자 세션 INSERT — 본문 주석의 양식명은 클라이언트 값이라 서버가 덮는다(빌트인만 정식 이름, DB 템플릿은 삭제)
      serverTemplateName: builtinTemplate ? builtinTemplate.name : null,
    });
    const { data: newDoc, error } = await supabase.from('documents').insert(payload).select().single();

    if (error) {
      console.error('[documents/POST]', error.message);
      return NextResponse.json({ error: '문서 생성에 실패했습니다.' }, { status: 500 });
    }

    try { await linkGeneratedLeave(authUserId,newDoc.id,templateName,leaveInputs); }
    catch(error) { assertAiBudgetAvailable(error); return NextResponse.json(leaveLinkFailure(error,newDoc.id),{status:409}); }

    // audit_logs
    await supabase.from('audit_logs').insert({
      user_id: authUserId,
      action: 'document.create',
      target_type: 'document',
      target_id: newDoc.id,
      details: { title },
    }).then(() => {}, () => {});

    // 검색 벡터 — 응답 후 생성(저장 성공 뒤에만)
    scheduleDocumentEmbedding(newDoc.id, authUserId);

    return NextResponse.json({
      document: {
        id: newDoc.id,
        title: newDoc.title,
        template: templateName,
        createdAt: dateStr,
        status: '초안',
        sourceCount: (sourceFileIds ?? []).length,
        content: composeInputsContent(newDoc.content, newDoc.input_values),
      },
    }, { status: 201 });
  } catch (error) {
    assertAiBudgetAvailable(error);
    if(error instanceof ApiError) return errorResponse(error);
    return NextResponse.json({ error: '문서 생성 중 오류가 발생했습니다.' }, { status: 500 });
  }
  });
}

export async function DELETE(request: NextRequest) {
  const mutation = await withMutation(request);
  if (mutation.error) return mutation.error;
  try {
    const id = new URL(request.url).searchParams.get('id');
    if (!id || !uuid(id)) throw new ApiError('입력값을 확인해 주세요.', 400, { code: 'invalid_argument' });
    // 역할 조회 실패(일시 오류)와 사용자 없음(403)을 구분한다 — 최종 소유자·관리자 판정은 delete_document_chain 이 DB 역할로 다시 한다
    const { data: actor, error: actorError } = await mutation.supabase.from('users').select('role').eq('id', mutation.userId).maybeSingle();
    if (actorError) throw new ApiError('일시적인 오류입니다. 잠시 후 다시 시도해 주세요.', 503, { code: 'unavailable' });
    if (!actor) throw new ApiError('활성 사용자만 요청할 수 있습니다.', 403, { code: 'actor_inactive' });
    const { data: target, error } = await mutation.admin.from('documents').select('id, parent_id').eq('id', id).maybeSingle();
    if (error) throw new ApiError('일시적인 오류입니다. 잠시 후 다시 시도해 주세요.', 503, { code: 'unavailable' });
    if (!target) throw new ApiError('문서를 찾을 수 없습니다.', 404, { code: 'document_not_found' });
    const result = await deleteDocumentChain(mutation.admin, target.parent_id ?? target.id, mutation.userId, actor.role === 'admin');
    try { await removeUnreferencedBlobs(result.storagePaths, 'document'); }
    catch (error) { console.error('[documents/DELETE storage]', error); }
    try {
      const { error } = await mutation.admin.from('audit_logs').insert({ user_id: mutation.userId, action: 'document.delete', target_type: 'document', target_id: result.rootId, details: { deleted_ids: result.deletedIds, deleted_count: result.deletedIds.length } });
      if (error) console.error('[documents/DELETE audit]', error.code);
    } catch (error) {
      console.error('[documents/DELETE audit]', error); }
    return NextResponse.json({ success: true, deletedIds: result.deletedIds, rootId: result.rootId });
  } catch (error) { return errorResponse(error); }
}
