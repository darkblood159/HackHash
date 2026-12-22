// src/lib/attachPatch.ts
//
// Browser side: send a patch file to a submission that already exists, by the
// same two routes PatchFileUpload uses (single request for small files,
// chunked for large). `batchId` selects the bulk rate allowance.
import { CHUNKED_UPLOAD_THRESHOLD_BYTES } from './patchUploadChunking';
import { uploadFileChunked } from './chunkedUpload';

export type AttachResult =
  | { ok: true }
  | { ok: false; status: number; message: string; retryAfterSeconds?: number };

export async function attachPatch(
  submissionId: string,
  file: File,
  opts: { batchId?: string; onPercent?: (percent: number) => void } = {}
): Promise<AttachResult> {
  try {
    if (file.size > CHUNKED_UPLOAD_THRESHOLD_BYTES) {
      const result = await uploadFileChunked({
        submissionId,
        file,
        batchId: opts.batchId,
        onProgress: (p) => opts.onPercent?.(Math.floor((p.sent / p.total) * 100)),
      });
      return result.ok ? { ok: true } : { ok: false, status: result.status, message: result.message };
    }
    const formData = new FormData();
    formData.append('file', file);
    const query = opts.batchId ? `?batch=${encodeURIComponent(opts.batchId)}` : '';
    const res = await fetch(`/api/submissions/${submissionId}/patch${query}`, { method: 'POST', body: formData });
    if (res.ok) return { ok: true };
    const data = await res.json().catch(() => ({}));
    const retry = Number(res.headers.get('Retry-After'));
    return {
      ok: false,
      status: res.status,
      message: data?.error || 'Patch upload failed.',
      retryAfterSeconds: res.status === 429 && retry > 0 ? retry : undefined,
    };
  } catch {
    return { ok: false, status: 0, message: 'Patch upload failed — check your connection.' };
  }
}
