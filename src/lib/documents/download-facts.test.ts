import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDownloadFacts, isLabelDocument, pickFormat, resolveDownloadFormats } from './download-facts';
import { resolveDocumentTemplate } from '@/lib/templates/resolve-document-template';
import { composeInputsContent } from '@/lib/documents/embedded-inputs';

const formatsOf = (doc: { title: string; content: string; storageExt?: string | null; templateName?: string | null; outputFormat?: string | null }) => {
  const { facts } = buildDownloadFacts({
    doc: { content: doc.content },
    resolved: resolveDocumentTemplate({ title: doc.title, template_id: null, content: doc.content }),
    templateName: doc.templateName ?? null,
    storageExt: doc.storageExt ?? null,
  });
  return resolveDownloadFormats(facts, doc.outputFormat ?? null, doc.templateName ?? null);
};
// 화면이 받는 본문과 같은 형식(목록 API 가 composeInputsContent 로 입력값 주석을 합침)
const withInputs = (name: string, body: string) => composeInputsContent(body, { __template_name: name });

test('PDF 전용 양식은 허용 포맷이 PDF 하나 — DOCX 요청은 PDF 로 맞춘다', () => {
  const formats = formatsOf({ title: '주식양수도계약서 (2026-11-30 생성)', content: withInputs('주식양수도계약서', '본문'.repeat(40)) });
  assert.deepEqual(formats.allowed, ['pdf']);
  assert.equal(pickFormat(formats, 'docx'), 'pdf');
});

test('입력값 없는 [라벨] 본문 + 저장 DOCX → 원본 DOCX 만(다시 그릴 본문이 없음)', () => {
  assert.equal(isLabelDocument({ content: '[업로드 파일] 계약서.docx' }), true);
  assert.deepEqual(formatsOf({ title: '계약서', content: '[업로드 파일] 계약서.docx', storageExt: 'docx' }).allowed, ['docx']);
});

test('output_format 이 비어 있는 옛 MOU 문서는 기본 PDF', () => {
  const formats = formatsOf({ title: '업무협약서', content: '# 업무협약서\n' + '내용 '.repeat(30), templateName: '업무협약서(MOU)' });
  assert.equal(formats.fallback, 'pdf');
});

test('스냅숏 라벨 문서는 부모 저장 파일, 입력값 있는 양식 문서는 아님 — 목록 API·다운로드 서버 공용 판정', async () => {
  const { usesParentStoragePath, effectiveOutputFormat } = await import('./download-facts');
  assert.equal(usesParentStoragePath({ content: '[업로드 파일] a.docx', storage_path: null, parent_id: 'p' }), true);
  assert.equal(usesParentStoragePath({ content: '[업로드 파일] a.docx', storage_path: 'generated/x.docx', parent_id: 'p' }), false);
  assert.equal(usesParentStoragePath({ content: withInputs('휴가원', '[휴가]'), storage_path: null, parent_id: 'p' }), false);
  assert.equal(effectiveOutputFormat(null, '업무협약서(MOU)'), 'pdf', '서버 형식 미지정 기본값도 옛 MOU 는 PDF');
  assert.equal(effectiveOutputFormat('docx', '업무협약서(MOU)'), 'docx');
});
