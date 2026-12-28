/* cf-index.js — CF 版 index 專屬（只在 workers.dev / localhost 啟用，GitHub 版行為不變）
   功能：CF origin 沒有 cfg/root json 資產，白名單資料檔改走 Worker /api/data（fetch-through GitHub）。
   上傳覆蓋浮鈕已於 2026-12-28 移除（新主機登入後一直顯示、遮擋畫面）；覆蓋 API 後端保留。
   GitHub Pages 正式入口不變；此檔在 github.io 上直接 return。 */
(function () {
  'use strict';
  var host = location.hostname;
  if (!/\.workers\.dev$/.test(host) && host !== 'localhost' && host !== '127.0.0.1') return;

  var M = window.MP || {};
  var API = M.D1_API_BASE || 'https://app.massage122-tw.workers.dev';

  var origFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var m = url.match(/(?:^|\/)(staff|notices|cardstores|backup-index|actions)\.json(\?|$)/);
      if (m && url.indexOf('/api/') === -1) {
        return origFetch(API + '/api/data/' + m[1] + '.json', init);
      }
    } catch (_e) {}
    return origFetch(input, init);
  };
})();
