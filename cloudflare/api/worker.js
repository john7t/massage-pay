/* 雲心閣後端入口 Worker — massage-pay-api
   第 2 步:前端改打這裡,這裡把請求原封不動轉給 GAS,回應加上 CORS 後還給前端。
   行為和直接打 GAS 一樣;之後搬到 D1 的動作,在 HANDLERS 裡接手即可,前端不用再改。

   路由
   - GET  /?action=xxx&...   → 轉給 GAS(對應 common.js 的 gasCall)
   - POST /  (body = JSON)    → 轉給 GAS(對應 gasCallPost、S2Core.api)
   - POST /line/webhook       → 驗 X-Line-Signature 後轉給 GAS(要先設定 LINE_CHANNEL_SECRET)
   - OPTIONS                  → CORS 預檢

   不記錄、不保存任何請求內容。 */

// 之後搬到 D1 的動作放這裡:{ actionName: async (params, env, ctx) => 回傳物件 }
const HANDLERS = {};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS },
  });

async function forwardToGas(env, method, search, body, contentType) {
  if (!env.GAS_URL) return json({ ok: false, error: 'GAS_URL not set' }, 500);
  const target = new URL(env.GAS_URL);
  if (search) {
    const extra = new URLSearchParams(search);
    for (const [k, v] of extra) target.searchParams.append(k, v);
  }
  const init = { method, redirect: 'follow' };
  if (method === 'POST') {
    init.body = body;
    init.headers = { 'content-type': contentType || 'text/plain;charset=UTF-8' };
  }
  let res;
  try {
    res = await fetch(target.toString(), init);
  } catch (e) {
    return json({ ok: false, error: 'gas unreachable' }, 502);
  }
  const text = await res.text();
  return new Response(text, {
    status: res.status,
    headers: {
      'content-type': res.headers.get('content-type') || 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...CORS,
    },
  });
}

function actionOf(method, url, bodyText) {
  if (method === 'GET') return url.searchParams.get('action') || '';
  try { return String(JSON.parse(bodyText).action || ''); } catch (_e) { return ''; }
}

async function verifyLineSignature(secret, bodyText, signature) {
  if (!secret || !signature) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(bodyText)));
  let bin = '';
  for (const b of mac) bin += String.fromCharCode(b);
  const expected = btoa(bin);
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const method = request.method;

    if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/line/webhook') {
      if (method !== 'POST') return json({ ok: false, error: 'method not allowed' }, 405);
      if (!env.LINE_CHANNEL_SECRET) return json({ ok: false, error: 'webhook not configured' }, 503);
      const bodyText = await request.text();
      const ok = await verifyLineSignature(env.LINE_CHANNEL_SECRET, bodyText, request.headers.get('x-line-signature') || '');
      if (!ok) return json({ ok: false, error: 'bad signature' }, 401);
      // 先回 200 給 LINE,再在背景轉給 GAS(LINE 要求盡快回應)
      ctx.waitUntil(forwardToGas(env, 'POST', '', bodyText, 'application/json'));
      return json({ ok: true });
    }

    if (url.pathname !== '/') return json({ ok: false, error: 'not found' }, 404);
    if (method !== 'GET' && method !== 'POST') return json({ ok: false, error: 'method not allowed' }, 405);

    const bodyText = method === 'POST' ? await request.text() : '';
    const action = actionOf(method, url, bodyText);
    const handler = HANDLERS[action];
    if (handler) {
      const params = method === 'GET' ? Object.fromEntries(url.searchParams) : JSON.parse(bodyText);
      return json(await handler(params, env, ctx));
    }
    return forwardToGas(env, method, method === 'GET' ? url.search : '', bodyText, request.headers.get('content-type'));
  },
};
