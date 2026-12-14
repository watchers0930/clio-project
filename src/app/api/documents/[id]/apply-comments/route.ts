import { assertAiBudgetAvailable, budgetedFetch, runAiBudget } from '@/lib/http/ai-budget-context';
import { EDIT_CONFLICT_CODE, editVersionOf } from '@/lib/documents/edit-version';
import { withMutation } from '@/lib/http/mutation-guard';
import { loadSelectedComments, parseSelectedCommentIds } from '@/lib/documents/selected-comments';
import { isWorkflowLockedStatus } from '@/lib/documents/document-status';
import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { getAuthUserId } from '@/lib/auth-helper';
import { extractSectionContent, replaceSectionContent } from '@/lib/utils/parse-sections';
import OpenAI from 'openai';
import { recordAuditEvent } from '@/lib/audit';
import { canManageDocument, getUserRoleInfo } from '@/lib/permissions';
import { createNotifications } from '@/lib/notifications/create-notification';
import { getEmbeddedInputsPrefix, preserveServerOwnedInputs, readDocumentInputs, splitInputsContent } from '@/lib/documents/embedded-inputs';
import { scheduleDocumentEmbedding } from '@/lib/ai/embed-document';
import {
  buildCurrentDocumentUpdate,
  buildSnapshotInsertPayload,
  type VersionedDocumentRow,
} from '@/lib/documents/versioning';
import { chatParams } from '@/lib/ai/models';

export const maxDuration = 300; // 추론 모델 호출(src/lib/ai/models.ts) — 12-14 모델 교체

function getOpenAI() {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY가 설정되지 않았습니다.');
  }
  return new OpenAI({ maxRetries: 0, fetch: budgetedFetch, apiKey });
}

async function loadCommentUserNames(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  comments: Array<{ user_id: string | null }>,
) {
  const userIds = [...new Set(comments.map((comment) => comment.user_id).filter(Boolean))] as string[];
  if (userIds.length === 0) return new Map<string, string>();

  const { data: users, error } = await admin.from('users').select('id, name').in('id', userIds);
  if (error) throw error;
  return new Map((users ?? []).map((user) => [user.id, user.name]));
}

