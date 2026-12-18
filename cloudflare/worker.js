/* 雲心閣 massage-pay — Cloudflare Worker
   用途:讓網址行為跟 GitHub Pages 一樣。
   找得到的檔案(例如 /auth.html、/stores.cfg)由 Cloudflare 直接回傳,不會進到這支程式;
   只有「找不到檔案」的請求才會進來,這裡補上 GitHub Pages 的三個規則:
   1. /資料夾/      → 回傳 /資料夾/index.html
   2. /資料夾       → 301 轉到 /資料夾/(保留 ?參數)
   3. /頁面         → 回傳 /頁面.html
   其餘回 404。這支程式不碰資料、不呼叫 GAS,也不快取任何東西。 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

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
