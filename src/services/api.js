// 轻量 HTTP 封装（fetch），iOS / Android 共用。
import {BASE_URL} from './config';

const TIMEOUT_MS = 15000;
// 文件上传（头像 / 声音复刻）更慢：声音复刻服务端还要调百度，给足 120s。
const UPLOAD_TIMEOUT_MS = 120000;
// 乐谱上传：服务端还要压图 + 快 OCR，大谱单页可能超过 2 分钟。
const SCORE_UPLOAD_TIMEOUT_MS = 300000;

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

export async function postJson(path, body, headers, timeoutMs) {
  const res = await withTimeout(
    fetch(BASE_URL + path, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', ...(headers || {})},
      body: JSON.stringify(body || {}),
    }),
    timeoutMs || TIMEOUT_MS,
  );
  return res.json();
}

export async function getJson(path, params, headers, timeoutMs) {
  const qs = params
    ? '?' +
      Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
        .join('&')
    : '';
  const res = await withTimeout(
    fetch(BASE_URL + path + qs, {
      headers: {'Cache-Control': 'no-cache', ...(headers || {})},
    }),
    timeoutMs || TIMEOUT_MS,
  );
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch (_) {
    // Production may briefly 404 HTML for newly added routes before deploy.
    return {ok: false, error: 'bad_json', status: res.status, items: []};
  }
}

// 上传 multipart/form-data（不要手动设置 Content-Type，交给 fetch 自动带 boundary）。
export async function postForm(path, formData, headers, timeoutMs) {
  const res = await withTimeout(
    fetch(BASE_URL + path, {
      method: 'POST',
      headers: {...(headers || {})},
      body: formData,
    }),
    timeoutMs || UPLOAD_TIMEOUT_MS,
  );
  return res.json();
}

export {SCORE_UPLOAD_TIMEOUT_MS, UPLOAD_TIMEOUT_MS};
