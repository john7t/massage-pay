/* cf-index.js — CF 版 index 專屬（只在 workers.dev / localhost 啟用，GitHub 版行為不變）
   功能：打編號還原 D1 備份 → 第一次登入綁 LINE 或信箱（綁定後編號下載關閉）、
         上傳覆蓋檢視（老師看彙總、主管看本店未上傳名單、管理者看全部）。
   GitHub Pages 正式入口不變；此檔在 github.io 上直接 return。 */
(function () {
  'use strict';
  var host = location.hostname;
  if (!/\.workers\.dev$/.test(host) && host !== 'localhost' && host !== '127.0.0.1') return;

  var M = window.MP || {};
  var API = M.D1_API_BASE || 'https://app.massage122-tw.workers.dev';

  /* CF origin 沒有 cfg/root json 資產：白名單資料檔改走 Worker /api/data（fetch-through GitHub） */
  var DATA_FILES = ['staff.json', 'notices.json', 'cardstores.json', 'backup-index.json', 'actions.json'];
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

  /* 主題跟隨 index 設定（app-ui：snow 白色下雪預設 / card 粉紅櫻花 / classic 深色） */
  var ui = 'snow';
  try { ui = localStorage.getItem('app-ui') || 'snow'; } catch (_e) {}
  var TH = ui === 'card'
    ? { bg: 'linear-gradient(180deg,#fff5f9,#ffe3ef)', card: 'rgba(255,255,255,.92)', text: '#4a2438', sub: '#96607c', accent: '#d6336c', line: 'rgba(214,51,108,.25)' }
    : ui === 'classic'
      ? { bg: 'linear-gradient(180deg,#111827,#030712)', card: 'rgba(31,41,55,.96)', text: '#f3f4f6', sub: '#9ca3af', accent: '#f59e0b', line: 'rgba(255,255,255,.14)' }
      : { bg: 'linear-gradient(180deg,#ffffff,#e3eef9)', card: 'rgba(255,255,255,.94)', text: '#17324d', sub: '#5b7a96', accent: '#0284c7', line: 'rgba(2,132,199,.25)' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function settings() { try { return JSON.parse(localStorage.getItem('app-settings') || 'null') || {}; } catch (_e) { return {}; } }

  var style = document.createElement('style');
  style.textContent = [
    '#cfFab{position:fixed;right:14px;bottom:calc(env(safe-area-inset-bottom,0px) + 76px);z-index:99992;border:0;border-radius:99px;padding:10px 16px;font:700 14px/1 -apple-system,BlinkMacSystemFont,sans-serif;color:#fff;background:' + TH.accent + ';box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:pointer}',
    '#cfPanel{position:fixed;inset:0;z-index:99993;display:none;align-items:flex-end;justify-content:center;background:rgba(10,20,35,.45)}',
    '#cfPanel.open{display:flex}',
    '#cfCard{width:100%;max-width:520px;max-height:92svh;overflow:auto;border-radius:22px 22px 0 0;padding:20px 18px calc(env(safe-area-inset-bottom,0px) + 20px);background:' + TH.bg + ';color:' + TH.text + ';font-family:-apple-system,BlinkMacSystemFont,sans-serif}',
    '#cfCard h2{margin:0;font-size:20px} #cfCard h3{margin:18px 0 8px;font-size:15px}',
    '#cfCard p{margin:6px 0;font-size:13px;line-height:1.65;color:' + TH.sub + '}',
    '#cfCard label{display:block;font-size:13px;font-weight:700;margin:12px 0 5px}',
    '#cfCard input{width:100%;box-sizing:border-box;padding:12px;border-radius:12px;border:1px solid ' + TH.line + ';background:' + TH.card + ';color:' + TH.text + ';font-size:16px}',
    '.cfBtn{width:100%;min-height:48px;margin-top:10px;border:0;border-radius:13px;font:700 15px -apple-system,sans-serif;color:#fff;background:' + TH.accent + ';cursor:pointer}',
    '.cfBtn.alt{background:transparent;color:' + TH.accent + ';border:1.5px solid ' + TH.accent + '}',
    '.cfBtn.line{background:#06C755}',
    '.cfBtn:disabled{opacity:.55}',
    '#cfMsg{margin-top:12px;font-size:14px;line-height:1.65;white-space:pre-wrap}',
    '.cfGrid{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:10px}',
    '.cfStat{background:' + TH.card + ';border:1px solid ' + TH.line + ';border-radius:14px;padding:11px 12px}',
    '.cfStat b{display:block;font-size:22px;line-height:1.15}.cfStat span{font-size:12px;color:' + TH.sub + '}',
    '.cfBar{display:flex;align-items:center;gap:8px;font-size:12px;margin:5px 0;color:' + TH.sub + '}',
    '.cfBar i{display:block;height:9px;border-radius:99px;background:' + TH.accent + ';min-width:2px}',
    '.cfCodes{font-size:13px;line-height:1.9;word-break:break-all;background:' + TH.card + ';border:1px solid ' + TH.line + ';border-radius:14px;padding:10px 12px;margin-top:8px}',
  ].join('\n');
  document.head.appendChild(style);

  var fab = document.createElement('button');
  fab.id = 'cfFab'; fab.type = 'button'; fab.textContent = '支數記錄 CF';
  var panel = document.createElement('div');
  panel.id = 'cfPanel';
  var st0 = settings();
  panel.innerHTML =
    '<div id="cfCard">' +
    '<div style="display:flex;justify-content:space-between;align-items:center"><h2>支數記錄 CF</h2>' +
    '<button id="cfClose" type="button" style="border:0;background:transparent;font-size:22px;color:' + TH.sub + ';cursor:pointer">✕</button></div>' +
    '<p>這是 Cloudflare 版（測試入口，正式入口不變）。第一次在這裡使用：打編號還原你的支數記錄，再綁 LINE 或信箱。' +
    '<b>綁定後，只打編號就不能再下載</b>，之後要用編號＋信箱，或 LINE 登入還原。</p>' +
    '<label>老師編號</label><input id="cfCode" inputmode="numeric" autocomplete="off" value="' + esc(st0.code || '') + '" placeholder="例如 122">' +
    '<label>信箱（綁信箱／已綁信箱還原時填；只記錄，不寄驗證碼）</label><input id="cfEmail" type="email" autocomplete="email" value="' + esc(st0.email || '') + '" placeholder="name@example.com">' +
    '<button class="cfBtn" id="cfRestoreCode" type="button">打編號還原</button>' +
    '<button class="cfBtn alt" id="cfRestoreEmail" type="button">編號＋信箱還原</button>' +
    '<button class="cfBtn line" id="cfBindLine" type="button">綁定 LINE</button>' +
    '<button class="cfBtn alt" id="cfBindEmail" type="button">綁定信箱</button>' +
    '<div id="cfMsg"></div>' +
    '<h3>上傳覆蓋（每日上傳記錄）</h3>' +
    '<p>老師登入 LINE 後看彙總數字；主管可看本店尚未上傳名單；管理者看全部。</p>' +
    '<button class="cfBtn" id="cfCoverage" type="button">用 LINE 查看上傳覆蓋</button>' +
    '<label>管理者密碼（選填，Chuan 用；不儲存）</label><input id="cfAdmin" type="password" autocomplete="off">' +
    '<button class="cfBtn alt" id="cfCoverageAdmin" type="button">管理者查看全部</button>' +
    '<div id="cfCov"></div>' +
    '</div>';

  function mount() {
    document.body.appendChild(fab);
    document.body.appendChild(panel);
    fab.onclick = function () { panel.classList.add('open'); };
    panel.addEventListener('click', function (e) { if (e.target === panel) panel.classList.remove('open'); });
    document.getElementById('cfClose').onclick = function () { panel.classList.remove('open'); };
    wire();
    /* 本機還沒有設定（CF 新 origin）→ 直接打開還原/綁定面板 */
    if (!settings().code) panel.classList.add('open');
    /* LINE 登入跳轉回來後，若有待綁定/待看覆蓋，自動接續 */
    try {
      var pend = sessionStorage.getItem('cf-pending');
      if (pend && /access_token=/.test(location.hash)) {
        sessionStorage.removeItem('cf-pending');
        panel.classList.add('open');
        setTimeout(function () { if (pend === 'bind') bindLine(); else loadCoverage(false); }, 600);
      }
    } catch (_e) {}
  }

  function msg(t, ok) {
    var el = document.getElementById('cfMsg');
    el.textContent = t || '';
    el.style.color = ok ? '#059669' : '#dc2626';
  }
  function code() { return (document.getElementById('cfCode').value || '').trim(); }
  function email() { return (document.getElementById('cfEmail').value || '').trim().toLowerCase(); }
  function busy(id, on, label) {
    var b = document.getElementById(id); if (!b) return;
    b.disabled = !!on; if (label) b.textContent = label;
  }

  var ERR = {
    unknown_code: '找不到這個編號，請確認編號正確。',
    not_found: '這個編號還沒有上傳記錄（舊版還沒開過，或上傳失敗）。先回正式版開一次，等每日上傳後再來。',
    already_bound: '這個編號已經綁定過，只打編號不能下載。請用編號＋信箱還原，或綁定 LINE 後用 LINE 還原；忘記綁哪個請找主管重置。',
    forbidden: '編號下載目前關閉，請找主管。',
    rate_limited: '嘗試太多次，請一小時後再試。',
    bad_email: '信箱格式不正確。',
    email_bound_other_code: '這個信箱已綁其他編號。',
    code_bound_other_email: '這個編號已綁其他信箱。',
    code_bound_other_line: '這個編號已綁其他 LINE。',
    line_bound_other_code: '這個 LINE 已綁其他編號。',
    known_conflict: '這個 LINE 先前對照到其他編號，請找主管確認。',
    no_backup: '這個編號還沒有上傳記錄，先回正式版開一次再綁定。',
    line_verify_failed: 'LINE 驗證失敗，請重新登入 LINE 再試。',
    login_required: '請先登入 LINE。',
    not_registered: '這個 LINE 還沒登記人員資料，看不到覆蓋數據。',
    unauthorized: '管理者密碼不正確。',
  };
  function errText(r) { return (r && ERR[r.error]) || ('失敗：' + ((r && r.error) || '無回應')); }

  async function restore(method) {
    if (!code()) return msg('請先打編號。');
    if (method === 'email' && !email()) return msg('請填信箱。');
    var id = method === 'email' ? 'cfRestoreEmail' : 'cfRestoreCode';
    busy(id, true, '還原中…'); msg('');
    try {
      var r = await M.d1BackupFetch(code(), method, method === 'email' ? { email: email() } : {});
      if (!r || !r.ok) { msg(errText(r)); return; }
      M.restorePersonalBackup(r.parsed);
      try {
        localStorage.setItem('activated-' + code(), JSON.stringify({ deviceId: M.getDeviceId ? M.getDeviceId() : '', ts: Date.now() }));
      } catch (_e) {}
      msg('✓ 已還原（備份時間 ' + new Date(r.updatedAt).toLocaleString('zh-TW') + '）。\n第一次登入請完成綁定：按「綁定 LINE」或填信箱按「綁定信箱」。綁定後只打編號不能再下載。綁完重新整理即可開始使用。', true);
    } catch (e) { msg('還原失敗：' + String(e && e.message || e)); }
    finally { busy(id, false, method === 'email' ? '編號＋信箱還原' : '打編號還原'); }
  }

  async function lineToken(pending) {
    if (typeof liff === 'undefined') throw new Error('LINE SDK 未載入');
    await liff.init({ liffId: M.INDEX_LIFF_ID });
    if (!liff.isLoggedIn()) {
      try { sessionStorage.setItem('cf-pending', pending); } catch (_e) {}
      liff.login({ redirectUri: location.href.split('#')[0] });
      return null;
    }
    return liff.getAccessToken();
  }

  async function bindLine() {
    if (!code()) return msg('請先打編號。');
    busy('cfBindLine', true, '綁定中…'); msg('');
    try {
      var tok = await lineToken('bind');
      if (!tok) return; /* 已跳轉 LINE 登入 */
      var r = await M.d1BindLine(code(), tok);
      if (r && r.ok) msg('✓ LINE 綁定完成。之後只打編號不能下載；換裝置用 LINE 登入還原。重新整理即可使用。', true);
      else msg(errText(r));
    } catch (e) { msg('LINE 綁定失敗：' + String(e && e.message || e) + '。可改綁信箱。'); }
    finally { busy('cfBindLine', false, '綁定 LINE'); }
  }

  async function bindEmail() {
    if (!code()) return msg('請先打編號。');
    if (!email()) return msg('請填信箱。');
    busy('cfBindEmail', true, '綁定中…'); msg('');
    try {
      var r = await M.d1BindEmail(code(), email());
      if (r && r.ok) msg('✓ 信箱綁定完成（只記錄，不寄驗證碼）。之後還原請打編號＋這個信箱；只打編號不能下載。重新整理即可使用。', true);
      else msg(errText(r));
    } catch (e) { msg('信箱綁定失敗：' + String(e && e.message || e)); }
    finally { busy('cfBindEmail', false, '綁定信箱'); }
  }

  function renderCoverage(d) {
    var pct = d.total ? Math.round(d.uploaded / d.total * 100) : 0;
    var maxDay = Math.max(1, Math.max.apply(null, d.daily.map(function (x) { return x.uploaders; })));
    var h = '<div class="cfGrid">' +
      '<div class="cfStat"><b>' + d.uploaded + ' / ' + d.total + '</b><span>已上傳（' + pct + '%）</span></div>' +
      '<div class="cfStat"><b>' + d.active24h + '</b><span>近 24 小時有上傳</span></div>' +
      '<div class="cfStat"><b>' + d.fresh3h + ' / ' + d.fresh24h + '</b><span>首次上傳（近 3h / 24h）</span></div>' +
      '<div class="cfStat"><b>' + d.boundLine + ' / ' + d.boundEmail + '</b><span>已綁 LINE / 信箱</span></div>' +
      '<div class="cfStat"><b>' + d.codeDownloads3h + ' / ' + d.codeDownloads24h + '</b><span>編號下載成功（近 3h / 24h）</span></div>' +
      '<div class="cfStat"><b>' + d.conflicts + '</b><span>LINE 對照衝突</span></div></div>';
    h += '<h3>各店覆蓋</h3>' + d.byStore.map(function (s) {
      return '<div class="cfBar"><span style="width:64px">' + esc(s.store) + '</span><i style="width:' + Math.round((s.total ? s.uploaded / s.total : 0) * 140) + 'px"></i><span>' + s.uploaded + '/' + s.total + '</span></div>';
    }).join('');
    h += '<h3>近 7 日每日上傳人數</h3>' + d.daily.map(function (x) {
      return '<div class="cfBar"><span style="width:64px">' + esc(x.date.slice(5)) + '</span><i style="width:' + Math.round(x.uploaders / maxDay * 140) + 'px"></i><span>' + x.uploaders + ' 人</span></div>';
    }).join('');
    if (d.notUploaded) {
      var by = {};
      d.notUploaded.forEach(function (r) { (by[r.store] = by[r.store] || []).push(r.code); });
      h += '<h3>尚未上傳（' + d.notUploaded.length + ' 人' + (d.scopeStore ? '・' + esc(d.scopeStore) : '') + '）</h3>';
      h += Object.keys(by).length
        ? Object.keys(by).map(function (st) { return '<div class="cfCodes"><b>' + esc(st) + '（' + by[st].length + '）</b><br>' + esc(by[st].join('、')) + '</div>'; }).join('')
        : '<p>全部都上傳了。</p>';
      if (d.fresh24Codes && d.fresh24Codes.length)
        h += '<h3>近 24 小時首次上傳</h3><div class="cfCodes">' + esc(d.fresh24Codes.join('、')) + '</div>';
    }
    h += '<p>更新時間 ' + esc(new Date(d.updatedAt).toLocaleString('zh-TW')) + '。未上傳含未讀到新版或上傳失敗，無法區分。</p>';
    document.getElementById('cfCov').innerHTML = h;
  }

  async function loadCoverage(useAdmin) {
    var id = useAdmin ? 'cfCoverageAdmin' : 'cfCoverage';
    busy(id, true, '載入中…'); msg('');
    try {
      var body = {};
      if (useAdmin) {
        var pw = document.getElementById('cfAdmin').value;
        if (!pw) { msg('請填管理者密碼。'); return; }
        body.adminToken = pw;
      } else {
        var tok = await lineToken('coverage');
        if (!tok) return;
        body.accessToken = tok;
      }
      var r = await origFetch(API + '/api/coverage', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      var j = await r.json().catch(function () { return null; });
      if (!j || !j.ok) { msg(errText(j)); return; }
      renderCoverage(j);
    } catch (e) { msg('覆蓋數據載入失敗：' + String(e && e.message || e)); }
    finally { busy(id, false, useAdmin ? '管理者查看全部' : '用 LINE 查看上傳覆蓋'); }
  }

  function wire() {
    document.getElementById('cfRestoreCode').onclick = function () { restore('code'); };
    document.getElementById('cfRestoreEmail').onclick = function () { restore('email'); };
    document.getElementById('cfBindLine').onclick = bindLine;
    document.getElementById('cfBindEmail').onclick = bindEmail;
    document.getElementById('cfCoverage').onclick = function () { loadCoverage(false); };
    document.getElementById('cfCoverageAdmin').onclick = function () { loadCoverage(true); };
  }

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