/**
 * POST /api/documents/[id]/apply-comments
 * 선택된 댓글을 원문에 합치기
 *
 * body (모드 1 - 기존 섹션에 삽입):
 *   { mode: 'insert', selectedCommentIds: string[], targetSection: string }
 *
 * body (모드 2 - 새 단락 생성):
 *   { mode: 'append', selectedCommentIds: string[], newSectionTitle: string }
 *
 * body (모드 3 - 단어/문장 수정):
 *   { mode: 'replace', selectedCommentIds: string[], findText: string, replaceText: string }
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // 변이 요청: 출처 + CSRF 토큰 + 활성 사용자 확인 (기존 권한 확인은 아래 그대로)
  const mutation = await withMutation(req);
  if (mutation.error) return mutation.error;
  return runAiBudget({ admin: mutation.admin, actorId: mutation.userId, bucket: 'ai:revision', internal: false }, async () => {
  try {
    const { id: documentId } = await params;

    const supabase = await createServerSupabaseClient();
    if (!supabase) return NextResponse.json({ success: false, error: '서버 오류' }, { status: 503 });

    const authUserId = await getAuthUserId(supabase);
    if (!authUserId) return NextResponse.json({ success: false, error: '인증 필요' }, { status: 401 });

    const roleInfo = await getUserRoleInfo(supabase, authUserId);
    if (!roleInfo) return NextResponse.json({ success: false, error: '사용자 정보 없음' }, { status: 403 });

    const canManage = await canManageDocument(supabase, authUserId, roleInfo.role, documentId);
    if (!canManage) return NextResponse.json({ success: false, error: '문서 수정 권한이 없습니다.' }, { status: 403 });

    const body = await req.json();
    const { mode, selectedCommentIds: selectedCommentIdsInput } = body as {
      mode: 'insert' | 'append' | 'replace';
      selectedCommentIds: unknown;
      targetSection?: string;
      newSectionTitle?: string;
      findText?: string;
      replaceText?: string;
      replaceScope?: string;
    };

    const selection = parseSelectedCommentIds(selectedCommentIdsInput);
    if (!selection.ok) return NextResponse.json({ success: false, error: selection.error }, { status: 400 });
    const selectedCommentIds = selection.ids;

    const admin = createAdminSupabaseClient();

    // 문서 조회
    const { data: doc } = await admin
      .from('documents')
      .select('id, title, content, input_values, status, parent_id, version_number, created_by, storage_path, template_id, source_file_ids, instructions, output_format, edit_version')
      .eq('id', documentId)
      .single();

    if (!doc) return NextResponse.json({ success: false, error: '문서를 찾을 수 없습니다.' }, { status: 404 });
    if (isWorkflowLockedStatus(doc.status)) {
      return NextResponse.json({ success: false, error: '결재 중이거나 승인된 문서에는 댓글을 반영할 수 없습니다.' }, { status: 409 });
    }
    if (!doc.content) return NextResponse.json({ success: false, error: '문서 내용이 없습니다.' }, { status: 400 });
    const versionedDoc = doc as VersionedDocumentRow;

    // 선택된 댓글 조회 — 전부 이 문서의 댓글이어야 한다(스냅샷 저장 전에 거부해 고아 스냅샷을 남기지 않는다)
    const comments = await loadSelectedComments(admin, documentId, selectedCommentIds);
    if (!comments) {
      return NextResponse.json({ success: false, error: '선택된 댓글을 찾을 수 없습니다.' }, { status: 404 });
    }

    // 적용 전 현재 버전 스냅샷 저장
    const snapshotPayload = buildSnapshotInsertPayload(versionedDoc);
    const { data: snapshot, error: snapshotError } = await admin.from('documents').insert(snapshotPayload).select('id').single();
    if (snapshotError) throw snapshotError;
    const userNameMap = await loadCommentUserNames(admin, comments);

    const feedbackList = comments
      .map((c, i) => `${i + 1}. ${userNameMap.get(c.user_id ?? '') ?? '익명'}: ${c.content}`)
      .join('\n');

    let updatedContent: string;

    // ── 모드 1: 기존 섹션에 삽입 ──
    if (mode === 'insert' || mode === 'append') {
      if (!process.env.OPENAI_API_KEY) {
        return NextResponse.json({ success: false, error: 'AI 서비스가 설정되지 않았습니다.' }, { status: 503 });
      }
    }

    if (mode === 'insert') {
      const targetSection = body.targetSection as string;
      if (!targetSection) {
        return NextResponse.json({ success: false, error: '대상 섹션을 선택해주세요.' }, { status: 400 });
      }

      const currentSectionContent = extractSectionContent(doc.content, targetSection);

      const prompt = currentSectionContent
        ? `현재 섹션 내용:
---
${currentSectionContent}
---

아래 의견/댓글을 위 섹션에 자연스럽게 통합해주세요.
기존 내용의 구조와 문체를 유지하면서 내용만 추가/보완하세요.

의견:
${feedbackList}

작성 규칙:
- '첫째', '둘째', '셋째', '넷째', '다섯째', '마지막으로' 등 순서 표현은 반드시 새 줄에서 시작하세요.
- 항목이 여럿일 경우 각 항목 사이에 빈 줄 없이 줄바꿈(\n)으로 구분하세요.

수정된 섹션 내용만 출력하세요. 섹션 헤더(## 등)는 포함하지 마세요.`
        : `아래 의견/댓글을 바탕으로 '${targetSection}' 섹션 내용을 작성해주세요.
핵심 내용을 구조적으로 정리하고, 실무 문서 형식으로 작성하세요.

의견:
${feedbackList}

작성 규칙:
- '첫째', '둘째', '셋째', '넷째', '다섯째', '마지막으로' 등 순서 표현은 반드시 새 줄에서 시작하세요.
- 항목이 여럿일 경우 각 항목 사이에 빈 줄 없이 줄바꿈(\n)으로 구분하세요.

섹션 내용만 출력하세요. 헤더(## 등)는 포함하지 마세요.`;

      const completion = await getOpenAI().chat.completions.create({
        ...chatParams('analysis', { maxOutput: 4000, temperature: 0.3 }),
        messages: [{ role: 'user', content: prompt }],
      });

      // 출력 상한에 걸려 잘린 섹션을 새 버전으로 저장하지 않는다(추론 토큰도 상한을 쓴다)
      if (completion.choices[0]?.finish_reason === 'length') throw new Error('ai_output_truncated');
      const newSectionContent = completion.choices[0]?.message?.content?.trim() ?? '';
      if (!newSectionContent) return NextResponse.json({ success: false, error: 'AI 생성 실패' }, { status: 500 });

      // 섹션이 없는 경우(HWPX 등) 새 섹션으로 추가
      if (!currentSectionContent) {
        updatedContent = `${doc.content}\n\n## ${targetSection}\n\n${newSectionContent}`;
      } else {
        updatedContent = replaceSectionContent(doc.content, targetSection, newSectionContent);
      }
    }
    // ── 모드 2: 새 단락 생성 ──
    else if (mode === 'append') {
      const newSectionTitle = body.newSectionTitle as string;
      if (!newSectionTitle?.trim()) {
        return NextResponse.json({ success: false, error: '새 단락 이름을 입력해주세요.' }, { status: 400 });
      }

      const prompt = `아래 의견/댓글들을 바탕으로 '${newSectionTitle}' 단락을 작성해주세요.
핵심 내용을 구조적으로 정리하고, 실무 문서 형식으로 작성하세요.

의견:
${feedbackList}

작성 규칙:
- '첫째', '둘째', '셋째', '넷째', '다섯째', '마지막으로' 등 순서 표현은 반드시 새 줄에서 시작하세요.
- 항목이 여럿일 경우 각 항목 사이에 빈 줄 없이 줄바꿈(\n)으로 구분하세요.

단락 내용만 출력하세요. 헤더(## 등)는 포함하지 마세요.`;

      const completion = await getOpenAI().chat.completions.create({
        ...chatParams('analysis', { maxOutput: 4000, temperature: 0.3 }),
        messages: [{ role: 'user', content: prompt }],
      });

      // 출력 상한에 걸려 잘린 섹션을 새 버전으로 저장하지 않는다(추론 토큰도 상한을 쓴다)
      if (completion.choices[0]?.finish_reason === 'length') throw new Error('ai_output_truncated');
      const newSectionContent = completion.choices[0]?.message?.content?.trim() ?? '';
      if (!newSectionContent) return NextResponse.json({ success: false, error: 'AI 생성 실패' }, { status: 500 });

      updatedContent = `${doc.content}\n\n## ${newSectionTitle}\n\n${newSectionContent}`;
    }
    // ── 모드 3: 단어/문장 수정 (AI 미사용) ──
    else if (mode === 'replace') {
      const findText = body.findText as string;
      const replaceText = (body.replaceText as string) ?? '';
      const replaceScope = body.replaceScope as string | undefined;
      if (!findText) {
        return NextResponse.json({ success: false, error: '찾을 텍스트를 입력해주세요.' }, { status: 400 });
      }

      if (replaceScope) {
        // 특정 섹션 범위 내에서만 치환
        const sectionContent = extractSectionContent(doc.content, replaceScope);
        if (!sectionContent || !sectionContent.includes(findText)) {
          return NextResponse.json({ success: false, error: '해당 섹션에 일치하는 텍스트가 없습니다.' }, { status: 400 });
        }
        const replacedSection = sectionContent.replaceAll(findText, replaceText);
        updatedContent = replaceSectionContent(doc.content, replaceScope, replacedSection);
      } else {
        // 전체 문서 치환
        // 찾아 바꾸기는 본문에만 — 앞의 입력값 주석(JSON)은 건드리지 않는다
        const inputsPrefix = getEmbeddedInputsPrefix(doc.content);
        const docBody = doc.content.slice(inputsPrefix.length);
        if (!docBody.includes(findText)) {
          return NextResponse.json({ success: false, error: '일치하는 텍스트가 없습니다.' }, { status: 400 });
        }
        updatedContent = inputsPrefix + docBody.replaceAll(findText, replaceText);
      }
    } else {
      return NextResponse.json({ success: false, error: '유효하지 않은 모드입니다.' }, { status: 400 });
    }

    // 문서 content + version_number 업데이트
    const { updatePayload, nextVersionNumber } = buildCurrentDocumentUpdate(versionedDoc, updatedContent);
    // 첫 줄이 입력값 주석이면(찾아 바꾸기로 만든 것 포함) 칸으로 나누고 양식명은 현재 값으로 — service role 저장은
    // DB 이름 보호 트리거(076)를 거치지 않으므로 PATCH 와 같은 규칙을 여기서 적용한다
    const split = splitInputsContent(updatedContent);
    const current = readDocumentInputs(doc);
    const savePayload = split.inputValues
      ? { ...updatePayload, content: split.content, input_values: preserveServerOwnedInputs(current.hasInputs ? current.inputs : null, split.inputValues) }
      : updatePayload;
    // 저장 충돌 확인(082) — AI 반영을 기다리는 사이 다른 곳에서 저장했으면 덮어쓰지 않고, 방금 만든 스냅샷은 지운다(고아 방지)
    const editBase = editVersionOf(doc);
    const { data: savedRows, error: updateError } = await admin.from('documents')
      .update({ ...savePayload, edit_version: editBase + 1 }).eq('id', documentId).eq('edit_version', editBase).select('id');

    if (updateError) throw updateError;
    if (!savedRows?.length) {
      const { error: cleanupError } = await admin.from('documents').delete().eq('id', snapshot.id);
      if (cleanupError) console.error('[apply-comments] snapshot cleanup', cleanupError.message);
      return NextResponse.json({ success: false, error: '댓글을 반영하는 사이 다른 곳에서 문서를 저장했습니다. 문서를 다시 열고 반영해 주세요.', code: EDIT_CONFLICT_CODE }, { status: 409 });
    }
    scheduleDocumentEmbedding(documentId, authUserId); // 본문이 바뀌었으니 검색 벡터 재생성 — 응답 후

    const { error: commentUpdateError } = await admin
      .from('document_comments')
      .update({
        status: 'applied',
        applied_at: new Date().toISOString(),
        applied_by: authUserId,
        applied_version_number: nextVersionNumber,
      })
      .eq('document_id', documentId)
      .in('id', selectedCommentIds);

    if (commentUpdateError) throw commentUpdateError;

    await recordAuditEvent(admin, {
      userId: authUserId,
      action: 'document.comment.reflect',
      targetType: 'document',
      targetId: documentId,
      details: {
        mode,
        reflected_comment_count: selectedCommentIds.length,
        next_version_number: nextVersionNumber,
      },
    });

    // 반영된 댓글의 작성자들에게 알림(반영한 본인 제외). best-effort.
    try {
      const recipientIds = comments.map((c) => c.user_id).filter(Boolean) as string[];
      const [{ data: actor }, { data: docRow }] = await Promise.all([
        admin.from('users').select('name').eq('id', authUserId).single(),
        admin.from('documents').select('title').eq('id', documentId).single(),
      ]);
      await createNotifications(admin, {
        recipientIds,
        actorId: authUserId,
        type: 'comment_reflected',
        title: `${actor?.name ?? '누군가'}님이 회원님의 댓글을 문서에 반영했습니다`,
        body: docRow?.title ?? null,
        link: `/documents/${documentId}`,
      });
    } catch (e) {
      assertAiBudgetAvailable(e);
      console.error('[apply-comments] notify', e);
    }

    return NextResponse.json({ success: true, updatedContent });
  } catch (e) {
    assertAiBudgetAvailable(e);
    console.error('[apply-comments]', e);
    return NextResponse.json({ success: false, error: '댓글 반영 중 오류가 발생했습니다.' }, { status: 500 });
  }
  });
}
