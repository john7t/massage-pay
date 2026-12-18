/* 雲心閣 massage-pay — Cloudflare Worker
   用途:讓網址行為跟 GitHub Pages 一樣。
   找得到的檔案(例如 /auth.html、/stores.cfg)由 Cloudflare 直接回傳,不會進到這支程式;
   只有「找不到檔案」的請求才會進來,這裡補上 GitHub Pages 的三個規則:
   1. /資料夾/      → 回傳 /資料夾/index.html
   2. /資料夾       → 301 轉到 /資料夾/(保留 ?參數)
   3. /頁面         → 回傳 /頁面.html
   其餘回 404。
   另外,wrangler.jsonc 的 run_worker_first 列出的檔案(common.js 等)會先經過這裡:
   有設定 API_URL 時,把檔案裡寫死的 GAS 網址換成後端入口 Worker 的網址。
   這支程式不碰資料、不呼叫 GAS,也不快取任何東西。 */
const REWRITE_PATHS = new Set(['/common.js', '/safety-report/common.js', '/fd-quick.html']);

async function rewriteGasUrl(request, env) {
  const res = await env.ASSETS.fetch(request);
  if (!res.ok || !env.API_URL || !env.GAS_URL) return res;
  const text = await res.text();
  const headers = new Headers(res.headers);
  headers.delete('content-length');
  headers.delete('etag');
  headers.set('cache-control', 'no-cache');
  return new Response(text.split(env.GAS_URL).join(env.API_URL), { status: res.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (REWRITE_PATHS.has(path)) return rewriteGasUrl(request, env);

    const tryAsset = async (p) => {
      const u = new URL(url);
      u.pathname = p;
      const res = await env.ASSETS.fetch(new Request(u, request));
      return res.status === 404 ? null : res;
    };

    if (path.endsWith('/')) {
      const res = await tryAsset(path + 'index.html');
      if (res) return res;
    } else {
      const last = path.slice(path.lastIndexOf('/') + 1);
      if (!last.includes('.')) {
        const html = await tryAsset(path + '.html');
        if (html) return html;
        const dir = await tryAsset(path + '/index.html');
        if (dir) {
          const to = new URL(url);
          to.pathname = path + '/';
          return Response.redirect(to.toString(), 301);
        }
      }
    }
    return new Response('404 Not Found', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  },
};
