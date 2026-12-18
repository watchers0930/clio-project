import { validateFile } from '@/lib/utils/sanitize';
import { hasPdfSignature } from '@/lib/utils/file-signature';

type UploadResult = { ok: true; buffer: ArrayBuffer } | { ok: false; status: number; error: string };
export async function readBillUpload(request: Request): Promise<UploadResult> {
  let form: FormData;
  try { form = await request.formData(); }
  catch { return { ok: false, status: 400, error: '파일을 읽을 수 없습니다.' }; }
  const files = form.getAll('file');
  if (files.length !== 1 || !(files[0] instanceof File)) return { ok: false, status: 400, error: 'PDF 파일 하나를 첨부해 주세요.' };
  const file = files[0];
  const invalid = validateFile(file);
  if (invalid) return { ok: false, status: 400, error: invalid };
  if (file.name.split('.').pop()?.toLowerCase() !== 'pdf' || (file.type !== 'application/pdf' && file.type !== '')) return { ok: false, status: 400, error: 'PDF 파일만 불러올 수 있습니다.' };
  if (file.size > 4 * 1024 * 1024) return { ok: false, status: 413, error: '파일이 4MB를 넘습니다.' };
  const buffer = await file.arrayBuffer();
  if (!hasPdfSignature(new Uint8Array(buffer))) return { ok: false, status: 400, error: 'PDF 파일이 아닙니다.' };
  return { ok: true, buffer };
}

