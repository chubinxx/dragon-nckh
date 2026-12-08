import { Client, handle_file } from '@gradio/client';

let connection;
let connectedUrl;

export function apiUrl() {
  return localStorage.getItem('hf_api_url') || import.meta.env.VITE_HF_SPACE || 'https://nganha295309-dragon-nckh.hf.space';
}

export function validateApiUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
    throw new Error('Dùng URL HTTPS của Space, hoặc HTTP localhost khi thử trên máy.');
  }
  return url.origin;
}

export async function detectFrame({ blob, sessionId, capturedAt, confidence, onStatus, signal }) {
  const url = validateApiUrl(apiUrl());
  if (!connection || url !== connectedUrl) {
    connectedUrl = url;
    connection = Client.connect(url, { events: ['status', 'data'] }).catch(error => { connection = null; throw error; });
  }
  const client = await connection;
  if (signal?.aborted) throw new DOMException('Đã dừng quét', 'AbortError');
  const job = client.submit('/detect_frame', [handle_file(blob), sessionId, capturedAt, confidence]);
  const cancel = () => { void job.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    for await (const event of job) {
      if (signal?.aborted) throw new DOMException('Đã dừng quét', 'AbortError');
      if (event.type === 'status') {
        onStatus?.(event);
        if (event.stage === 'error') throw new Error(event.message || 'Space không xử lý được ảnh.');
      }
      if (event.type === 'data') {
        const result = typeof event.data[0] === 'string' ? JSON.parse(event.data[0]) : event.data[0];
        if (!Array.isArray(result?.detections) || result.session_id !== sessionId || result.captured_at !== capturedAt) {
          throw new Error('API trả kết quả không khớp phiên/ảnh đã gửi.');
        }
        return result;
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
  throw new Error('Không nhận được kết quả. Space có thể hết quota hoặc đang khởi động.');
}
