import { validateDocumentUpdate } from '@/schemas/document-update';
import { EDIT_CONFLICT_CODE, EDIT_CONFLICT_MESSAGE, editVersionOf, isContentEdit, resolveEditBase } from '@/lib/documents/edit-version';
import { userDocumentUpdateViolation } from '@/lib/documents/document-status';
import { isLockedDocumentError } from '@/lib/documents/locked-references';
import { withMutation } from '@/lib/http/mutation-guard';
import { NextRequest, NextResponse } from 'next/server';
import type { ApiResponse } from '@/lib/supabase/types';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getAuthUserId } from '@/lib/auth-helper';
import { scheduleDocumentEmbedding } from '@/lib/ai/embed-document';
import { canAccessDocument, canManageDocument, getUserRoleInfo } from '@/lib/permissions';
import { loadDocumentDetail } from '@/lib/documents/document-detail-ops';
import { composeInputsContent, inputValuesRecord, preserveServerOwnedInputs, readDocumentInputs, sameInputs, splitInputsContent } from '@/lib/documents/embedded-inputs';
import { resolveDocumentInputForm } from '@/lib/documents/resolve-input-form';
import { validateDocumentInputs } from '@/lib/documents/input-validation';
import { keepUnchangedWeekFields, parseWorkRows } from '@/lib/documents/weekly-work-rows';
import { reconcileSavedRows } from '@/lib/autolog/rows';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;

    const supabase = await createServerSupabaseClient();
    if (!supabase) {
      return NextResponse.json<ApiResponse>({ success: false, error: '데이터베이스가 설정되지 않았습니다.' }, { status: 503 });
    }

    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) {
      return NextResponse.json<ApiResponse>({ success: false, error: '인증이 필요합니다.' }, { status: 401 });
    }

    const roleInfo = await getUserRoleInfo(supabase, authUserId);
    if (!roleInfo) {
      return NextResponse.json<ApiResponse>({ success: false, error: '사용자 정보가 없습니다.' }, { status: 403 });
    }

    const canAccess = await canAccessDocument(supabase, authUserId, roleInfo.role, roleInfo.department_id, id);
    if (!canAccess) {
      return NextResponse.json<ApiResponse>({ success: false, error: '문서 접근 권한이 없습니다.' }, { status: 403 });
    }

    const admin = createAdminSupabaseClient();

    const detail = await loadDocumentDetail(admin, supabase, authUserId, roleInfo, id);
    if (!detail) {
      return NextResponse.json<ApiResponse>(
        { success: false, error: '문서를 찾을 수 없습니다.' },
        { status: 404 },
      );
    }

    return NextResponse.json<ApiResponse>({
      success: true,
      data: detail,
    });
  } catch {
    return NextResponse.json<ApiResponse>(
      { success: false, error: '문서 상세 조회 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const mutation = await withMutation(request);
  if (mutation.error) return mutation.error;
  try {
    const { id } = await params;
    let body: unknown;
    try { body = await request.json(); }
    catch { return NextResponse.json<ApiResponse>({ success: false, error: '유효한 JSON 요청이 필요합니다.' }, { status: 400 }); }
    const validated = validateDocumentUpdate(body);
    if (!validated.ok) return NextResponse.json<ApiResponse>({ success: false, error: validated.error }, { status: 400 });
    const { updates } = validated;
    const { content, status } = updates;

    const supabase = mutation.supabase;
    if (!supabase) {
      return NextResponse.json<ApiResponse>({ success: false, error: 'DB 미설정' }, { status: 503 });
    }

    const authUserId = mutation.userId;
    if (!authUserId) {
      return NextResponse.json<ApiResponse>({ success: false, error: '인증이 필요합니다.' }, { status: 401 });
    }

    const roleInfo = await getUserRoleInfo(supabase, authUserId);
    if (!roleInfo) {
      return NextResponse.json<ApiResponse>({ success: false, error: '사용자 정보가 없습니다.' }, { status: 403 });
    }

    const canManage = await canManageDocument(supabase, authUserId, roleInfo.role, id);
    if (!canManage) {
      return NextResponse.json<ApiResponse>({ success: false, error: '문서 수정 권한이 없습니다.' }, { status: 403 });
    }

    // 현재 상태 기준 전환 규칙(DB 트리거 052와 동일) — 결재 상태 위조·결재 중 문서 수정 차단
    const { data: current } = await supabase.from('documents').select('status, title, template_id, content, input_values, edit_version').eq('id', id).maybeSingle();
    if (!current) {
      return NextResponse.json<ApiResponse>({ success: false, error: '문서를 찾을 수 없습니다.' }, { status: 404 });
    }
    const violation = userDocumentUpdateViolation(current.status as string, updates);
    if (violation) {
      return NextResponse.json<ApiResponse>({ success: false, error: violation }, { status: 409 });
    }

    // 편집 화면은 '입력값 주석 + 본문'으로 보낸다 → 저장 직전에 본문과 입력값 칸으로 나눈다(본문에는 주석을 남기지 않음)
    const dbUpdates: Record<string, unknown> = { ...updates };
    if (updates.content !== undefined) {
      const split = splitInputsContent(updates.content);
      dbUpdates.content = split.content;
      if (split.inputValues) {
        const prev = readDocumentInputs(current);
        // 양식명은 서버 소유 — 주석으로 바꾸거나 지우거나 새로 넣어도 현재 값으로 되돌린다(DB 076 트리거와 같은 규칙)
        let nextInputs = preserveServerOwnedInputs(prev.hasInputs ? prev.inputs : null, split.inputValues);
        const invalid = inputsViolation(current, prev.hasInputs ? prev.inputs : null, nextInputs);
        if (invalid) return NextResponse.json(invalid, { status: 400 });
        // 편집창을 열어 둔 사이 AI 연결이 넣거나 지우거나 고친 자동 행을 이 저장이 되돌리지 않는다(사람이 고친 행은 화면 값 그대로)
        if (validated.baseAutoMarks && typeof nextInputs.work_rows === 'string' && prev.hasInputs) {
          const now = parseWorkRows(prev.inputs.work_rows ?? '');
          const sent = parseWorkRows(nextInputs.work_rows);
          if (now.ok && sent.ok) nextInputs.work_rows = JSON.stringify(reconcileSavedRows(now.rows, sent.rows, validated.baseAutoMarks));
        }
        // 주간업무: 화면이 바꾸지 않은 보고기간·작성일은 DB 값 유지(옛 화면 값이 자동기록의 자동 갱신을 멈추지 않게)
        if (validated.baseWeekFields && typeof nextInputs.work_rows === 'string' && prev.hasInputs) {
          nextInputs = keepUnchangedWeekFields(prev.inputs, nextInputs, validated.baseWeekFields);
        }
        dbUpdates.input_values = nextInputs;
      }
    }

    // 저장 충돌 확인(082) — 내용 저장은 화면이 본 수정 번호일 때만, 같은 문장 안에서 번호를 올린다(조회~저장 사이 경합도 막힘)
    let editBase: number | null = null;
    if (isContentEdit(updates)) {
      const resolved = resolveEditBase(editVersionOf(current), validated.baseEditVersion);
      if (!resolved.ok) return editConflict();
      editBase = resolved.base;
      dbUpdates.edit_version = editBase + 1;
    }
    let updateQuery = supabase.from('documents').update(dbUpdates).eq('id', id);
    if (editBase !== null) updateQuery = updateQuery.eq('edit_version', editBase);
    const { data, error } = await updateQuery.select().maybeSingle();
    if (!error && !data) {
      if (editBase !== null) return editConflict();
      console.error('[documents/[id]/PATCH] no row updated');
      return NextResponse.json<ApiResponse>({ success: false, error: '문서 수정에 실패했습니다.' }, { status: 500 });
    }

    if (error) {
      // 조회~수정 사이 결재 상신 등 경합 시 DB 트리거(052)가 거부 → 409로 사유 전달
      if (isLockedDocumentError(error)) {
        return NextResponse.json<ApiResponse>({ success: false, error: error.message }, { status: 409 });
      }
      console.error('[documents/[id]/PATCH]', error.message);
      return NextResponse.json<ApiResponse>({ success: false, error: '문서 수정에 실패했습니다.' }, { status: 500 });
    }

    await supabase.from('audit_logs').insert({
      user_id: authUserId,
      action: status ? 'document.status_change' : 'document.edit',
      target_type: 'document',
      target_id: id,
      details: { ...updates },
    }).then(() => {}, () => {});

    // 본문이 바뀌면 검색 벡터 재생성 — 응답 후(저장 성공 뒤에만)
    if (content !== undefined) scheduleDocumentEmbedding(id, authUserId);

    // 응답도 편집 화면 형식('입력값 주석 + 본문')으로 — 저장 후 편집기가 같은 값을 기준으로 이어서 편집한다
    return NextResponse.json<ApiResponse>({ success: true, data: data ? { ...data, content: composeInputsContent(data.content, data.input_values) } : data });
  } catch {
    return NextResponse.json<ApiResponse>({ success: false, error: '문서 수정에 실패했습니다.' }, { status: 500 });
  }
}

function editConflict() {
  return NextResponse.json({ success: false, error: EDIT_CONFLICT_MESSAGE, code: EDIT_CONFLICT_CODE }, { status: 409 });
}

type CurrentDocument = { title: string | null; template_id: string | null; content: string | null; input_values: unknown };

/**
 * 입력값 서버 검증(F3-R5) — 입력값이 바뀌었고 문서가 입력값 편집 대상 양식일 때만(입력값을 안 건드린 본문·제목 저장은
 * 검증하지 않는다 — 옛 미완성 문서의 본문 저장이 막히지 않게). 판정·검증은 화면과 같은 lib 함수.
 */
function inputsViolation(current: CurrentDocument, prev: Record<string, string> | null, next: Record<string, string>) {
  if (prev && sameInputs(prev, next)) return null;
  const form = resolveDocumentInputForm({
    title: current.title ?? '',
    templateId: current.template_id,
    content: composeInputsContent(current.content, current.input_values),
    input_values: inputValuesRecord(current.input_values) ?? undefined,
  });
  if (!form.ok) return null;
  // 형식 규칙은 이번에 바뀐 칸만(옛 형식 값이 남은 문서의 다른 칸 수정이 막히지 않게), 필수 누락은 전체
  const result = validateDocumentInputs(form.form, next, prev);
  if (result.valid) return null;
  const error = result.missingLabels.length
    ? `필수 입력값을 완성해야 합니다: ${result.missingLabels.join(', ')}`
    : `입력값 형식을 확인해 주세요: ${result.invalidFields.map((f) => f.label).join(', ')}`;
  return {
    success: false,
    error,
    code: 'invalid_inputs',
    missingLabels: result.missingLabels,
    invalidFields: result.invalidFields,
  };
}


// 문서 삭제는 단건·일괄 모두 /api/documents?id= (documents/route.ts) 한 경로로만 한다 — 같은 규칙의 두 번째 구현이던 DELETE 는 호출처가 없어 제거(11-30)
