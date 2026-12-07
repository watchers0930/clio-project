// 문서 다운로드 라우트 전용 — 저장 파일 서빙·content 기반 렌더(무엇을 할지는 download-plan.ts 가 정한다)
import { renderStoredFilePreview } from '@/lib/documents/inline-render';
import { composeTemplateInputs } from '@/lib/documents/template-render-inputs';
import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { checkRowStoragePath } from '@/lib/storage/files-bucket';
import { applyApprovalSignatures } from '@/lib/approval/apply-signatures';
import { renderDocx } from '@/lib/renderers/docx-renderer';
import { renderHwpx } from '@/lib/renderers/hwpx-renderer';
import { renderPdf } from '@/lib/renderers/pdf-renderer';
import { renderQuoteXlsx } from '@/lib/renderers/quote-xlsx-renderer';
import { isQuoteTemplateName } from '@/lib/templates/quote';
import type { CorporateTheme } from '@/lib/renderers/types';
import { DEFAULT_THEME } from '@/lib/renderers/types';
import { appendSignatureHtml, injectSignatureDocx, injectSignatureHwpx } from '@/lib/utils/inject-signature';
import { signatureBufferToDataUrl } from '@/lib/utils/signature-data-url';
import type { DownloadContext, DownloadDoc } from './download-source';
import { readDocumentInputs } from '@/lib/documents/embedded-inputs';

export type DownloadRenderContext = DownloadContext & {
  doc: DownloadDoc;
  inline: boolean;
  format: string;
  fontParam: string;
  fontFamily: string;
};

// 계획이 'stored'일 때 저장 파일을 서빙한다(다운로드는 저장 확장자 = 요청 포맷이 보장됨). 파일을 못 읽으면 null(라우트가 본문 렌더로).
export async function serveStoredFile(ctx: DownloadRenderContext): Promise<NextResponse | null> {
  const {
    doc, inline, format, fontParam, fontFamily, isProposalDocument, proposalPreviewHtml,
    signerName, signatureBuffer, templateBundle, templateName, isCompanyIssuedDocument,
  } = ctx;
  // storage_path가 있고 inline(미리보기) 요청이면 실제 파일을 PDF로 서빙
  // storage_path가 있고 다운로드 요청이면 실제 파일을 원본 포맷으로 서빙
  // 생성 파일 경로(generated/)만 저장 파일로 서빙 — 위조 경로는 저장 파일 없음으로 보고 content 렌더로 진행
  if (checkRowStoragePath(doc.storage_path, 'document', 'download', doc.id)) {
    if (isProposalDocument && (inline || format === 'pdf')) {
      const proposalBuffer = Buffer.from(proposalPreviewHtml, 'utf-8');
      return new NextResponse(new Uint8Array(proposalBuffer), {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': inline
            ? `inline; filename*=UTF-8''${encodeURIComponent(`${doc.title}.html`)}`
            : `attachment; filename*=UTF-8''${encodeURIComponent(`${doc.title}.html`)}`,
          'Content-Length': String(proposalBuffer.length),
        },
      });
    }

    const adminClient = createAdminSupabaseClient();
    const { data: blob, error: dlErr } = await adminClient.storage.from('files').download(doc.storage_path);
    if (!dlErr && blob) {
      const fileBuffer = Buffer.from(await blob.arrayBuffer());
      const ext = doc.storage_path.split('.').pop()?.toLowerCase() ?? '';
      const mimeMap: Record<string, string> = {
        hwpx: 'application/haansofthwpx',
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        pdf: 'application/pdf',
      };

      if (inline) {
        // 렌더된 HTML 양식(generated/*.html — 휴가원·재직증명서 등 테이블 양식)은
        // 마크다운으로 재렌더하지 않고 저장된 양식 HTML을 그대로 서빙한다.
        if (ext === 'html') {
          let formHtml = fileBuffer.toString('utf-8');
          formHtml = await applyApprovalSignatures(adminClient, doc.id, formHtml);
          const outBuffer = Buffer.from(formHtml, 'utf-8');
          return new NextResponse(new Uint8Array(outBuffer), {
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(`${doc.title}.html`)}`,
              'Content-Length': String(outBuffer.length),
            },
          });
        }
        // 미리보기: 마크다운 content가 있으면 PDF 렌더, 없으면 원본 파일 서빙
        // 입력값(DB 칸 우선, 없으면 본문 주석)과 주석을 걷어낸 본문
        const { inputs: inlineInputs, body: inlineContent } = readDocumentInputs(doc);
        const firstLine = inlineContent.split('\n')[0];
        const isLabel = firstLine.startsWith('[') && firstLine.length < 200;
        // 파일 기반 문서에 추가된 마크다운 섹션 추출
        const appendedLines = inlineContent.split('\n').slice(1);
        let ai = 0;
        while (ai < appendedLines.length && appendedLines[ai].trim() === '') ai++;
        const appendedMarkdown = appendedLines.slice(ai).join('\n').trim();

        if (!isLabel && inlineContent.length > 50) {
          // 마크다운 content → PDF 렌더
          const theme: CorporateTheme = { ...DEFAULT_THEME, fontFamily: fontParam, fontFamilyEn: fontFamily };
          const templateDocumentInputs = renderInputsOf(ctx, inlineInputs);
          let rendered = await renderPdf(inlineContent, doc.title, theme, {
            templateBundle,
            documentInputs: templateDocumentInputs,
            templateName,
          });
          // 결재란(품의서·휴가원 등) 서명 주입 — 재렌더 경로에도 적용(결재란 없는 문서는 무변경)
          rendered = { ...rendered, buffer: Buffer.from(await applyApprovalSignatures(adminClient, doc.id, rendered.buffer.toString('utf-8')), 'utf-8') };
          // 작성자 서명은 결재란 주입 '뒤' 최종 HTML 기준으로 — 결재란에 이미 있으면 붙이지 않고, 결재 기록에 서명이 없어 칸이 비면 붙인다
          if (signatureBuffer && !isCompanyIssuedDocument) {
            rendered = { ...rendered, buffer: Buffer.from(appendSignatureHtml(rendered.buffer.toString('utf-8'), signatureBuffer), 'utf-8') };
          }
          const fileName = encodeURIComponent(rendered.fileName);
          return new NextResponse(new Uint8Array(rendered.buffer), {
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Content-Disposition': `inline; filename*=UTF-8''${fileName}`,
              'Content-Length': String(rendered.buffer.length),
            },
          });
        }
        const fileHtml = await renderStoredFilePreview({
          fileBuffer, ext, title: doc.title, signerName, signatureBuffer, appendedMarkdown,
        });
        return new NextResponse(new Uint8Array(fileHtml), {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': String(fileHtml.length),
          },
        });
      }

      // 저장 양식 HTML(비빌트인 PDF 요청 — 계획 P6')은 결재란 서명만 주입해 그대로
      if (format === 'pdf' && ext === 'html') {
        const formHtml = Buffer.from(await applyApprovalSignatures(adminClient, doc.id, fileBuffer.toString('utf-8')), 'utf-8');
        return new NextResponse(new Uint8Array(formHtml), { headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(`${doc.title}.html`)}`,
          'Content-Length': String(formHtml.length),
        } });
      }
      // 다운로드: 서명 주입 후 파일 서빙
      let finalBuffer: Buffer = Buffer.from(fileBuffer);
      if (signatureBuffer) {
        if (ext === 'docx') finalBuffer = Buffer.from(injectSignatureDocx(fileBuffer as unknown as Buffer, signatureBuffer as unknown as Buffer));
        else if (ext === 'hwpx') finalBuffer = Buffer.from(injectSignatureHwpx(fileBuffer as unknown as Buffer, signatureBuffer as unknown as Buffer, signerName));
      }
      const fileName = encodeURIComponent(`${doc.title}.${ext}`);
      return new NextResponse(new Uint8Array(finalBuffer), {
        headers: {
          'Content-Type': mimeMap[ext] ?? 'application/octet-stream',
          'Content-Disposition': `attachment; filename*=UTF-8''${fileName}`,
          'Content-Length': String(finalBuffer.length),
        },
      });
    }
  }
  return null;
}

// 계획이 'render'일 때(또는 저장 파일을 못 읽었을 때) 본문·입력값으로 렌더한다.
export async function renderFromContent(ctx: DownloadRenderContext): Promise<NextResponse> {
  const {
    doc, inline, format, fontParam, fontFamily, isProposalDocument, proposalPreviewHtml,
    signerName, signatureBuffer, templateBundle, templateName, isCompanyIssuedDocument, resolved,
  } = ctx;
  // 입력값(DB 칸 우선, 없으면 본문 주석)과 주석을 걷어낸 본문
  const { inputs: embeddedInputs, body: content } = readDocumentInputs(doc);
  const mergedDocumentInputs = renderInputsOf(ctx, embeddedInputs);
  const theme: CorporateTheme = {
    ...DEFAULT_THEME,
    fontFamily: fontParam,
    fontFamilyEn: fontFamily,
  };

  // inline 요청: content가 라벨이면 오류 HTML, 아니면 PDF 렌더.
  // 빌트인은 라벨 검사를 건너뛴다 — HWPX로 만든 휴가원처럼 첫 줄이 '[…]'여도 입력값으로 양식을 그린다(번들+입력값)
  if (inline) {
    const isLabel = content.startsWith('[') && content.length < 200;
    if (resolved.kind !== 'builtin' && (isLabel || !content)) {
      const errHtml = Buffer.from(
        `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"></head><body style="font-family:'맑은 고딕',sans-serif;color:#6e6e73;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">파일을 불러올 수 없습니다.</body></html>`,
        'utf-8'
      );
      return new NextResponse(new Uint8Array(errHtml), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    if (isProposalDocument) {
      const proposalBuffer = Buffer.from(proposalPreviewHtml, 'utf-8');
      return new NextResponse(new Uint8Array(proposalBuffer), {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': String(proposalBuffer.length),
        },
      });
    }
    // 실제 content → PDF(HTML) 렌더
    let pdfRendered = await renderPdf(content, doc.title, theme, {
      templateBundle,
      documentInputs: mergedDocumentInputs,
      templateName,
    });
    // 결재란 서명 주입(결재란 없는 문서는 무변경)
    pdfRendered = { ...pdfRendered, buffer: Buffer.from(await applyApprovalSignatures(createAdminSupabaseClient(), doc.id, pdfRendered.buffer.toString('utf-8')), 'utf-8') };
    const pdfFileName = encodeURIComponent(pdfRendered.fileName);
    return new NextResponse(new Uint8Array(pdfRendered.buffer), {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': `inline; filename*=UTF-8''${pdfFileName}`,
        'Content-Length': String(pdfRendered.buffer.length),
      },
    });
  }

  let rendered;

  switch (format) {
    case 'hwpx':
      rendered = await renderHwpx(content, doc.title, theme);
      if (signatureBuffer) rendered = { ...rendered, buffer: injectSignatureHwpx(rendered.buffer, signatureBuffer, signerName) };
      break;
    case 'pdf':
      if (isProposalDocument) {
        const proposalBuffer = Buffer.from(proposalPreviewHtml, 'utf-8');
        return new NextResponse(new Uint8Array(proposalBuffer), {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${doc.title}.html`)}`,
            'Content-Length': String(proposalBuffer.length),
          },
        });
      }
      rendered = await renderPdf(content, doc.title, theme, {
        templateBundle,
        documentInputs: mergedDocumentInputs,
        templateName,
      });
      // 결재란 서명 주입(결재란 없는 문서는 무변경)
      rendered = { ...rendered, buffer: Buffer.from(await applyApprovalSignatures(createAdminSupabaseClient(), doc.id, rendered.buffer.toString('utf-8')), 'utf-8') };
      // 작성자 서명은 결재란 주입 뒤 최종 HTML 기준(위 미리보기 경로와 같은 규칙)
      if (signatureBuffer && !isCompanyIssuedDocument) {
        rendered = { ...rendered, buffer: Buffer.from(appendSignatureHtml(rendered.buffer.toString('utf-8'), signatureBuffer), 'utf-8') };
      }
      // HTML → 서버에서 실제 PDF로 변환
      {
        const { htmlToPdf } = await import('@/lib/renderers/html-to-pdf');
        const pdfBuffer = await htmlToPdf(rendered.buffer.toString('utf-8'));
        rendered = { buffer: pdfBuffer, mimeType: 'application/pdf', extension: 'pdf', fileName: `${doc.title}.pdf` };
      }
      break;
    case 'xlsx':
      // 빌트인 견적서만 입력값으로 엑셀을 그린다(허용 판정은 output-format-rules). 그 밖은 아래 pptx 와 같이 저장 원본 전용
      if (resolved.kind === 'builtin' && isQuoteTemplateName(resolved.name) && templateBundle) {
        rendered = await renderQuoteXlsx({
          content, title: doc.title, templateBundle, documentInputs: mergedDocumentInputs,
          sealBuffer: isCompanyIssuedDocument ? ctx.companySealBuffer : null,
        });
        break;
      }
      return NextResponse.json({ error: '파일 변환 중 오류' }, { status: 500 });
    case 'pptx':
      // 재렌더 불가 포맷 — 계획은 저장 원본만 고르므로 여기 오면 원본을 못 읽은 것(다른 포맷 파일을 내주지 않는다, N-18)
      return NextResponse.json({ error: '파일 변환 중 오류' }, { status: 500 });
    case 'docx':
    default:
      rendered = await renderDocx(content, doc.title, theme, {
        templateBundle,
        documentInputs: mergedDocumentInputs,
      });
      if (signatureBuffer) rendered = { ...rendered, buffer: injectSignatureDocx(rendered.buffer, signatureBuffer) };
      break;
  }

  const fileName = encodeURIComponent(rendered.fileName);

  return new NextResponse(new Uint8Array(rendered.buffer), {
    headers: {
      'Content-Type': rendered.mimeType,
      'Content-Disposition': inline
        ? `inline; filename*=UTF-8''${fileName}`
        : `attachment; filename*=UTF-8''${fileName}`,
      'Content-Length': String(rendered.buffer.length),
    },
  });
}

// 미리보기·다운로드 공용 렌더 입력값(composeTemplateInputs) — 서명·직인·로고는 컨텍스트에서
function renderInputsOf(ctx: DownloadRenderContext, inputs: Record<string, string>): Record<string, string> {
  return composeTemplateInputs({
    inputs,
    isBuiltin: ctx.resolved.kind === 'builtin',
    signerName: ctx.signerName,
    companyIssued: ctx.isCompanyIssuedDocument,
    companySealSrc: signatureBufferToDataUrl(ctx.companySealBuffer),
    personalSignatureSrc: signatureBufferToDataUrl(ctx.signatureBuffer),
    companyLogoSrc: signatureBufferToDataUrl(ctx.companyLogoContext.buffer),
    companyLogoPatternSize: ctx.companyLogoContext.patternSize,
  });
}
