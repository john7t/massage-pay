/* booking.js v1.0-086 — 老點預約前端（index 注入式，vanilla JS，不改 app-core_c.js）
   功能：頂部工作狀態滑動開關（沒做事藍 #0077D6 圓鈕左／做事中紅 #E53935 圓鈕右）、自約按鈕小紅點、
         右側自約改老點預約頁（未綁設備前進頁面都是綁自己設備頁；綁自己完成後
         頁面改預約頁，原設定頁收到預約頁最下面，老師端 Discord：1綁Discord 2認領此設備（既有通知APP綁定保留）；
         LINE 綁定保留為備份認證次要入口：方式一 LINE 登入按鈕、方式二主動式認證貼碼）。
   碼格式：綁定碼 6 碼（首次綁定）/確認碼 5 碼（已綁其他設備本人確認），
         複製含前綴完整文字（例：確認碼 67996）；客人配對碼 8 位 4+4 不變。
   後端介面（worker/booking.js 實際路徑，POST JSON；身分帶 code + LINE accessToken
   （若有）+ syncToken（localStorage d1-sync-token，若有））：
     /api/booking/teacher/status     {code} -> {ok,code,store,status:{busy,sinceText},unhandledCount}
     /api/booking/teacher/status/set {code,busy} -> {ok,code,status:{busy,sinceText}}
     /api/booking/bind/line-code     {code} -> {ok,bindCode,expiresAt,ttlSec}
     /api/booking/bind/status        {code} -> {ok,lineBound,tgBound,guestCount,pairCode,...}
     /api/booking/bind/tg-invite     {code} -> {ok,url,manualCode,expiresAt}（url 需 TG_BOT_USERNAME）
     /api/booking/bind/tg-device-code   {code} -> {ok,sent,expiresAt}（確認碼傳到老師 TG）
     /api/booking/bind/tg-device-verify {code,confirmCode} -> {ok,deviceBound,syncToken}
     /api/booking/pair-code          {code} -> {ok,pairCode,formatted}
   官方帳號 QR：repo 無官方 QR 真圖，以 OA 加好友連結 https://lin.ee/58Dsob3 產生 QR（待 Chuan 確認真圖）。
   LIFF 預約鈕 ?bk=<編號> 若落在 index，轉 booking2.html?code=<編號> 開客人頁。
   ?mock=1 時用示範資料（截圖/離線預覽用，正式環境不帶此參數）。 */
(function () {
  'use strict';
  if (window.__bookingJs) return; window.__bookingJs = true;
  var MOCK = /[?&]mock=1/.test(location.search);
  var API = (window.MP && window.MP.D1_API_BASE) || 'https://app.massage122-tw.workers.dev';
  var OA_FALLBACK = 'https://lin.ee/58Dsob3'; /* index 既有 LINE 官方帳號連結 */
  /* LINE Flex 預約鈕用 LIFF ?bk=<編號>：若 LIFF endpoint 落在 index，轉客人頁 */
  try {
    var bkParam = new URLSearchParams(location.search).get('bk');
    if (bkParam && !/booking2\.html$/.test(location.pathname)) {
      location.replace('./booking2.html?code=' + encodeURIComponent(bkParam));
      return;
    }
  } catch (e) {}
  var OA_QR = './booking-oa-qr.svg'; /* 由 OA 加好友連結產生的 QR，待確認官方 QR 真圖 */

  function settings() { try { return JSON.parse(localStorage.getItem('app-settings') || 'null') || {}; } catch (e) { return {}; } }
  function code() { return String(settings().code || ''); }
  /* index 欄位接通 me2：本機設定組 profile 隨綁定送後端建 s2 待審核，進 me2 不重填 */
  function indexProfile(extra) { var st = settings();
    return Object.assign({ store: st.store || st.storeSel || '', lang: st.lang || '',
      gender: st.gender || '', shift: st.shift || '', nation: st.nation || '',
      workStart: st.workStart || '', workEnd: st.workEnd || '' }, extra || {}); }
  function isVi() { return settings().lang === 'vi'; }
  function tx(zh, vi) { return isVi() ? vi : zh; }
  function storeTx(store) {
    if (!isVi()) return store || '';
    return { '龍山寺店': 'Chi nhánh Longshan', '東門店': 'Chi nhánh Đông Môn',
      '古亭店': 'Chi nhánh Guting', '公館店': 'Chi nhánh Gongguan' }[store] || store || '';
  }
  function itemTx(item) {
    var t = String(item || '');
    if (!isVi()) return t;
    return t.replace(/腳底\+身體按摩/g, 'Massage chân + cơ thể')
      .replace(/腳底按摩/g, 'Massage chân').replace(/身體按摩/g, 'Massage cơ thể')
      .replace(/刮痧/g, 'Cạo gió').replace(/拔罐/g, 'Giác hơi').replace(/修腳皮/g, 'Chăm sóc da chân')
      .replace(/分鐘/g, 'phút').replace(/(\d+)\s*分/g, '$1 phút');
  }
  function errTx(e, zh, vi) {
    var m = String(e && e.message || '');
    if (isVi() && /[\u3400-\u9fff]/.test(m)) return vi;
    return m || tx(zh, vi);
  }
  function codeLabelTx(label) {
    return tx(label, label === '確認碼' ? 'Mã xác nhận' : label === '綁定碼' ? 'Mã liên kết' : label);
  }
  /* 綁定暫存註記（Chuan 2026-12-25）：綁定完成寫 localStorage，下次先讀暫存，
     有註記且編號相符就不跳搬家彈窗，不依賴後端判定（後端判定不一致曾造成循環）。
     後端判定已綁時補寫；登出（my-line-logout）或換編號清註記。 */
  var LB_NOTE_KEY = 'line-bound-note-v1';
  function lbNoteRead() { try { return JSON.parse(localStorage.getItem(LB_NOTE_KEY) || 'null'); } catch (e) { return null; } }
  function lbNoteWrite(c) { try { localStorage.setItem(LB_NOTE_KEY, JSON.stringify({ v: 2, code: String(c || code()), at: Date.now() })); } catch (e) {} }
  function lbNoteClear() { try { localStorage.removeItem(LB_NOTE_KEY); } catch (e) {} }
  window.__lineBoundNoteClear = lbNoteClear;
  /* 綁定流程進度暫存（Chuan 2026-12-25）：每一步都寫 localStorage，重進續走不重來。
     steps 記目前第幾步/編號/claim/已完成；帶碼步驟以各自 expiresAt 判斷，過期才重產。
     整份進度 30 天未更新自動清除；完成步驟保留 done 標記供恢復畫面。 */
  var BP_KEY = 'bind-progress-v1';
  function bpRead() {
    try {
      var p = JSON.parse(localStorage.getItem(BP_KEY) || 'null');
      if (!p || typeof p !== 'object') return null;
      if (p.expiresAt && p.expiresAt < Date.now()) { localStorage.removeItem(BP_KEY); return null; }
      if (!p.steps || typeof p.steps !== 'object') p.steps = {};
      return p;
    } catch (e) { return null; }
  }
  function bpWrite(patch) {
    try {
      var p = bpRead() || { v: 1, steps: {} };
      var oldSteps = p.steps || {};
      Object.assign(p, patch || {});
      p.v = 1; p.code = code() || p.code || '';
      p.updatedAt = Date.now(); p.expiresAt = Date.now() + 30 * 86400000;
      p.steps = Object.assign({}, oldSteps, (patch && patch.steps) || {});
      localStorage.setItem(BP_KEY, JSON.stringify(p));
      return p;
    } catch (e) { return null; }
  }
  function bpStep(name, data) {
    /* 合併前一步欄位：checking 等中間步不可洗掉 claim/expiresAt，否則切回重進會誤判過期重產新碼（306）。
       done 時清掉碼/claim 欄位，不把已用憑證留在暫存。 */
    var merged = Object.assign({}, bpGet(name) || {}, data || {});
    if (merged.done) { delete merged.claimToken; delete merged.bindCode; delete merged.pasteText; delete merged.pendingCode; }
    var steps = {}; steps[name] = Object.assign(merged, { at: Date.now() });
    var r = bpWrite({ step: name, steps: steps });
    bpLogSend(name, data || {});
    return r;
  }
  /* 綁定進度 log 同步後端（Chuan 2026-12-25）：每步寫暫存時送一筆，
     主管可查大家卡在哪一步/哪步循環。只送編號/流程/步驟/事件/環境，
     不送綁定碼/claim；同一步 60 秒內前端去重，後端再去重。 */
  var bpLogLast = {};
  function bpEnvStr() {
    var ua = navigator.userAgent || '';
    var os = /iPhone|iPad|iPod/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : 'other';
    var br = /Line\//.test(ua) ? 'line' : /CriOS|Chrome/.test(ua) ? 'chrome'
      : /Safari/.test(ua) ? 'safari' : 'other';
    var pwa = (window.matchMedia && matchMedia('(display-mode: standalone)').matches)
      || navigator.standalone ? '-pwa' : '';
    return os + '-' + br + pwa;
  }
  function bpLogSend(flow, data) {
    try {
      if (MOCK || flow === 'settings' || flow === 'status') return;
      var step = String(data.step || (data.done ? 'done' : 'enter'));
      var event = data.done ? 'done' : step === 'failed' || step === 'conflict' ? step : 'enter';
      var c = code() || String(data.formCode || '') || (bpRead() || {}).code || '';
      var key = c + '|' + flow + '|' + step + '|' + event;
      var t = Date.now();
      if (bpLogLast[key] && t - bpLogLast[key] < 60000) return;
      bpLogLast[key] = t;
      fetch(API + '/api/booking/bind-progress/log', { method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: c, flow: flow, step: step, event: event, env: bpEnvStr(),
          stepNo: data.navStep || data.stepNo || 0 }) })
        .catch(function () {});
    } catch (e) {}
  }
  function bpGet(name) { var p = bpRead(); return p && p.steps ? p.steps[name] || null : null; }
  function bpClearStep(name) {
    try {
      var p = bpRead(); if (!p) return;
      delete p.steps[name]; p.updatedAt = Date.now();
      localStorage.setItem(BP_KEY, JSON.stringify(p));
    } catch (e) {}
  }
  window.__bindProgress = { read: bpRead, write: bpWrite, step: bpStep, get: bpGet, clearStep: bpClearStep };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function accessToken() { try { return (window.liff && liff.getAccessToken && liff.getAccessToken()) || ''; } catch (e) { return ''; } }
  /* 設備註記換綁（GAS bindClaim）：只有使用者主動登入/綁定完成才呼叫，
     單純開首頁查 bind/status 不搶綁（v1.14-083，Chuan 2026-12-26）。 */
  /* 已被其他環境換綁或主動登出：單純開頁/開設定不可自動把 uid 寫回變已綁定，
     只有使用者主動按登入/認證才換綁（Chuan 2026-12-26 開設定自動綁定）。 */
  function deviceSuperseded() {
    try { return !!localStorage.getItem('my-bind-superseded') || localStorage.getItem('my-line-logout') === '1'; }
    catch (e) { return false; }
  }
  function claimDevice(uid) {
    try {
      var u = uid || localStorage.getItem('my-line-userid') || '';
      var M = window.MP || {};
      if (u && M.bindClaimNow) M.bindClaimNow(u).catch(function () {});
    } catch (e) {}
  }
  /* LINE 內建瀏覽器/LIFF：LINE 登入即可，不顯示主動式認證（Chuan 2026-12-26） */
  function inLineApp() {
    try { if (/Line\//i.test(navigator.userAgent || '')) return true; } catch (e) {}
    try { return !!(window.liff && liff.isInClient && liff.isInClient()); } catch (e) { return false; }
  }

  var mockKind = (location.search.match(/[?&]state=(\w+)/) || [])[1] || '';
  var mockState = { busy: !/[?&]busy=0/.test(location.search), since: '14:20', pending: 2, lineBound: true, tgBound: false, discordBound: false, pairedGuests: 18, deviceBound: false, everDeviceBound: /[?&]ever=1/.test(location.search) };
  if (mockKind === 'start') { mockState.lineBound = false; }
  if (mockKind === 'existing') { mockState.everDeviceBound = true; mockState.tgBound = true; }
  if (mockKind === 'done') { mockState.deviceBound = true; mockState.tgBound = true; mockState.everDeviceBound = true; mockState.discordBound = /[?&]dc=1/.test(location.search); }
  function api(path, body) {
    body = body || {}; body.code = body.code || code(); if (!body.env) body.env = bpEnvStr();
    var tk = accessToken(); if (tk) body.accessToken = tk;
    try { var st = localStorage.getItem('d1-sync-token'); if (st) body.syncToken = st; } catch (e) {}
    if (claimToken && !body.claimToken) body.claimToken = claimToken;
    if (MOCK) return Promise.resolve(mockApi(path, body));
    return fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'bad_json' }; }); })
      .then(function (j) { if (!j || j.ok === false) throw new Error((j && (j.message || j.error)) || 'api_error'); return j; });
  }
  function mockApi(path, body) {
    var st = { busy: mockState.busy, since: mockState.busy ? Date.now() - 3600000 : null, sinceText: mockState.busy ? mockState.since : null };
    if (path === '/api/booking/teacher/status') return { ok: true, code: code() || '122', store: '龍山寺店', status: st, unhandledCount: mockState.pending, bookingReady: !!((mockState.tgBound || mockState.discordBound) && mockState.everDeviceBound) };
    if (path === '/api/booking/teacher/status/set') { mockState.busy = !!body.busy; st.busy = mockState.busy; st.sinceText = mockState.busy ? '14:20' : null; return { ok: true, code: code() || '122', status: st }; }
    if (path === '/api/booking/bind/line-code') {
      var confirm = mockState.everDeviceBound && !mockState.deviceBound;
      var bc = confirm ? '67996' : '678543';
      return { ok: true, code: code() || '122', bindCode: bc, claimToken: 'mock-claim',
        codeKind: confirm ? 'confirm' : 'bind', codeLabel: confirm ? '確認碼' : '綁定碼',
        pasteText: (confirm ? '確認碼 ' : '綁定碼 ') + bc,
        reclaim: confirm, expiresAt: Date.now() + 582000, ttlSec: 600 };
    }
    if (path === '/api/booking/teacher/booking-enabled') { mockState.bookingEnabled = body.enabled !== false; return { ok: true, code: code() || '122', bookingEnabled: mockState.bookingEnabled }; }
    if (path === '/api/booking/oa/connect') return { ok: true, code: code() || '122', store: '龍山寺店', botBasicId: body.botBasicId || '@mock122', displayName: '122 老師', richMenuId: 'richmenu-mock', richMenuDefault: true, webhookOk: true, addFriendUrl: 'https://line.me/R/ti/p/' + encodeURIComponent(body.botBasicId || '@mock122'), message: '介接完成：Rich Menu 已套用，客人加好友會收到歡迎詞' };
    if (path === '/api/booking/oa/status') return { ok: true, code: code() || '122', connected: !!mockState.oaConnected, botBasicId: '@mock122', displayName: '122 老師', webhookOk: true, guestCount: 3, ackCount: 2, addFriendUrl: 'https://line.me/R/ti/p/%40mock122' };
    if (path === '/api/booking/oa/disconnect') return { ok: true, code: code() || '122', connected: false, message: '已停用' };
    if (path === '/api/booking/bind/status') return { ok: true, code: code() || '122', lineBound: mockState.lineBound, tgBound: mockState.tgBound, deviceBound: mockState.deviceBound, everDeviceBound: mockState.everDeviceBound, deviceLabel: mockState.deviceBound ? '已綁定設備' : '未綁定設備', guestCount: mockState.pairedGuests, pairCode: '01224839', status: st, unhandledCount: mockState.pending, bookingEnabled: mockState.bookingEnabled !== false, discordBound: !!mockState.discordBound, discordConfigured: true, discordChannel: mockState.discordBound ? (code() || '122') + '-通知頻道' : '' };
    if (path === '/api/booking/bind/tg-invite') return { ok: true, code: code() || '122', param: 'bind_122_7K2P9xQwEr', manualCode: 'TG-7K2P9X', url: 'https://t.me/messaget_tw_bot?start=bind_122_7K2P9xQwEr', expiresAt: Date.now() + 582000, ttlSec: 600 };
    if (path === '/api/booking/bind/discord-invite') return { ok: true, code: code() || '122', url: 'https://discord.com/oauth2/authorize?client_id=mock&response_type=code&scope=identify%20guilds.join&state=dc_mock', expiresAt: Date.now() + 582000, ttlSec: 600 };
    if (path === '/api/booking/bind/tg-device-code') return { ok: true, code: code() || '122', sent: true, expiresAt: Date.now() + 582000, ttlSec: 600 };
    if (path === '/api/booking/bind/discord-device-code') return { ok: true, code: code() || '122', sent: true, expiresAt: Date.now() + 582000, ttlSec: 600 };
    if (path === '/api/booking/bind/discord-device-verify') {
      if (String(body.confirmCode || '').replace(/\D/g, '') !== '67996') throw new Error('確認碼不正確，請確認 Discord 私人頻道訊息後再輸入');
      mockState.deviceBound = true; return { ok: true, code: code() || '122', deviceBound: true, syncToken: 'mock-sync' };
    }
    if (path === '/api/booking/bind/tg-device-verify') {
      if (String(body.confirmCode || '').replace(/\D/g, '') !== '67996') throw new Error('確認碼不正確，請確認通知APP訊息後再輸入');
      mockState.deviceBound = true; return { ok: true, code: code() || '122', deviceBound: true, syncToken: 'mock-sync' };
    }
    if (path === '/api/booking/onboard/line-code') return { ok: true, bindCode: '678543', claimToken: 'mock-ob-claim', codeLabel: '綁定碼', pasteText: '綁定碼 678543', expiresAt: Date.now() + 582000, ttlSec: 600 };
    if (path === '/api/booking/onboard/claim') {
      var obState = (location.search.match(/[?&]obstate=(\w+)/) || [])[1] || 'unbound';
      if (obState === 'bound') return { ok: true, state: 'bound', code: '122', store: '龍山寺店', uid: 'Umock122', syncToken: 'mock-sync', profile: { store: '龍山寺店', lang: 'zh', gender: 'M', shift: 'night', nation: 'TW', workStart: '17:00', workEnd: '05:00' } };
      if (obState === 'pending') return { ok: true, state: 'pending' };
      return { ok: true, state: 'unbound', uid: 'UmockNew', onboardToken: 'mock-onboard' };
    }
    if (path === '/api/booking/onboard/line-lookup') {
      var lkState = (location.search.match(/[?&]obstate=(\w+)/) || [])[1] || 'unbound';
      if (lkState === 'bound') return { ok: true, state: 'bound', code: '122', store: '龍山寺店', uid: 'Umock122', syncToken: 'mock-sync', onboardToken: 'mock-onboard', profile: { store: '龍山寺店', lang: 'zh', gender: 'M', shift: 'night', nation: 'TW', workStart: '17:00', workEnd: '05:00' } };
      return { ok: true, state: 'unbound', uid: 'UmockNew', onboardToken: 'mock-onboard' };
    }
    if (path === '/api/booking/onboard/profile') return { ok: true, code: '122', profile: { store: '龍山寺店', lang: 'zh', gender: 'M', shift: 'night', nation: 'TW', workStart: '17:00', workEnd: '05:00' } };
    if (path === '/api/booking/onboard/bind') {
      if (String(body.code) === '122') return { ok: false, error: 'code_conflict', conflict: true, code: '122', message: '這個編號已經啟用，且已綁定 LINE 帳號。如果是你本人，請按此聯絡主管處理。' };
      // 新編號自動加入（mock 同後端）
      return { ok: true, state: 'bound', code: String(body.code), store: body.store || '', uid: 'UmockNew', syncToken: 'mock-sync' };
    }
    if (path === '/api/booking/onboard/conflict-notify') return { ok: true, notified: true, notifyCode: '122', message: '已通知主管，請等主管處理' };
    if (path === '/api/booking/bind-progress/summary') return { ok: true, days: 7,
      currentSteps: [{ step: 'popup/shown', stepNo: 1, teachers: 2 }, { step: 'tg/joined', stepNo: 0, teachers: 1 }],
      teachers: [
        { code: '192', store: '龍山寺店', flow: 'popup', step: 'shown', stepNo: 1, env: 'ios-chrome', stuckMs: 26 * 3600000, total: 14,
          loops: [{ step: 'popup/shown', stepNo: 1, count: 6 }, { step: 'activeAuth/code-shown', stepNo: 2, count: 5 }],
          recent: [{ flow: 'popup', step: 'shown', stepNo: 1 }, { flow: 'activeAuth', step: 'code-shown', stepNo: 2 }] },
        { code: '238', store: '東門店', flow: 'tg', step: 'joined', env: 'ios-safari', stuckMs: 3 * 3600000, total: 6,
          loops: [], recent: [{ flow: 'self', step: 'tg' }, { flow: 'tg', step: 'joined' }] }] };
    if (path === '/api/booking/usage/open') return { ok: true };
    if (path === '/api/booking/startup/log') return { ok: true };
    if (path === '/api/booking/usage/stats') return { ok: true, mgr: true, today: { pv: 18, uv: 12 }, yesterday: { pv: 25, uv: 15 },
      funnel: { days: 7, reached: { login: 20, form: 9, main: 14 }, current: { login: 5, form: 2, main: 14 }, today: { login: 6, form: 3, main: 8 } },
      date: new Date().toISOString().slice(0, 10), scopeLabel: '全店', day: { pv: 18, uv: 12 },
      shift: { early: { pv: 5, uv: 4 }, late: { pv: 12, uv: 9 }, counter: { pv: 1, uv: 1 }, other: { pv: 0, uv: 0 } },
      hoursDay: [0,0,0,0,0,1,2,1,1,0,0,1,1,0,1,1,2,4,2,1,0,0,0,0],
      hours30: [0,0,0,0,0,3,6,4,5,2,1,3,4,2,3,4,6,9,5,3,1,0,0,0],
      month: new Date().toISOString().slice(0, 7),
      days: Array.from({ length: 31 }, function (_, i) { return { pv: i < 26 ? 8 + (i % 7) : 0, uv: i < 26 ? 6 + (i % 5) : 0 }; }),
      stores: [{ store: '龍山寺店', pv: 12, uv: 8, people: [
        { code: '122', count: 2, times: ['08:17', '17:05'], ua: 'iPhone Safari', browser: 'Safari', screenW: 390, screenH: 844, dpr: 3, env: 'ios-safari', theme: 'snow', themeDefault: true },
        { code: '192', count: 3, times: ['08:17', '12:40', '17:05'], ua: 'Android SM-S9180 Chrome', browser: 'Chrome・PWA', screenW: 360, screenH: 800, dpr: 3, env: 'android-chrome-pwa', theme: 'classic', themeDefault: false }] }] };
    if (path === '/api/booking/pair-code') return { ok: true, code: code() || '122', pairCode: '01224839', formatted: '0122 4839' };
    if (path === '/api/booking/teacher/list') {
      var today = new Date(); var iso = function (d) { return d.toISOString().slice(0, 10); };
      var d1 = iso(today), d2 = iso(new Date(Date.now() + 86400000));
      return { ok: true, code: code() || '122', store: '龍山寺店', status: st, unhandledCount: mockState.pending,
        bookings: [
          { id: 'bk1', date: d1, time: '19:00', durationMin: 70, name: '陳先生', phone: '0912345678', item: '腳底按摩 70分鐘', source: 'guest', status: 'pending' },
          { id: 'bk2', date: d2, time: '01:00', durationMin: 120, name: '王小姐', phone: '0987654321', item: '腳底+身體按摩 120分鐘', source: 'guest', status: 'pending' },
          { id: 'bk3', date: d2, time: '20:00', durationMin: 70, name: '櫃台預約', phone: '', item: '身體按摩 70分鐘', source: 'self', status: 'handled' }],
        locks: [{ date: d1, time: '21:00' }], restDates: [],
        workHours: { workStart: '17:00', workEnd: '05:00', source: 'profile' },
        slots: Array.from({ length: 24 }, function (_, i) { var m = 17 * 60 + i * 30, c = m % 1440;
          return { time: String(Math.floor(c / 60)).padStart(2, '0') + ':' + String(c % 60).padStart(2, '0'),
            label: (m === 1440 ? '24' : String(Math.floor(c / 60)).padStart(2, '0')) + ':' + String(c % 60).padStart(2, '0'),
            dayOffset: m >= 1440 ? 1 : 0 }; }),
        items: ['腳底按摩 40分鐘','身體按摩 35分鐘','腳底+身體按摩 70分鐘','腳底按摩 70分鐘','身體按摩 70分鐘','腳底按摩 110分鐘','身體按摩 110分鐘','腳底+身體按摩 120分鐘'].map(function (n) { return { name: n }; }) };
    }
    if (path === '/api/booking/teacher/add') return { ok: true, id: 'bk-mock2', conflicts: [], warning: null };
    if (path === '/api/booking/teacher/lock') return { ok: true, date: body.date, time: body.time, locked: !!body.locked };
    if (path === '/api/booking/teacher/handle' || path === '/api/booking/teacher/cancel') return { ok: true, id: body.id, unhandledCount: 1 };
    return { ok: true };
  }


  /* 主題跟隨 app-ui：snow 白雪（預設）/ card 粉紅 / classic 深色 */
  var ui = 'snow'; try { ui = localStorage.getItem('app-ui') || 'snow'; } catch (e) {}
  var TH = ui === 'card'
    ? { bg: 'linear-gradient(180deg,#fff5f9,#ffe3ef 55%,#ffd6e7)', card: 'rgba(255,255,255,.9)', text: '#4a2438', sub: '#96607c', accent: '#d6336c', line: 'rgba(214,51,108,.28)', soft: '#ffe3ef' }
    : ui === 'classic'
      ? { bg: 'linear-gradient(180deg,#111827,#030712)', card: 'rgba(31,41,55,.96)', text: '#f3f4f6', sub: '#9ca3af', accent: '#f59e0b', line: 'rgba(255,255,255,.16)', soft: 'rgba(255,255,255,.08)' }
      : { bg: 'linear-gradient(180deg,#f4faff,#dceefb 45%,#bcdcf5)', card: 'rgba(255,255,255,.88)', text: '#173a52', sub: '#5b7d94', accent: '#0b84c6', line: '#cfe3f2', soft: '#e1f2fd' };

  var style = document.createElement('style');
  style.textContent = [
    '.ch-hd .st{flex:1 1 auto;min-width:0}',
    '#bkPill{position:relative;flex:none;width:94px;height:30px;margin-left:5px;border:0;cursor:pointer;font:700 12.5px/1 -apple-system,sans-serif;border-radius:99px;padding:0;white-space:nowrap;vertical-align:middle;color:#fff;transition:background .25s ease}',
    '#bkPill.busy{background:#E53935}#bkPill.idle{background:#0077D6}',
    '#bkPill .knob{position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.25);transition:transform .25s ease}',
    '#bkPill.busy .knob{transform:translateX(64px)}',
    '#bkPill .lab{display:block;text-align:center;transition:padding .25s ease}#bkPill.idle .lab{padding-left:27px}#bkPill.busy .lab{padding-right:27px}',
    '#bkGear{display:inline-flex;align-items:center;margin-left:auto;border:0;cursor:pointer;font-size:13px;line-height:1;border-radius:99px;padding:5px 6px;background:' + TH.soft + ';color:' + TH.accent + ';vertical-align:middle}',
    '.bkDot{position:absolute;top:6px;right:10px;width:11px;height:11px;border-radius:50%;background:#e63946;border:2px solid #fff;pointer-events:none;z-index:2}',
    '#bkOverlay{position:fixed;inset:0;z-index:99995;overflow-y:auto;background:' + TH.bg + ';color:' + TH.text + ';font-family:-apple-system,BlinkMacSystemFont,sans-serif;padding:16px 18px calc(env(safe-area-inset-bottom,0px) + 28px)}',
    '#bkOverlay .top{display:flex;justify-content:space-between;align-items:center;max-width:460px;margin:0 auto}',
    '#bkOverlay .brand{font-size:19px;font-weight:800}#bkOverlay .brand span{color:' + TH.sub + ';font-size:13px;font-weight:500}',
    '#bkOverlay .x{border:0;background:' + TH.card + ';color:' + TH.text + ';width:34px;height:34px;border-radius:50%;font-size:16px;cursor:pointer}',
    '#bkOverlay .card{background:' + TH.card + ';border:1px solid ' + TH.line + ';border-radius:20px;padding:16px;box-shadow:0 6px 20px rgba(70,130,180,.16);margin:14px auto 0;max-width:460px}',
    '#bkOverlay h1{font-size:23px;margin:0}#bkOverlay .sub{color:' + TH.sub + ';font-size:13.5px;margin-top:4px;line-height:1.5}',
    '#bkOverlay .btn{display:block;width:100%;border:0;cursor:pointer;background:' + TH.accent + ';color:#fff;text-align:center;font-size:16.5px;font-weight:700;border-radius:16px;padding:14px;margin-top:12px;text-decoration:none;box-sizing:border-box}',
    '#bkOverlay .btn.green{background:#06c755}#bkOverlay .btn.dc{background:#5865f2}#bkOverlay .btn.ghost{background:transparent;color:' + TH.accent + ';border:1.5px solid ' + TH.line + '}#bkOverlay .btn.ghostDc{background:transparent;color:#4338ca;border:1.5px solid #c7d2fe}#bkOverlay .btn:disabled{opacity:.55;cursor:default}',
    '#bkOverlay .code{font-size:46px;font-weight:900;letter-spacing:8px;color:' + TH.accent + ';text-align:center;margin:6px 0;font-variant-numeric:tabular-nums}',
    '#bkOverlay .count{color:#c81e2b;font-size:14px;font-weight:700;text-align:center}',
    '#bkOverlay .lbl{color:' + TH.sub + ';font-size:13px;letter-spacing:2px;text-align:center}',
    '#bkOverlay .qrwrap{text-align:center;margin-top:10px}#bkOverlay .qrwrap img{width:150px;height:150px;background:#fff;border-radius:10px;padding:6px}',
    '#bkOverlay .qrcap{font-size:13px;color:' + TH.sub + ';margin-top:6px;line-height:1.5}',
    '#bkOverlay .step{display:flex;gap:12px;margin-top:13px;align-items:flex-start}',
    '#bkOverlay .num{flex:none;width:26px;height:26px;border-radius:50%;background:' + TH.accent + ';color:#fff;font-weight:800;font-size:14px;display:flex;align-items:center;justify-content:center}',
    '#bkOverlay .num.done{background:#06c755}#bkOverlay .num.wait{background:#c7d8e6;color:#5b7d94}',
    '#bkOverlay .step b{font-size:15.5px;display:block}#bkOverlay .step span{color:' + TH.sub + ';font-size:13px;line-height:1.45;display:block}',
    '#bkOverlay .tag{display:inline-block;background:' + TH.soft + ';color:' + TH.accent + ';font-size:12px;font-weight:700;line-height:1.4;border-radius:99px;padding:3px 10px}',
    '#bkOverlay .linkbox{background:' + TH.soft + ';border:1.5px dashed ' + TH.line + ';border-radius:14px;padding:12px;font-size:13.5px;word-break:break-all;color:' + TH.accent + ';font-weight:600;margin-top:10px}',
    '#bkOverlay .note{background:#fff8e1;border:1px solid #ffe082;color:#6b5410;border-radius:14px;padding:11px 13px;font-size:13px;line-height:1.5;margin:12px auto 0;max-width:460px}',
    '#bkOverlay .err{color:#c81e2b;font-size:13px;text-align:center;margin-top:10px;min-height:16px}',
    '#bkOverlay .card.white{background:#fff}',
    '#bkOverlay .nav{display:flex;align-items:flex-start;margin:14px 2px 4px}',
    '#bkOverlay .nav .n{flex:1;text-align:center;position:relative}',
    '#bkOverlay .nav .n:before{content:"";position:absolute;top:13px;left:-50%;width:100%;height:3px;background:#c7d8e6;z-index:0}',
    '#bkOverlay .nav .n:first-child:before{display:none}',
    '#bkOverlay .nav .n.done:before{background:#06c755}#bkOverlay .nav .n.cur:before{background:' + TH.accent + '}',
    '#bkOverlay .nav .dot{position:relative;z-index:1;width:26px;height:26px;margin:0 auto;border-radius:50%;background:#c7d8e6;color:#5b7d94;font-weight:800;font-size:14px;display:flex;align-items:center;justify-content:center}',
    '#bkOverlay .nav .n.cur .dot{background:' + TH.accent + ';color:#fff;box-shadow:0 0 0 5px ' + TH.soft + '}',
    '#bkOverlay .nav .n.done .dot{background:#06c755;color:#fff}',
    '#bkOverlay .nav .lab{font-size:12px;color:' + TH.sub + ';margin-top:5px;font-weight:600}',
    '#bkOverlay .nav .n.cur .lab{color:' + TH.accent + ';font-weight:800}#bkOverlay .nav .n.done .lab{color:#06a34a}',
    '#bkOverlay .collapse{display:flex;justify-content:space-between;align-items:center;cursor:pointer;background:none;border:0;width:100%;padding:0;color:' + TH.text + ';font:inherit;text-align:left}',
    '#bkOverlay .collapse .ok{color:#06a34a;font-weight:800;font-size:14px}',
    '#bkOverlay .collapse .chev{color:' + TH.sub + ';font-size:18px;margin-left:8px}',
    '#bkOverlay .inp{display:block;width:100%;box-sizing:border-box;border:1.5px solid ' + TH.line + ';border-radius:14px;padding:13px;font-size:22px;font-weight:800;letter-spacing:6px;text-align:center;color:' + TH.text + ';background:#fff;margin-top:12px}',
    '#bkOverlay .dlrow{display:flex;gap:10px;margin-top:12px}#bkOverlay .dlrow .btn{flex:1;margin-top:0;font-size:14.5px;padding:12px 6px}',
    '#bkOverlay .notice{background:' + TH.soft + ';border:1px solid ' + TH.line + '}',
    '#bkOverlay .notice h2{font-size:17px;margin:0 0 10px;color:' + TH.accent + '}',
    '#bkOverlay .notice p{font-size:14.5px;line-height:1.75;margin:0 0 12px;color:' + TH.text + '}',
    '#bkOverlay .notice p:last-child{margin-bottom:0}',
    '#bkOverlay .sec{display:flex;align-items:center;gap:8px;max-width:460px;margin:16px auto 0;font-size:16px}',
    '#bkOverlay .badge{background:#e63946;color:#fff;font-size:12px;font-weight:700;border-radius:99px;padding:2px 9px}',
    '#bkOverlay .bk{display:flex;align-items:center;gap:10px;background:' + TH.card + ';border:1px solid ' + TH.line + ';border-radius:16px;padding:12px 14px;margin:10px auto 0;max-width:460px;box-sizing:border-box;flex-wrap:wrap;box-shadow:0 3px 10px rgba(70,130,180,.10)}',
    '#bkOverlay .bk .dbadge{flex:none;width:50px;text-align:center;border:1px solid ' + TH.line + ';border-radius:10px;overflow:hidden;background:#fff;color:#173a52}',
    '#bkOverlay .bk .dbadge .mo{display:block;background:#e63946;color:#fff;font-size:12px;font-weight:800;padding:2px 0}',
    '#bkOverlay .bk .dbadge .dy{display:block;font-size:26px;font-weight:900;line-height:1.25}',
    '#bkOverlay .bk .tm{flex:none;text-align:center;font-size:17px;font-weight:800;color:' + TH.accent + ';font-variant-numeric:tabular-nums;line-height:1.25}',
    '#bkOverlay .bk .tm .sep{display:block;color:' + TH.sub + ';font-size:12px;font-weight:500;line-height:1}',
    '#bkOverlay .bk .who{flex:1 1 150px;min-width:0}',
    '#bkOverlay .bk .who .r1{display:flex;align-items:center;gap:6px;font-size:15.5px;white-space:nowrap;font-weight:800}',
    '#bkOverlay .bk .who .r2{display:flex;align-items:center;gap:5px;margin-top:5px;font-size:13.5px;white-space:nowrap;color:' + TH.text + ';flex-wrap:wrap}',
    '#bkOverlay .bk .who svg{flex:none;color:' + TH.sub + '}',
    '#bkOverlay .bk .who .ph{font-variant-numeric:tabular-nums;font-weight:700}',
    '#bkOverlay .bk .pend{color:#c81e2b;font-size:12.5px;font-weight:700}',
    '#bkOverlay .bk .who .r3{display:flex;align-items:center;justify-content:space-between;margin-top:8px}',
    '#bkOverlay .bk .r3 .acts2{display:flex;gap:6px;align-items:center}',
    '#bkOverlay .bk .tag{flex:none}',
    '#bkOverlay .bk button.tag{border:0;cursor:pointer;font-size:12px;font-weight:700;line-height:1.4;padding:3px 10px}',
    '#bkOverlay .wkrow{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px}',
    '#bkOverlay .wkrow b{font-size:17px}',
    '#bkOverlay .wkSwitch{position:relative;flex:none;width:176px;height:48px;border:0;cursor:pointer;border-radius:99px;padding:0;color:#fff;font:700 17px/1 -apple-system,sans-serif;transition:background .25s ease}',
    '#bkOverlay .wkSwitch.busy{background:#E53935}#bkOverlay .wkSwitch.idle{background:#0077D6}',
    '#bkOverlay .wkSwitch .knob{position:absolute;top:4px;left:4px;width:40px;height:40px;border-radius:50%;background:#fff;box-shadow:0 1px 5px rgba(0,0,0,.25);transition:transform .25s ease}',
    '#bkOverlay .wkSwitch.busy .knob{transform:translateX(128px)}',
    '#bkOverlay .wkSwitch .lab{display:block;text-align:center;transition:padding .25s ease}#bkOverlay .wkSwitch.idle .lab{padding-left:44px}#bkOverlay .wkSwitch.busy .lab{padding-right:44px}',
    '#bkOverlay .dates{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px}',
    '#bkOverlay .date{flex:none;border:1.5px solid ' + TH.line + ';background:transparent;color:' + TH.text + ';border-radius:14px;padding:8px 10px;font-size:13px;cursor:pointer;text-align:center}',
    '#bkOverlay .date b{display:block;font-size:15px}#bkOverlay .date small{display:block;color:#c81e2b;font-size:11px}',
    '#bkOverlay .date.on{background:' + TH.accent + ';border-color:' + TH.accent + ';color:#fff}#bkOverlay .date.on small{color:#fff}',
    '#bkOverlay .date.off{opacity:.45}',
    '#bkOverlay .times{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}',
    '#bkOverlay .t{border:1.5px solid ' + TH.line + ';background:transparent;color:' + TH.text + ';border-radius:14px;padding:10px 2px;font-size:15px;font-weight:700;cursor:pointer}',
    '#bkOverlay .t small{display:block;font-size:11px;font-weight:600;color:' + TH.sub + '}',
    '#bkOverlay .t.lock{background:' + TH.accent + ';border-color:' + TH.accent + ';color:#fff}#bkOverlay .t.lock small{color:#fff}',
    '#bkOverlay .t.off{opacity:.4;cursor:default}',
    '#bkOverlay .row{display:flex;gap:8px}#bkOverlay .row>*{flex:1;min-width:0}',
    '#bkOverlay .card input,#bkOverlay .card select{width:100%;box-sizing:border-box;border:1.5px solid ' + TH.line + ';border-radius:12px;padding:11px;font-size:15px;color:' + TH.text + ';background:#fff}',
    '#bkOverlay .card label{font-size:14px;font-weight:700;display:block;margin-bottom:10px}',
    '#bkOverlay .custhits{margin:-2px 0 8px}',
    '#bkOverlay .custhit{display:flex;justify-content:space-between;align-items:center;gap:10px;width:100%;box-sizing:border-box;border:1.5px solid '+TH.line+';background:'+TH.soft+';color:'+TH.text+';border-radius:12px;padding:11px 13px;font-size:15px;cursor:pointer;margin-top:6px;text-align:left}',
    '#bkOverlay .custhit b{color:'+TH.accent+';font-variant-numeric:tabular-nums;white-space:nowrap}',
    '#bkOverlay .custhit span{font-weight:700}',

    '#bkOverlay .oaSec{font-size:13px;font-weight:800;color:'+TH.sub+';margin:16px 2px 7px}',
    '#bkOverlay .oaBox{border:1.5px solid '+TH.line+';border-radius:16px;padding:13px 14px;margin-top:10px;background:rgba(255,255,255,.45)}',
    '#bkOverlay .oaBox.sel{border-color:#0284c7;background:rgba(224,242,254,.55)}',
    '#bkOverlay .oaBox.on{border-color:#06c755;background:rgba(240,253,244,.75)}#bkOverlay .oaBox.dc{border-color:#5865f2}',
    '#bkOverlay .oaRow{display:flex;align-items:flex-start;gap:10px}#bkOverlay .oaGrow{flex:1;min-width:0}',
    '#bkOverlay .oaT{font-size:16px;font-weight:850}#bkOverlay .oaBadge{flex:none;font-size:11px;font-weight:800;padding:3px 9px;border-radius:99px;background:#e0f2fe;color:#0369a1}',
    '#bkOverlay .oaBadge.g{background:#dcfce7;color:#15803d}#bkOverlay .oaBadge.y{background:#fef3c7;color:#b45309}#bkOverlay .oaBadge.p{background:#e0e7ff;color:#4338ca}',
    '#bkOverlay .oaNav .lab{font-size:10.5px;line-height:1.35}',
    '#bkOverlay .oaPick{display:flex;align-items:center;gap:10px;width:100%;box-sizing:border-box;text-align:left;cursor:pointer;font:inherit;color:inherit}',
    '#bkOverlay .oaChev{flex:none;font-size:26px;font-weight:800;color:#0284c7;line-height:1}',
    '#bkOverlay .oaTable{width:100%;border-collapse:collapse;font-size:12.5px;line-height:1.55;margin-top:6px}',
    '#bkOverlay .oaTable td,#bkOverlay .oaTable th{padding:7px 5px;border-bottom:1px solid '+TH.line+';text-align:left;vertical-align:top}',
    '#bkOverlay .oaTable th{color:'+TH.sub+';font-size:11.5px}',
    '#bkOverlay .oaChan{table-layout:fixed}#bkOverlay .oaChan td:first-child,#bkOverlay .oaChan th:first-child{width:36%;word-break:keep-all;overflow-wrap:anywhere}',
    '#bkOverlay .oaFld{font-family:ui-monospace,monospace;font-size:12px;font-weight:750;word-break:break-word}',
    '#bkOverlay .oaWhy{font-size:11px;color:'+TH.sub+';line-height:1.5}',
    '#bkOverlay .oaTgl{display:inline-block;font-size:11px;font-weight:800;padding:2px 8px;border-radius:99px;white-space:nowrap}',
    '#bkOverlay .oaTgl.on{background:#dcfce7;color:#15803d}#bkOverlay .oaTgl.off{background:#fee2e2;color:#b91c1c}',
    '#bkOverlay .oaTgl.opt{background:#fef3c7;color:#b45309}#bkOverlay .oaTgl.no{background:#f1f5f9;color:#64748b}',
    '#bkOverlay .oaInputWrap{display:flex;gap:8px;align-items:stretch;margin-top:5px}',
    '#bkOverlay .oaInputWrap input{flex:1;min-width:0;font-family:ui-monospace,monospace;font-size:13px}',
    '#bkOverlay .oaPaste{flex:none;border:0;border-radius:12px;padding:0 13px;background:#e0f2fe;color:#0369a1;font-weight:800;cursor:pointer}',
    '#bkOverlay .oaWhere{font-size:11.5px;color:#0369a1;margin-top:4px;line-height:1.5}',
    '#bkOverlay .oaGood{background:#f0fdf4;border:1px solid #bbf7d0;border-radius:14px;padding:11px 13px;font-size:13px;line-height:1.65;color:#166534;margin-top:12px}',
    '#bkOverlay .oaQr{width:150px;height:150px;margin:14px auto 6px;border:1.5px dashed '+TH.line+';border-radius:16px;background:#fff;color:'+TH.sub+';display:flex;align-items:center;justify-content:center;text-align:center;font-size:13px;line-height:1.6;padding:12px;box-sizing:border-box}',
    '#bkOverlay .oaFlow{display:flex;align-items:center;gap:5px;text-align:center;font-size:11.5px;line-height:1.5;margin-top:9px}',
    '#bkOverlay .oaFlow .f{flex:1;background:'+TH.soft+';border-radius:11px;padding:9px 3px}#bkOverlay .oaFlow .hl{background:#dcfce7;color:#166534;font-weight:800}',
    '#bkOverlay .oaFlow .arr{color:'+TH.sub+';font-weight:800}',
    '#bkOverlay .warn{background:#fff3e0;border:1px solid #ffcc80;color:#7a4a00;border-radius:14px;padding:10px 13px;font-size:13px;margin:10px auto 0;max-width:460px;box-sizing:border-box}'
  ].join('');
  document.head.appendChild(style);

  var state = { busy: null, since: '', pending: 0, ready: false };
  var pill = null, gear = null;

  var pillRenderedKey = '';
  function renderPill() {
    if (!pill) return;
    var busy = !!state.busy;
    /* v1.14-089:innerHTML 重寫會觸發自己的 MutationObserver→無限迴圈凍結主執行緒(卡骨架)。
       狀態/語言沒變就不重寫。 */
    var key = (busy ? '1' : '0') + '|' + (isVi() ? 'vi' : 'zh') + '|' + (state.since || '');
    if (key === pillRenderedKey && pill.childNodes.length) return;
    pillRenderedKey = key;
    pill.className = busy ? 'busy' : 'idle'; pill.id = 'bkPill';
    pill.innerHTML = '<span class="knob"></span><span class="lab">' + (busy ? tx('做事中', 'Đang làm') : tx('沒做事', 'Không làm')) + '</span>';
    pill.setAttribute('aria-label', busy ? tx('做事中，點一下切換為沒做事', 'Đang làm, bấm để chuyển sang không làm') : tx('沒做事，點一下切換為做事中', 'Không làm, bấm để chuyển sang đang làm'));
    pill.title = busy && state.since ? tx('自 ', 'Từ ') + state.since + tx(' 開始，點一下切換', ', bấm để chuyển') : tx('點一下切換做事中／沒做事', 'Bấm để chuyển đang làm / không làm');
  }
  function renderBadge() {
    var btns = document.querySelectorAll('.ch-fb');
    for (var i = 0; i < btns.length; i++) {
      var t = btns[i].textContent || '';
      if (t.indexOf('自約') === -1 && t.indexOf('Lịch hẹn') === -1) continue;
      if (getComputedStyle(btns[i]).position === 'static') btns[i].style.position = 'relative';
      var dot = btns[i].querySelector('.bkDot');
      if (state.pending > 0 && !dot) { dot = document.createElement('span'); dot.className = 'bkDot'; btns[i].appendChild(dot); }
      if (!(state.pending > 0) && dot) dot.remove();
      if (!btns[i].dataset.bkPendingHook) {
        btns[i].dataset.bkPendingHook = '1';
        /* 右側自約改老點預約頁：攔截原自約清單，改開預約頁（紅點保留） */
        btns[i].addEventListener('click', function (e) {
          e.preventDefault(); e.stopPropagation();
          openSettings();
        }, true);
      }
    }
  }
  function refreshStatus() {
    if (!code()) return;
    api('/api/booking/teacher/status', {}).then(function (j) {
      state.busy = !!(j.status && j.status.busy); state.since = (j.status && j.status.sinceText) || ''; state.pending = Number(j.unhandledCount) || 0; state.ready = !!j.bookingReady;
      renderPill(); renderBadge();
    }).catch(function () { /* 後端未上線時不打擾首頁，維持上次顯示 */ });
  }
  function toggle() {
    if (!code()) { alert(tx('請先設定老師編號', 'Vui lòng cài mã giáo viên trước')); return; }
    doToggle(); /* 未綁定也能直接切，狀態以編號存 D1，綁定後延續 */
  }
  function doToggle() {
    if (state.busy === null) state.busy = false;
    var next = !state.busy, prev = state.busy, prevSince = state.since;
    state.busy = next; state.since = next ? state.since : ''; renderPill();
    api('/api/booking/teacher/status/set', { busy: next }).then(function (j) {
      state.busy = !!(j.status && j.status.busy); state.since = (j.status && j.status.sinceText) || ''; renderPill();
    }).catch(function () { state.busy = prev; state.since = prevSince; renderPill(); alert(tx('狀態切換失敗，請檢查網路後再試', 'Chuyển trạng thái thất bại, vui lòng kiểm tra mạng rồi thử lại')); });
  }
  function inject() {
    var cd = document.querySelector('.ch-hd button.cd');
    if (cd && !document.getElementById('bkPill')) {
      pill = document.createElement('button'); pill.type = 'button'; pill.id = 'bkPill';
      pill.addEventListener('click', function (e) { e.stopPropagation(); toggle(); });
      cd.parentNode.insertBefore(pill, cd.nextSibling);
      gear = document.createElement('button'); gear.type = 'button'; gear.id = 'bkGear'; gear.textContent = '⚙';
      gear.title = tx('預約設定', 'Cài đặt đặt lịch'); gear.setAttribute('aria-label', gear.title);
      gear.addEventListener('click', function (e) { e.stopPropagation(); openSettings(true); });
      pill.parentNode.insertBefore(gear, pill); /* ⚙ 在狀態左邊，狀態置右 */
      renderPill(); refreshStatus();
    }
    renderBadge();
  }
  new MutationObserver(function () { inject(); renderPill(); }).observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState !== 'loading') inject(); else document.addEventListener('DOMContentLoaded', inject);
  setInterval(refreshStatus, 60000);

  /* ── 預約設定 overlay（p10 入口 / p11 步驟1-2 / p12 步驟3 / p13 給客人綁定）── */
  var overlay = null, pollTimer = null, countTimer = null, bind = {}, pair = {}, claimToken = '';
  var selfStarted = false, selfExpanded = false, pendingCode = null, codeGenerating = false;
  var tgCodeSent = false, tgCodeBusy = false, lineBackupOpen = false;
  var tgJoinClicked = false, tgCheckUntil = 0, tgCheckMsg = '', tgCheckTimer = null;
  var dcJoinClicked = false, dcCheckMsg = '', dcCodeSent = false, dcCodeBusy = false; var dcCodeInputVal = '';
  function fmtPair(c) { c = String(c || '').replace(/\s/g, ''); return c.length === 8 ? c.slice(0, 4) + ' ' + c.slice(4) : c; }
  function copyText(t, btn) {
    function done() { if (btn) { var o = btn.textContent; btn.textContent = tx('已複製 ✓', 'Đã sao chép ✓'); setTimeout(function () { btn.textContent = o; }, 1500); } }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done).catch(function () { fallback(); });
    else fallback();
    function fallback() { var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) {} ta.remove(); done(); }
  }
  function qrHtml(url, cap) {
    if (url) return '<div class="qrwrap"><img alt="QRcode" src="' + esc(url) + '"><div class="qrcap">' + cap + '</div></div>';
    return '<div class="qrcap" style="margin-top:10px">' + cap + '</div>';
  }

  function noticeHtml() {
    var vi = isVi();
    var paras = vi ? [
      'Gần đây có thêm trang đặt lịch cho khách quen. Trang đặt lịch không mở cho tất cả khách, vì quầy lễ tân sẽ không chủ động xác nhận giúp. Sau khi khách quen để lại tin nhắn muốn đặt lịch, giáo viên vẫn cần tự xác nhận với quầy lễ tân xem thời gian khách muốn đặt có được không.',
      'Chủ yếu là trang đặt lịch khách quen này dùng để giáo viên mỗi ngày trước khi vào ca hỏi quầy lễ tân hôm nay có khách quen nào không, nếu có thì ghi lại thời gian và liệu trình của khách quen, nhập vào trang đặt lịch này. Ngoài ra giáo viên nhập thêm thông tin ngày nghỉ của mình, như vậy khách quen có thể xem trên trang: 1. Hôm nay bạn có đi làm không 2. Lát nữa bạn có nhận khách được không',
      'Tất nhiên việc có nhận được hay không là không chắc chắn, ít nhất những khung giờ chắc chắn không nhận được sẽ chuyển thành màu xám, không chọn được.',
      'Khách quen chỉ cần mở trang, chọn thời gian và liệu trình mình muốn, rồi gửi đi. Giáo viên làm xong việc, xác nhận với quầy lễ tân rồi có thể trả lời khách là được hay không được, hoặc thời gian quầy lễ tân cho phép.',
      'Trang đặt lịch khách quen tuy không thể đặt lịch tức thời, nhưng ít nhất giảm bớt việc khách quen mỗi lần muốn đến đều phải hỏi: hôm nay bạn có đi làm không, lát nữa đến được không. Trang này cho khách một xác nhận sơ bộ và cung cấp thời gian khách muốn đến.',
      'Ngoài ra ở góc phải trên của trang ghi số ca, có thêm trạng thái Đang làm / Không làm. Khi được gọi đi làm mà chưa biết liệu trình, bạn cũng có thể nhanh chóng ghi chú là mình đang làm. Khách quen khi đặt lịch cũng thấy được trạng thái của bạn, biết bạn đang làm thì biết bạn không thể trả lời ngay, nếu gấp thì gọi cho quầy lễ tân là nhanh nhất.',
      'Vì vậy, trang đặt lịch khách quen là giáo viên đưa mã ghép cặp cho khách, khách mới đặt được bạn. Không có mã ghép cặp, khách không thể chỉ định bạn. Ngoài ra, thông báo trả lời qua LINE, bản miễn phí có giới hạn, nên thông báo đặt lịch của khách quen gửi cho giáo viên, tôi dự định dùng một APP khác. Vì vậy, để APP có thể thông báo đến bạn, cần thực hiện liên kết. Quy trình liên kết tôi đã thử đi thử lại nhiều lần, chắc là không có vấn đề gì, có vấn đề gì cứ nhắn cho tôi.'
    ] : [
      '最近增加老點預約頁，預約頁沒有要開放給所有客人，因為櫃台這裡不會主動幫忙確認，所以老點留下要預約的訊息後，還是要老師自己跟櫃台確認老點要預約時間是否可行。',
      '主要是這個老點預約頁面，是在老師每天上班前跟櫃台問一下今天有無老點，有的話把記下老點的時間及課程，輸入在這個老點預約頁面，另外老師再輸入自己的休假資料，這樣一來，老點就能從頁面上看到 1.你今天有沒有上班 2.等下你能不能接',
      '當然能不能接是不確定的 至少有確定不能接的時段會直接變成灰色不能選',
      '老點只要打開 選他要的時間 課程 送出 ，老師做完事後跟櫃台確認後 就能傳給他 ok或不ok 或櫃台給可以的時間',
      '老點預約頁面雖無法做到即時的預約，但至少能減少老點每次要來的時候，問的 你今天有上班嗎 等下能去嗎 能有一個初步的確認 並提供他要來的時間',
      '另外在支數記錄的頁面右上角 新增了 做事中/沒做事 這在叫你使事時，不知道課程時，也能快速的註記你在做事，老點在預約時也能看見你的狀態，知道你在做事 就知道沒辦法立即回應，急的話打給櫃台是最快的。',
      '所以，老點預約頁面，是老師給客人配對碼，客人才能約到你，沒配對碼，客人沒辦法指定你，另外，line回覆的通知，免費版本是有限制的，所以老師收到老點的預約通知，我打算用另外一套APP，所以，APP要能通知到你，要進行綁定作業，綁定流程我反覆試了好幾次，應該是沒什麼問題，有問題可以留言給我'
    ];
    return '<div class="card notice"><h2>' + (vi ? 'Giới thiệu trang đặt lịch khách quen' : '老點預約頁面說明') + '</h2>' +
      paras.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') + '</div>';
  }
  var scrollToSettings = false;
  function openSettings(toSettings) {
    if (overlay) return;
    scrollToSettings = !!toSettings;
    /* 重進續走：先讀暫存恢復每一步，過期的碼不恢復（之後重產） */
    var _bp = bpRead() || {}, _bs = _bp.steps || {};
    selfStarted = !!(_bs.self && _bs.self.started);
    selfExpanded = !!(_bs.self && _bs.self.expanded);
    pendingCode = (_bs.lineBackup && _bs.lineBackup.pendingCode && _bs.lineBackup.pendingCode.expiresAt > Date.now())
      ? _bs.lineBackup.pendingCode : null;
    claimToken = pendingCode ? ((_bs.lineBackup && _bs.lineBackup.claimToken) || '') : '';
    codeGenerating = false;
    tgCodeSent = !!(_bs.device && _bs.device.codeSent && _bs.device.expiresAt > Date.now());
    tgCodeBusy = false;
    lineBackupOpen = !!((_bs.lineBackup && _bs.lineBackup.open) || pendingCode);
    tgJoinClicked = !!(_bs.tg && _bs.tg.joinClicked);
    tgCheckMsg = (_bs.tg && _bs.tg.checkMsg) || '';
    tgCheckUntil = (_bs.tg && _bs.tg.checkUntil) || 0;
    if (_bs.tg && _bs.tg.inviteExpiresAt > Date.now()) {
      bind.tgInviteUrl = _bs.tg.inviteUrl || ''; bind.tgManualCode = _bs.tg.manualCode || '';
      bind.tgInviteExpiresAt = _bs.tg.inviteExpiresAt;
    }
    bpStep('settings', { open: true, step: selfDone() ? 'booking' : 'bind-self' });
    bkData = null; bkLockDate = ''; bkShowAdd = false; bkLoading = false; oaStep = 0;
    overlay = document.createElement('div'); overlay.id = 'bkOverlay';
    /* 自約＝老點預約頁：未綁設備前只顯示綁自己設備頁；綁自己完成後上方是預約頁，
       原設定頁（綁自己收合／給客人綁定／LINE 備份／說明）收到預約頁最下面。 */
    overlay.innerHTML =
      '<div class="top"><div class="brand">' + tx('雲心閣', 'Yun Xin Ge') + ' <span>' + tx('養生會館', 'Trung tâm dưỡng sinh') + '</span></div>' +
      '<div style="display:flex;align-items:center;gap:10px"><b style="color:' + TH.accent + '">#' + esc(code() || '—') + '</b>' +
      '<button class="x" id="bkClose" aria-label="' + tx('關閉', 'Đóng') + '">✕</button></div></div>' +
      '<div id="bkBooking"><div class="card"><div class="sub">' + tx('載入中…', 'Đang tải…') + '</div></div></div>' +
      '<div id="bkSettingsWrap" style="display:none">' +
      '<div class="card" id="bkSettingsHead"><h1>' + tx('老點預約設定（測試版）', 'Cài đặt đặt lịch khách quen (bản thử)') + '</h1><div class="sub">' + tx('客人透過 LINE 官方帳號預約，<b>不用加老師私人 LINE</b>。', 'Khách đặt lịch qua tài khoản LINE chính thức, <b>không cần thêm LINE riêng của giáo viên</b>.') + '</div></div>' +
      '<div class="card" id="bkToggleCard" style="display:none"><div id="bkToggle"></div></div>' +
      '<div class="card white" id="bkSelfCard"><div id="bkSelf"></div></div>' +
      '<div class="card" id="bkPairCard" style="display:none"><span class="tag">' + tx('給客人綁定', 'Liên kết cho khách') + '</span><div id="bkPair"></div></div>' +
      '<div class="card" id="bkOaCard"><div id="bkOa"></div></div>' +
      '<div class="card" id="bkLineCard"><div id="bkLine"></div></div>' +
      '<div id="bkNoticeWrap">' + noticeHtml() + '</div>' +
      '<div class="card" id="bkBpCard"><span class="tag">' + tx('綁定進度（主管）', 'Tiến độ liên kết (quản lý)') + '</span>' +
      '<div class="sub" style="margin:8px 0">' + tx('查看每位老師綁定卡在哪一步、哪一步一直循環（近 7 天）。僅主管可看。', 'Xem mỗi giáo viên đang kẹt ở bước liên kết nào, bước nào lặp lại (7 ngày gần nhất). Chỉ quản lý xem được.') + '</div>' +
      '<button class="btn" id="bkBpLoad">' + tx('載入綁定進度', 'Tải tiến độ liên kết') + '</button><div id="bkBpList"></div></div>' +
      '</div>' +
      '<div class="err" id="bkErr"></div>';
    document.body.appendChild(overlay);
    document.getElementById('bkClose').addEventListener('click', closeSettings);
    loadBindStatus(); loadPair(); renderLineBackup(); renderOwnOa();
    var bpBtn = document.getElementById('bkBpLoad');
    if (bpBtn) bpBtn.addEventListener('click', loadBindProgress);
    pollTimer = setInterval(loadBindStatus, 3000);
  }
  /* 頁面模式：未綁自己完成＝綁自己設備頁（只留綁定卡）；完成＝預約頁＋設定在最下面 */
  function applyPageMode() {
    if (!overlay) return;
    var done = selfDone();
    var booking = document.getElementById('bkBooking');
    var wrap = document.getElementById('bkSettingsWrap');
    if (!booking || !wrap) return;
    wrap.style.display = '';
    var head = document.getElementById('bkSettingsHead');
    var line = document.getElementById('bkLineCard');
    var notice = document.getElementById('bkNoticeWrap');
    var bpCard = document.getElementById('bkBpCard');
    var oaCard = document.getElementById('bkOaCard');
    var toggleCard = document.getElementById('bkToggleCard');
    var selfCard = document.getElementById('bkSelfCard');
    var pairCard = document.getElementById('bkPairCard');
    if (typeof oaStep !== 'undefined' && oaStep > 0) {
      /* 進自建官方帳號流程：整頁全換，只留流程（頂列關閉鈕保留） */
      booking.style.display = 'none';
      if (head) head.style.display = 'none';
      if (line) line.style.display = 'none';
      if (notice) notice.style.display = 'none';
      if (bpCard) bpCard.style.display = 'none';
      if (toggleCard) toggleCard.style.display = 'none';
      if (selfCard) selfCard.style.display = 'none';
      if (pairCard) pairCard.style.display = 'none';
      if (oaCard) oaCard.style.display = '';
      return;
    }
    if (done) {
      if (selfCard) selfCard.style.display = 'none'; /* 綁定自己在自建流程最後一步（Chuan 2026-12-27 移除重複第 4 步）；未完成者仍顯示獨立卡 */
      if (pairCard) pairCard.style.display = 'none'; /* 給客人綁定先隱藏（Chuan 2026-12-27） */
      booking.style.display = '';
      if (head) head.style.display = '';
      if (line) line.style.display = '';
      if (notice) notice.style.display = '';
      if (bpCard) bpCard.style.display = '';
      if (oaCard) oaCard.style.display = '';
      if (toggleCard) toggleCard.style.display = '';
      renderBookingToggle();
      if (!bkData && !bkLoading) loadTeacherPage();
      if (scrollToSettings) {
        scrollToSettings = false;
        setTimeout(function () { var w = document.getElementById('bkSettingsWrap'); if (w) w.scrollIntoView({ behavior: 'smooth' }); }, 350);
      }
    } else {
      booking.style.display = 'none';
      if (head) head.style.display = 'none';
      if (line) line.style.display = 'none';
      if (notice) notice.style.display = 'none';
      if (bpCard) bpCard.style.display = 'none';
      if (oaCard) oaCard.style.display = 'none';
      if (toggleCard) toggleCard.style.display = 'none';
    }
  }
  /* 老點預約開關（Chuan 2026-12-26）：完成綁定後才顯示；關閉後客人點名片
     預約顯示未開放預約（後端 booking_closed 擋送出/配對）。 */
  var bkToggleBusy = false;
  function renderBookingToggle() {
    var el = document.getElementById('bkToggle'); if (!el || !selfDone()) return;
    var on = bind.bookingEnabled !== false;
    if (el.dataset.state === String(on) && !bkToggleBusy) return;
    el.dataset.state = String(on);
    el.innerHTML = '<span class="tag">' + tx('老點預約開關', 'Công tắc đặt lịch khách quen') + '</span>' +
      '<div style="display:flex;align-items:center;gap:12px;margin-top:10px">' +
      '<div style="flex:1"><div style="font-weight:800;font-size:17px">' +
      (on ? tx('開放預約中', 'Đang mở đặt lịch') : tx('已關閉預約', 'Đã tắt đặt lịch')) + '</div>' +
      '<div class="sub">' + (on
        ? tx('客人點名片上的預約可以送出預約需求。', 'Khách bấm đặt lịch trên danh thiếp có thể gửi yêu cầu.')
        : tx('客人點名片上的預約會顯示「未開放預約」，無法送出。', 'Khách bấm đặt lịch trên danh thiếp sẽ thấy “Chưa mở đặt lịch”, không gửi được.')) +
      '</div></div>' +
      '<button type="button" id="bkToggleBtn" aria-pressed="' + on + '" style="flex:none;width:104px;height:44px;border:0;border-radius:999px;cursor:pointer;color:#fff;font-weight:800;font-size:15px;background:' + (on ? '#15803d' : '#94a3b8') + '">' +
      (bkToggleBusy ? tx('處理中…', 'Đang xử lý…') : on ? tx('開啟中', 'Đang bật') : tx('已關閉', 'Đã tắt')) + '</button></div>';
    var btn = document.getElementById('bkToggleBtn');
    if (btn) btn.addEventListener('click', function () {
      if (bkToggleBusy) return;
      var next = !(bind.bookingEnabled !== false);
      if (!next && !confirm(tx('關閉後，客人點名片上的預約會顯示「未開放預約」。確定關閉？',
        'Tắt rồi khách bấm đặt lịch sẽ thấy “Chưa mở đặt lịch”. Xác nhận tắt?'))) return;
      bkToggleBusy = true; el.dataset.state = ''; renderBookingToggle();
      api('/api/booking/teacher/booking-enabled', { enabled: next }).then(function (j) {
        bind.bookingEnabled = j.bookingEnabled !== false;
      }).catch(function (e) {
        setErr(tx('開關設定失敗：', 'Cài đặt công tắc thất bại: ') + errTx(e, '連不上預約後端', 'Không kết nối được hệ thống đặt lịch'));
      }).then(function () { bkToggleBusy = false; var t = document.getElementById('bkToggle'); if (t) t.dataset.state = ''; renderBookingToggle(); });
    });
  }


  /* 老師自建官方帳號（p64-v4 教學＋2026-12-27 後端介接）：輸入只留記憶體，
     按完成介接才加密送後端保存；Rich Menu p66-v4、歡迎詞 p67-v5。 */
  var oaStep = 0;
  var oaForm = { channelId: '', channelSecret: '', botBasicId: '', accessToken: '' };
  function oaNav(cur) {
    var labs = [tx('下載 App<br>建立帳號','Tải App<br>tạo tài khoản'), tx('開啟<br>Messaging API','Bật<br>Messaging API'),
      'Basic<br>settings', 'Messaging API<br>settings', tx('綁定<br>通知','Liên kết<br>thông báo')];
    var h = '<div class="nav oaNav">';
    for (var i = 1; i <= 5; i++) {
      var cls = i < cur ? 'done' : i === cur ? 'cur' : '';
      h += '<div class="n ' + cls + '"><div class="dot">' + (i < cur ? '✓' : i) + '</div><div class="lab">' + labs[i - 1] + '</div></div>';
    }
    return h + '</div>';
  }
  function oaInput(id, label, where, secret) {
    return '<label style="margin-top:12px">' + label + '</label>' +
      '<div class="oaInputWrap"><input id="' + id + '" type="' + (secret ? 'password' : 'text') +
      '" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(oaForm[id] || '') +
      '" placeholder="' + tx('貼上 ', 'Dán ') + label + '">' +
      '<button type="button" class="oaPaste" data-oa-paste="' + id + '">' + tx('貼上', 'Dán') + '</button></div>' +
      '<div class="oaWhere">' + where + '</div>';
  }
  function oaTable(rows) {
    return '<table class="oaTable">' + rows.map(function (r) {
      return '<tr><td><span class="oaFld">' + r[0] + '</span><div class="oaWhy">' + r[1] + '</div></td>' +
        '<td style="text-align:right"><span class="oaTgl ' + r[3] + '">' + r[2] + '</span></td></tr>';
    }).join('') + '</table>';
  }
  /* 老師自建官方帳號後端介接（Chuan 2026-12-27）：Rich Menu 圖在老師手機 canvas
     產生 2500x843 PNG（p66-v4 版面），連同 Channel 資訊送後端加密保存並套用。 */
  var OA_STORES = {
    '龍山寺店': { name: '雲心閣養生會館', color: '#0a3a6b', phone: '(02)2338-0193', addrShort: '西園路一段218號' },
    '東門店': { name: '映禪養生館', color: '#0f766e', phone: '02 3322 6176', addrShort: '信義路二段176號' },
    '古亭店': { name: '禪云心養生會館', color: '#9a3412', phone: '02 2356 7017', addrShort: '和平西路一段19號' },
    '公館店': { name: '雲禪居養生會館', color: '#6d28d9', phone: '02 2362 0393', addrShort: '汀州路三段199號' }
  };
  var oaBusy = false, oaMsg = '', oaResult = null;
  function oaStoreName() {
    var s = bind.store || '';
    if (!OA_STORES[s]) { try { s = (JSON.parse(localStorage.getItem('app-settings') || '{}') || {}).store || s; } catch (e) {} }
    return OA_STORES[s] ? s : '龍山寺店';
  }
  function oaRichMenuPng() {
    var store = oaStoreName(), st = OA_STORES[store], c = code() || '122';
    var cv = document.createElement('canvas'); cv.width = 2500; cv.height = 843;
    var x = cv.getContext('2d');
    x.fillStyle = st.color; x.fillRect(0, 0, 2500, 170);
    x.fillStyle = 'rgba(255,255,255,.55)';
    for (var i = 0; i < 90; i++) { x.beginPath(); x.arc((i * 137) % 2500, (i * 53) % 170, i % 3 + 2, 0, 7); x.fill(); }
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = '#fff'; x.font = '800 76px "PingFang TC","Noto Sans TC",sans-serif';
    x.fillText(st.name, 1080, 88);
    x.font = '500 52px "PingFang TC","Noto Sans TC",sans-serif'; x.fillStyle = 'rgba(255,255,255,.85)';
    x.fillText(store, 1750, 90);
    var cells = [
      { bg: '#e8f2fd', t: ['查詢' + c, '有空的時間'], s: '', tc: '#173a5e' },
      { bg: '#ffffff', t: ['我的登記'], s: '登記紀錄', tc: '#173a5e' },
      { bg: '#eaf7f0', t: ['電話'], s: st.phone, tc: '#173a5e' },
      { bg: '#fff7e8', t: ['地址'], s: st.addrShort, tc: '#173a5e' }
    ];
    cells.forEach(function (cell, i) {
      var bx = i * 625;
      x.fillStyle = cell.bg; x.fillRect(bx, 170, 625, 673);
      x.strokeStyle = '#d7e4f0'; x.lineWidth = 2; x.strokeRect(bx + 1, 171, 623, 671);
      x.fillStyle = cell.tc;
      if (cell.t.length === 2) {
        x.font = '800 92px "PingFang TC","Noto Sans TC",sans-serif';
        x.fillText(cell.t[0], bx + 312, 430); x.fillText(cell.t[1], bx + 312, 560);
      } else {
        x.font = '800 104px "PingFang TC","Noto Sans TC",sans-serif';
        x.fillText(cell.t[0], bx + 312, 450);
        x.font = '500 56px "PingFang TC","Noto Sans TC",sans-serif'; x.fillStyle = '#5b7694';
        x.fillText(cell.s, bx + 312, 600);
      }
    });
    return cv.toDataURL('image/png');
  }
  function oaConnect() {
    if (oaBusy) return;
    ['channelId','channelSecret','botBasicId','accessToken'].forEach(function (id) {
      var inp = document.getElementById(id); if (inp) oaForm[id] = inp.value.trim();
    });
    if (!oaForm.channelId || !oaForm.channelSecret || !oaForm.botBasicId || !oaForm.accessToken) {
      oaMsg = tx('請先回第 3、4 步填齊 Channel ID、Channel secret、Bot basic ID、Channel access token。',
        'Vui lòng quay lại bước 3, 4 điền đủ Channel ID, Channel secret, Bot basic ID, Channel access token.');
      renderOwnOa(); return;
    }
    oaBusy = true; oaMsg = tx('介接中：驗證帳號、套用 Rich Menu、設定歡迎詞…', 'Đang kết nối…'); renderOwnOa();
    var img = '';
    try { img = oaRichMenuPng(); } catch (e) {}
    api('/api/booking/oa/connect', { channelId: oaForm.channelId, channelSecret: oaForm.channelSecret,
      botBasicId: oaForm.botBasicId, oaAccessToken: oaForm.accessToken, richMenuImage: img })
      .then(function (j) {
        oaResult = j; oaMsg = j.message || '';
        oaForm.channelSecret = ''; oaForm.accessToken = '';
        bind.oaConnected = true; bind.oaBotBasicId = j.botBasicId; bind.oaDisplayName = j.displayName;
        bind.oaWebhookOk = j.webhookOk;
        oaStep = 6;
      }).catch(function (e) { oaMsg = (e && e.message) || tx('介接失敗，請確認欄位後再試', 'Kết nối thất bại'); })
      .then(function () { oaBusy = false; renderOwnOa(); });
  }
  function renderOwnOa() {
    var el = document.getElementById('bkOa'); if (!el) return;
    var c = code() || '—';
    var webhook = 'https://app.massage122-tw.workers.dev/api/line/hook/' + encodeURIComponent(c);
    var h = '';
    if (oaStep === 0) {
      h = '<span class="tag">' + tx('官方帳號介接', 'Kết nối tài khoản chính thức') + '</span>' +
        '<h1 style="font-size:21px;margin-top:10px">' + tx('老點預約官方帳號', 'Tài khoản chính thức đặt lịch khách quen') + '</h1>' +
        '<div class="sub">' + tx('客人透過 LINE 官方帳號預約，不用加老師私人 LINE。', 'Khách đặt lịch qua tài khoản LINE chính thức, không cần thêm LINE riêng của giáo viên.') + '</div>' +
        /* Chuan 2026-12-27：122自建官方帳號區塊先隱藏（改 false→true 可還原） */
        (false ? '<div class="oaSec">' + tx('目前使用的官方帳號', 'Tài khoản đang dùng') + '</div>' +
        '<div class="oaBox"><div class="oaRow"><div class="oaGrow"><div class="oaT">' + tx('122自建官方帳號', 'Tài khoản chính thức tự tạo của 122') + '</div>' +
        '<div class="sub">' + tx('客人加122自建官方帳號，要輸入配對碼才知道預約哪位老師。', 'Khách thêm tài khoản tự tạo của 122 và nhập mã ghép cặp để biết đặt giáo viên nào.') + '</div></div>' +
        '<span class="oaBadge">' + tx('使用中', 'Đang dùng') + '</span></div></div>' : '') +
        '<div class="oaSec">' + tx('改用我自己的官方帳號', 'Dùng tài khoản chính thức của tôi') + '</div>' +
        '<button type="button" class="oaBox sel oaPick" id="bkOaEnter"><span class="oaGrow"><span class="oaT">' + tx('老師自建官方帳號', 'Tài khoản chính thức của giáo viên') + '</span>' +
        '<span class="sub" style="display:block">' + tx('客人直接加你的官方帳號，系統就知道是預約你，<b>不用配對碼</b>。名片與推播用你的帳號，額度算你的。', 'Khách thêm trực tiếp tài khoản của bạn, hệ thống biết khách đặt bạn, <b>không cần mã ghép cặp</b>. Danh thiếp và thông báo dùng tài khoản của bạn.') + '</span></span>' +
        '<span class="oaBadge g">' + tx('可申請', 'Có thể đăng ký') + '</span><span class="oaChev">›</span></button>' +
        '<div class="oaSec">' + tx('客人要不要配對？', 'Khách có cần ghép cặp không?') + '</div>' +
        '<div class="oaBox"><table class="oaTable"><tr><th></th><th>' + tx('122自建帳號', 'Tài khoản tự tạo của 122') + '</th><th>' + tx('老師自建帳號', 'Tài khoản giáo viên') + '</th></tr>' +
        '<tr><td><b>' + tx('識別老師', 'Nhận diện giáo viên') + '</b></td><td>' + tx('靠配對碼', 'Bằng mã ghép cặp') + '</td><td>' + tx('加好友就知道', 'Thêm bạn là biết') + '</td></tr>' +
        '<tr><td><b>' + tx('配對碼', 'Mã ghép cặp') + '</b></td><td>' + tx('需要', 'Cần') + '</td><td><b style="color:#15803d">' + tx('免配對碼', 'Không cần mã') + '</b></td></tr>' +
        '<tr><td><b>' + tx('擋陌生人', 'Chặn người lạ') + '</b></td><td>' + tx('沒碼不能預約', 'Không mã không đặt được') + '</td><td>' + tx('首次預約老師確認', 'Lần đầu giáo viên xác nhận') + '</td></tr></table></div>';
    } else if (oaStep === 1) {
      h = '<span class="tag">' + tx('老師自建官方帳號', 'Tài khoản chính thức của giáo viên') + '</span>' +
        '<h1 style="font-size:21px;margin-top:10px">' + tx('介接我的官方帳號', 'Kết nối tài khoản của tôi') + '</h1>' +
        '<div class="sub">#' + esc(c) + tx(' 老師・照順序做，做完一步下一步', ' giáo viên・làm theo thứ tự') + '</div>' + oaNav(1) + '<div class="oaBox">' +
        '<div class="oaT" style="margin-top:12px">' + tx('第一步：下載 LINE 官方帳號 App，建立你的官方帳號', 'Bước 1: Tải App LINE Official Account và tạo tài khoản của bạn') + '</div>' +
        '<div class="step"><div class="num">1</div><div><span>' + tx('從手機商店下載「LINE Official Account」App（不是平常聊天的 LINE）', 'Tải App “LINE Official Account” từ cửa hàng ứng dụng (không phải LINE chat thường ngày)') + '</span></div></div>' +
        '<a class="btn ghost" target="_blank" rel="noopener" href="https://apps.apple.com/tw/app/line-official-account/id1450599059">' + tx('iOS 下載（App Store）↗', 'Tải iOS (App Store) ↗') + '</a>' +
        '<a class="btn ghost" target="_blank" rel="noopener" href="https://play.google.com/store/apps/details?id=com.linecorp.lineoa">' + tx('Android 下載（Google Play）↗', 'Tải Android (Google Play) ↗') + '</a>' +
        '<div class="step"><div class="num">2</div><div><span>' + tx('開啟 App，用你自己的 LINE 帳號登入', 'Mở App, đăng nhập bằng tài khoản LINE của bạn') + '</span></div></div>' +
        '<div class="step"><div class="num">3</div><div><span>' + tx('在 App 內建立個人的 LINE 官方帳號，填帳號名稱等資料完成建立', 'Tạo tài khoản LINE chính thức cá nhân trong App, điền tên tài khoản và hoàn tất') + '</span></div></div>' +
        '<div class="warn" style="margin:12px 0;max-width:none">' + tx('注意：LINE Developers 網頁無法建立新的官方帳號，一定要先在官方帳號 App 內建立好，下一步才去開 Messaging API。', 'Lưu ý: Trang LINE Developers không tạo được tài khoản chính thức mới, phải tạo trước trong App rồi mới bật Messaging API ở bước sau.') + '</div>' +
        '</div>' +
        '<button class="btn green" id="bkOaNext">' + tx('我已建立官方帳號，下一步開啟 Messaging API', 'Đã tạo tài khoản, bước sau bật Messaging API') + '</button>' +
        '<div class="sub" style="margin-top:9px">' + tx('沒有申請也沒關係，維持122自建官方帳號＋配對碼，老點預約照常使用。', 'Không đăng ký cũng không sao, vẫn dùng tài khoản tự tạo của 122 + mã ghép cặp như cũ.') + '</div>' +
        '<div class="warn" style="margin:12px 0 0;max-width:none">' + tx('免費即可。之後開啟 Messaging API 與 LINE Developers，都用同一個 LINE 帳號登入。', 'Miễn phí. Sau này bật Messaging API và vào LINE Developers đều đăng nhập bằng cùng tài khoản LINE.') + '</div>' +
        '<button class="btn ghost" id="bkOaBack">' + tx('返回', 'Quay lại') + '</button>';
    } else if (oaStep === 2) {
      h = '<span class="tag">' + tx('老師自建官方帳號', 'Tài khoản chính thức của giáo viên') + '</span>' +
        '<h1 style="font-size:21px;margin-top:10px">' + tx('介接我的官方帳號', 'Kết nối tài khoản của tôi') + '</h1>' +
        '<div class="sub">#' + esc(c) + tx(' 老師・照順序做，做完一步下一步', ' giáo viên・làm theo thứ tự') + '</div>' + oaNav(2) +
        '<div class="oaBox"><div class="oaT">2-1 ' + tx('開官方帳號後台，啟用 Messaging API', 'Mở trang quản lý, bật Messaging API') + '</div>' +
        '<div class="step"><div class="num">1</div><div><span>' + tx('用瀏覽器開啟官方帳號後台網頁：<b>https://manager.line.biz/</b>', 'Mở trang quản lý tài khoản chính thức bằng trình duyệt: <b>https://manager.line.biz/</b>') + '</span></div></div>' +
        '<div class="oaInputWrap"><input type="text" readonly value="https://manager.line.biz/" aria-label="LINE Official Account Manager URL">' +
        '<button type="button" class="oaPaste" id="bkOaCopyMgr">' + tx('複製連結', 'Sao chép liên kết') + '</button></div>' +
        '<div class="warn" style="margin:10px 0;max-width:none">' + tx('注意：點連結有時會自動開啟 LINE 官方帳號 App。請先按「複製連結」，再手動開啟 Safari（Android 用 Chrome），把連結貼到網址列開啟，才不會用 App 開。', 'Lưu ý: Bấm liên kết đôi khi tự mở App LINE Official Account. Hãy bấm “Sao chép liên kết”, mở Safari (Android dùng Chrome), dán vào thanh địa chỉ để mở bằng trình duyệt.') + '</div>' +
        '<a class="btn ghost" target="_blank" rel="noopener" href="https://manager.line.biz/">' + tx('開啟 LINE 官方帳號後台 ↗', 'Mở trang quản lý LINE ↗') + '</a>' +
        '<div class="step"><div class="num">2</div><div><span>' + tx('登入後，選剛剛新增的 LINE 官方帳號', 'Đăng nhập, chọn tài khoản LINE chính thức vừa tạo') + '</span></div></div>' +
        '<div class="step"><div class="num">3</div><div><span>' + tx('畫面移到最右邊，按「設定」', 'Kéo màn hình sang phải hết mức, bấm “Cài đặt”') + '</span></div></div>' +
        '<div class="step"><div class="num">4</div><div><span>' + tx('從側邊選單點「Messaging API」', 'Trong menu bên cạnh, bấm “Messaging API”') + '</span></div></div>' +
        '<div class="step"><div class="num">5</div><div><span>' + tx('按「啟用 Messaging API」', 'Bấm “Bật Messaging API”') + '</span></div></div>' +
        '<div class="step"><div class="num">6</div><div><span>' + tx('選擇服務提供者（Provider）：沒有就新建一個，名稱填你的名字即可', 'Chọn Provider: chưa có thì tạo mới, tên điền tên của bạn') + '</span></div></div>' +
        '<div class="step"><div class="num">7</div><div><span>' + tx('同意條款後確認，啟用完成會出現 Channel ID', 'Đồng ý điều khoản và xác nhận, bật xong sẽ hiện Channel ID') + '</span></div></div>' +
        '<div class="warn" style="margin:12px 0 0;max-width:none">' + tx('啟用後不能停用 Messaging API，但不影響官方帳號一般使用；之後不想介接，在本頁停用即可。', 'Bật rồi không tắt Messaging API được, nhưng không ảnh hưởng sử dụng thường; sau này không muốn kết nối thì tắt tại trang này.') + '</div></div>' +
        '<div class="oaBox"><div class="oaT">2-2 ' + tx('再開 LINE Developers', 'Mở LINE Developers') + '</div>' +
        '<a class="btn" target="_blank" rel="noopener" href="https://developers.line.biz/console/">' + tx('開啟 LINE Developers ↗', 'Mở LINE Developers ↗') + '</a>' +
        '<div class="step"><div class="num">1</div><div><span>' + tx('用 LINE 登入（同一個 LINE 帳號）→ Console', 'Đăng nhập bằng LINE (cùng tài khoản) → Console') + '</span></div></div>' +
        '<div class="step"><div class="num">2</div><div><span>' + tx('選 Messaging API 服務 → 點剛才的 Provider → 點你的官方帳號 Channel', 'Chọn dịch vụ Messaging API → Provider vừa tạo → Channel tài khoản của bạn') + '</span></div></div>' +
        '<div class="step"><div class="num">3</div><div><span>' + tx('一進入是 Basic settings 頁，先停在這頁，下一頁照教學複製', 'Vào là trang Basic settings, dừng ở trang này, trang sau sao chép theo hướng dẫn') + '</span></div></div></div>' +
        '<button class="btn green" id="bkOaNext">' + tx('我已啟用，下一頁 Basic settings', 'Đã bật, trang sau Basic settings') + '</button>' +
        '<button class="btn ghost" id="bkOaBack">' + tx('返回', 'Quay lại') + '</button>';
    } else if (oaStep === 3) {
      h = '<span class="tag">' + tx('教學頁一', 'Hướng dẫn 1') + '</span>' +
        '<h1 style="font-size:21px;margin-top:10px">Basic settings</h1>' +
        '<div class="sub">' + tx('一進入 Channel 就是這頁。只複製下面兩個欄位，其他不用管，填好再去下一頁。', 'Vào Channel là trang này. Chỉ sao chép hai trường dưới đây, các mục khác không cần quan tâm.') + '</div>' + oaNav(3) +
        '<div class="oaBox">' +
        oaInput('channelId', 'Channel ID', 'Basic settings → Channel ID → ' + tx('複製貼回來', 'sao chép dán về đây'), false) +
        oaInput('channelSecret', 'Channel secret', 'Basic settings → Channel secret → ' + tx('複製貼回來', 'sao chép dán về đây'), true) +
        '<div class="sub" style="margin-top:10px">' + tx('Secret 只存後端加密保存，不顯示給客人，不要貼到聊天室。', 'Secret chỉ lưu mã hóa ở hệ thống, không hiện cho khách, không dán vào phòng chat.') + '</div></div>' +
        '<div class="oaSec">' + tx('這頁其他欄位：不用管', 'Các trường khác: không cần quan tâm') + '</div>' +
        '<div class="oaBox">' + oaTable([
          ['Your user ID', tx('你的個人 LINE ID，介接用不到', 'LINE ID cá nhân, kết nối không dùng'), tx('不用複製', 'Không sao chép'), 'no'],
          ['App types', tx('Messaging API 已自動設定', 'Messaging API đã tự cài đặt'), tx('不用改', 'Không sửa'), 'no'],
          ['Permissions', tx('預設即可，不用另外申請', 'Mặc định là được'), tx('不用改', 'Không sửa'), 'no']
        ]) + '</div>' +
        '<div class="oaGood">' + tx('兩個欄位都貼好後，點 LINE Developers 上方的 <b>Messaging API</b> 分頁，進下一頁。', 'Dán xong hai trường, bấm thẻ <b>Messaging API</b> phía trên LINE Developers để sang trang sau.') + '</div>' +
        '<button class="btn green" id="bkOaNext">' + tx('下一頁：Messaging API settings', 'Trang sau: Messaging API settings') + '</button>' +
        '<button class="btn ghost" id="bkOaBack">' + tx('返回', 'Quay lại') + '</button>' +
        '<div class="sub" style="text-align:center;margin-top:9px">' + tx('官方帳號名稱不用填，測試連線時自動取得', 'Không cần điền tên tài khoản, kiểm tra kết nối sẽ tự lấy') + '</div>';
    } else if (oaStep === 4) {
      h = '<span class="tag">' + tx('教學頁二', 'Hướng dẫn 2') + '</span>' +
        '<h1 style="font-size:21px;margin-top:10px">Messaging API settings</h1>' +
        '<div class="sub">' + tx('點上方 Messaging API 分頁就是這頁。複製兩個欄位、貼 webhook、核對開關。', 'Bấm thẻ Messaging API phía trên là trang này. Sao chép hai trường, dán webhook, kiểm tra công tắc.') + '</div>' + oaNav(4) +
        '<div class="oaBox">' +
        oaInput('botBasicId', 'Bot basic ID', 'Messaging API settings → Bot basic ID（@' + tx('開頭', 'bắt đầu') + '）', false) +
        oaInput('accessToken', 'Channel access token (long-lived)', tx('本頁下方 Channel access token → 按 Issue 發行後複製', 'Channel access token phía dưới → bấm Issue rồi sao chép'), true) +
        '</div>' +
        '<div class="oaSec">Webhook settings</div>' +
        '<div class="oaBox"><label>' + 'Webhook URL</label>' +
        '<div class="oaInputWrap"><input id="oaWebhook" readonly value="' + esc(webhook) + '">' +
        '<button type="button" class="oaPaste" id="bkOaCopyHook">' + tx('複製', 'Sao chép') + '</button></div>' +
        '<div class="oaWhere">' + tx('按 Edit 貼上專屬網址，存檔後按 Verify 顯示 Success', 'Bấm Edit dán địa chỉ riêng, lưu rồi bấm Verify hiện Success') + '</div>' +
        oaTable([
          ['Use webhook', tx('沒開收不到客人預約訊息', 'Không bật sẽ không nhận tin đặt lịch'), tx('開啟', 'Bật'), 'on'],
          ['Webhook redelivery', tx('傳送失敗自動重送，不漏預約', 'Gửi thất bại tự gửi lại'), tx('開啟', 'Bật'), 'on'],
          ['Error statistics aggregation', tx('出錯時方便查原因', 'Lỗi thì dễ tra nguyên nhân'), tx('開啟', 'Bật'), 'on']
        ]) + '</div>' +
        '<div class="oaSec">LINE Official Account features（' + tx('按 Edit 到官方帳號後台改', 'bấm Edit sang trang quản lý để sửa') + '）</div>' +
        '<div class="oaBox">' + oaTable([
          ['Allow bot to join group chats', tx('預約是一對一，不用進群組', 'Đặt lịch là một-một, không cần vào nhóm'), tx('關閉', 'Tắt'), 'off'],
          ['Auto-reply messages', tx('會跟預約系統的回覆打架', 'Sẽ xung đột với trả lời của hệ thống'), tx('關閉', 'Tắt'), 'off'],
          ['Greeting messages', tx('系統會自動發歡迎詞，請關閉避免重複兩份', 'Hệ thống tự gửi tin chào, hãy tắt để tránh trùng'), tx('關閉', 'Tắt'), 'off']
        ]) + '</div>' +
        '<div class="warn" style="margin:12px 0 0;max-width:none">' + tx('完成介接時，Secret／Token 會加密送到系統保存（不明文），用來收客人訊息、套用 Rich Menu 與發歡迎詞；不要把這兩個值傳給其他人。', 'Khi hoàn tất kết nối, Secret/Token sẽ được mã hóa gửi lên hệ thống lưu trữ.') + '</div>' +
        '<button class="btn green" id="bkOaNext">' + tx('下一頁：綁定通知（通知APP／Discord）', 'Trang sau: Liên kết thông báo (APP/Discord)') + '</button>' +
        '<button class="btn ghost" id="bkOaBack">' + tx('返回', 'Quay lại') + '</button>';
    } else if (oaStep === 5) {
      var tgDone = !!(bind.tgBound && bind.deviceBound);
      if (!bind.tgBound) ensureTgInvite();
      if (!bind.discordBound) ensureDiscordInvite();
      h = '<span class="tag">' + tx('教學頁三', 'Hướng dẫn 3') + '</span>' +
        '<h1 style="font-size:21px;margin-top:10px">' + tx('綁定通知（通知APP／Discord）', 'Liên kết thông báo (APP/Discord)') + '</h1>' +
        '<div class="sub">' + tx('客人用 LINE 官方帳號預約；你可用通知APP或 Discord 收預約通知、確認老點，兩個也可以同時綁。都沒綁，客人送出預約你不會即時收到。', 'Khách đặt lịch bằng tài khoản LINE chính thức; bạn có thể dùng APP thông báo hoặc Discord để nhận thông báo và xác nhận khách quen, hoặc liên kết cả hai. Chưa liên kết cách nào, khách gửi đặt lịch bạn sẽ không nhận được ngay.') + '</div>' + oaNav(5) +
        '<div class="oaBox">' +
        (tgDone
          ? '<div class="oaT">✅ ' + tx('通知APP已綁定，設備已認領', 'APP thông báo đã liên kết, thiết bị đã nhận') + '</div>' +
            '<div class="sub">' + tx('客人送預約、第一次預約待確認老點，都會通知你的通知APP。', 'Khách gửi đặt lịch và lần đầu chờ xác nhận khách quen đều thông báo qua APP của bạn.') + '</div>'
          : bind.tgBound
          ? '<div class="oaT">✅ ' + tx('通知APP已綁定，還差認領此設備', 'APP thông báo đã liên kết, còn nhận thiết bị này') + '</div>' +
            '<div class="sub">' + tx('請在下方「認領此設備」完成認領，之後才能完整使用老點預約。', 'Vui lòng hoàn tất nhận thiết bị ở mục bên dưới.') + '</div>'
          : '<div class="oaT">' + tx('方案一：綁定通知APP（現在可用）', 'Phương án 1: Liên kết APP thông báo (dùng được ngay)') + '</div>' +
            '<div class="step"><div class="num">1</div><div><span>' + tx('下載通知APP，並用手機號碼註冊／登入；已安裝過可跳過', 'Tải APP thông báo và đăng ký / đăng nhập bằng số điện thoại; đã cài thì bỏ qua') + '</span></div></div>' +
            tgDownloadHtml() +
            '<div class="step"><div class="num">2</div><div><span>' + tx('開啟你的專屬邀請連結：連結已附你的個人參數，在通知APP按開始就會自動辨識你的編號，不用輸入任何碼', 'Mở liên kết mời riêng của bạn: liên kết đã kèm thông tin cá nhân, bấm bắt đầu trong APP sẽ tự nhận diện mã của bạn, không cần nhập mã') + '</span></div></div>' +
            (bind.tgInviteUrl ? '<div class="linkbox">' + esc(bind.tgInviteUrl) + '</div>' +
              '<a class="btn" id="bkOaOpenTg" target="_blank" rel="noopener" href="' + esc(bind.tgInviteUrl) + '">' + tx('開啟邀請連結加入', 'Mở liên kết mời để tham gia') + '</a>' +
              '<button class="btn ghost" id="bkOaCopyTg">' + tx('複製邀請連結', 'Sao chép liên kết mời') + '</button>' +
              (bind.tgManualCode ? '<div class="sub" style="text-align:center;margin-top:8px">' + tx('或加入 bot 後輸入個人唯一碼：', 'Hoặc sau khi tham gia bot, nhập mã cá nhân duy nhất: ') + '<b>' + esc(bind.tgManualCode) + '</b></div>' : '')
              : bind.tgManualCode ? '<div class="sub" style="text-align:center;margin-top:10px">' + tx('加入通知APP後輸入個人唯一碼：', 'Sau khi tham gia APP thông báo, nhập mã cá nhân duy nhất:') + '</div><div class="code" style="font-size:34px">' + esc(bind.tgManualCode) + '</div>'
              : '<div class="sub">' + tx('通知APP邀請連結產生中…', 'Đang tạo liên kết mời APP thông báo…') + '</div>') +
            '<div class="note">' + tx('連結含你的個人參數，一次性、10 分鐘有效，不要把邀請連結傳給別人，參數代表你本人。', 'Liên kết chứa thông tin cá nhân của bạn, dùng một lần, hiệu lực 10 phút, không chuyển cho người khác.') + '</div>' +
            '<div class="step"><div class="num">3</div><div><span>' + tx('回來檢查綁定情形；綁定成功後，在下方「認領此設備」認領這支設備', 'Quay lại kiểm tra trạng thái liên kết; liên kết xong nhận thiết bị ở mục bên dưới') + '</span></div></div>' +
            '<button class="btn ghost" id="bkOaCheckTg">' + tx('檢查綁定情形', 'Kiểm tra trạng thái liên kết') + '</button>' +
            (tgCheckMsg ? '<div class="sub" style="text-align:center;margin-top:8px">' + esc(tgCheckMsg) + '</div>' : '') +
            '') +
        '</div>' +
        '<div class="oaSec">' + tx('方案二：改用 Discord 收通知', 'Phương án 2: Dùng Discord nhận thông báo') + '</div>' +
        '<div class="oaBox dc"><div class="oaRow"><div class="oaGrow"><div class="oaT">' + tx('用 Discord 收預約通知', 'Dùng Discord nhận thông báo đặt lịch') + '</div>' +
        '<div class="sub">' + tx('每位老師有自己的私人頻道（編號＋通知頻道，如 122-通知頻道），客人預約只發到你那一頁；討論區依店家分 4 個，依你的店別加入。相關頻道不是先建好等你：有人完成綁定時，系統才自動建立私人頻道與共同／店別頻道；你的 Discord 暱稱也會自動改成「店家 編號」（如 龍山寺 122；主管再加職稱，如 古亭 196 副理）。', 'Mỗi giáo viên có kênh riêng (mã + 通知頻道, ví dụ 122-通知頻道), đặt lịch của khách chỉ gửi vào kênh của bạn; khu thảo luận chia theo 4 cửa hàng và bạn tham gia theo cửa hàng của mình. Kênh liên quan không tạo sẵn: khi có người hoàn tất liên kết, hệ thống mới tự tạo kênh riêng cùng kênh chung/kênh cửa hàng; biệt danh Discord của bạn cũng tự đổi thành “cửa hàng mã” (ví dụ 龍山寺 122; quản lý thêm chức danh, ví dụ 古亭 196 副理).') + '</div></div>' +
        (bind.discordBound ? '<span class="oaBadge y">' + tx('已綁定', 'Đã liên kết') + '</span>'
          : '<span class="oaBadge y">' + tx('已開放', 'Đã mở') + '</span>') + '</div>' +
        '<div class="step"><div class="num">1</div><div><span>' + tx('下載 Discord，註冊一個帳號登入；已安裝可跳過', 'Tải Discord, đăng ký tài khoản và đăng nhập; đã cài thì bỏ qua') + '</span></div></div>' +
        '<div class="dlrow"><a class="btn ghostDc" target="_blank" rel="noopener" href="https://apps.apple.com/tw/app/discord-talk-play-hang-out/id985746746">' + tx('iOS 下載 Discord', 'Tải Discord iOS') + '</a>' +
        '<a class="btn ghostDc" target="_blank" rel="noopener" href="https://play.google.com/store/apps/details?id=com.discord">' + tx('Android 下載 Discord', 'Tải Discord Android') + '</a></div>' +
        '<div class="step"><div class="num">2</div><div><span>' + tx('開啟你的專屬邀請連結：連結附你的個人參數，授權加入的同時完成綁定編號；系統這時才自動建立你的私人頻道、共同頻道與店別討論區，並把暱稱改成你的老師編號，不用自己建', 'Mở liên kết mời riêng: liên kết kèm thông tin cá nhân, ủy quyền tham gia đồng thời liên kết mã; lúc này hệ thống mới tự tạo kênh riêng, kênh chung và khu thảo luận cửa hàng, đồng thời đổi biệt danh thành mã giáo viên của bạn') + '</span></div></div>' +
        (bind.discordBound
          ? '<div class="oaGood">✅ ' + tx('Discord 已綁定，你的私人頻道：', 'Discord đã liên kết, kênh riêng của bạn: ') + '<b>🔒 #' + esc(bind.discordChannel || (c + '-通知頻道')) + '</b><br>' +
            tx('客人送預約會通知到這個頻道並 @ 你；你的暱稱應顯示為店家加編號（主管再加職稱）。', 'Khách gửi đặt lịch sẽ thông báo vào kênh này và @ bạn; biệt danh của bạn sẽ hiện cửa hàng + mã (quản lý thêm chức danh).') + '</div>'
          : bind.discordInviteUrl
          ? '<div class="linkbox">' + esc(bind.discordInviteUrl) + '</div>' +
            '<a class="btn dc" id="bkOaOpenDc" target="_blank" rel="noopener" href="' + esc(bind.discordInviteUrl) + '">' + tx('開啟邀請連結加入', 'Mở liên kết mời để tham gia') + '</a>' +
            '<button class="btn ghost" id="bkOaCopyDc">' + tx('複製邀請連結', 'Sao chép liên kết mời') + '</button>' +
            '<div class="step"><div class="num">3</div><div><span>' + tx('授權完成後回來檢查綁定情形；看到私人頻道、店別討論區與編號暱稱就完成', 'Ủy quyền xong quay lại kiểm tra; thấy kênh riêng, khu thảo luận cửa hàng và biệt danh theo mã là hoàn tất') + '</span></div></div>' +
            '<button class="btn ghost" id="bkOaCheckDc">' + tx('檢查綁定情形', 'Kiểm tra trạng thái liên kết') + '</button>'
          : '<div class="warn" style="margin:10px 0;max-width:none">' + esc(bind.discordErr || tx('Discord 專屬邀請連結產生中…', 'Đang tạo liên kết mời riêng Discord…')) + '</div>' +
            '') +
        '<div class="note">' + tx('一次性邀請連結只能加入伺服器，辨識你的編號還是要靠連結附的個人參數（或加入後填碼）；不要把專屬連結傳給別人。', 'Liên kết mời một lần chỉ để vào máy chủ, nhận diện mã của bạn vẫn cần thông tin cá nhân kèm trong liên kết (hoặc nhập mã sau khi tham gia); không chuyển liên kết riêng cho người khác.') + '</div>' +
        '<div class="oaSec">' + tx('加入後你會看到', 'Sau khi tham gia bạn sẽ thấy') + '</div>' +
        '<table class="oaTable oaChan">' +
        '<tr><td><b>🔒 ' + tx('你的私人頻道', 'Kênh riêng của bạn') + '</b></td><td>' + tx('只有你和管理者看得到；客人預約、確認老點都發在這裡，不會發到討論頻道', 'Chỉ bạn và quản lý thấy; đặt lịch của khách và xác nhận khách quen đều gửi tại đây, không gửi vào kênh thảo luận') + '</td></tr>' +
        '<tr><td><b># ' + tx('店別討論區', 'Khu thảo luận cửa hàng') + '</b></td><td>' + tx('在「分店」類別下依店家分 4 個（龍山寺討論區／東門討論區／古亭討論區／公館討論區），不同身分進不同店：一般老師只進自己店的，區經理以上／管理者可進 4 店；跟同店自建官方帳號的老師討論需求、新功能、問題', 'Chia theo 4 cửa hàng (龍山寺討論區／東門討論區／古亭討論區／公館討論區), mỗi người vào theo cửa hàng của mình; quản lý khu vực trở lên/quản trị viên vào được cả 4 cửa hàng') + '</td></tr>' +
        '<tr><td><b># ' + tx('主管人員提供意見討論區', 'Nhóm thảo luận quản lý') + '</b></td><td>' + tx('在「主管」類別下，各分店主管可進，一般老師看不到；另有各店主管討論區（如龍山寺主管討論區），只有該店主管看得到', 'Trong mục “主管”, quản lý các cửa hàng vào được, giáo viên thường không thấy; còn có khu thảo luận quản lý từng cửa hàng (ví dụ 龍山寺主管討論區), chỉ quản lý cửa hàng đó thấy') + '</td></tr>' +
        '<tr><td><b># ' + tx('公告', 'Thông báo') + '</b></td><td>' + tx('系統更新與重要通知', 'Cập nhật hệ thống và thông báo quan trọng') + '</td></tr>' +
        '<tr><td><b># ' + tx('問題回報', 'Báo cáo vấn đề') + '</b></td><td>' + tx('全員可見可討論，回報使用問題', 'Mọi người xem và thảo luận, báo cáo vấn đề sử dụng') + '</td></tr>' +
        '<tr><td><b># ' + tx('更新記錄', 'Lịch sử cập nhật') + '</b></td><td>' + tx('全員可見、不可討論，看系統改了什麼', 'Mọi người xem được, không thảo luận') + '</td></tr>' +
        '<tr><td><b># ' + tx('我有問題', 'Tôi có câu hỏi') + '</b></td><td>' + tx('有問題在這裡問，全員可討論', 'Có câu hỏi hỏi tại đây, mọi người thảo luận') + '</td></tr>' +
        '<tr><td><b># ' + tx('綜合大廳', 'Sảnh chung') + '</b></td><td>' + tx('全員綜合討論大廳', 'Sảnh thảo luận chung cho mọi người') + '</td></tr></table>' +
        '<div class="oaSec">' + tx('跟通知APP的差別', 'Khác với APP thông báo') + '</div>' +
        '<table class="oaTable oaChan"><tr><th></th><th>' + tx('通知APP', 'APP thông báo') + '</th><th>Discord</th></tr>' +
        '<tr><td><b>' + tx('預約通知', 'Thông báo đặt lịch') + '</b></td><td>' + tx('私人對話', 'Trò chuyện riêng') + '</td><td>' + tx('私人頻道', 'Kênh riêng') + '</td></tr>' +
        '<tr><td><b>' + tx('討論', 'Thảo luận') + '</b></td><td>—</td><td>' + tx('店別討論區', 'Khu thảo luận cửa hàng') + '</td></tr>' +
        '<tr><td><b>' + tx('綁定', 'Liên kết') + '</b></td><td>' + tx('邀請連結附參數', 'Liên kết mời kèm thông tin') + '</td><td>' + tx('邀請連結附參數', 'Liên kết mời kèm thông tin') + '</td></tr></table>' +
        '<div class="note">' + tx('Discord 與通知APP可以同時綁，客人預約兩個都會通知；只想用一個也可以。', 'Discord và APP thông báo có thể liên kết cùng lúc, đặt lịch sẽ thông báo cả hai; chỉ dùng một cũng được.') + '</div></div>' +
        '<div class="oaSec">' + tx('認領此設備', 'Nhận thiết bị này') + '</div>' +
        '<div class="oaBox">' + deviceStepHtml('bkOaSelf') + '</div>' +
        '<div class="warn" style="margin:12px 0 0;max-width:none">' + tx('按下完成介接後，系統會驗證你的官方帳號、自動套用 Rich Menu（查詢有空的時間／我的登記／電話／地址），客人加好友會收到歡迎詞並留下已閱讀了解的紀錄。Discord 是老師自建通知用途，非店家官方帳號。', 'Bấm hoàn tất, hệ thống sẽ xác thực tài khoản, tự áp dụng Rich Menu và gửi tin chào khi khách thêm bạn.') + '</div>' +
        (oaMsg ? '<div class="warn" style="margin:12px 0 0;max-width:none">' + esc(oaMsg) + '</div>' : '') +
        '<button class="btn green" id="bkOaConnect">' + (oaBusy ? tx('介接中…', 'Đang kết nối…') : tx('完成介接：套用 Rich Menu＋歡迎詞', 'Hoàn tất kết nối: áp dụng Rich Menu + tin chào')) + '</button>' +
        '<button class="btn ghost" id="bkOaBack">' + tx('返回', 'Quay lại') + '</button>';
    } else {
      var botId = (oaResult && oaResult.botBasicId) || bind.oaBotBasicId || oaForm.botBasicId || tx('你的 Bot basic ID', 'Bot basic ID của bạn');
      var oaDone = !!(oaResult || bind.oaConnected);
      var oaAckN = (oaResult && oaResult.ackCount) || bind.oaAckCount || 0;
      var oaAddUrl = (oaResult && oaResult.addFriendUrl) || (botId ? 'https://line.me/R/ti/p/' + encodeURIComponent(botId) : '');
      h = '<span class="tag">' + tx('介接完成', 'Kết nối hoàn tất') + '</span>' +
        '<h1 style="font-size:21px;margin-top:10px">' + tx('老點預約設定（測試版）', 'Cài đặt đặt lịch khách quen (bản thử)') + '</h1>' +
        '<div class="sub">#' + esc(c) + tx(' 老師', ' giáo viên') + '</div>' +
        '<div class="oaBox on"><div class="oaRow"><div class="oaGrow"><div class="oaT">✅ ' + tx('已介接我的官方帳號', 'Đã kết nối tài khoản của tôi') + '</div>' +
        '<div class="sub">' + esc(botId) + '<br>' + tx('客人預約與推播都走這個帳號', 'Đặt lịch và thông báo của khách đều qua tài khoản này') + '</div></div>' +
        '<span class="oaBadge y">' + (oaDone ? tx('已介接', 'Đã kết nối') : tx('尚未介接', 'Chưa kết nối')) + '</span></div>' +
        (oaAddUrl ? '<div style="text-align:center"><img alt="QRcode" style="width:180px;height:180px" src="https://api.qrserver.com/v1/create-qr-code/?size=360x360&data=' + encodeURIComponent(oaAddUrl) + '"></div>' : '<div class="oaQr">' + tx('介接完成後<br>顯示你的官方帳號 QRcode', 'Sau khi kết nối xong<br>hiện QRcode tài khoản của bạn') + '</div>') +
        '<div class="sub" style="text-align:center">' + tx('客人掃描加入，不用輸入配對碼', 'Khách quét để thêm, không cần nhập mã ghép cặp') + '</div>' +
        '<div class="oaGood"><b>' + tx('免配對碼：', 'Không cần mã ghép cặp: ') + '</b>' +
        tx('客人加的是你的帳號，系統由帳號就知道預約你，不用配對碼。客人加好友先收到歡迎詞，點「我閱讀完了且我了解」留下知道無法即時確認的紀錄後，才能查詢有空的時間並登記；送出後你會在 Discord／通知APP收到通知，跟櫃台確認後再回覆客人。', 'Khách thêm tài khoản của bạn, không cần mã ghép cặp. Khách nhận tin chào và bấm xác nhận đã đọc rồi mới đăng ký được.') + '</div>' +
        '<div class="sub" style="text-align:center;margin-top:10px">' + tx('已閱讀了解的客人 ', 'Khách đã đọc và hiểu ') + '<b style="color:#0284c7;font-size:18px">' + oaAckN + '</b>' + tx(' 人', ' người') + '</div></div>' +
        '<div class="oaSec">' + tx('客人怎麼預約', 'Khách đặt lịch thế nào') + '</div>' +
        '<div class="oaBox"><div class="oaFlow">' +
        '<div class="f">' + tx('掃 QR 加<br>老師官方帳號', 'Quét QR thêm<br>tài khoản giáo viên') + '</div><div class="arr">→</div>' +
        '<div class="f hl">' + tx('免配對碼<br>直接看時段', 'Không cần mã<br>xem khung giờ') + '</div><div class="arr">→</div>' +
        '<div class="f">' + tx('送出預約<br>首次老師確認', 'Gửi đặt lịch<br>lần đầu xác nhận') + '</div><div class="arr">→</div>' +
        '<div class="f">' + tx('老師通知APP<br>收到通知', 'APP giáo viên<br>nhận thông báo') + '</div></div>' +
        '<div class="sub" style="margin-top:9px">' + tx('送出不代表訂位成功，老師跟櫃台確認後再回覆客人。推播額度算老師自己官方帳號的免費額度；客人 Rich Menu 用老師帳號的選單。', 'Gửi đi không có nghĩa đặt thành công, giáo viên xác nhận với quầy rồi trả lời khách. Hạn mức thông báo tính theo tài khoản của giáo viên.') + '</div></div>' +
        '<button class="btn ghost" id="bkOaBack">' + tx('返回教學頁', 'Quay lại hướng dẫn') + '</button>' +
        '<button class="btn ghost" id="bkOaReset">' + tx('停用，改回122自建官方帳號（恢復配對碼）', 'Tắt, quay lại tài khoản tự tạo của 122 (khôi phục mã ghép cặp)') + '</button>' +
        '<div class="sub" style="text-align:center;margin-top:9px">' + tx('未申請自建帳號的老師，維持122自建官方帳號＋配對碼不變', 'Giáo viên chưa đăng ký vẫn dùng tài khoản tự tạo của 122 + mã ghép cặp') + '</div>';
    }
    el.innerHTML = h;
    if (oaStep > 0 || (document.getElementById('bkSettingsWrap') || {}).style.display !== 'none') { applyPageMode(); if (oaStep === 0) renderSelf(true); }
    ['channelId','channelSecret','botBasicId','accessToken'].forEach(function (id) {
      var inp = document.getElementById(id);
      if (inp) inp.addEventListener('input', function () { oaForm[id] = inp.value; });
    });
    el.querySelectorAll('[data-oa-paste]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var inp = document.getElementById(btn.getAttribute('data-oa-paste'));
        if (!inp) return;
        inp.focus();
        if (navigator.clipboard && navigator.clipboard.readText) {
          navigator.clipboard.readText().then(function (t) {
            if (t) { inp.value = t.trim(); oaForm[inp.id] = inp.value; }
          }).catch(function () {});
        }
      });
    });
    var enter = document.getElementById('bkOaEnter');
    if (enter) enter.addEventListener('click', function () { oaStep = 1; renderOwnOa(); if (overlay) overlay.scrollTop = 0; });
    var next = document.getElementById('bkOaNext');
    if (next) next.addEventListener('click', function () { oaStep = Math.min(5, oaStep + 1); renderOwnOa(); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    var back = document.getElementById('bkOaBack');
    if (back) back.addEventListener('click', function () { oaStep = Math.max(0, oaStep - 1); renderOwnOa(); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    var connectBtn = document.getElementById('bkOaConnect');
    if (connectBtn) connectBtn.addEventListener('click', oaConnect);
    var reset = document.getElementById('bkOaReset');
    if (reset) reset.addEventListener('click', function () {
      if (!confirm(tx('停用自建官方帳號介接？Rich Menu 會移除，客人改回配對碼方式。', 'Tắt kết nối tài khoản tự tạo?'))) return;
      api('/api/booking/oa/disconnect', {}).then(function () {
        bind.oaConnected = false; oaResult = null; oaStep = 0; renderOwnOa();
      }).catch(function (e) { oaMsg = (e && e.message) || ''; renderOwnOa(); });
    });
    var oaOpenTg = document.getElementById('bkOaOpenTg');
    if (oaOpenTg) oaOpenTg.addEventListener('click', function () { tgJoinClicked = true; });
    var oaCopyTg = document.getElementById('bkOaCopyTg');
    if (oaCopyTg) oaCopyTg.addEventListener('click', function () { copyText(bind.tgInviteUrl, oaCopyTg); });
    var oaCheckTg = document.getElementById('bkOaCheckTg');
    if (oaCheckTg) oaCheckTg.addEventListener('click', function () {
      tgJoinClicked = true; tgCheckUntil = 0; checkTgBind(false);
      setTimeout(function () { if (oaStep === 5) renderOwnOa(); }, 1200);
    });
    var oaCopyDc = document.getElementById('bkOaCopyDc');
    if (oaCopyDc) oaCopyDc.addEventListener('click', function () { copyText(bind.discordInviteUrl, oaCopyDc); });
    var oaCheckDc = document.getElementById('bkOaCheckDc');
    if (oaCheckDc) oaCheckDc.addEventListener('click', function () {
      loadBindStatus();
      setTimeout(function () { if (oaStep === 5) renderOwnOa(); }, 1200);
    });
    /* 最後一步認領設備（Discord 確認碼）操作 */
    var oaSelfOpen = document.getElementById('bkOaSelfOpenDc');
    if (oaSelfOpen) oaSelfOpen.addEventListener('click', function () {
      dcJoinClicked = true; dcCheckMsg = ''; bpStep('discord', { step: 'joined', joinClicked: true });
      setTimeout(function () { if (oaStep === 5) renderOwnOa(); }, 300);
    });
    var oaSelfCheck = document.getElementById('bkOaSelfCheckDc');
    if (oaSelfCheck) oaSelfCheck.addEventListener('click', function () {
      dcCheckMsg = tx('檢查中…', 'Đang kiểm tra…'); renderOwnOa(); loadBindStatus();
      setTimeout(function () {
        if (!bind.discordBound) { dcCheckMsg = tx('尚未偵測到綁定：請確認已在 Discord 授權加入，看到私人頻道後再檢查', 'Chưa phát hiện liên kết: vui lòng xác nhận đã ủy quyền tham gia Discord, thấy kênh riêng rồi kiểm tra lại'); if (oaStep === 5) renderOwnOa(); }
      }, 1500);
    });
    var oaSelfCopy = document.getElementById('bkOaSelfCopyDc');
    if (oaSelfCopy) oaSelfCopy.addEventListener('click', function () { copyText(bind.discordInviteUrl, oaSelfCopy); });
    var oaSelfRetry = document.getElementById('bkOaSelfRetryDc');
    if (oaSelfRetry) oaSelfRetry.addEventListener('click', function () { bind.discordErr = ''; bind.discordInviteUrl = ''; renderOwnOa(); });
    var oaSelfSend = document.getElementById('bkOaSelfSendDcCode');
    if (oaSelfSend) oaSelfSend.addEventListener('click', sendDcDeviceCode);
    var oaSelfVerify = document.getElementById('bkOaSelfVerifyDcCode');
    if (oaSelfVerify) oaSelfVerify.addEventListener('click', verifyDcDeviceCode);
    var oaSelfInput = document.getElementById('bkOaSelfDcCodeInput');
    if (oaSelfInput) oaSelfInput.addEventListener('input', function () { dcCodeInputVal = oaSelfInput.value; });
    var copyHook = document.getElementById('bkOaCopyHook');
    if (copyHook) copyHook.addEventListener('click', function () { copyText(webhook, copyHook); });
    var copyMgr = document.getElementById('bkOaCopyMgr');
    if (copyMgr) copyMgr.addEventListener('click', function () { copyText('https://manager.line.biz/', copyMgr); });
  }

  function bpStuckText(ms) {
    if (!ms) return tx('已完成', 'Đã hoàn tất');
    var m = Math.floor(ms / 60000);
    if (m < 60) return tx('停留 ', 'Dừng ') + m + tx(' 分鐘', ' phút');
    var h = Math.floor(m / 60);
    if (h < 24) return tx('停留 ', 'Dừng ') + h + tx(' 小時', ' giờ');
    return tx('停留 ', 'Dừng ') + Math.floor(h / 24) + tx(' 天', ' ngày');
  }
  function loadBindProgress() {
    var box = document.getElementById('bkBpList');
    if (!box) return;
    box.innerHTML = '<div class="sub" style="margin-top:10px">' + tx('載入中…', 'Đang tải…') + '</div>';
    api('/api/booking/bind-progress/summary', { days: 7 }).then(function (j) {
      if (!j.teachers || !j.teachers.length) {
        box.innerHTML = '<div class="sub" style="margin-top:10px">' + tx('近 7 天尚無綁定進度記錄。', '7 ngày gần nhất chưa có bản ghi tiến độ liên kết.') + '</div>'; return;
      }
      box.innerHTML = '<div class="sub" style="margin:10px 0">' + tx('綁定目前步：', 'Bước liên kết hiện tại: ') +
        j.currentSteps.map(function (x) { return (x.stepNo ? tx('第', 'Bước ') + x.stepNo + tx('步 ', ' ') : '') + esc(x.step) + '：' + x.teachers + tx(' 人', ' người'); }).join('、') +
        '<br>' + tx('備份上傳是日常自動上傳，未綁定也會上傳，不代表綁定第4步完成。', 'Tải sao lưu lên là tự động hằng ngày, chưa liên kết cũng tải lên, không có nghĩa bước 4 liên kết đã hoàn tất.') + '</div>' +
        j.teachers.map(function (x) {
          var loop = x.loops && x.loops.length
            ? '<div style="color:#c0392b;font-weight:700">' + tx('循環：', 'Lặp lại: ') +
              x.loops.map(function (l) { return (l.stepNo ? tx('第', 'Bước ') + l.stepNo + tx('步 ', ' ') : '') + esc(l.step) + ' ×' + l.count; }).join('、') + '</div>' : '';
          var recent = (x.recent || []).map(function (e) {
            return (e.stepNo ? tx('第', 'Bước ') + e.stepNo + tx('步 ', ' ') : '') + esc(e.flow + '/' + e.step);
          }).join(' → ');
          var bk = x.backup || {};
          var bkText = bk.exists
            ? tx('備份上傳：已上傳', 'Sao lưu: đã tải lên') + (bk.updatedAt ? '（' + new Date(bk.updatedAt).toLocaleString(isVi() ? 'vi-VN' : 'zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) + '）' : '') +
              (bk.bound ? tx('・備份已綁 LINE', '・sao lưu đã liên kết LINE') : tx('・備份未綁 LINE（日常自動上傳）', '・sao lưu chưa liên kết LINE (tự động hằng ngày)'))
            : tx('備份上傳：尚無備份', 'Sao lưu: chưa có');
          return '<div style="border-top:1px solid ' + TH.line + ';padding:10px 0">' +
            '<b>#' + esc(x.code) + '</b> ' + esc(storeTx(x.store)) +
            '<div>' + tx('綁定：目前 ', 'Liên kết: hiện tại ') + '<b>' + (x.stepNo ? tx('第', 'Bước ') + x.stepNo + tx('步 ', ' ') : '') + esc(x.flow + '/' + x.step) + '</b>（' + bpStuckText(x.stuckMs) + '）</div>' +
            '<div class="sub">' + esc(bkText) + '</div>' +
            '<div class="sub">' + esc(x.env || '') + tx('・共 ', '・tổng ') + x.total + tx(' 步', ' bước') + '</div>' + loop +
            '<div class="sub">' + tx('軌跡（舊→新）：', 'Lịch sử (cũ → mới): ') + recent + '</div></div>';
        }).join('');
    }).catch(function (e) {
      box.innerHTML = '<div class="sub" style="margin-top:10px">' +
        esc(errTx(e, '無法載入（僅主管可查看）', 'Không tải được (chỉ quản lý xem được)')) + '</div>';
    });
  }
  function closeSettings() {
    bpStep('settings', { open: false, step: selfDone() ? 'booking' : 'bind-self' });
    if (pollTimer) clearInterval(pollTimer); if (countTimer) clearInterval(countTimer);
    pollTimer = countTimer = null;
    if (overlay) overlay.remove(); overlay = null;
  }
  function setErr(m) { var e = document.getElementById('bkErr'); if (e) e.textContent = m || ''; }
  function loadBindStatus() {
    api('/api/booking/bind/status', {}).then(function (j) {
      if (j.syncToken) { try { localStorage.setItem('d1-sync-token', j.syncToken); } catch (e) {} claimToken = ''; }
      bind = Object.assign({}, bind, j); if (j.deviceBound) bind.discordErr = ''; setErr('');
      bpStep('status', { lineBound: !!j.lineBound, tgBound: !!j.tgBound,
        deviceBound: !!j.deviceBound, everDeviceBound: !!j.everDeviceBound,
        step: selfDone() ? 'done' : (j.discordBound || j.tgBound) ? 'device' : 'discord' });
      if (j.lineBound) lbNoteWrite(code());
      if (j.tgBound) bpStep('tg', { done: true, joinClicked: tgJoinClicked });
      if (j.discordBound) bpStep('discord', { done: true, joinClicked: dcJoinClicked });
      if (j.deviceBound) bpStep('device', { done: true, codeSent: false });
      renderSelf(); renderGuestCount(); renderLineBackup(); applyPageMode(); renderBookingToggle(); if (oaStep === 5) renderOwnOa();
      if (tgJoinClicked && !bind.tgBound && Date.now() >= tgCheckUntil) checkTgBind(true);
    }).catch(function (e) { setErr(tx('綁定狀態暫時無法顯示：', 'Tạm thời không hiển thị được trạng thái liên kết: ') + errTx(e, '連不上預約後端', 'Không kết nối được hệ thống đặt lịch')); renderSelf(); });
  }
  var tgInviteFetching = false;
  function ensureTgInvite() {
    if (bind.tgInviteUrl || bind.tgManualCode || tgInviteFetching) return;
    if (bind.tgInviteExpiresAt && Date.now() > bind.tgInviteExpiresAt) { bind.tgInviteUrl = ''; bind.tgManualCode = ''; }
    tgInviteFetching = true;
    api('/api/booking/bind/tg-invite', {}).then(function (j) {
      bind.tgInviteUrl = j.url || ''; bind.tgManualCode = j.manualCode || ''; bind.tgInviteExpiresAt = j.expiresAt || 0;
      bpStep('tg', { step: 'invite', inviteUrl: bind.tgInviteUrl, manualCode: bind.tgManualCode,
        inviteExpiresAt: bind.tgInviteExpiresAt, joinClicked: tgJoinClicked });
    }).catch(function () { bind.tgManualCode = ''; }).then(function () { tgInviteFetching = false; renderSelf(true); if (oaStep === 5) renderOwnOa(); });
  }
  var discordInviteFetching = false;
  function ensureDiscordInvite() {
    if (bind.discordBound || discordInviteFetching || bind.discordErr) return;
    if (bind.discordInviteUrl && bind.discordInviteExpiresAt && Date.now() > bind.discordInviteExpiresAt) { bind.discordInviteUrl = ''; }
    if (bind.discordInviteUrl) return;
    discordInviteFetching = true;
    api('/api/booking/bind/discord-invite', {}).then(function (j) {
      bind.discordInviteUrl = j.url || ''; bind.discordInviteExpiresAt = j.expiresAt || 0; bind.discordErr = '';
    }).catch(function (e) { bind.discordErr = errTx(e, 'Discord 邀請連結產生失敗', 'Không tạo được liên kết mời Discord'); })
      .then(function () { discordInviteFetching = false; renderSelf(true); if (oaStep === 5) renderOwnOa(); });
  }
  function selfDone() { return !!(bind.deviceBound && (bind.discordBound || bind.tgBound)); } /* 綁自己改 Discord＋認領設備；既有通知APP綁定保留完成資格 */
  function selfHasProgress() {
    return !!(bind.deviceBound || bind.discordBound || bind.tgBound || bind.everDeviceBound);
  }
  var TG_IOS = 'https://apps.apple.com/tw/app/telegram-messenger/id686449807';
  var TG_ANDROID = 'https://play.google.com/store/apps/details?id=org.telegram.messenger';
  function navHtml() {
    // 步驟導航：1 綁定 Discord 2 認領此設備；完成打勾、目前高亮
    var cur = selfDone() ? 3 : (bind.discordBound || bind.tgBound) ? 2 : 1;
    var labs = [tx('綁定 Discord', 'Liên kết Discord'), tx('認領此設備', 'Nhận thiết bị này')];
    var h = '<div class="nav">';
    for (var i = 1; i <= 2; i++) {
      var cls = i < cur ? 'done' : i === cur ? 'cur' : '';
      h += '<div class="n ' + cls + '"><div class="dot">' + (i < cur ? '✓' : i) +
        '</div><div class="lab">' + labs[i - 1] + '</div></div>';
    }
    return h + '</div>';
  }
  function tgDownloadHtml() {
    return '<div class="sub" style="margin-top:14px">' + tx('還沒有通知APP？先下載：', 'Chưa có APP thông báo? Tải trước:') + '</div>' +
      '<div class="dlrow"><a class="btn ghost" target="_blank" rel="noopener" href="' + TG_IOS + '">' + tx('iOS 下載通知APP', 'Tải APP thông báo iOS') + '</a>' +
      '<a class="btn ghost" target="_blank" rel="noopener" href="' + TG_ANDROID + '">' + tx('Android 下載通知APP', 'Tải APP thông báo Android') + '</a></div>';
  }
  function tgStepHtml() {
    if (bind.tgBound) return '<div class="step"><div class="num done">✓</div><div><b>' + tx('綁定 通知APP', 'Liên kết APP thông báo') + '</b><span>' + tx('已綁定，客人送預約會通知你的通知APP', 'Đã liên kết, khách gửi đặt lịch sẽ thông báo qua APP của bạn') + '</span></div></div>';
    ensureTgInvite();
    return '<div class="step"><div class="num">1</div><div><b>' + tx('綁定APP 收客人預約的通知', 'Liên kết APP để nhận thông báo đặt lịch của khách') + '</b><span>' + tx('安裝完APP後 再點 綁定設備 按鈕，會自動帶入你的個人參數。客人仍是以透過LINE官方帳號進行預約配對。', 'Sau khi cài APP, bấm nút liên kết thiết bị, hệ thống sẽ tự điền thông tin cá nhân của bạn. Khách vẫn đặt lịch và ghép cặp qua tài khoản LINE chính thức.') + '</span></div></div>' +
      (bind.tgInviteUrl ? '<div class="linkbox">' + esc(bind.tgInviteUrl) + '</div>' +
        '<a class="btn" id="bkOpenTg" target="_blank" rel="noopener" href="' + esc(bind.tgInviteUrl) + '">' + tx('開啟通知APP加入', 'Mở APP thông báo để tham gia') + '</a>' +
        '<button class="btn ghost" id="bkCopyTg">' + tx('複製邀請連結', 'Sao chép liên kết mời') + '</button>' +
        (tgJoinClicked ? '<button class="btn ghost" id="bkCheckTg">' + tx('檢查綁定情形', 'Kiểm tra trạng thái liên kết') + '</button>' +
          (tgCheckMsg ? '<div class="sub" style="text-align:center;margin-top:8px">' + esc(tgCheckMsg) + '</div>' : '') : '') +
        (bind.tgManualCode ? '<div class="sub" style="text-align:center;margin-top:8px">' + tx('或加入 bot 後輸入個人唯一碼：', 'Hoặc sau khi tham gia bot, nhập mã cá nhân duy nhất: ') + '<b>' + esc(bind.tgManualCode) + '</b></div>' : '')
        : bind.tgManualCode ? '<div class="sub" style="text-align:center;margin-top:10px">' + tx('加入通知APP後輸入個人唯一碼：', 'Sau khi tham gia APP thông báo, nhập mã cá nhân duy nhất:') + '</div><div class="code" style="font-size:34px">' + esc(bind.tgManualCode) + '</div><div class="sub" style="text-align:center">' + tx('（邀請連結待後端設定後提供）', '(Liên kết mời sẽ có sau khi hệ thống cài đặt xong)') + '</div>'
        : '<div class="sub">' + tx('通知APP邀請連結產生中…', 'Đang tạo liên kết mời APP thông báo…') + '</div>') +
      '<div class="note">' + tx('連結含你的個人參數，一次性、10 分鐘有效。加入後會回「綁定完成」，之後客人送預約就通知你的通知APP，並可從通知APP看預約頁。', 'Liên kết chứa thông tin cá nhân của bạn, dùng một lần, hiệu lực 10 phút. Sau khi tham gia sẽ nhận “liên kết hoàn tất”, sau đó khách gửi đặt lịch sẽ thông báo qua APP và bạn có thể xem trang đặt lịch trong APP.') + '</div>' +
      tgDownloadHtml();
  }

  /* 綁定自己改 Discord（Chuan 2026-12-27）：專屬邀請連結附個人參數，
     授權加入同時綁定編號、自動開私人頻道；既有通知APP綁定保留完成資格。 */
  function dcStepHtml(prefix) { prefix = prefix || 'bk';
    if (bind.discordBound) return '<div class="step"><div class="num done">✓</div><div><b>' + tx('綁定 Discord', 'Liên kết Discord') + '</b><span>' + tx('已綁定，客人送預約會通知到你的私人頻道 ', 'Đã liên kết, khách gửi đặt lịch sẽ thông báo vào kênh riêng ') + '<b>🔒 #' + esc(bind.discordChannel || ((code() || '') + '-通知頻道')) + '</b></span></div></div>';
    ensureDiscordInvite();
    return '<div class="step"><div class="num">1</div><div><b>' + tx('綁定 Discord 收客人預約的通知', 'Liên kết Discord để nhận thông báo đặt lịch của khách') + '</b><span>' +
      (bind.tgBound ? tx('你已綁定通知APP，可改綁 Discord：開啟專屬邀請連結授權加入，就完成綁定並自動開你的私人頻道。', 'Bạn đã liên kết APP thông báo, có thể chuyển sang Discord: mở liên kết mời riêng và ủy quyền tham gia để hoàn tất và tự tạo kênh riêng.')
        : tx('開啟專屬邀請連結授權加入，就完成綁定編號，系統自動開你的私人頻道（編號＋通知頻道），不用輸入任何碼。', 'Mở liên kết mời riêng và ủy quyền tham gia là hoàn tất liên kết mã, hệ thống tự tạo kênh riêng của bạn, không cần nhập mã.')) + '</span></div></div>' +
      (bind.discordInviteUrl ? '<div class="linkbox">' + esc(bind.discordInviteUrl) + '</div>' +
        '<a class="btn dc" id="' + prefix + 'OpenDc" target="_blank" rel="noopener" href="' + esc(bind.discordInviteUrl) + '">' + tx('開啟邀請連結加入 Discord', 'Mở liên kết mời tham gia Discord') + '</a>' +
        '<button class="btn ghost" id="' + prefix + 'CopyDc">' + tx('複製邀請連結', 'Sao chép liên kết mời') + '</button>' +
        (dcJoinClicked ? '<button class="btn ghost" id="' + prefix + 'CheckDc">' + tx('檢查綁定情形', 'Kiểm tra trạng thái liên kết') + '</button>' +
          (dcCheckMsg ? '<div class="sub" style="text-align:center;margin-top:8px">' + esc(dcCheckMsg) + '</div>' : '') : '')
        : bind.discordErr ? '<div class="warn" style="margin:10px 0;max-width:none">' + esc(bind.discordErr) + '</div>' +
          '<button class="btn ghost" id="' + prefix + 'RetryDc">' + tx('重新產生邀請連結', 'Tạo lại liên kết mời') + '</button>'
        : '<div class="sub">' + tx('Discord 專屬邀請連結產生中…', 'Đang tạo liên kết mời riêng Discord…') + '</div>') +
      '<div class="note">' + tx('連結附你的個人參數，一次性、10 分鐘有效，不要傳給別人。授權加入後回來檢查綁定情形，看到私人頻道就完成。', 'Liên kết kèm thông tin cá nhân của bạn, dùng một lần, hiệu lực 10 phút, không chuyển cho người khác. Ủy quyền xong quay lại kiểm tra, thấy kênh riêng là hoàn tất.') + '</div>' +
      '<div class="sub" style="margin-top:14px">' + tx('還沒有 Discord？先下載註冊：', 'Chưa có Discord? Tải và đăng ký trước:') + '</div>' +
      '<div class="dlrow"><a class="btn ghostDc" target="_blank" rel="noopener" href="https://apps.apple.com/tw/app/discord-talk-play-hang-out/id985746746">' + tx('iOS 下載 Discord', 'Tải Discord iOS') + '</a>' +
      '<a class="btn ghostDc" target="_blank" rel="noopener" href="https://play.google.com/store/apps/details?id=com.discord">' + tx('Android 下載 Discord', 'Tải Discord Android') + '</a></div>';
  }
  function deviceStepHtml(prefix) { prefix = prefix || 'bk';
    if (bind.deviceBound) return '<div class="step"><div class="num done">✓</div><div><b>' + tx('認領此設備', 'Nhận thiết bị này') + '</b><span>' + tx('已綁定設備，老點預約已可使用', 'Đã liên kết thiết bị, đặt lịch khách quen đã dùng được') + '</span></div></div>';
    if (!bind.discordBound) return '<div class="step"><div class="num wait">2</div><div><b>' + tx('認領此設備', 'Nhận thiết bị này') + '</b><span>' + tx('完成步驟 1 綁定 Discord 後開啟', 'Hoàn tất bước 1 liên kết Discord rồi mở') + '</span></div></div>';
    return '<div class="step"><div class="num">2</div><div><b>' + tx('認領此設備', 'Nhận thiết bị này') + '</b><span>' +
      tx('請把確認碼傳到你的 Discord 私人頻道，再輸入完成本人確認。', 'Gửi mã xác nhận vào kênh riêng Discord của bạn rồi nhập để xác nhận chính chủ.') +
      (bind.everDeviceBound ? tx('<br>之所以這台未綁定，可能是：<br>1. 你用不同的手機<br>2. 你用不同的瀏覽器<br>3. 你重置過<br>4. 你清除過瀏覽器暫存／快取<br>5. 你用無痕模式開啟', '<br>Thiết bị này chưa liên kết có thể vì:<br>1. Bạn dùng điện thoại khác<br>2. Bạn dùng trình duyệt khác<br>3. Bạn đã đặt lại máy<br>4. Bạn đã xóa bộ nhớ đệm / cache trình duyệt<br>5. Bạn mở bằng chế độ ẩn danh') : '') +
      '</span></div></div>' +
      '<button class="btn dc" id="' + prefix + 'SendDcCode"' + (dcCodeBusy ? ' disabled' : '') + '>' +
      (dcCodeBusy ? tx('傳送中…', 'Đang gửi…') : dcCodeSent ? tx('重新傳送確認碼到我的 Discord 私人頻道', 'Gửi lại mã xác nhận vào kênh riêng Discord của tôi') : tx('傳送確認碼到我的 Discord 私人頻道', 'Gửi mã xác nhận vào kênh riêng Discord của tôi')) + '</button>' +
      (dcCodeSent
        ? '<input class="inp" id="' + prefix + 'DcCodeInput" inputmode="numeric" autocomplete="one-time-code" maxlength="5" value="' + esc(dcCodeInputVal || '') + '" placeholder="' + tx('確認碼', 'Mã xác nhận') + '">' +
          '<button class="btn dc" id="' + prefix + 'VerifyDcCode">' + tx('輸入確認碼認領', 'Nhập mã xác nhận để nhận thiết bị') + '</button>' +
          '<div class="sub" style="text-align:center;margin-top:8px">' + tx('確認碼已傳到你的 Discord 私人頻道，10 分鐘內有效、一次性', 'Mã xác nhận đã gửi vào kênh riêng Discord của bạn, hiệu lực 10 phút, dùng một lần') + '</div>'
        : '');
  }
  function renderSelf(force) {
    var el = document.getElementById('bkSelf'); if (!el) return;
    var done = selfDone();
    var pairCard = document.getElementById('bkPairCard');
    if (pairCard) pairCard.style.display = 'none'; /* 給客人綁定先隱藏（Chuan 2026-12-27） */
    var started = selfStarted || selfHasProgress() || done;
    var sig = [bind.discordBound ? 1 : 0, bind.tgBound ? 1 : 0, bind.deviceBound ? 1 : 0, bind.everDeviceBound ? 1 : 0,
      started ? 1 : 0, selfExpanded ? 1 : 0, dcCodeSent ? 1 : 0, dcCodeBusy ? 1 : 0,
      bind.discordInviteUrl || '', bind.discordErr || '', bind.discordChannel || '',
      dcJoinClicked ? 1 : 0, dcCheckMsg, isVi() ? 'vi' : 'zh'].join('|');
    if (!force && el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    if (!started) {
      el.innerHTML = '<span class="tag">' + tx('綁定自己', 'Liên kết của tôi') + '</span>' +
        '<button class="btn" id="bkStartBind">' + tx('開始綁定', 'Bắt đầu liên kết') + '</button>';
      document.getElementById('bkStartBind').addEventListener('click', function () {
        selfStarted = true; bpStep('self', { started: true, expanded: selfExpanded, step: bind.discordBound ? 'device' : 'discord' }); renderSelf(true);
      });
      return;
    }
    if (done && !selfExpanded) {
      el.innerHTML = '<button class="collapse" id="bkSelfToggle"><span class="tag">' + tx('綁定自己', 'Liên kết của tôi') + '</span>' +
        '<span><span class="ok">✓ ' + tx('已完成', 'Đã hoàn tất') + '</span><span class="chev">▾</span></span></button>';
      document.getElementById('bkSelfToggle').addEventListener('click', function () {
        selfExpanded = true; bpStep('self', { started: true, expanded: true, done: true }); renderSelf(true);
      });
      return;
    }
    var head = '<span class="tag">' + tx('綁定自己', 'Liên kết của tôi') + '</span>' + navHtml();
    el.innerHTML = head + dcStepHtml() + deviceStepHtml() +
      (done ? '<button class="btn ghost" id="bkSelfCollapse">' + tx('收合', 'Thu gọn') + '</button>' : '');
    var od = document.getElementById('bkOpenDc');
    if (od) od.addEventListener('click', function () {
      dcJoinClicked = true; dcCheckMsg = '';
      bpStep('discord', { step: 'joined', joinClicked: true });
      setTimeout(function(){ renderSelf(true); }, 300);
    });
    var ckd = document.getElementById('bkCheckDc');
    if (ckd) ckd.addEventListener('click', function () {
      dcCheckMsg = tx('檢查中…', 'Đang kiểm tra…'); renderSelf(true); loadBindStatus();
      setTimeout(function () {
        if (!bind.discordBound) { dcCheckMsg = tx('尚未偵測到綁定：請確認已在 Discord 授權加入，看到私人頻道後再檢查', 'Chưa phát hiện liên kết: vui lòng xác nhận đã ủy quyền tham gia Discord, thấy kênh riêng rồi kiểm tra lại'); renderSelf(true); }
      }, 1500);
    });
    var cpd = document.getElementById('bkCopyDc');
    if (cpd) cpd.addEventListener('click', function () { copyText(bind.discordInviteUrl, cpd); });
    var rd = document.getElementById('bkRetryDc');
    if (rd) rd.addEventListener('click', function () { bind.discordErr = ''; bind.discordInviteUrl = ''; renderSelf(true); });
    var sc = document.getElementById('bkSelfCollapse');
    if (sc) sc.addEventListener('click', function () {
      selfExpanded = false; bpStep('self', { started: true, expanded: false, done: done }); renderSelf(true);
    });
    var send = document.getElementById('bkSendDcCode');
    if (send) send.addEventListener('click', sendDcDeviceCode);
    var ver = document.getElementById('bkVerifyDcCode');
    if (ver) ver.addEventListener('click', verifyDcDeviceCode);
  }
  function updateCheckBtn() {
    var ck = document.getElementById('bkCheckTg'); if (!ck) return;
    var left = Math.ceil((tgCheckUntil - Date.now()) / 1000);
    if (left > 0) { ck.disabled = true; ck.textContent = tx('檢查綁定情形（', 'Kiểm tra trạng thái liên kết (') + left + tx(' 秒後可再查）', ' giây nữa kiểm tra lại)'); }
    else { ck.disabled = false; ck.textContent = tx('檢查綁定情形', 'Kiểm tra trạng thái liên kết'); }
  }
  function checkTgBind(auto) {
    if (!overlay || bind.tgBound) return;
    if (Date.now() < tgCheckUntil) { updateCheckBtn(); return; }
    tgCheckUntil = Date.now() + 30000;
    bpStep('tg', { step: 'checking', joinClicked: true, checkUntil: tgCheckUntil,
      inviteUrl: bind.tgInviteUrl || '', manualCode: bind.tgManualCode || '', inviteExpiresAt: bind.tgInviteExpiresAt || 0 });
    if (tgCheckTimer) clearInterval(tgCheckTimer);
    tgCheckTimer = setInterval(updateCheckBtn, 1000);
    updateCheckBtn();
    api('/api/booking/bind/status', {}).then(function (j) {
      bind = Object.assign({}, bind, j);
      tgCheckMsg = j.tgBound ? tx('已綁定通知APP，進入步驟 2 認領此設備', 'Đã liên kết APP thông báo, sang bước 2 nhận thiết bị này')
        : tx('尚未偵測到綁定：請確認已在通知APP按開始／送出個人唯一碼，回「綁定完成」後再檢查', 'Chưa phát hiện liên kết: vui lòng xác nhận đã bấm bắt đầu / gửi mã cá nhân duy nhất trong APP thông báo, sau khi nhận “liên kết hoàn tất” rồi kiểm tra lại');
      bpStep('tg', { step: j.tgBound ? 'done' : 'joined', done: !!j.tgBound, joinClicked: true,
        checkMsg: tgCheckMsg, checkUntil: tgCheckUntil });
      if (j.tgBound) bpStep('self', { started: true, expanded: selfExpanded, step: 'device' });
      renderSelf(true); updateCheckBtn();
    }).catch(function () {
      tgCheckMsg = tx('檢查失敗，請稍後再試', 'Kiểm tra thất bại, vui lòng thử lại sau'); renderSelf(true); updateCheckBtn();
    });
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && tgJoinClicked) checkTgBind(true);
  });
  window.addEventListener('focus', function () { if (tgJoinClicked) checkTgBind(true); });
  function sendDcDeviceCode() {
    if (dcCodeBusy) return;
    dcCodeBusy = true; renderSelf(true);
    bpStep('device', { step: 'sending', codeSent: dcCodeSent });
    api('/api/booking/bind/discord-device-code', {}).then(function (j) {
      dcCodeSent = true; setErr('');
      bpStep('device', { step: 'code-sent', codeSent: true,
        expiresAt: Number(j && j.expiresAt) || (Date.now() + 600000) });
    }).catch(function (e) {
      setErr(tx('確認碼傳送失敗：', 'Gửi mã xác nhận thất bại: ') + errTx(e, '請稍後再試', 'Vui lòng thử lại sau'));
    }).then(function () { dcCodeBusy = false; renderSelf(true); if (oaStep === 5) renderOwnOa(); });
  }
  function verifyDcDeviceCode() {
    var inp = document.getElementById('bkOaSelfDcCodeInput') || document.getElementById('bkDcCodeInput');
    var v = inp ? String(inp.value || '').replace(/\D/g, '') : '';
    if (!/^\d{5}$/.test(v)) { setErr(tx('確認碼是 5 位數字，請看 Discord 私人頻道訊息輸入', 'Mã xác nhận gồm 5 chữ số, vui lòng xem tin nhắn trong kênh riêng Discord rồi nhập')); return; }
    api('/api/booking/bind/discord-device-verify', { confirmCode: v }).then(function (j) {
      if (j.syncToken) { try { localStorage.setItem('d1-sync-token', j.syncToken); } catch (e) {} }
      bind.deviceBound = true; dcCodeSent = false; setErr('');
      bpStep('device', { step: 'done', done: true, codeSent: false });
      bpStep('self', { started: true, expanded: selfExpanded, done: selfDone(), step: 'done' });
      dcCodeInputVal = ''; renderSelf(true); if (oaStep === 5) renderOwnOa(); loadBindStatus();
    }).catch(function (e) {
      setErr(errTx(e, '確認碼不正確，請確認 Discord 私人頻道訊息後再輸入', 'Mã xác nhận không đúng, vui lòng kiểm tra tin nhắn trong kênh riêng Discord rồi nhập lại'));
    });
  }
  function sendTgDeviceCode() {
    if (tgCodeBusy) return;
    tgCodeBusy = true; renderSelf(true);
    bpStep('device', { step: 'sending', codeSent: tgCodeSent });
    api('/api/booking/bind/tg-device-code', {}).then(function (j) {
      tgCodeSent = true; setErr('');
      bpStep('device', { step: 'code-sent', codeSent: true,
        expiresAt: Number(j && j.expiresAt) || (Date.now() + 600000) });
    }).catch(function (e) {
      setErr(tx('確認碼傳送失敗：', 'Gửi mã xác nhận thất bại: ') + errTx(e, '請稍後再試', 'Vui lòng thử lại sau'));
    }).then(function () { tgCodeBusy = false; renderSelf(true); });
  }
  function verifyTgDeviceCode() {
    var inp = document.getElementById('bkTgCodeInput');
    var v = inp ? String(inp.value || '').replace(/\D/g, '') : '';
    if (!/^\d{5}$/.test(v)) { setErr(tx('確認碼是 5 位數字，請看通知APP訊息輸入', 'Mã xác nhận gồm 5 chữ số, vui lòng xem tin nhắn trong APP thông báo rồi nhập')); return; }
    api('/api/booking/bind/tg-device-verify', { confirmCode: v }).then(function (j) {
      if (j.syncToken) { try { localStorage.setItem('d1-sync-token', j.syncToken); } catch (e) {} }
      bind.deviceBound = true; tgCodeSent = false; setErr('');
      bpStep('device', { step: 'done', done: true, codeSent: false });
      bpStep('self', { started: true, expanded: selfExpanded, done: selfDone(), step: 'done' });
      renderSelf(true); loadBindStatus();
    }).catch(function (e) {
      setErrerrTx(e, '確認碼不正確，請確認通知APP訊息後再輸入', 'Mã xác nhận không đúng, vui lòng kiểm tra tin nhắn trong APP thông báo rồi nhập lại');
    });
  }
  /* ── 老師預約頁（自約替代頁面，綁自己完成後顯示；設定在最下面）── */
  var bkData = null, bkLockDate = '', bkShowAdd = false, bkLoading = false;
  function bkTpToday() {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date()); }
    catch (e) { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  }
  function bkNowParts() {
    var parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
    var o = {}; parts.forEach(function (x) { o[x.type] = x.value; });
    return { date: o.year + '-' + o.month + '-' + o.day, time: (o.hour === '24' ? '00' : o.hour) + ':' + o.minute };
  }
  function bkAddDays(iso, n) { var d = new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000); return d.toISOString().slice(0, 10); }
  function bkFmtDate(iso) { var p = String(iso || '').split('-'); return p.length === 3 ? Number(p[1]) + '/' + Number(p[2]) : iso; }
  function bkToMin(t) { var p = String(t || '').split(':'); return Number(p[0]) * 60 + Number(p[1] || 0); }
  function bkMinutesOf(item) { var m = String(item || '').match(/(\d+)\s*分/); return m ? Number(m[1]) : 60; }
  function bkBuildDays(j, from) {
    var work = j.workHours || { workStart: '09:00', workEnd: '21:00' };
    var workCross = bkToMin(work.workEnd) <= bkToMin(work.workStart);
    var nowTp = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
    var nowAbs = Date.parse(bkTpToday() + 'T00:00:00Z') / 60000 + bkToMin(nowTp === '24:00' ? '00:00' : nowTp);
    var rest = {}; (j.restDates || []).forEach(function (d) { rest[d] = true; });
    var locks = {}; (j.locks || []).forEach(function (l) { locks[l.date + ' ' + l.time] = true; });
    var out = [];
    for (var i = 0; i < 14; i++) {
      var date = bkAddDays(from, i);
      out.push({ date: date, weekday: new Date(date + 'T00:00:00Z').getUTCDay(), rest: !!rest[date],
        slots: (j.slots || []).map(function (sd) {
          var slotAbs = Date.parse(date + 'T00:00:00Z') / 60000 + bkToMin(sd.time) + (sd.dayOffset || 0) * 1440;
          var booked = (j.bookings || []).some(function (b) {
            var bAbs = Date.parse(b.date + 'T00:00:00Z') / 60000 + bkToMin(b.time)
              + (workCross && bkToMin(b.time) < bkToMin(work.workStart) ? 1440 : 0);
            return slotAbs < bAbs + (b.durationMin || bkMinutesOf(b.item)) && bAbs < slotAbs + 30;
          });
          return { time: sd.time, label: sd.label || sd.time, dayOffset: sd.dayOffset || 0,
            past: slotAbs <= nowAbs, locked: !!locks[date + ' ' + sd.time], booked: booked };
        }) });
    }
    return out;
  }
  function loadTeacherPage() {
    if (bkLoading) return;
    bkLoading = true;
    var from = bkTpToday();
    api('/api/booking/teacher/list', { from: from, to: bkAddDays(from, 13) }).then(function (j) {
      bkData = j; bkData.days = bkBuildDays(j, from);
      state.pending = Number(j.unhandledCount) || 0; renderBadge();
      if (!bkLockDate || !bkData.days.some(function (d) { return d.date === bkLockDate; })) {
        var f = bkData.days.filter(function (d) { return !d.rest; })[1] || bkData.days[0];
        bkLockDate = f ? f.date : '';
      }
      renderTeacherPage();
    }).catch(function (e) {
      var el = document.getElementById('bkBooking');
      if (el) el.innerHTML = '<div class="card"><h1>' + tx('老點預約', 'Đặt lịch khách quen') + '</h1><div class="sub">' +
        escerrTx(e, '目前連不上預約系統，請稍後再試', 'Hiện không kết nối được hệ thống đặt lịch, vui lòng thử lại sau') + '</div>' +
        '<button class="btn ghost" id="bkRetry">' + tx('重新載入', 'Tải lại') + '</button></div>';
      var r = document.getElementById('bkRetry');
      if (r) r.addEventListener('click', function () { bkData = null; loadTeacherPage(); });
    }).then(function () { bkLoading = false; });
  }
  function bkConflicts() {
    var out = [];
    var bs = (bkData.bookings || []).slice().sort(function (a, b) { return (a.date + a.time) < (b.date + b.time) ? -1 : 1; });
    for (var i = 0; i < bs.length; i++) for (var k = i + 1; k < bs.length; k++) {
      if (bs[i].date !== bs[k].date) continue;
      var endI = bkToMin(bs[i].time) + (bs[i].durationMin || bkMinutesOf(bs[i].item));
      if (bkToMin(bs[k].time) <= endI) out.push('⚠ ' + bkFmtDate(bs[i].date) + ' ' + bs[i].time + ' ' + itemTx(bs[i].item) + tx(' 與 ', ' gần với lịch ') + bs[k].time + tx(' 預約接近，請確認是否撞期', ', vui lòng kiểm tra có trùng lịch không'));
    }
    return out;
  }
  /* 客戶管理老點搜尋：只讀本機自己編號的 custdb-<code>（客管）與
     customers-<code>（舊客戶清單），不跨老師、不送後端。 */
  function bkFmtPhone(ph) {
    var d = String(ph || '').replace(/\D/g, '');
    return d.length === 10 ? d.slice(0, 4) + '-' + d.slice(4, 7) + '-' + d.slice(7) : String(ph || '');
  }
  function bkCustTitle(t) {
    return (isVi() ? { sir: 'anh', ms: 'chị', couple: 'cặp đôi', group: 'khách đoàn' } : { sir: '先生', ms: '小姐', couple: '情侶', group: '團客' })[t] || String(t || '');
  }
  function bkSearchCustomers(q) {
    var digits = String(q || '').replace(/\D/g, '');
    if (digits.length < 3) return [];
    var out = [], seen = {};
    function push(name, title, phone, lastAt) {
      var d = String(phone || '').replace(/\D/g, '');
      if (!d || d.indexOf(digits) === -1 || seen[d]) return;
      seen[d] = true;
      var nm = String(name || '').trim(), tt = bkCustTitle(title).trim();
      var full = nm && tt && nm.slice(-tt.length) !== tt ? nm + tt : (nm || tt);
      out.push({ name: full, phone: bkFmtPhone(phone), lastAt: Number(lastAt) || 0 });
    }
    if (MOCK) {
      push('林', '先生', '0912-345-678', 3);
      push('陳', '小姐', '0912-888-999', 2);
      push('王', '先生', '0987-654-321', 1);
      return out.sort(function (a, b) { return b.lastAt - a.lastAt; }).slice(0, 6);
    }
    try {
      var db = JSON.parse(localStorage.getItem('custdb-' + code()) || '{}') || {};
      Object.keys(db).forEach(function (k) { var c = db[k] || {}; push(c.custName, c.custTitle, c.custPhone, c.lastAt); });
    } catch (e) {}
    try {
      var list = JSON.parse(localStorage.getItem('customers-' + code()) || '[]') || [];
      list.forEach(function (c) { if (c) push(c.name, c.title, c.phone, c.lastServedAt || c.updatedAt); });
    } catch (e) {}
    return out.sort(function (a, b) { return b.lastAt - a.lastAt; }).slice(0, 6);
  }
  function bkWireCustSearch() {
    var phoneInp = document.getElementById('bkAPhone');
    var nameInp = document.getElementById('bkAName');
    var box = document.getElementById('bkCustHits');
    if (!phoneInp || !box) return;
    phoneInp.addEventListener('input', function () {
      var hits = bkSearchCustomers(phoneInp.value);
      box.innerHTML = hits.map(function (c, i) {
        return '<button type="button" class="custhit" data-custhit="' + i + '"><b>' + esc(c.phone) + '</b><span>' + esc(c.name) + '</span></button>';
      }).join('');
      box.querySelectorAll('[data-custhit]').forEach(function (b) {
        b.addEventListener('click', function () {
          var c = hits[Number(b.dataset.custhit)]; if (!c) return;
          phoneInp.value = c.phone;
          if (nameInp) nameInp.value = c.name;
          box.innerHTML = '';
        });
      });
    });
  }
  function renderTeacherPage() {
    var el = document.getElementById('bkBooking'); if (!el || !bkData) return;
    var st = bkData.status || {}, pending = Number(bkData.unhandledCount) || 0;
    var day = (bkData.days || []).filter(function (d) { return d.date === bkLockDate; })[0] || {};
    var wd = isVi() ? ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'] : ['日', '一', '二', '三', '四', '五', '六'];
    el.innerHTML =
      '<div class="card"><h1>' + tx('老點預約（測試版）', 'Đặt lịch khách quen (bản thử)') + '</h1><div class="sub">' + tx('老師 ', 'Giáo viên ') + esc(code()) + '・' + esc(storeTx(bkData.store)) + '</div>' +
      '<div class="wkrow"><b>' + tx('目前工作狀態', 'Trạng thái làm việc hiện tại') + '</b><button type="button" id="bkSwitch" class="wkSwitch ' + (st.busy ? 'busy' : 'idle') + '" aria-label="' + (st.busy ? tx('做事中，點一下切換為沒做事', 'Đang làm, bấm để chuyển sang không làm') : tx('沒做事，點一下切換為做事中', 'Không làm, bấm để chuyển sang đang làm')) + '"><span class="knob"></span><span class="lab">' + (st.busy ? tx('做事中', 'Đang làm') : tx('沒做事', 'Không làm')) + '</span></button></div>' +
      '<div class="sub" style="margin-top:8px">' + tx('客人端同步顯示：', 'Phía khách hiển thị đồng bộ: ') + (st.busy ? tx('忙碌中', 'Đang bận') + (st.sinceText ? tx('（自 ', ' (từ ') + esc(st.sinceText) + tx(' 開始）', ')') : '') : tx('空閒中（可預約）', 'Đang rảnh (có thể đặt lịch)')) + '</div></div>' +
      '<div class="sec"><b>' + tx('近期預約', 'Lịch hẹn sắp tới') + ' (' + (bkData.bookings || []).length + ')</b>' + (pending ? '<span class="badge">' + tx('未處理 ', 'Chưa xử lý ') + pending + '</span>' : '') + '</div>' +
      ((bkData.bookings || []).length ? bkData.bookings.map(function (b) {
        var pend = b.status === 'pending';
        var dp = String(b.date || '').split('-');
        var endMin = bkToMin(b.time) + (b.durationMin || bkMinutesOf(b.item));
        var endT = String(Math.floor(endMin / 60) % 24).padStart(2, '0') + ':' + String(endMin % 60).padStart(2, '0');
        return '<div class="bk"><div class="dbadge"><span class="mo">' + (isVi() ? 'Thg ' : '') + esc(Number(dp[1]) || '') + tx('月', '') + '</span><span class="dy">' + esc(Number(dp[2]) || '') + '</span></div>' +
          '<div class="tm">' + esc(b.time) + '<span class="sep">|</span>' + esc(endT) + '</div>' +
          '<div class="who"><div class="r1"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/></svg>' + esc(b.name) + (b.phone ? '<span class="ph">' + esc(bkFmtPhone(b.phone)) + '</span>' : '') + '</div>' +
          '<div class="r2"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>' + esc(itemTx(b.item)) + '</div>' +
          (pend ? '<div class="pend" style="margin-top:6px">' + tx('待你確認後通知客人', 'Chờ bạn xác nhận rồi thông báo cho khách') + '</div>' : b.status === 'suggested' ? '<div class="pend" style="margin-top:6px;color:#7c3aed">' + tx('已建議其他時間，等待客人回覆', 'Đã đề xuất giờ khác, chờ khách trả lời') + '</div>' : '') +
          '<div class="r3"><span class="tag">' + (b.source === 'guest' ? tx('客人送出', 'Khách gửi') : tx('自行輸入', 'Tự nhập')) + '</span>' +
          '<span class="acts2">' + (pend ? '<button type="button" class="tag" data-bkhandle="' + esc(b.id) + '" style="background:#06c755;color:#fff">' + tx('已確認', 'Đã xác nhận') + '</button>' : '') +
          '<button type="button" class="tag" data-bkcancel="' + esc(b.id) + '" style="background:#e8edf1;color:#7d8b96">' + tx('取消', 'Hủy') + '</button></span></div></div></div>';
      }).join('') : '<div class="card"><div class="sub">' + tx('目前沒有預約', 'Hiện chưa có lịch hẹn') + '</div></div>') +
      bkConflicts().map(function (c) { return '<div class="warn">' + esc(c) + '</div>'; }).join('') +
      '<div class="card"><label>' + esc(bkFmtDate(bkLockDate)) + tx(' 時段鎖定（點一下切換鎖定）', ' Khóa khung giờ (bấm để bật/tắt khóa)') + '</label>' +
      '<div class="dates" style="margin-bottom:10px">' + (bkData.days || []).map(function (d, i) {
        return '<button type="button" class="date' + (d.rest ? ' off' : '') + (d.date === bkLockDate ? ' on' : '') + '" data-bklockdate="' + esc(d.date) + '"><b>' + esc(bkFmtDate(d.date)) + '</b>' + tx('週', '') + wd[d.weekday] + (d.rest ? '<small>' + tx('排休', 'Ngày nghỉ') + '</small>' : '') + '</button>';
      }).join('') + '</div><div class="times">' +
      (day.slots || []).map(function (s) {
        var cls = s.past ? ' off' : (s.locked ? ' lock' : (s.booked ? ' off' : ''));
        var cap = s.past ? '<small>' + tx('已過', 'Đã qua') + '</small>' : (s.locked ? '<small>' + tx('已鎖定', 'Đã khóa') + '</small>' : (s.booked ? '<small>' + tx('已預約', 'Đã đặt') + '</small>' : ''));
        return '<button type="button" class="t' + cls + '" data-bklock="' + esc(s.time) + '"' + (s.past ? ' disabled' : '') + '>' + esc(s.label || s.time) + cap + '</button>';
      }).join('') + '</div><div class="sub" style="margin-top:8px">' +
      ((bkData.workHours && bkData.workHours.source === 'fallback') ? tx('上下工未設定，暫用 09:00~21:00；', 'Chưa cài giờ vào/ra ca, tạm dùng 09:00~21:00; ') : tx('依在店資訊上下工', 'Theo giờ vào/ra ca tại tiệm, ')) +
      tx('每 30 分列出，24:00 後為隔日凌晨歸屬當日班別；已過時間變灰，鎖定後客人端變灰不可點；排休日自動全灰', 'liệt kê mỗi 30 phút, sau 24:00 là rạng sáng hôm sau thuộc ca của ngày đó; giờ đã qua chuyển xám, sau khi khóa phía khách chuyển xám không bấm được; ngày nghỉ tự động xám toàn bộ') + '</div></div>' +
      (bkShowAdd
        ? '<div class="card"><label>' + tx('輸入櫃台拿到的預約', 'Nhập lịch hẹn nhận từ quầy lễ tân') + '</label>' +
          '<div class="row" style="margin-bottom:8px"><input id="bkAName" placeholder="' + tx('客人稱呼', 'Tên gọi của khách') + '"><input id="bkAPhone" placeholder="' + tx('電話（可空，輸入搜尋老點）', 'Số điện thoại (có thể để trống, nhập để tìm khách quen)') + '" inputmode="tel" autocomplete="off"></div>' +
          '<div class="custhits" id="bkCustHits"></div>' +
          '<div class="row" style="margin-bottom:8px"><input id="bkADate" type="date" value="' + esc(bkNowParts().date) + '"><input id="bkATime" type="time" value="' + esc(bkNowParts().time) + '"></div>' +
          '<div class="row"><select id="bkAItem">' + (bkData.items || []).map(function (it, i) { return '<option value="' + esc(it.name) + '"' + (i === 2 ? ' selected' : '') + '>' + esc(itemTx(it.name)) + '</option>'; }).join('') + '</select></div>' +
          '<button class="btn" id="bkASubmit" style="margin-top:12px">' + tx('新增預約', 'Thêm lịch hẹn') + '</button><div class="err" id="bkAErr"></div></div>'
        : '<div style="max-width:460px;margin:0 auto"><button class="btn ghost" id="bkAOpen">＋ ' + tx('輸入櫃台拿到的預約', 'Nhập lịch hẹn nhận từ quầy lễ tân') + '</button></div>');
    document.getElementById('bkSwitch').addEventListener('click', function () { bkSetBusy(!st.busy); });
    el.querySelectorAll('[data-bklockdate]').forEach(function (b) { b.addEventListener('click', function () { bkLockDate = b.dataset.bklockdate; renderTeacherPage(); }); });
    el.querySelectorAll('[data-bklock]').forEach(function (b) { b.addEventListener('click', function () { bkToggleLock(b.dataset.bklock); }); });
    el.querySelectorAll('[data-bkhandle]').forEach(function (b) { b.addEventListener('click', function () { bkAct('/api/booking/teacher/handle', b.dataset.bkhandle); }); });
    el.querySelectorAll('[data-bkcancel]').forEach(function (b) { b.addEventListener('click', function () { if (confirm(tx('確定取消這筆預約？', 'Xác nhận hủy lịch hẹn này?'))) bkAct('/api/booking/teacher/cancel', b.dataset.bkcancel); }); });
    var open = document.getElementById('bkAOpen');
    if (open) open.addEventListener('click', function () { bkShowAdd = true; renderTeacherPage(); });
    var sub = document.getElementById('bkASubmit');
    if (sub) sub.addEventListener('click', bkAddBooking);
    bkWireCustSearch();
  }
  function bkAct(path, id) {
    api(path, { id: id }).then(function () { bkData = null; loadTeacherPage(); refreshStatus(); })
      .catch(function (e) { alert(tx('操作失敗：', 'Thao tác thất bại: ') + errTx(e, '請檢查網路後再試', 'Vui lòng kiểm tra mạng rồi thử lại')); });
  }
  function bkSetBusy(busy) {
    api('/api/booking/teacher/status/set', { busy: busy }).then(function (j) {
      bkData.status = j.status || { busy: busy, sinceText: null };
      state.busy = busy; state.since = (j.status && j.status.sinceText) || ''; renderPill();
      renderTeacherPage();
    }).catch(function (e) { alert(tx('狀態切換失敗：', 'Chuyển trạng thái thất bại: ') + errTx(e, '請檢查網路後再試', 'Vui lòng kiểm tra mạng rồi thử lại')); });
  }
  function bkToggleLock(time) {
    var day = (bkData.days || []).filter(function (d) { return d.date === bkLockDate; })[0];
    var slot = day && day.slots.filter(function (s) { return s.time === time; })[0];
    if (!slot) return;
    var next = !slot.locked; slot.locked = next; renderTeacherPage();
    api('/api/booking/teacher/lock', { date: bkLockDate, time: time, locked: next })
      .catch(function (e) { slot.locked = !next; renderTeacherPage(); alert(tx('鎖定失敗：', 'Khóa thất bại: ') + errTx(e, '請檢查網路後再試', 'Vui lòng kiểm tra mạng rồi thử lại')); });
  }
  function bkAddBooking() {
    var name = document.getElementById('bkAName').value.trim();
    var err = document.getElementById('bkAErr');
    if (!name) { err.textContent = tx('請填客人稱呼', 'Vui lòng điền tên gọi của khách'); return; }
    var body = { date: document.getElementById('bkADate').value, time: document.getElementById('bkATime').value,
      item: document.getElementById('bkAItem').value, name: name, phone: document.getElementById('bkAPhone').value.trim() };
    api('/api/booking/teacher/add', body).then(function (j) {
      bkShowAdd = false;
      if (j.warning || (j.conflicts && j.conflicts.length)) alert(tx('已新增，但', 'Đã thêm, nhưng ') + (j.warning || tx('與既有預約接近，請確認是否撞期', 'gần với lịch hẹn hiện có, vui lòng kiểm tra có trùng lịch không')));
      bkData = null; loadTeacherPage();
    }).catch(function (e) { err.textContent = tx('新增失敗：', 'Thêm thất bại: ') + errTx(e, '請檢查網路後再試', 'Vui lòng kiểm tra mạng rồi thử lại'); });
  }
  /* ── LINE 備份認證（次要入口）：方式一 LINE 登入按鈕 / 方式二主動式認證 ──
     主動式認證＝老師主動把綁定碼/確認碼貼到 LINE 官方帳號完成認證，
     是 LINE 備份與 2 系列登入方式之一，不是二階段認證。 */
  function lineCodeBoxHtml() {
    if (codeGenerating) return '<div class="sub" style="text-align:center;margin-top:12px">' + tx('產生中…', 'Đang tạo…') + '</div>';
    if (!pendingCode) return '';
    var p = pendingCode;
    return '<div class="lbl" style="margin-top:14px">' + esc(codeLabelTx(p.label)) + '</div>' +
      '<div class="code">' + esc(p.value) + '</div>' +
      '<div class="sub" style="text-align:center">' + tx('貼上文字：', 'Nội dung dán: ') + '<b>' + esc(p.pasteText) + '</b></div>' +
      '<div class="count" id="bkCount"></div>' +
      '<button class="btn ghost" id="bkCopyBind">' + tx('複製', 'Sao chép ') + esc(codeLabelTx(p.label)) + '</button>' +
      '<a class="btn green" target="_blank" rel="noopener" href="' + esc(OA_FALLBACK) + '">' + tx('開啟 LINE 官方帳號', 'Mở tài khoản LINE chính thức') + '</a>' +
      '<div class="sub" style="margin-top:8px">' + tx('到官方帳號貼上送出，驗證正確即完成主動式認證。', 'Dán vào tài khoản chính thức rồi gửi, xác thực đúng là hoàn tất xác thực chủ động.') + '</div>';
  }
  function renderLineBackup(force) {
    var el = document.getElementById('bkLine'); if (!el) return;
    var sig = [lineBackupOpen ? 1 : 0, bind.lineBound ? 1 : 0,
      pendingCode ? pendingCode.pasteText : '', codeGenerating ? 1 : 0, isVi() ? 'vi' : 'zh'].join('|');
    if (!force && el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    if (!lineBackupOpen) {
      el.innerHTML = '<button class="collapse" id="bkLineToggle"><span class="tag">' + tx('LINE 備份認證', 'Xác thực sao lưu LINE') + '</span>' +
        '<span class="chev">▾</span></button>' +
        '<div class="sub" style="margin-top:8px">' + tx('備份與 2 系列登入方式之一，老師端預約綁定以 Discord 為主，不用先做這裡。', 'Một trong các cách đăng nhập sao lưu và hệ 2, liên kết đặt lịch phía giáo viên chủ yếu dùng Discord, không cần làm mục này trước.') + '</div>';
      document.getElementById('bkLineToggle').addEventListener('click', function () {
        lineBackupOpen = true;
        bpStep('lineBackup', { open: true, pendingCode: pendingCode, claimToken: claimToken });
        renderLineBackup(true);
      });
      return;
    }
    var confirm = !!bind.everDeviceBound && !bind.deviceBound;
    el.innerHTML = '<button class="collapse" id="bkLineToggle"><span class="tag">' + tx('LINE 備份認證', 'Xác thực sao lưu LINE') + '</span>' +
      '<span class="chev">▴</span></button>' +
      '<div class="step"><div class="num">1</div><div><b>' + tx('LINE 登入按鈕', 'Nút đăng nhập LINE') + '</b><span>' + tx('到設定頁按「使用LINE登入」，用 LINE 身分登入（雲端備份與 2 系列登入方式一）。', 'Vào trang cài đặt bấm “Đăng nhập bằng LINE”, dùng danh tính LINE để đăng nhập (cách 1 cho sao lưu đám mây và hệ 2).') +
      (bind.lineBound ? tx('目前記錄：已綁定 LINE。', 'Bản ghi hiện tại: đã liên kết LINE.') : '') + '</span></div></div>' +
      '<div class="step"><div class="num">2</div><div><b>' + tx('主動式認證', 'Xác thực chủ động') + '</b><span>' + tx('產生', 'Tạo ') + codeLabelTx(confirm ? '確認碼' : '綁定碼') +
      tx('，主動貼到 LINE 官方帳號完成認證（方式二，不用跳瀏覽器登入）。', ', chủ động dán vào tài khoản LINE chính thức để hoàn tất xác thực (cách 2, không cần chuyển trình duyệt đăng nhập).') + '</span></div></div>' +
      (pendingCode || codeGenerating ? '' :
        '<button class="btn ghost" id="bkLineCodeBtn">' + tx('產生', 'Tạo ') + codeLabelTx(confirm ? '確認碼' : '綁定碼') + tx('（主動式認證）', ' (xác thực chủ động)') + '</button>') +
      lineCodeBoxHtml();
    document.getElementById('bkLineToggle').addEventListener('click', function () {
      lineBackupOpen = false;
      bpStep('lineBackup', { open: false, pendingCode: pendingCode, claimToken: claimToken });
      renderLineBackup(true);
    });
    var b = document.getElementById('bkLineCodeBtn');
    if (b) b.addEventListener('click', startLineCode);
    var cp = document.getElementById('bkCopyBind');
    if (cp && pendingCode) cp.addEventListener('click', function () { copyText(pendingCode.pasteText, cp); });
    startCountTimer();
  }
  function startCountTimer() {
    if (countTimer) clearInterval(countTimer);
    if (!pendingCode) return;
    var exp = pendingCode.expiresAt, label = pendingCode.label;
    function tick() {
      var el = document.getElementById('bkCount'); if (!el) { clearInterval(countTimer); return; }
      var s = Math.max(0, Math.round((exp - Date.now()) / 1000));
      el.textContent = s > 0 ? tx('有效時間 ', 'Thời gian hiệu lực ') + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0') + tx(' · 一次性', ' · dùng một lần') : codeLabelTx(label) + tx('已過期，請重新產生', ' đã hết hạn, vui lòng tạo lại');
      if (s <= 0) clearInterval(countTimer);
    }
    tick(); countTimer = setInterval(tick, 1000);
  }
  function startLineCode() {
    if (codeGenerating) return;
    codeGenerating = true;
    bpStep('lineBackup', { open: true, step: 'generating', pendingCode: pendingCode, claimToken: claimToken });
    renderLineBackup(true);
    api('/api/booking/bind/line-code', {}).then(function (j) {
      if (j.claimToken) claimToken = j.claimToken;
      bind = Object.assign({}, bind, j);
      var label = j.codeLabel || (j.codeKind === 'confirm' ? '確認碼' : '綁定碼');
      pendingCode = { value: String(j.bindCode || ''), label: label,
        kind: j.codeKind || (label === '確認碼' ? 'confirm' : 'bind'),
        pasteText: j.pasteText || (label + ' ' + String(j.bindCode || '')),
        expiresAt: Number(j.expiresAt) || (Date.now() + 600000) };
      bpStep('lineBackup', { open: true, step: 'code-shown', pendingCode: pendingCode, claimToken: claimToken });
    }).catch(function (e) {
      bpStep('lineBackup', { open: true, step: 'failed', pendingCode: pendingCode, claimToken: claimToken });
      setErr(codeLabelTx(bind.everDeviceBound ? '確認碼' : '綁定碼') + tx('產生失敗：', ' tạo thất bại: ') + errTx(e, '請稍後再試', 'Vui lòng thử lại sau'));
    }).then(function () { codeGenerating = false; renderLineBackup(true); });
  }
  function renderGuestCount() {
    var el = document.getElementById('bkGuestCount'); if (!el) return;
    el.innerHTML = bind.guestCount != null
      ? '<div class="sub" style="text-align:center;margin-top:12px">' + tx('已配對客人 ', 'Khách đã ghép cặp ') + '<b style="font-size:20px;color:' + TH.accent + '">' + esc(bind.guestCount) + tx(' 人', ' người') + '</b></div>' : '';
  }
  function loadPair() {
    var el = document.getElementById('bkPair'); if (!el) return;
    el.innerHTML = '<div class="step"><div class="num">✓</div><div><b>' + tx('客人配對碼／QRcode', 'Mã ghép cặp khách / QRcode') + '</b><span>' + tx('客人掃 QR 加官方帳號，再輸入配對碼配對 ', 'Khách quét QR thêm tài khoản chính thức, rồi nhập mã ghép cặp với giáo viên ') + esc(code()) + tx(' 老師', '') + '</span></div></div>' +
      qrHtml(OA_QR, tx('122自建 LINE 官方帳號 QRcode<br>客人掃描加入官方帳號<br>（QR 由加好友連結產生，待確認官方 QR 真圖）', 'QRcode tài khoản LINE chính thức tự tạo của 122<br>Khách quét để thêm tài khoản chính thức<br>(QR tạo từ liên kết thêm bạn, chờ xác nhận ảnh QR chính thức)')) +
      '<button class="btn ghost" id="bkGenPair">' + tx('顯示客人配對碼', 'Hiển thị mã ghép cặp khách') + '</button><div id="bkPairBox"></div><div id="bkGuestCount"></div>';
    renderGuestCount();
    var savedPair = bpGet('pair');
    if (savedPair && savedPair.pairCode) {
      var sbox = document.getElementById('bkPairBox');
      sbox.innerHTML =
        '<div class="lbl" style="margin-top:12px">' + tx('配 對 碼', 'MÃ GHÉP CẶP') + '</div><div class="code" style="font-size:40px">' + esc(savedPair.formatted || fmtPair(savedPair.pairCode)) + '</div>' +
        '<div class="sub" style="text-align:center">' + tx('客人加官方帳號後輸入這組 8 位配對碼', 'Khách thêm tài khoản chính thức rồi nhập mã ghép cặp 8 số này') + '</div>' +
        '<button class="btn ghost" id="bkCopyPair">' + tx('複製配對碼', 'Sao chép mã ghép cặp') + '</button>';
      var sb = document.getElementById('bkCopyPair');
      if (sb) sb.addEventListener('click', function () { copyText(String(savedPair.pairCode || ''), sb); });
    }
    document.getElementById('bkGenPair').addEventListener('click', function () {
      var box = document.getElementById('bkPairBox');
      box.innerHTML = '<div class="sub" style="text-align:center;margin-top:12px">' + tx('產生中…', 'Đang tạo…') + '</div>';
      bpStep('pair', { step: 'generating' });
      api('/api/booking/pair-code', {}).then(function (j) {
        pair = j;
        bpStep('pair', { step: 'shown', pairCode: j.pairCode || '', formatted: j.formatted || fmtPair(j.pairCode) });
        box.innerHTML =
          '<div class="lbl" style="margin-top:12px">' + tx('配 對 碼', 'MÃ GHÉP CẶP') + '</div><div class="code" style="font-size:40px">' + esc(j.formatted || fmtPair(j.pairCode)) + '</div>' +
          '<div class="sub" style="text-align:center">' + tx('客人加官方帳號後輸入這組 8 位配對碼', 'Khách thêm tài khoản chính thức rồi nhập mã ghép cặp 8 số này') + '</div>' +
          '<button class="btn ghost" id="bkCopyPair">' + tx('複製配對碼', 'Sao chép mã ghép cặp') + '</button>';
        renderGuestCount();
        var b = document.getElementById('bkCopyPair');
        if (b) b.addEventListener('click', function () { copyText(String(j.pairCode || ''), b); });
      }).catch(function (e) { box.innerHTML = '<div class="err">' + tx('配對碼取得失敗：', 'Lấy mã ghép cặp thất bại: ') + escerrTx(e, '請稍後再試', 'Vui lòng thử lại sau') + '</div>'; });
    });
  }

  /* ── 歡迎頁 LINE 登入（Chuan 2026-12-24）──
     點「登入 LINE 帳號後開始使用」→ liff.login 跳 LINE app 驗證，成功回來自動進下一畫面。
     若逾時仍停在原畫面（常用瀏覽器與 LINE 預設不同、跳轉被擋），顯示主動式認證入口。
     偵測：點登入後等 10 秒（畫面可見時計時；跳去 LINE app 時頁面隱藏不誤判），
     或跳出去又回到本頁仍未登入（給 2 秒緩衝），即顯示「無法完成 LINE 登入？」面板。 */
  var OB_WAIT_SEC = 10;
  function obTexts(lang) {
    return lang === 'vi' ? {
      title: 'Không đăng nhập được LINE? Hãy xác thực chủ động',
      desc: 'Sao chép mã liên kết rồi dán vào tài khoản LINE chính thức. Hệ thống sẽ kiểm tra LINE của bạn đã liên kết mã giáo viên chưa.',
      copy: 'Sao chép mã liên kết', openOA: 'Mở tài khoản LINE chính thức',
      check: 'Đã dán, kiểm tra xác thực',
      paste: 'Nội dung dán: ', fail: 'Tạo mã thất bại, thử lại sau',
      notYet: 'Chưa xác thực, hãy dán mã vào tài khoản chính thức rồi kiểm tra lại',
      okBound: '✓ Xác thực thành công, đang vào…', okNew: '✓ Xác thực thành công, hãy điền mã giáo viên và chi nhánh', okNewIndex: '✓ Xác thực thành công, đang liên kết…',
      checking: 'Đang kiểm tra…', generating: 'Đang tạo mã liên kết…',
      conflict: 'Mã này đã được kích hoạt và đã liên kết với tài khoản LINE khác. Nếu là bạn, hãy nhấn để liên hệ quản lý.',
      notify: 'Liên hệ quản lý', close: 'Đóng', notifying: 'Đang gửi thông báo…'
    } : {
      title: '無法完成 LINE 登入？改以主動式認證方式驗證',
      desc: '複製綁定碼貼到 LINE 官方帳號送出，系統會檢查你的 LINE 是否已綁定老師編號，不用先輸入編號。',
      copy: '複製綁定碼', openOA: '開啟 LINE 官方帳號',
      check: '已貼上，檢查驗證情形',
      paste: '貼上文字：', fail: '綁定碼產生失敗，請稍後再試',
      notYet: '尚未驗證完成，請把綁定碼貼到官方帳號送出後再檢查',
      okBound: '✓ 驗證完成，進入下一步…', okNew: '✓ 驗證完成，請填寫老師編號與分店', okNewIndex: '✓ 驗證完成，綁定中…',
      checking: '檢查中…', generating: '產生綁定碼中…',
      conflict: '這個編號已經啟用，且已綁定 LINE 帳號。如果是你本人，請按此聯絡主管處理。',
      notify: '聯絡主管處理', close: '關閉', notifying: '通知主管中…'
    };
  }
  function obApi(path, body) {
    if (MOCK) return Promise.resolve(mockApi(path, body || {}));
    return fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'bad_json' }; }); });
  }
  function obSaveAuth(j, lang) {
    bpStep('form', { step: 'auth-unbound', lang: lang || 'zh', expiresAt: Date.now() + 30 * 60000 });
    try { localStorage.setItem('onboard-active-auth-v1', JSON.stringify(
      { token: j.onboardToken, uid: j.uid || '', lang: lang || 'zh', expiresAt: Date.now() + 30 * 60000 })); } catch (e) {}
    try { var M = window.MP || {}; M.clearLineLogoutFlag && M.clearLineLogoutFlag();
      if (j.uid) { try { localStorage.setItem('my-line-userid', j.uid); } catch (e2) {} if (M.setMyLineUserId) M.setMyLineUserId(j.uid); } } catch (e) {}
  }
  function obLoadAuth() {
    try { var a = JSON.parse(localStorage.getItem('onboard-active-auth-v1') || 'null');
      return a && a.token && a.expiresAt > Date.now() ? a : null; } catch (e) { return null; }
  }
  function obClearAuth() {
    try { localStorage.removeItem('onboard-active-auth-v1'); } catch (e) {}
    bpStep('form', { step: 'auth-done', done: true });
  }
  function obConflictPanel(code, lang) {
    var T = obTexts(lang);
    var old = document.getElementById('obConflict'); if (old) old.remove();
    var wrap = document.createElement('div'); wrap.id = 'obConflict';
    wrap.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99997;background:#fff;color:#111;border-radius:22px 22px 0 0;box-shadow:0 -8px 32px rgba(0,0,0,.18);padding:22px 20px calc(env(safe-area-inset-bottom,0px) + 20px);font-family:-apple-system,BlinkMacSystemFont,sans-serif';
    wrap.innerHTML = '<div style="max-width:460px;margin:0 auto">' +
      '<div style="font-size:18px;font-weight:800;line-height:1.55">' + esc(T.conflict) + '</div>' +
      '<div id="obConflictMsg" style="color:#6b6b70;font-size:13.5px;text-align:center;margin-top:10px;min-height:18px"></div>' +
      '<button id="obNotify" style="display:block;width:100%;border:0;cursor:pointer;background:#06c755;color:#fff;font-size:16.5px;font-weight:700;border-radius:16px;padding:14px;margin-top:12px">' + esc(T.notify) + '</button>' +
      '<button id="obConflictClose" style="display:block;width:100%;border:0;cursor:pointer;background:transparent;color:#6b6b70;font-size:14px;font-weight:600;padding:10px;margin-top:2px">' + esc(T.close) + '</button></div>';
    document.body.appendChild(wrap);
    var msg = wrap.querySelector('#obConflictMsg'), btn = wrap.querySelector('#obNotify');
    wrap.querySelector('#obConflictClose').addEventListener('click', function () { wrap.remove(); });
    btn.addEventListener('click', function () {
      var auth = obLoadAuth(); if (!auth) { msg.textContent = T.fail; return; }
      btn.disabled = true; msg.textContent = T.notifying;
      obApi('/api/booking/onboard/conflict-notify', { onboardToken: auth.token, code: code }).then(function (j) {
        msg.textContent = j.message || (j.ok ? T.okBound : T.fail);
        if (!j.ok) btn.disabled = false;
      }).catch(function () { msg.textContent = T.fail; btn.disabled = false; });
    });
  }
  /* 填表按開始使用時呼叫：有主動式認證暫存才送後端綁編號+userId；衝突不放行並跳通知主管面板 */
  window.__onboardActiveBind = function (code, store, lang, profile) {
    bpStep('form', { step: 'submitting', formCode: String(code || ''), store: store || '' });
    var auth = obLoadAuth();
    if (!auth) return Promise.resolve({ ok: true, skipped: true });
    return obApi('/api/booking/onboard/bind', { onboardToken: auth.token, code: code, store: store,
      profile: indexProfile(Object.assign({ store: store || '', lang: lang || '' }, profile || {})) }).then(function (j) {
      if (j.ok) {
        obClearAuth(); obClearPending();
        if (j.syncToken) { try { localStorage.setItem('d1-sync-token', j.syncToken); } catch (e) {} }
        try { var M = window.MP || {}; if (j.uid) { try { localStorage.setItem('my-line-userid', j.uid); } catch (e2) {} if (M.setMyLineUserId) M.setMyLineUserId(j.uid); } } catch (e) {}
        claimDevice(j.uid);
        return j;
      }
      if (j.conflict || j.error === 'code_conflict') {
        bpStep('form', { step: 'conflict', formCode: String(code || ''), store: store || '' });
        obConflictPanel(code, lang || auth.lang);
      }
      return j;
    }).catch(function () { return { ok: false, error: 'network', message: obTexts(lang || auth.lang).fail }; });
  };

  /* 本機空資料時自動下載雲端備份還原（PWA/新瀏覽器 LINE 登入後）。
     以 line-lookup/主動式認證發的 syncToken 下載，失敗再試 LINE accessToken；
     雲端無備份（新老師）回 notFound 放行全新開始，其他失敗回 message 不可靜默空白。 */
  window.__restoreCloudIfEmpty = function (codeIn, lang) {
    var M = window.MP || {};
    var vi = lang === 'vi';
    var failMsg = function (e) {
      if (e === 'rate_limited') return vi ? 'Tải sao lưu quá nhiều lần, vui lòng thử lại sau' : '備份下載次數過多，請稍後再試';
      if (e === 'broken_backup') return vi ? 'Bản sao lưu trên đám mây bị hỏng, vui lòng liên hệ quản lý' : '雲端備份內容毀損，請聯絡主管處理';
      if (e === 'already_bound' || e === 'forbidden') return vi ? 'Sao lưu của mã này đã liên kết tài khoản khác, vui lòng đăng nhập lại LINE rồi thử lại' : '此編號的備份已綁定其他帳號，請重新登入 LINE 後再試';
      return vi ? 'Khôi phục sao lưu thất bại, vui lòng kiểm tra mạng rồi thử lại' : '雲端備份還原失敗，請檢查網路後再試';
    };
    if (!codeIn || !M.d1BackupFetch || !M.restorePersonalBackup) return Promise.resolve({ ok: true, restored: false, skipped: true });
    var year = M.bizParts ? M.bizParts().y : new Date().getFullYear();
    try { if (M.localHasPersonalData && M.localHasPersonalData(codeIn, year)) return Promise.resolve({ ok: true, restored: false, skipped: true }); } catch (e) {}
    var syncToken = ''; try { syncToken = localStorage.getItem('d1-sync-token') || ''; } catch (e) {}
    var tk = accessToken();
    if (MOCK) return Promise.resolve({ ok: true, restored: false, skipped: true });
    if (!syncToken && !tk) return Promise.resolve({ ok: true, restored: false, skipped: true });
    var attempt = function (method, extra) {
      return M.d1BackupFetch(codeIn, method, Object.assign({ year: year }, extra)).catch(function () { return { ok: false, error: 'network' }; });
    };
    var first = syncToken ? attempt('token', { syncToken: syncToken }) : attempt('line', { accessToken: tk });
    return first.then(function (j) {
      if (j && j.ok) return j;
      if (j && j.error === 'not_found') return j;
      if (syncToken && tk) return attempt('line', { accessToken: tk });
      return j;
    }).then(function (j) {
      if (j && j.ok && j.parsed) {
        M.restorePersonalBackup(j.parsed);
        return { ok: true, restored: true, updatedAt: j.updatedAt || '',
          settings: (j.parsed.data && j.parsed.data.settings) || null };
      }
      if (j && j.error === 'not_found') return { ok: true, restored: false, notFound: true };
      return { ok: false, restored: false, error: (j && j.error) || 'network', message: failMsg(j && j.error) };
    });
  };


  /* 帶出編號時帶存檔資料（Chuan 2026-12-29）：以 LINE accessToken 或已認領
     設備 syncToken 向後端取已存檔 profile（店別/性別/國籍/班別/上下工），
     身分與編號不符後端回 null，不外洩。查不到回 null，填表照舊手填。 */
  window.__savedProfile = function (codeIn) {
    var body = { code: codeIn || '' };
    var tk = accessToken(); if (tk) body.accessToken = tk;
    try { var st = localStorage.getItem('d1-sync-token'); if (st) body.syncToken = st; } catch (e) {}
    if (!body.accessToken && !body.syncToken && !MOCK) return Promise.resolve(null);
    return obApi('/api/booking/onboard/profile', body).then(function (j) {
      return j && j.ok ? (j.profile || null) : null;
    }).catch(function () { return null; });
  };

  /* 主動式認證 pending 持久化（PWA 修復 2026-12-24）：claim/綁定碼存 localStorage，
     切去 LINE 貼碼、PWA 被系統回收重開後同碼續查，不重產新碼、不空白。 */
  /* 注意：app-core 填表 pending 也叫 onboard-pending-v1，claim 另用新 key 避免互相覆寫重來；
     舊 key 只在含 claimToken 時遷移讀取。 */
  var OB_PENDING_KEY = 'onboard-claim-pending-v1';
  function obSavePending(p) {
    try { localStorage.setItem(OB_PENDING_KEY, JSON.stringify(p)); } catch (e) {}
    bpStep('activeAuth', { step: 'code-shown', claimToken: p.claimToken, bindCode: p.bindCode,
      pasteText: p.pasteText, expiresAt: p.expiresAt, lang: p.lang || 'zh', mode: p.mode || '' });
  }
  function obLoadPending() {
    try {
      var p = JSON.parse(localStorage.getItem(OB_PENDING_KEY) || 'null');
      if (!p || !p.claimToken) {
        var old = JSON.parse(localStorage.getItem('onboard-pending-v1') || 'null');
        if (old && old.claimToken && old.bindCode) p = old;
      }
      if ((!p || !p.claimToken) && bpGet('activeAuth') && bpGet('activeAuth').claimToken) p = bpGet('activeAuth');
      /* 已貼碼的 claim 後端 24 小時內可重複續領（切 App/PWA 回收不重產），前端寬限 12 小時同碼續查 */
      return p && p.claimToken && p.bindCode && Number(p.expiresAt || 0) + 12 * 3600000 > Date.now() ? p : null;
    } catch (e) { return null; }
  }
  function obClearPending() {
    try { localStorage.removeItem(OB_PENDING_KEY); } catch (e) {}
    /* 舊 key 遷移讀取後也要清，否則每次開頁 obLoadPending 又撈到同一組 claim 自動續綁；
       只清含 claimToken 的舊暫存，不動 app-core 填表 pending。 */
    try {
      var old = JSON.parse(localStorage.getItem('onboard-pending-v1') || 'null');
      if (old && old.claimToken) localStorage.removeItem('onboard-pending-v1');
    } catch (e) {}
    bpStep('activeAuth', { step: 'done', done: true });
  }
  function obFallback(lang, onProceed, mode) {
    var T = obTexts(lang);
    /* 已貼碼驗證、claim 已領取但綁定未完成（切 App/PWA 回收中斷）：暫存已有 onboardToken，
       直接續下一步，不再產生新碼、不跳回第2步（306 碼重生真因之一）。 */
    if (obLoadAuth()) {
      obClearPending(); /* 驗證已完成：清 claim 暫存，避免下次開頁又自動續綁 */
      if (onProceed) onProceed('');
      return;
    }
    var old = document.getElementById('obLineFallback');
    if (old) return; /* 同時只開一個認證面板，避免兩個實例各領一次 claim 互相清暫存 */
    var wrap = document.createElement('div');
    wrap.id = 'obLineFallback';
    wrap.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99996;background:#fff;color:#111;border-radius:22px 22px 0 0;box-shadow:0 -8px 32px rgba(0,0,0,.18);padding:20px 20px calc(env(safe-area-inset-bottom,0px) + 20px);font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-height:88vh;overflow-y:auto';
    wrap.innerHTML =
      '<div style="max-width:460px;margin:0 auto">' +
      '<div style="font-size:19px;font-weight:800;line-height:1.4">' + esc(T.title) + '</div>' +
      '<div style="color:#6b6b70;font-size:13.5px;line-height:1.55;margin-top:6px">' + esc(T.desc) + '</div>' +
      '<div id="obCodeBox"><div style="color:#6b6b70;text-align:center;margin:22px 0">' + esc(T.generating) + '</div></div>' +
      '<div id="obMsg" style="color:#c81e2b;font-size:13px;text-align:center;margin-top:10px;min-height:16px"></div>' +
      '</div>';
    document.body.appendChild(wrap);
    var msg = wrap.querySelector('#obMsg'), pending = null, obClaim = '', checking = false, finished = false, regenerated = false, pendingRetries = 0;
    /* 已綁定就直接完成、不產新碼（13 切回碼變新碼）：搬家彈窗（mode=index）
       本機編號已知，產碼/重產前與 claim 異常時先以 D1 backupBound 校正。
       設定頁入口（mode=settings）不可只憑編號已綁就關面板：本機尚無 uid 時
       bind/status 不回 uid，面板會閃一下自動關閉、設定頁仍顯示未綁定（Chuan
       2026-12-27）。設定頁必須產碼貼碼證明 LINE 身分，claim 才回 uid/syncToken。 */
    function statusBound() {
      if (mode !== 'index' || !code() || MOCK) return Promise.resolve(false);
      return api('/api/booking/bind/status', {}).then(function (j) {
        return !!(j && (j.backupBound != null ? j.backupBound : j.lineBound));
      }).catch(function () { return false; });
    }
    function finishIfBound(next) {
      return statusBound().then(function (bound) {
        if (bound && !finished) { obClearPending(); finish(code(), T.okBound); return true; }
        if (next) next();
        return false;
      });
    }
    function cleanup() {
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('pageshow', onReturn);
      window.removeEventListener('focus', onReturn);
    }
    function finish(codeOut, text, profile) {
      finished = true; cleanup();
      if (codeOut) claimDevice(''); /* 貼碼驗證完成＝主動綁定，這個環境成為綁定設備 */
      msg.style.color = '#06a847'; msg.textContent = text;
      try { localStorage.removeItem('onboard-flow-marker'); } catch (e) {}
      setTimeout(function () { wrap.remove(); if (onProceed) onProceed(codeOut, profile || null); }, 600);
    }
    function generate() {
      obApi('/api/booking/onboard/line-code', { code: code() || '' }).then(function (j) {
        if (!j.ok) throw new Error(j.message || T.fail);
        obClaim = j.claimToken || '';
        pending = { value: String(j.bindCode || ''), pasteText: j.pasteText || ('綁定碼 ' + String(j.bindCode || '')) };
        obSavePending({ claimToken: obClaim, bindCode: pending.value, pasteText: pending.pasteText,
          expiresAt: Number(j.expiresAt) || (Date.now() + 600000), lang: lang || 'zh', mode: mode || '' });
        renderCode();
      }).catch(function (e) { msg.textContent = (e && e.message) || T.fail; });
    }
    function doCheck(auto) {
      if (checking || finished || !obClaim) return;
      checking = true;
      bpStep('activeAuth', { step: 'checking', claimToken: obClaim,
        bindCode: pending && pending.value, pasteText: pending && pending.pasteText, mode: mode || '' });
      if (!auto) { msg.style.color = '#6b6b70'; msg.textContent = T.checking; }
      obApi('/api/booking/onboard/claim', { claimToken: obClaim }).then(function (j) {
        checking = false;
        if (j.ok && j.state === 'bound' && j.code) {
          obClearPending();
          if (j.syncToken) { try { localStorage.setItem('d1-sync-token', j.syncToken); } catch (e) {} }
          try { var M = window.MP || {}; M.clearLineLogoutFlag && M.clearLineLogoutFlag();
            if (j.uid) { try { localStorage.setItem('my-line-userid', j.uid); } catch (e2) {} if (M.setMyLineUserId) M.setMyLineUserId(j.uid); } } catch (e) {}
          finish(j.code || '', T.okBound, j.profile || null);
        } else if (j.ok && j.state === 'unbound') {
          obClearPending();
          obSaveAuth(j, lang);
          finish('', (mode === 'index' || mode === 'settings') ? T.okNewIndex : T.okNew);
        } else if (!j.ok && (j.error === 'claim_expired' || j.error === 'claim_not_found' || j.error === 'claim_used')) {
          /* claim 已被領取且本機已有驗證暫存：續下一步，不清暫存不重產 */
          if (obLoadAuth()) { finish('', (mode === 'index' || mode === 'settings') ? T.okNewIndex : T.okNew); return; }
          /* 後端其實已綁定（webhook 已完成、claim 列異常）直接第3/4步，不重產新碼 */
          finishIfBound(function () {
            obClearPending();
            if (!regenerated) { /* 真過期/失效才在原面板重產一組，並明示舊碼作廢 */
              regenerated = true;
              msg.style.color = '#c81e2b'; msg.textContent = j.message || T.fail;
              generate();
            } else if (!auto) { msg.style.color = '#c81e2b'; msg.textContent = j.message || T.notYet; }
          });
        } else {
          /* pending 或 bound 空編號（webhook 處理中競態窗）：先查 D1 已綁，
             未綁自動續查幾次，不停在第2步也不產新碼 */
          finishIfBound(function () {
            if (auto && pendingRetries < 5) { pendingRetries++; setTimeout(function () { doCheck(true); }, 2000); }
            else if (!auto) { msg.style.color = '#c81e2b'; msg.textContent = j.ok ? T.notYet : (j.message || T.notYet); }
          });
        }
      }).catch(function () { checking = false; if (!auto) { msg.style.color = '#c81e2b'; msg.textContent = T.notYet; } });
    }
    function renderCode() {
      wrap.querySelector('#obCodeBox').innerHTML =
        '<div style="color:#6b6b70;font-size:13px;letter-spacing:2px;text-align:center;margin-top:14px">綁 定 碼</div>' +
        '<div style="font-size:44px;font-weight:900;letter-spacing:8px;color:#06a847;text-align:center;margin:4px 0">' + esc(pending.value) + '</div>' +
        '<div style="color:#6b6b70;font-size:13.5px;text-align:center">' + esc(T.paste) + '<b>' + esc(pending.pasteText) + '</b></div>' +
        '<button id="obCopy" style="display:block;width:100%;border:1.5px solid #e5e5e5;cursor:pointer;background:#fff;color:#06a847;font-size:16px;font-weight:700;border-radius:16px;padding:13px;margin-top:12px">' + esc(T.copy) + '</button>' +
        '<a href="' + esc(OA_FALLBACK) + '" target="_blank" rel="noopener" style="display:block;width:100%;box-sizing:border-box;text-align:center;text-decoration:none;background:#06c755;color:#fff;font-size:16.5px;font-weight:700;border-radius:16px;padding:14px;margin-top:12px">' + esc(T.openOA) + '</a>' +
        '<button id="obCheck" style="display:block;width:100%;border:0;cursor:pointer;background:#0b84c6;color:#fff;font-size:16.5px;font-weight:700;border-radius:16px;padding:14px;margin-top:12px">' + esc(T.check) + '</button>';
      wrap.querySelector('#obCopy').addEventListener('click', function () { copyText(pending.pasteText, this); });
      wrap.querySelector('#obCheck').addEventListener('click', function () { doCheck(false); });
    }
    /* 回到 PWA/頁面自動檢查：切去 LINE 貼碼後回來不用再按，驗證完成直接進系統 */
    function onReturn() { if (document.visibilityState === 'visible') doCheck(true); }
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('pageshow', onReturn);
    window.addEventListener('focus', onReturn);
    var saved = obLoadPending();
    if (saved) {
      /* 重開/恢復：同一組碼續查，不重產。入口 mode 不同（歡迎頁/彈窗/備份認證）也同碼，
         claim 認的是 LINE 身分，與入口無關；mode 只決定完成後下一步，舊版 mode 不符就重產是 306 碼重生真因。 */
      obClaim = saved.claimToken;
      pending = { value: saved.bindCode, pasteText: saved.pasteText };
      obSavePending({ claimToken: obClaim, bindCode: pending.value, pasteText: pending.pasteText,
        expiresAt: Number(saved.expiresAt) || (Date.now() + 600000), lang: lang || saved.lang || 'zh', mode: mode || '' });
      renderCode();
      doCheck(true);
    } else finishIfBound(function () { if (!finished) generate(); });
  }
  window.__onboardLineFallback = obFallback;
  /* CF 歡迎頁直接顯示主動式認證入口（不藏在 LINE 登入失敗後） */
  function cfWelcomeActiveBtn() {
    if (!/\.workers\.dev$/i.test(location.hostname || '')) return;
    if (document.getElementById('cfWelcomeActive')) return;
    var btns = document.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      var t = (btns[i].textContent || '').trim();
      if (t === '登入 LINE 帳號後開始使用' || t === 'Đăng nhập LINE để bắt đầu sử dụng') {
        var vi = t.indexOf('Đăng') === 0;
        var b = document.createElement('button');
        b.id = 'cfWelcomeActive'; b.type = 'button';
        b.textContent = vi ? 'Không đăng nhập LINE được? Xác thực chủ động' : '無法完成 LINE 登入？改以主動式認證方式驗證';
        b.style.cssText = 'display:block;width:100%;box-sizing:border-box;border:1.5px solid #cfe3f2;cursor:pointer;background:#fff;color:#0b84c6;text-align:center;font-size:15.5px;font-weight:700;border-radius:16px;padding:13px;margin-top:11px';
        b.addEventListener('click', function () { btns[i].click(); });
        btns[i].parentNode.insertBefore(b, btns[i].nextSibling);
        return;
      }
    }
  }
  if (/\.workers\.dev$/i.test(location.hostname || '')) {
    new MutationObserver(cfWelcomeActiveBtn).observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(cfWelcomeActiveBtn, 300);
  }
  function obRetryPanel(lang, onProceed) {
    var vi = lang === 'vi';
    var old = document.getElementById('obRetry'); if (old) old.remove();
    var wrap = document.createElement('div'); wrap.id = 'obRetry';
    wrap.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99996;background:#fff;color:#111;border-radius:22px 22px 0 0;box-shadow:0 -8px 32px rgba(0,0,0,.18);padding:22px 20px calc(env(safe-area-inset-bottom,0px) + 20px);font-family:-apple-system,BlinkMacSystemFont,sans-serif';
    wrap.innerHTML = '<div style="max-width:460px;margin:0 auto">' +
      '<div style="font-size:18px;font-weight:800;line-height:1.55">' +
      (vi ? 'Đăng nhập LINE chưa hoàn tất, vui lòng thử lại' : 'LINE 登入未完成，請再試一次') + '</div>' +
      '<button id="obRetryBtn" style="display:block;width:100%;border:0;cursor:pointer;background:#06c755;color:#fff;font-size:16.5px;font-weight:700;border-radius:16px;padding:14px;margin-top:14px">' +
      (vi ? 'Đăng nhập LINE lại' : '重新登入 LINE 帳號') + '</button></div>';
    document.body.appendChild(wrap);
    wrap.querySelector('#obRetryBtn').addEventListener('click', function () {
      wrap.remove(); window.__onboardLineLogin(lang, onProceed);
    });
  }
  window.__onboardLineLogin = function (lang, onProceed, opts) {
    /* CF 網址不在 LIFF endpoint 下，liff.login 會跳 404（Chuan 2026-12-26）：
       workers.dev 直接走主動式認證，不再嘗試 LINE 登入跳轉。 */
    if (/\.workers\.dev$/i.test(location.hostname || '')) {
      bpStep('welcome', { step: 'cf-active-auth', lang: lang || 'zh' });
      obFallback(lang, onProceed);
      return;
    }
    bpStep('welcome', { step: 'line-login', lang: lang || 'zh', returned: !!(opts && opts.returned) });
    var M = window.MP || {};
    try { localStorage.setItem('onboard-flow-marker', 'initial'); } catch (e) {}
    var done = false, wentHidden = false, visibleSince = Date.now(), lookingUp = false;
    var waitSec = MOCK ? (parseFloat((location.search.match(/[?&]obwait=([\d.]+)/) || [])[1]) || OB_WAIT_SEC) : OB_WAIT_SEC;
    function cleanup() {
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(timer);
    }
    /* 登入成功不直接進填表：先以 accessToken 向後端查 userId 綁定編號。
       已綁帶編號（122 已綁同 userId 就帶 122，不再空號碼）；未綁才進填表，
       並存 onboardToken 供填表送出時綁編號+userId。查不到/驗證失敗走主動式認證，不假登入。 */
    function succeed(uid) {
      if (done || lookingUp) return; lookingUp = true;
      var tk = accessToken();
      if (!tk && !MOCK) { lookingUp = false; fail(); return; }
      obApi('/api/booking/onboard/line-lookup', { accessToken: tk }).then(function (j) {
        if (done) return;
        if (!j || !j.ok) { lookingUp = false; fail(); return; }
        done = true; cleanup();
        bpStep('welcome', { step: j.state === 'bound' ? 'lookup-bound' : 'lookup-unbound',
          boundCode: j.code || '', lang: lang || 'zh' });
        try { M.clearLineLogoutFlag && M.clearLineLogoutFlag();
          if ((j.uid || uid) && M.setMyLineUserId) M.setMyLineUserId(j.uid || uid); } catch (e) {}
        if (j.syncToken) { try { localStorage.setItem('d1-sync-token', j.syncToken); } catch (e) {} }
        if (j.onboardToken) obSaveAuth(j, lang);
        if (j.state === 'bound') claimDevice(j.uid || uid); /* 主動按 LINE 登入且已綁編號才換綁設備 */
        try { localStorage.removeItem('onboard-flow-marker'); } catch (e) {}
        if (onProceed) onProceed(j.state === 'bound' ? (j.code || '') : '', j.profile || null);
      }).catch(function () { if (!done) { lookingUp = false; fail(); } });
    }
    function fail() {
      if (done) return; done = true; cleanup();
      if (inLineApp()) { /* LINE 內不顯示主動式認證，給重試 LINE 登入 */
        bpStep('welcome', { step: 'line-login-retry', lang: lang || 'zh' });
        obRetryPanel(lang, onProceed); return;
      }
      bpStep('welcome', { step: 'fallback-active', lang: lang || 'zh' });
      obFallback(lang, onProceed);
    }
    function checkLoggedIn() {
      if (window.liff && liff.isLoggedIn && liff.isLoggedIn()) {
        liff.getProfile().then(function (p) { p && p.userId ? succeed(p.userId) : fail(); }).catch(fail);
        return true;
      }
      return false;
    }
    function onVis() {
      if (document.visibilityState === 'hidden') { wentHidden = true; }
      else {
        visibleSince = Date.now();
        if (wentHidden) {
          /* 跳去 LINE 又回來仍在本頁：給 2 秒緩衝確認登入狀態，仍未登入就顯示主動式認證 */
          setTimeout(function () {
            if (done) return;
            if (!checkLoggedIn()) fail();
          }, 2000);
        }
      }
    }
    document.addEventListener('visibilitychange', onVis);
    var timer = setInterval(function () {
      if (done) { clearInterval(timer); return; }
      /* 只算畫面可見的時間：在 LINE app 驗證期間頁面隱藏，不誤判卡住 */
      if (document.visibilityState === 'visible' && Date.now() - visibleSince >= waitSec * 1000) fail();
    }, 500);
    (async function () {
      try {
        if (typeof liff === 'undefined') throw new Error('no liff');
        await liff.init({ liffId: M.INDEX_LIFF_ID });
        /* 曾在設定頁登出：Safari LIFF 快取可能靜默復原登入，不可視為已驗證。
           先清 LIFF 登入狀態，再走 liff.login 重新驗證（使用者自己按登入鈕才進到這裡）。 */
        var wasLogout = !!(M.getLineLogoutFlag && M.getLineLogoutFlag());
        if (wasLogout && liff.isLoggedIn()) { try { liff.logout(); } catch (e) {} }
        if (wasLogout) { try { M.clearLineLogoutFlag && M.clearLineLogoutFlag(); } catch (e) {} }
        else if (liff.isLoggedIn()) {
          var p = await liff.getProfile();
          if (p && p.userId) { succeed(p.userId); return; }
          throw new Error('no profile');
        }
        if (opts && opts.returned) { fail(); return; } /* 跳轉回來仍未登入：不重複導轉，改主動式認證 */
        var inLineApp = /Line\//i.test(navigator.userAgent || '');
        var inLiff = !!(liff.isInClient && liff.isInClient());
        if (inLineApp && !inLiff) { location.href = 'https://liff.line.me/' + M.INDEX_LIFF_ID; return; }
        var ep = 'https://john7t.github.io/massage-pay/index.html';
        var cur = location.origin + location.pathname;
        liff.login({ redirectUri: cur.indexOf('https://john7t.github.io/massage-pay/') === 0 ? cur : ep });
      } catch (e) { fail(); }
    })();
  };

  /* ── index 未綁 LINE 搬家彈窗（Chuan 2026-12-24 核准 p36）──
     已設定編號的老師進 index，以編號查 bind/status lineBound，未綁才跳；
     無關閉鈕、無先跳過，完成綁定上傳備份後自動消失。查不到狀態不跳（離線不鎖人），下輪再查。 */
  function lbTexts(lang) {
    return lang === 'vi' ? {
      tag: 'Thông báo chuyển máy chủ・Liên kết LINE',
      hello: 'Các thầy/cô thân mến:',
      body: 'Hệ thống sắp chuyển sang máy chủ mới. Để lưu giữ dữ liệu của bạn, vui lòng hoàn tất liên kết tài khoản LINE. Sau khi liên kết, dữ liệu sẽ được tải lên sao lưu; khi chuyển sang máy chủ mới, đăng nhập lại LINE là có thể tải dữ liệu của bạn từ mạng xuống.',
      blessing: 'Giáng sinh vui vẻ, chúc bạn bình an trong mùa lễ',
      login: 'Đăng nhập LINE để liên kết',
      active: 'Không đăng nhập được LINE? Hãy xác thực chủ động',
      note: 'Hoàn tất liên kết, thông báo này sẽ tự biến mất',
      binding: 'Đang liên kết và tải lên sao lưu…',
      done: '✓ Liên kết hoàn tất, đã tải lên sao lưu',
      backupTitle: 'Đang tải sao lưu…', backupDoneTitle: 'Sao lưu hoàn tất', backupDone: '✅ Hoàn tất sao lưu', backupWait: 'Sau khi sao lưu xong mới nhấn xác nhận được', backupOkNote: 'Nhấn xác nhận để đóng màn hình này', backupFail: 'Sao lưu thất bại', retry: 'Thử sao lưu lại', confirm: 'Xác nhận', uploading: 'Đang tải dữ liệu', uploaded: 'Đã tải xong', teacher: 'Mã giáo viên ',
      fail: 'Liên kết thất bại, vui lòng thử lại',
      conflict: 'Tài khoản LINE này đã liên kết với mã giáo viên khác. Nếu là bạn, hãy nhấn để liên hệ quản lý.',
      nav: ['Đọc thông báo', 'Xác thực LINE', 'Liên kết mã', 'Tải sao lưu'],
      navDesc: ['Đọc thông báo chuyển máy chủ bên dưới, rồi nhấn nút xanh để bắt đầu.', inLineApp() ? 'Nhấn nút xanh đăng nhập LINE để liên kết.' : 'Nhấn nút xanh đăng nhập LINE; không được thì xác thực chủ động dán mã.', 'Hệ thống tự liên kết LINE với mã giáo viên của bạn…', 'Đang tải lên sao lưu dữ liệu của bạn…'],
      navStep: function (n) { return 'Bước ' + n + '/4: '; }
    } : {
      tag: '搬家通知・綁定 LINE 帳號',
      hello: '各位老師好：',
      body: '系統要搬新主機了，為了保存你的資料，請完成綁定 LINE 帳號，綁定後會上傳備份你的資料，在換成新主機後，重新登入 LINE 帳號後，會從網路上下載你的資料。',
      blessing: '聖誕節快樂，佳節平安',
      login: '登入 LINE 帳號綁定',
      active: '無法完成 LINE 登入？改以主動式認證方式驗證',
      note: '完成綁定後此通知會自動消失',
      binding: '綁定中，正在上傳備份…',
      done: '✓ 綁定完成，已上傳備份',
      backupTitle: '備份上傳中…', backupDoneTitle: '備份完成', backupDone: '✅ 完成備份', backupWait: '完成備份後可按確定', backupOkNote: '按確定後才關閉此畫面', backupFail: '備份失敗', retry: '重新備份', confirm: '確定', uploading: '正在上傳資料', uploaded: '上傳完成', teacher: '老師編號 ',
      fail: '綁定失敗，請再試一次',
      conflict: '這個 LINE 帳號已綁定其他老師編號。如果是你本人，請按此聯絡主管處理。',
      nav: ['閱讀說明', '驗證 LINE', '綁定編號', '上傳備份'],
      navDesc: ['閱讀下方搬家說明，點綠色按鈕開始綁定。', inLineApp() ? '點下方綠色按鈕登入 LINE 完成綁定。' : '點下方綠色按鈕登入 LINE；無法登入時，改用主動式認證貼綁定碼。', '系統自動把 LINE 帳號綁定你的老師編號…', '正在上傳備份你的資料…'],
      navStep: function (n) { return '第 ' + n + ' 步／共 4 步：'; }
    };
  }
  var lbCheckedCode = '', lbChecking = false, lbDone = false;
  function lbLang() { return settings().lang === 'vi' ? 'vi' : 'zh'; }
  function lbUpload() {
    var M = window.MP || {}, st = settings();
    if (MOCK || !M.d1BackupSubmit) return Promise.resolve({ ok: true });
    return M.d1BackupSubmit(code(), st.year || new Date().getFullYear()).catch(function (e) { return { ok: false, error: String(e && e.message || e || '') }; });
  }
  /* 彈窗導航進度條（p53，Chuan 2026-12-25 核准）：1閱讀說明 2驗證LINE 3綁定編號 4上傳備份。
     log 每步帶 navStep 步號，彙總顯示第幾步與循環次數。 */
  function lbNavHtml(T, n, allDone) {
    var h = '<div style="display:flex;align-items:flex-start;margin:2px 2px 6px">';
    for (var i = 1; i <= 4; i++) {
      var done = allDone || i < n, now = !allDone && i === n;
      h += '<div style="width:64px;flex:none;text-align:center;position:relative;z-index:1">' +
        '<div style="width:30px;height:30px;border-radius:50%;margin:0 auto;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:800;' +
        (done ? 'background:#06c755;border:2px solid #06c755;color:#fff'
          : now ? 'background:#0b84c6;border:2px solid #0b84c6;color:#fff;box-shadow:0 0 0 5px #dff1fd'
          : 'background:#eef3f7;border:2px solid #dde8f0;color:#9db4c4') + '">' + (done ? '✓' : i) + '</div>' +
        '<b style="display:block;font-size:12px;margin-top:6px;font-weight:700;line-height:1.35;white-space:nowrap;color:' +
        (done ? '#06a847' : now ? '#0b84c6' : '#9db4c4') + '">' + i + ' ' + esc(T.nav[i - 1]) + '</b></div>';
      if (i < 4) h += '<div style="flex:1;height:3px;border-radius:99px;margin-top:15px;background:' + (done ? '#06c755' : '#dde8f0') + '"></div>';
    }
    return h + '</div><div style="background:#eef7fe;border:1px solid #cfe3f2;border-radius:12px;padding:10px 14px;font-size:13.5px;line-height:1.6;color:#33566e;margin:10px 0 14px">' +
      '<b style="color:#0b6aa3">' + esc(T.navStep(allDone ? 4 : n) + T.nav[(allDone ? 4 : n) - 1]) + '</b><br>' +
      esc(T.navDesc[(allDone ? 4 : n) - 1]) + '</div>';
  }
  function lbSetNav(wrap, T, n, allDone) {
    var el = wrap.querySelector('#lbNav'); if (el) el.innerHTML = lbNavHtml(T, n, allDone);
  }
  function lbSyncLocalUid(uid) {
    if (uid) { try { localStorage.setItem('my-line-userid', uid); } catch (e) {} }
    try { window.dispatchEvent(new CustomEvent('mp-line-bound', { detail: { uid: uid || '' } })); } catch (e) {}
  }
  /* 第4步備份畫面（p60，Chuan 2026-12-26 核准）：讀取條逐漸完成，完成顯示完成備份＋確定鈕，
     彈窗不自動消失、按確定才關；失敗顯示原因可重試上傳。 */
  function lbFinish(wrap, T) {
    lbDone = true; lbNoteWrite(code());
    claimDevice(''); /* 搬家彈窗主動完成綁定，這個環境成為綁定設備 */
    lbSyncLocalUid(localStorage.getItem('my-line-userid') || '');
    lbSetNav(wrap, T, 3);
    bpStep('popup', { step: 'binding', navStep: 3 });
    lbSetNav(wrap, T, 4);
    bpStep('popup', { step: 'uploading', navStep: 4 });
    var body = wrap.querySelector('#lbBody'); if (body) body.style.display = 'none';
    var panel = wrap.querySelector('#lbStep4');
    if (!panel) { lbUpload(); return; }
    panel.style.display = 'block';
    var store = settings().store || settings().storeSel || '';
    panel.innerHTML =
      '<div id="lbBkIcon" style="width:76px;height:76px;border-radius:50%;background:#e8f4fd;margin:8px auto 14px;display:flex;align-items:center;justify-content:center;font-size:34px">☁️</div>' +
      '<div id="lbBkTitle" style="text-align:center;font-size:21px;font-weight:800;color:#173a52">' + esc(T.backupTitle) + '</div>' +
      '<div style="text-align:center;color:#5b7d94;font-size:14px;margin:6px 0 22px">' + esc(T.teacher + code() + (store ? '・' + store : '')) + '</div>' +
      '<div style="height:14px;background:#e3edf5;border-radius:8px;overflow:hidden"><div id="lbBkFill" style="height:100%;width:0%;border-radius:8px;background:linear-gradient(90deg,#0b84c6,#22b573);transition:width .18s ease"></div></div>' +
      '<div style="display:flex;justify-content:space-between;color:#5b7d94;font-size:13px;margin-top:8px"><span id="lbBkState">' + esc(T.uploading) + '</span><b id="lbBkPct">0%</b></div>' +
      '<div id="lbBkDone" style="text-align:center;font-size:18px;font-weight:800;color:#9db4c4;margin:22px 0 4px">' + esc(T.backupWait) + '</div>' +
      '<div id="lbBkNote" style="text-align:center;color:#789;font-size:13px;margin-bottom:16px;min-height:18px"></div>' +
      '<button id="lbBkConfirm" disabled style="display:block;width:100%;border:0;background:#cbd8e2;color:#fff;font-size:17px;font-weight:800;border-radius:14px;padding:15px">' + esc(T.confirm) + '</button>' +
      '<button id="lbBkRetry" style="display:none;width:100%;border:0;cursor:pointer;background:#0b84c6;color:#fff;font-size:16px;font-weight:800;border-radius:14px;padding:14px;margin-top:11px">' + esc(T.retry) + '</button>';
    var pct = 0, timer = null;
    function setPct(n) {
      pct = Math.max(0, Math.min(100, Math.round(n)));
      var f = panel.querySelector('#lbBkFill'), t = panel.querySelector('#lbBkPct');
      if (f) f.style.width = pct + '%'; if (t) t.textContent = pct + '%';
    }
    function runUpload() {
      setPct(4);
      var retryBtn = panel.querySelector('#lbBkRetry'); retryBtn.style.display = 'none';
      var confirmBtn = panel.querySelector('#lbBkConfirm');
      confirmBtn.disabled = true; confirmBtn.style.background = '#cbd8e2'; confirmBtn.style.cursor = 'default';
      panel.querySelector('#lbBkTitle').textContent = T.backupTitle;
      panel.querySelector('#lbBkState').textContent = T.uploading;
      var doneEl = panel.querySelector('#lbBkDone');
      doneEl.style.color = '#9db4c4'; doneEl.textContent = T.backupWait;
      panel.querySelector('#lbBkNote').textContent = '';
      clearInterval(timer);
      timer = setInterval(function () { if (pct < 90) setPct(pct + Math.max(1, (90 - pct) * 0.12)); }, 160);
      lbUpload().then(function (r) {
        clearInterval(timer);
        if (r && r.ok) {
          /* 讀取條補滿到 100% 再顯示完成，不瞬間跳完 */
          timer = setInterval(function () {
            setPct(pct + 4);
            if (pct >= 100) {
              clearInterval(timer);
              lbSetNav(wrap, T, 4, true);
              bpStep('popup', { step: 'done', done: true, navStep: 4 });
              panel.querySelector('#lbBkIcon').style.background = '#e5f7ee';
              panel.querySelector('#lbBkIcon').textContent = '✓';
              panel.querySelector('#lbBkIcon').style.color = '#15945d';
              panel.querySelector('#lbBkTitle').textContent = T.backupDoneTitle;
              panel.querySelector('#lbBkState').textContent = T.uploaded;
              doneEl.style.color = '#15945d'; doneEl.textContent = T.backupDone;
              panel.querySelector('#lbBkNote').textContent = T.backupOkNote;
              confirmBtn.disabled = false; confirmBtn.style.background = '#22b573'; confirmBtn.style.cursor = 'pointer';
            }
          }, 60);
        } else {
          bpStep('popup', { step: 'upload-failed', navStep: 4 });
          var reason = (r && (r.message || r.error)) || (r && r.skipped ? 'skipped' : '');
          panel.querySelector('#lbBkTitle').textContent = T.backupFail;
          panel.querySelector('#lbBkState').textContent = T.backupFail;
          doneEl.style.color = '#c81e2b'; doneEl.textContent = T.backupFail + (reason ? '：' + reason : '');
          panel.querySelector('#lbBkNote').textContent = '';
          retryBtn.style.display = 'block';
        }
      });
    }
    panel.querySelector('#lbBkConfirm').addEventListener('click', function () { if (!this.disabled) wrap.remove(); });
    panel.querySelector('#lbBkRetry').addEventListener('click', runUpload);
    runUpload();
  }
  function lbFail(wrap, T, text) {
    lbSetNav(wrap, T, 2);
    bpStep('popup', { step: 'failed', navStep: 2 });
    var msg = wrap.querySelector('#lbMsg');
    msg.style.color = '#c81e2b'; msg.textContent = text || T.fail;
    var b1 = wrap.querySelector('#lbLogin'), b2 = wrap.querySelector('#lbActive');
    if (b1) b1.disabled = false; if (b2) b2.disabled = false;
  }
  function lbBindViaToken(wrap, T, lang, retried) {
    var M = window.MP || {}, tk = accessToken();
    if (MOCK) { lbFinish(wrap, T); return; }
    if (!tk || !M.d1BindLine) { if (inLineApp()) lbFail(wrap, T); else lbActive(wrap, T, lang); return; }
    M.d1BindLine(code(), tk).then(function (j) {
      if (j && j.ok) { lbFinish(wrap, T); return; }
      if (j && j.error === 'no_backup' && !retried) {
        lbUpload().then(function () { lbBindViaToken(wrap, T, lang, true); }); return;
      }
      if (j && /conflict|bound_other/.test(j.error || '')) { lbFail(wrap, T, T.conflict); return; }
      lbFail(wrap, T);
    }).catch(function () { lbFail(wrap, T); });
  }
  function lbActive(wrap, T, lang) {
    if (obLoadAuth()) {
      /* 已貼碼驗證完成、只差綁編號：直接進第3步續綁，不回第2步重產碼 */
      lbSetNav(wrap, T, 3);
      window.__onboardActiveBind(code(), settings().store || settings().storeSel || '', lang)
        .then(function (j) {
          if (j && j.ok) lbFinish(wrap, T);
          else if (!(j && (j.conflict || j.error === 'code_conflict'))) lbFail(wrap, T, (j && j.message) || T.fail);
          else lbFail(wrap, T, T.conflict);
        });
      return;
    }
    lbSetNav(wrap, T, 2);
    bpStep('popup', { step: 'active-auth', navStep: 2 });
    obFallback(lang, function (boundCode) {
      if (boundCode) {
        if (String(boundCode) === code()) lbFinish(wrap, T);
        else { lbFail(wrap, T, T.conflict); obConflictPanel(code(), lang); }
        return;
      }
      window.__onboardActiveBind(code(), settings().store || settings().storeSel || '', lang)
        .then(function (j) {
          if (j && j.ok) lbFinish(wrap, T);
          else if (!(j && (j.conflict || j.error === 'code_conflict'))) lbFail(wrap, T, (j && j.message) || T.fail);
          else lbFail(wrap, T, T.conflict);
        });
    }, 'index');
  }
  function lbShow() {
    if (document.getElementById('lbPopup')) return;
    var lang = lbLang(), T = lbTexts(lang);
    var wrap = document.createElement('div'); wrap.id = 'lbPopup';
    wrap.innerHTML =
      '<div style="position:fixed;inset:0;background:rgba(18,45,66,.42);z-index:99994"></div>' +
      '<div style="position:fixed;left:0;right:0;bottom:0;z-index:99995;background:#fff;color:#173a52;border-radius:28px 28px 0 0;box-shadow:0 -10px 36px rgba(20,60,90,.28);padding:14px 24px calc(env(safe-area-inset-bottom,0px) + 30px);font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-height:92vh;overflow-y:auto">' +
      '<div style="max-width:460px;margin:0 auto">' +
      '<div style="width:44px;height:5px;border-radius:99px;background:#d5e2ec;margin:0 auto 16px"></div>' +
      '<div id="lbNav"></div><div id="lbStep4" style="display:none"></div><div id="lbBody">' +
      '<span style="display:inline-block;background:#e1f2fd;color:#0b84c6;font-size:12px;font-weight:700;border-radius:99px;padding:3px 10px">' + esc(T.tag) + '</span>' +
      '<div style="font-size:16.5px;line-height:1.75;color:#243b4d;margin-top:14px;background:#e8f3fc;border:1px solid #cfe3f2;border-radius:16px;padding:16px 18px 14px">' +
      '<b>' + esc(T.hello) + '</b><br>' + esc(T.body) +
      '<div style="margin-top:12px;color:#0b6aa3;font-weight:700">' + esc(T.blessing) + '</div>' +
      '<div style="text-align:right;font-size:16.5px;font-weight:800;color:#173a52;margin-top:10px">122' +
      '<span style="display:block;font-size:13px;font-weight:600;color:#5b7d94;margin-top:2px">12/24</span></div></div>' +
      '<button id="lbLogin" style="display:block;width:100%;border:0;cursor:pointer;background:#06c755;color:#fff;text-align:center;font-size:17px;font-weight:800;border-radius:16px;padding:15px;margin-top:18px;box-shadow:0 6px 16px rgba(6,199,85,.3)">' + esc(T.login) + '</button>' +
      (inLineApp() ? '' : '<button id="lbActive" style="display:block;width:100%;border:1.5px solid #cfe3f2;cursor:pointer;background:#fff;color:#0b84c6;text-align:center;font-size:15.5px;font-weight:700;border-radius:16px;padding:13px;margin-top:11px">' + esc(T.active) + '</button>') +
      '<div id="lbMsg" style="color:#c81e2b;font-size:13px;text-align:center;margin-top:12px;min-height:16px"></div>' +
      '<div style="color:#5b7d94;font-size:12.5px;text-align:center;margin-top:4px">' + esc(T.note) + '</div></div>' +
      '</div></div>';
    document.body.appendChild(wrap);
    var prev = bpGet('popup');
    var initNav = prev && /line-login|active-auth|failed/.test(prev.step || '') ? 2 : 1;
    lbSetNav(wrap, T, initNav);
    bpStep('popup', { step: 'shown', navStep: initNav });
    wrap.querySelector('#lbLogin').addEventListener('click', function () {
      lbSetNav(wrap, T, 2);
      bpStep('popup', { step: 'line-login', navStep: 2 });
      this.disabled = true; var lbA = wrap.querySelector('#lbActive'); if (lbA) lbA.disabled = true;
      window.__onboardLineLogin(lang, function () { lbBindViaToken(wrap, T, lang, false); });
    });
    var lbActiveBtn = wrap.querySelector('#lbActive'); if (lbActiveBtn) lbActiveBtn.addEventListener('click', function () { lbActive(wrap, T, lang); });
    /* 暫存已有驗證完成待綁：彈窗一開自動續第3步，不讓老師再點一次看到新碼 */
    if (obLoadAuth()) lbActive(wrap, T, lang);
  }
  /* 主畫面判定三主題一致：下雪/粉紅有 bkPill；白色經典無 ch-hd 注入點，
     以已設編號＋主畫面文字判定，歡迎頁不跳（Chuan 2026-12-26）。 */
  function onMainScreen() {
    if (document.getElementById('bkPill')) return true;
    if (!code() || !document.body) return false;
    var t = document.body.textContent || '';
    if (/歡迎使用支數記錄系統/.test(t)) return false;
    return /雲心閣/.test(t);
  }
  function lbCheck() {
    var c = code();
    if (!c || lbDone || lbChecking || lbCheckedCode === c) return;
    try { if (localStorage.getItem('my-line-logout') === '1') lbNoteClear(); } catch (e) {}
    var note = lbNoteRead();
    var bpPopup = bpGet('popup');
    var localUid = ''; try { localUid = localStorage.getItem('my-line-userid') || ''; } catch (e) {}
    /* 舊註記可能因 s2 有 userId 誤寫（196）：無本機 LINE 登入不信任舊註記/done，回後端查 backupBound */
    if (bpPopup && bpPopup.done && localUid) { lbCheckedCode = c; lbNoteWrite(c); return; }
    if (note && note.v === 2 && String(note.code) === c) { lbCheckedCode = c; return; } /* 先讀暫存：已綁註記不跳彈窗 */
    if (note && String(note.code) !== c) lbNoteClear(); /* 換編號清註記 */
    if (!onMainScreen()) return; /* 只在 index 主畫面跳，歡迎頁不跳；三主題一致 */
    if (overlay) return; /* 設定 overlay 開著先不跳，關閉後下輪再查 */
    lbChecking = true;
    var ensureTk = Promise.resolve();
    if (inLineApp() && !accessToken() && window.liff && window.MP && window.MP.INDEX_LIFF_ID) {
      ensureTk = liff.init({ liffId: window.MP.INDEX_LIFF_ID }).catch(function () {});
    }
    ensureTk.then(function () { return api('/api/booking/bind/status', {}); }).then(function (j) {
      lbChecking = false; lbCheckedCode = c;
      var bound = j && (j.backupBound != null ? j.backupBound : j.lineBound);
      if (bound) { lbNoteWrite(c); if (j.uid && !deviceSuperseded()) lbSyncLocalUid(j.uid); bpStep('popup', { step: 'done', done: true, navStep: 4 }); } /* 備份已綁才補寫暫存；已被換綁不自動寫回 uid */
      else if (j && !bound) lbShow(); /* 僅 s2 有 userId 仍跳彈窗引導備份綁定 */
    }).catch(function () { lbChecking = false; /* 查不到不跳，60 秒後再查 */ });
  }

  /* 已啟用但本機空資料（例如新建 PWA 登入後空白）：自動還原雲端備份。
     每個編號每個分頁只查一次；還原成功提示後重新整理，失敗顯示原因＋重試，不靜默空白。 */
  var crChecking = false;
  function crPanel(msg, isErr, lang) {
    var old = document.getElementById('crPanel'); if (old) old.remove();
    var wrap = document.createElement('div'); wrap.id = 'crPanel';
    wrap.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99996;background:#fff;color:#173a52;border-radius:22px 22px 0 0;box-shadow:0 -8px 32px rgba(20,60,90,.25);padding:20px 20px calc(env(safe-area-inset-bottom,0px) + 20px);font-family:-apple-system,BlinkMacSystemFont,sans-serif';
    wrap.innerHTML = '<div style="max-width:460px;margin:0 auto;text-align:center">' +
      '<div style="font-size:16.5px;font-weight:700;line-height:1.55;color:' + (isErr ? '#c81e2b' : '#06a847') + '">' + esc(msg) + '</div>' +
      (isErr ? '<button id="crRetry" style="display:block;width:100%;border:0;cursor:pointer;background:#0b84c6;color:#fff;font-size:16px;font-weight:700;border-radius:16px;padding:13px;margin-top:14px">' + (lang === 'vi' ? 'Thử khôi phục lại' : '重新還原') + '</button>' +
        '<button id="crClose" style="display:block;width:100%;border:0;cursor:pointer;background:transparent;color:#5b7d94;font-size:14px;font-weight:600;padding:10px">' + (lang === 'vi' ? 'Đóng' : '關閉') + '</button>' : '') +
      '</div>';
    document.body.appendChild(wrap);
    if (isErr) {
      wrap.querySelector('#crClose').addEventListener('click', function () { wrap.remove(); });
      wrap.querySelector('#crRetry').addEventListener('click', function () {
        try { sessionStorage.removeItem('cloud-restore-checked'); } catch (e) {}
        wrap.remove(); crCheck(true);
      });
    }
    return wrap;
  }
  function crCheck(force) {
    var c = code();
    if (!c || crChecking) return;
    if (!onMainScreen()) return; /* 只在 index 主畫面；三主題一致 */
    var lang = lbLang();
    try {
      if (!force && sessionStorage.getItem('cloud-restore-checked') === c) return;
    } catch (e) {}
    var M = window.MP || {};
    var year = M.bizParts ? M.bizParts().y : new Date().getFullYear();
    try { if (M.localHasPersonalData && M.localHasPersonalData(c, year)) return; } catch (e) {}
    var syncToken = ''; try { syncToken = localStorage.getItem('d1-sync-token') || ''; } catch (e) {}
    if (!syncToken && !accessToken()) return; /* 無身分不查，等登入綁定後下輪 */
    crChecking = true;
    try { sessionStorage.setItem('cloud-restore-checked', c); } catch (e) {}
    window.__restoreCloudIfEmpty(c, lang).then(function (j) {
      crChecking = false;
      if (j && j.restored) {
        crPanel(lang === 'vi' ? '✓ Đã khôi phục sao lưu đám mây, đang tải lại…' : '✓ 已還原雲端備份，重新整理中…', false, lang);
        setTimeout(function () { location.reload(); }, 900);
      } else if (j && !j.ok) {
        crPanel(j.message || (lang === 'vi' ? 'Khôi phục sao lưu thất bại' : '雲端備份還原失敗'), true, lang);
      }
    }).catch(function () { crChecking = false; });
  }

  /* PWA 被回收重開：pending 主動式認證自動恢復面板+續查（同碼），驗證完成進系統，不空白 */
  var obResumed = false;
  function obResume() {
    if (obResumed) return;
    var p = obLoadPending(); if (!p) return;
    /* 已被換綁/登出：舊 pending 視為無效清掉，不自動續綁搶回 */
    if (deviceSuperseded()) { obClearPending(); return; }
    obResumed = true;
    obFallback(p.lang || lbLang(), function (boundCode) {
      if (p.mode === 'index' || p.mode === 'settings') {
        if (boundCode && String(boundCode) === code()) { lbDone = true; lbUpload().then(function () { location.reload(); }); return; }
        if (boundCode) { obConflictPanel(code(), p.lang); return; }
        window.__onboardActiveBind(code(), settings().store || settings().storeSel || '', p.lang)
          .then(function () { location.reload(); });
        return;
      }
      if (boundCode) {
        try { var st = settings(); st.code = boundCode; localStorage.setItem('app-settings', JSON.stringify(st)); } catch (e) {}
      }
      location.reload();
    }, p.mode || undefined);
  }
  new MutationObserver(function () { lbCheck(); crCheck(); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(function () { lbCheck(); crCheck(); }, 60000);
  if (document.readyState !== 'loading') { lbCheck(); crCheck(); obResume(); } else document.addEventListener('DOMContentLoaded', function () { lbCheck(); crCheck(); obResume(); });

  /* 設定頁主動式認證登入（Chuan 2026-12-26）：PWA 非 LIFF 網址 LINE 登入會 404，
     設定頁 LINE 登入旁提供此入口；完成綁編號+寫本機 uid+上傳備份，callback 回 uid。
     已登入時設定頁兩按鈕都消失（settings 依 lineUserId 渲染）。 */
  window.__settingsActiveAuth = function (lang, done) {
    var lg = lang === 'vi' ? 'vi' : 'zh';
    function finish(ok, uid, msg) { if (done) done({ ok: !!ok, uid: uid || '', message: msg || '' }); }
    var localUid = ''; try { localUid = localStorage.getItem('my-line-userid') || ''; } catch (e) {}
    if (localUid) { finish(true, localUid); return; }
    if (!code()) { finish(false, '', lg === 'vi' ? 'Chưa có mã giáo viên' : '尚未設定老師編號'); return; }
    obFallback(lg, function (boundCode) {
      if (boundCode && String(boundCode) !== code()) { finish(false, '', lbTexts(lg).conflict); return; }
      window.__onboardActiveBind(code(), settings().store || settings().storeSel || '', lg).then(function (j) {
        if (j && (j.ok || j.skipped)) {
          var uid = (j && j.uid) || ''; try { uid = uid || localStorage.getItem('my-line-userid') || ''; if (uid) localStorage.setItem('my-line-userid', uid); } catch (e) {}
          lbNoteWrite(code());
          bpStep('popup', { step: 'done', done: true, navStep: 4 });
          lbUpload().then(function () { finish(true, uid); });
        } else finish(false, '', (j && j.message) || lbTexts(lg).fail);
      });
    }, 'settings');
  };
  window.__syncLineBoundFromD1 = function () {
    /* 開設定頁校正：已被其他環境換綁/主動登出時不自動綁回，等使用者主動登入 */
    if (deviceSuperseded()) return Promise.resolve({ bound: false, uid: '' });
    return api('/api/booking/bind/status', {}).then(function (j) {
      var bound = j && (j.backupBound != null ? j.backupBound : j.lineBound);
      if (bound && j.uid && !deviceSuperseded()) lbSyncLocalUid(j.uid);
      return { bound: !!bound, uid: (j && j.uid) || '' };
    }).catch(function () { return { bound: false, uid: '' }; });
  };
  window.__bookingOpenSettings = openSettings;

  /* index 彈窗開手套團購（Chuan 2026-12-26）：點手套公告不切頁，
     彈窗 iframe 嵌 2 系列手套頁原格式（embed=1 不跳 LIFF 登入，
     非 LIFF 讀主動式認證憑證 syncToken）；無憑證顯示登入頁新文案，
     登入完成自動回到手套團購。 */
  function glovesCred() {
    try { return !!(localStorage.getItem('my-line-userid') && localStorage.getItem('d1-sync-token')); }
    catch (e) { return false; }
  }
  function glovesSheet() {
    var old = document.getElementById('glovesSheet'); if (old) old.remove();
    var vi = isVi();
    var wrap = document.createElement('div'); wrap.id = 'glovesSheet';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:99980;background:rgba(15,35,55,.45);display:flex;align-items:flex-end';
    var sheet = document.createElement('div');
    sheet.style.cssText = 'background:#fff;width:100%;height:86%;border-radius:24px 24px 0 0;padding:12px 16px 20px;box-sizing:border-box;display:flex;flex-direction:column;font-family:-apple-system,sans-serif;color:#123';
    var head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center';
    head.innerHTML = '<b style="font-size:20px">' + (vi ? 'Mua chung găng tay' : '手套團購') + '</b>';
    var x = document.createElement('button'); x.type = 'button'; x.textContent = '✕';
    x.style.cssText = 'border:0;background:none;font-size:22px;color:#64748b;padding:4px 8px';
    x.onclick = function () { wrap.remove(); };
    head.appendChild(x); sheet.appendChild(head);
    var body = document.createElement('div');
    body.style.cssText = 'flex:1;display:flex;flex-direction:column;min-height:0';
    sheet.appendChild(body); wrap.appendChild(sheet);
    wrap.addEventListener('click', function (e) { if (e.target === wrap) wrap.remove(); });
    document.body.appendChild(wrap);
    function showGloves() {
      body.innerHTML = '';
      var f = document.createElement('iframe');
      f.src = './safety-report/index.html?gb2=l&embed=1' + (code() ? '&code=' + encodeURIComponent(code()) : '');
      f.style.cssText = 'flex:1;width:100%;border:0;min-height:0';
      body.appendChild(f);
    }
    function showLogin() {
      body.innerHTML =
        '<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:16px;padding:16px;margin:14px 0"><b>' +
        (vi ? 'Cần đăng nhập để xem mua chung găng tay' : '需要登入才能查看手套團購') + '</b></div>';
      var b1 = document.createElement('button'); b1.type = 'button';
      b1.textContent = vi ? 'Đăng nhập LINE để bắt đầu sử dụng' : '登入 LINE 帳號後開始使用';
      b1.style.cssText = 'width:100%;border:0;border-radius:14px;padding:16px;font-size:17px;font-weight:800;background:#06c755;color:#fff;margin-top:4px';
      b1.onclick = function () {
        wrap.remove();
        window.__onboardLineLogin(vi ? 'vi' : 'zh', function () { glovesSheet(); });
      };
      var b2 = document.createElement('button'); b2.type = 'button';
      b2.textContent = vi ? 'Không đăng nhập LINE được? Xác thực chủ động' : '無法完成 LINE 登入？改以主動式認證方式驗證';
      b2.style.cssText = 'width:100%;border:0;border-radius:14px;padding:16px;font-size:16px;font-weight:800;background:#e0f2fe;color:#0369a1;margin-top:12px';
      b2.onclick = function () {
        wrap.remove();
        window.__settingsActiveAuth(vi ? 'vi' : 'zh', function () { glovesSheet(); });
      };
      var b3 = document.createElement('button'); b3.type = 'button';
      b3.textContent = vi ? 'Đóng trước' : '先關閉';
      b3.style.cssText = 'width:100%;border:0;border-radius:14px;padding:16px;font-size:16px;font-weight:700;background:#f1f5f9;color:#334155;margin-top:12px';
      b3.onclick = function () { wrap.remove(); };
      body.appendChild(b1); body.appendChild(b2); body.appendChild(b3);
      var note = document.createElement('div');
      note.textContent = vi ? 'Đăng nhập xong sẽ tự quay lại mua chung găng tay' : '登入完成後自動回到手套團購';
      note.style.cssText = 'color:#64748b;font-size:14px;text-align:center;margin-top:14px';
      body.appendChild(note);
    }
    if (glovesCred() || inLineApp()) showGloves(); else showLogin();
  }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href*="safety-report"][href*="gb2"]') : null;
    if (!a) return;
    e.preventDefault(); e.stopPropagation();
    glovesSheet();
  }, true);

  /* ── index 使用統計（p63，Chuan 2026-12-26）──
     開啟記一筆（編號/UA/瀏覽器/螢幕長寬）到 D1；設定頁卡片一般只看
     今日/昨日人次人數，主管展開明細含裝置。 */
  function browserLabel() {
    var ua = navigator.userAgent || '';
    var b = /Line\//i.test(ua) ? 'LINE' : /CriOS/i.test(ua) ? 'Chrome'
      : /Edg/i.test(ua) ? 'Edge' : /Firefox|FxiOS/i.test(ua) ? 'Firefox'
      : /Chrome/i.test(ua) ? 'Chrome' : /Safari/i.test(ua) ? 'Safari' : '其他';
    var pwa = (window.matchMedia && matchMedia('(display-mode: standalone)').matches)
      || navigator.standalone;
    return b + (pwa ? '・PWA' : '');
  }
  function usageLogOpen() {
    try {
      if (!code() || sessionStorage.getItem('usage-open-logged')) return;
      sessionStorage.setItem('usage-open-logged', '1');
      var rawTheme = null;
      try { rawTheme = localStorage.getItem('app-ui'); } catch (e2) {}
      var theme = (rawTheme === 'card' || rawTheme === 'classic' || rawTheme === 'snow') ? rawTheme : 'snow';
      api('/api/booking/usage/open', { browser: browserLabel(),
        screenW: screen.width || innerWidth, screenH: screen.height || innerHeight,
        dpr: window.devicePixelRatio || 1,
        theme: theme, themeDefault: !(rawTheme === 'card' || rawTheme === 'classic' || rawTheme === 'snow') })
        .catch(function () {});
    } catch (e) {}
  }
  setTimeout(usageLogOpen, 1500);
  /* 啟動漏斗（Chuan 2026-12-27）：記錄卡在 1 登入 LINE 2 填編號+免責
     3 進主畫面各多少人。登入前無編號，以裝置匿名 ID 計；階段改變才送，
     同階段同分頁只送一次。判定順序：填表 > 歡迎頁 > 主畫面（主畫面設定
     頁也有 LINE 登入字樣，不可誤判回登入階段）。 */
  var funnelLastStage = '';
  function funnelDeviceId() {
    try {
      var id = localStorage.getItem('startup-device-id-v1');
      if (!id) {
        id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
        localStorage.setItem('startup-device-id-v1', id);
      }
      return id;
    } catch (e) { return ''; }
  }
  function funnelStage() {
    if (!document.body) return '';
    var t = document.body.textContent || '';
    if (/送出啟用帳號|Gửi kích hoạt tài khoản|我已閱讀以上說明|Tôi đã đọc các hướng dẫn/.test(t)) return 'form';
    if (/歡迎使用支數記錄系統|登入 LINE 帳號後開始使用|Đăng nhập LINE để bắt đầu/.test(t)) return 'login';
    if (onMainScreen()) return 'main';
    return '';
  }
  function funnelCheck() {
    try {
      var stage = funnelStage();
      if (!stage || stage === funnelLastStage) return;
      funnelLastStage = stage;
      var key = 'startup-funnel-' + stage;
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
      var id = funnelDeviceId(); if (!id) return;
      fetch(API + '/api/booking/startup/log', { method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: id, stage: stage, code: code(), env: bpEnvStr() }) })
        .catch(function () {});
    } catch (e) {}
  }
  var funnelTimer = null;
  new MutationObserver(function () {
    if (funnelTimer) return;
    funnelTimer = setTimeout(function () { funnelTimer = null; funnelCheck(); }, 600);
  }).observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(funnelCheck, 1200);

  var usageState = { data: null, open: false, date: '', pick: null, hMode: 'day', dMode: 'pv', loading: false };
  function usageBars(vals, hiIdx, labelEvery) {
    var mx = Math.max.apply(null, vals.concat([1]));
    var bars = vals.map(function (v, i) {
      return '<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:64px" title="' + v + '">' +
        '<div style="width:100%;border-radius:3px 3px 0 0;background:' + (i === hiIdx ? '#f59e0b' : '#0284c7') +
        ';height:' + (v ? Math.max(3, Math.round(v / mx * 60)) : 0) + 'px"></div></div>';
    }).join('');
    var axis = vals.map(function (v, i) {
      return '<span style="flex:1;text-align:center;font-size:9px;color:' + TH.sub + '">' +
        (i % labelEvery === 0 ? (labelEvery === 3 ? i : i + 1) : '') + '</span>';
    }).join('');
    return '<div style="display:flex;gap:2px;align-items:flex-end">' + bars + '</div>' +
      '<div style="display:flex;gap:2px;margin-top:3px">' + axis + '</div>';
  }
  function usageDetailHtml(d) {
    var vi = isVi();
    var seg = function (cur, opts, attr) {
      return '<div style="display:inline-flex;background:' + TH.soft + ';border-radius:10px;padding:3px;font-size:13px;margin-bottom:8px">' +
        opts.map(function (o) {
          return '<button data-usage-' + attr + '="' + o[0] + '" style="border:0;cursor:pointer;padding:6px 12px;border-radius:8px;font-size:13px;' +
            (cur === o[0] ? 'background:#0284c7;color:#fff;font-weight:700' : 'background:transparent;color:' + TH.sub) + '">' + o[1] + '</button>';
        }).join('') + '</div>';
    };
    var shL = vi ? { early: 'Ca sáng', late: 'Ca tối', counter: 'Quầy lễ tân', other: 'Chưa phân' } : { early: '早班', late: '晚班', counter: '櫃台', other: '未分' };
    var shMax = Math.max(1, d.shift.early.pv, d.shift.late.pv, d.shift.counter.pv, d.shift.other.pv);
    var shiftHtml = ['early', 'late', 'counter', 'other'].filter(function (k) { return k !== 'other' || d.shift.other.pv; })
      .map(function (k) {
        return '<div style="display:flex;align-items:center;gap:8px;font-size:13px;margin:7px 0">' +
          '<span style="width:64px">' + shL[k] + '</span>' +
          '<div style="flex:1;height:12px;background:' + TH.soft + ';border-radius:99px;overflow:hidden">' +
          '<div style="height:100%;border-radius:99px;background:#0284c7;width:' + Math.round(d.shift[k].pv / shMax * 100) + '%"></div></div>' +
          '<span style="width:112px;text-align:right;color:' + TH.sub + '">' + d.shift[k].pv + tx(' 人次・', ' lượt・') + d.shift[k].uv + tx(' 人', ' người') + '</span></div>';
      }).join('');
    var hours = usageState.hMode === 'day' ? d.hoursDay : d.hours30;
    var peakH = hours.indexOf(Math.max.apply(null, hours));
    var dayVals = d.days.map(function (x) { return x[usageState.dMode]; });
    var avg = function (a) { return a.length ? Math.round(a.reduce(function (p, q) { return p + q; }, 0) / a.length * 10) / 10 : 0; };
    var inW = dayVals.filter(function (v, i) { return i + 1 >= 10 && i + 1 <= 12; });
    var outW = dayVals.filter(function (v, i) { return !(i + 1 >= 10 && i + 1 <= 12) && v > 0; });
    var storesHtml = d.stores.map(function (st) {
        return '<div style="font-size:14px;margin:10px 0 6px"><b>' + esc(storeTx(st.store)) + '</b> ' + st.uv + tx(' 人・', ' người・') + st.pv + tx(' 人次：', ' lượt:') + '</div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px">' + st.people.map(function (pp) {
          var on = usageState.pick && usageState.pick.store === st.store && usageState.pick.code === pp.code;
          return '<button data-usage-pick="' + esc(st.store) + '|' + esc(pp.code) + '" style="cursor:pointer;border:1px solid ' +
            (on ? '#38bdf8' : TH.line) + ';background:' + (on ? '#e0f2fe' : TH.soft) + ';color:' + TH.text +
            ';border-radius:10px;padding:6px 12px;font-size:14px;font-family:ui-monospace,monospace">' + esc(pp.code) +
            (pp.count > 1 ? ' <small style="color:' + TH.sub + '">×' + pp.count + '</small>' : '') + '</button>';
        }).join('') + '</div>';
    }).join('');
    var devHtml = '';
    if (usageState.pick) {
      var st2 = d.stores.filter(function (x) { return x.store === usageState.pick.store; })[0];
      var pp2 = st2 && st2.people.filter(function (x) { return x.code === usageState.pick.code; })[0];
      if (pp2) devHtml = '<div style="background:' + TH.soft + ';border-radius:14px;padding:12px 14px;margin-top:12px;font-size:13.5px;line-height:1.75">' +
        '<b>' + tx('編號 ', 'Mã ') + esc(pp2.code) + '・' + pp2.count + tx(' 人次', ' lượt') + '</b><br>' +
        tx('開啟時間：', 'Thời gian mở: ') + esc(pp2.times.join('、')) + '<br>' +
        tx('手機：', 'Điện thoại: ') + esc(pp2.ua || tx('未知', 'Không rõ')) + '<br>' +
        tx('瀏覽器：', 'Trình duyệt: ') + esc(String(pp2.browser || tx('未知', 'Không rõ')).replace('其他', tx('其他', 'Khác'))) + (pp2.env ? '（' + esc(pp2.env) + '）' : '') + '<br>' +
        tx('螢幕長寬：', 'Kích thước màn hình: ') + (pp2.screenW || '?') + ' × ' + (pp2.screenH || '?') +
        (pp2.dpr ? tx('（裝置像素比 ', ' (tỷ lệ pixel thiết bị ') + pp2.dpr + '）' : '') + '<br>' +
        tx('主題：', 'Giao diện: ') + (pp2.theme
          ? esc({ snow: tx('白色下雪', 'Tuyết trắng'), card: tx('粉紅櫻花落葉', 'Hoa hồng'),
              classic: tx('經典(白色)', 'Cổ điển (trắng)') }[pp2.theme] || pp2.theme)
            + (pp2.themeDefault ? tx('（預設）', ' (mặc định)') : '')
          : tx('未記錄', 'Chưa ghi')) + '</div>';
    }
    var funnelHtml = '';
    if (d.funnel) {
      var f = d.funnel;
      var fRow = function (no, label, cur, reached, todayN, stuck) {
        return '<div style="display:flex;align-items:center;gap:8px;font-size:13.5px;margin:8px 0">' +
          '<span style="width:22px;height:22px;border-radius:50%;background:' + (stuck && cur ? '#dc2626' : '#0284c7') +
          ';color:#fff;display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:12px;flex:none">' + no + '</span>' +
          '<span style="flex:1">' + label + '</span>' +
          '<span style="text-align:right;color:' + TH.sub + '">' +
          (stuck ? tx('卡住 ', 'Kẹt ') + '<b style="color:' + (cur ? '#dc2626' : TH.text) + '">' + cur + '</b>' + tx(' 人', ' người') + '・' : '<b style="color:' + TH.text + '">' + cur + '</b>' + tx(' 人', ' người') + '・') +
          tx('到達 ', 'Đã tới ') + reached + tx('・今日 ', '・Hôm nay ') + todayN + '</span></div>';
      };
      funnelHtml = '<h3 style="font-size:15px;margin:16px 0 4px">🚪 ' +
        tx('啟動漏斗（近7日，卡在哪一步）', 'Phễu khởi động (7 ngày, kẹt ở bước nào)') + '</h3>' +
        fRow(1, tx('登入 LINE（歡迎頁）', 'Đăng nhập LINE'), f.current.login, f.reached.login, f.today.login, true) +
        fRow(2, tx('填編號＋免責', 'Điền mã + miễn trách'), f.current.form, f.reached.form, f.today.form, true) +
        fRow(3, tx('進主畫面', 'Vào màn hình chính'), f.current.main, f.reached.main, f.today.main, false) +
        '<div style="color:' + TH.sub + ';font-size:12px">' +
        tx('以裝置計人數；卡住＝近7日最後停在該階段、還沒進下一步。', 'Tính theo thiết bị; kẹt = dừng ở bước đó trong 7 ngày.') + '</div>';
    }
    var todayStr = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    return '<div style="margin-top:12px;border-top:1px solid ' + TH.line + ';padding-top:12px">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;text-align:center">' +
      '<button data-usage-shift="-1" style="width:40px;height:40px;border:0;border-radius:12px;background:' + TH.soft + ';color:' + TH.text + ';font-size:20px;cursor:pointer">‹</button>' +
      '<div><b style="font-size:17px">' + esc(d.date) + '</b><div style="color:' + TH.sub + ';font-size:13px">' + esc(tx(d.scopeLabel, d.scopeLabel === '全店' ? 'Toàn bộ chi nhánh' : d.scopeLabel === '本店' ? 'Chi nhánh này' : storeTx(d.scopeLabel))) + '</div></div>' +
      '<button data-usage-shift="1" ' + (d.date >= todayStr ? 'disabled' : '') + ' style="width:40px;height:40px;border:0;border-radius:12px;background:' + TH.soft + ';color:' + TH.text + ';font-size:20px;cursor:pointer;opacity:' + (d.date >= todayStr ? '.35' : '1') + '">›</button></div>' +
      '<div style="display:flex;gap:10px;margin:12px 0">' +
      '<div style="flex:1;background:' + TH.soft + ';border-radius:14px;padding:10px 12px"><div style="font-size:12px;color:' + TH.sub + '">' + tx('人次（累計）', 'Lượt mở (tổng)') + '</div><div style="font-size:24px;font-weight:800">' + d.day.pv + ' <small style="font-size:13px">' + tx('人次', 'lượt') + '</small></div></div>' +
      '<div style="flex:1;background:' + TH.soft + ';border-radius:14px;padding:10px 12px"><div style="font-size:12px;color:' + TH.sub + '">' + tx('人數（不重複）', 'Số người (không trùng)') + '</div><div style="font-size:24px;font-weight:800">' + d.day.uv + ' <small style="font-size:13px">' + tx('人', 'người') + '</small></div></div></div>' +
      funnelHtml +
      '<h3 style="font-size:15px;margin:16px 0 8px">🕘 ' + tx('早晚班使用情形', 'Mức sử dụng ca sáng / ca tối') + '</h3>' + shiftHtml +
      '<h3 style="font-size:15px;margin:16px 0 8px">⏰ ' + tx('24 小時尖峰時段', 'Khung giờ cao điểm 24 giờ') + '</h3>' +
      seg(usageState.hMode, [['day', tx('當日', 'Ngày này')], ['d30', tx('近30日累計', 'Tổng 30 ngày gần nhất')]], 'hmode') +
      usageBars(hours, peakH, 3) +
      '<div style="color:' + TH.sub + ';font-size:12.5px;margin-top:6px">' + tx('尖峰：', 'Cao điểm: ') + String(peakH).padStart(2, '0') + ':00～' + String((peakH + 1) % 24).padStart(2, '0') + ':00（' + hours[peakH] + tx(' 人次', ' lượt') + '）</div>' +
      '<h3 style="font-size:15px;margin:16px 0 8px">📅 ' + esc(d.month) + tx(' 每日使用（10~12 號＝開放排休）', ' Sử dụng mỗi ngày (ngày 10~12 = mở đăng ký nghỉ)') + '</h3>' +
      seg(usageState.dMode, [['pv', tx('人次', 'Lượt')], ['uv', tx('人', 'Người')]], 'dmode') +
      usageBars(dayVals, 10, 5) +
      '<div style="color:' + TH.sub + ';font-size:12.5px;margin-top:6px">' + tx('10~12 號平均 ', 'Trung bình ngày 10~12 ') + '<b>' + avg(inW) + '</b>' + tx('・其他日平均 ', '・trung bình ngày khác ') + '<b>' + avg(outW) + '</b> ' + (usageState.dMode === 'pv' ? tx('人次', 'lượt') : tx('人', 'người')) + '</div>' +
      '<h3 style="font-size:15px;margin:16px 0 8px">🏬 ' + tx('店別名單', 'Danh sách theo chi nhánh') + '</h3>' + (storesHtml || '<div style="color:' + TH.sub + ';font-size:13px">' + tx('這天尚無開啟記錄', 'Ngày này chưa có bản ghi mở') + '</div>') +
      devHtml +
      '<button data-usage-reload="1" style="width:100%;border:0;background:' + TH.soft + ';color:' + TH.accent + ';border-radius:12px;padding:11px;font-size:14px;font-weight:700;margin-top:12px;cursor:pointer">' + tx('重新整理', 'Làm mới') + '</button></div>';
  }
  function renderUsageCard() {
    var card = document.getElementById('bkUsageCard');
    if (!card) return;
    var d = usageState.data, vi = settings().lang === 'vi';
    var head = '<div style="font-size:13px;font-weight:700;color:' + TH.sub + ';margin:0 2px 6px">' +
      (vi ? 'Mức sử dụng ghi số ca' : '支數記錄使用情形') + '</div>';
    if (!d) {
      card.innerHTML = head + '<div style="background:' + TH.card + ';border:1px solid ' + TH.line +
        ';border-radius:20px;padding:14px 16px;color:' + TH.sub + ';font-size:14px">📊 ' +
        (usageState.loading ? tx('載入中…', 'Đang tải…') : tx('暫時無法載入', 'Tạm thời không tải được')) + '</div>';
      return;
    }
    card.innerHTML = head +
      '<div style="background:' + TH.card + ';border:1px solid ' + TH.line + ';border-radius:20px;padding:14px 16px;box-shadow:0 8px 20px rgba(70,120,165,.10);color:' + TH.text + '">' +
      '<button data-usage-toggle="1" ' + (d.mgr ? '' : 'disabled') + ' style="width:100%;display:flex;gap:12px;align-items:center;background:none;border:0;padding:0;text-align:left;color:' + TH.text + ';cursor:' + (d.mgr ? 'pointer' : 'default') + '">' +
      '<span style="font-size:24px">📊</span><span style="flex:1;font-size:16px;line-height:1.55">' +
      (vi ? 'Hôm nay' : '今日') + '　<b style="font-size:19px">' + d.today.pv + '</b> ' + (vi ? 'lượt' : '人次') +
      '・<b style="font-size:19px">' + d.today.uv + '</b> ' + (vi ? 'người' : '人') + '<br>' +
      '<span style="color:' + TH.sub + '">' + (vi ? 'Hôm qua' : '昨日') + '　<b>' + d.yesterday.pv + '</b> ' +
      (vi ? 'lượt' : '人次') + '・<b>' + d.yesterday.uv + '</b> ' + (vi ? 'người' : '人') + '</span></span>' +
      (d.mgr ? '<span style="color:' + TH.sub + ';font-size:20px">' + (usageState.open ? '⌄' : '›') + '</span>' : '') +
      '</button>' +
      (d.mgr && usageState.open ? usageDetailHtml(d)
        : '<div style="color:' + TH.sub + ';font-size:12.5px;margin-top:10px">' + (vi ? 'Hôm nay có ' + d.today.uv + ' giáo viên mở ghi số ca, tổng ' + d.today.pv + ' lượt.' : '今天有 ' + d.today.uv + ' 位老師打開支數記錄，共 ' + d.today.pv + ' 人次。') + '</div>') +
      '</div>';
  }
  function loadUsageStats() {
    if (usageState.loading) return;
    usageState.loading = true; renderUsageCard();
    api('/api/booking/usage/stats', usageState.date ? { date: usageState.date } : {})
      .then(function (j) { usageState.data = j; if (j.date) usageState.date = j.date; })
      .catch(function () {})
      .then(function () { usageState.loading = false; renderUsageCard(); });
  }
  function injectUsageCard() {
    var existing = document.getElementById('bkUsageCard');
    if (existing) {
      var langNow = isVi() ? 'vi' : 'zh';
      if (existing.dataset.lang !== langNow) { existing.dataset.lang = langNow; renderUsageCard(); }
      return;
    }
    var heads = document.querySelectorAll('div');
    for (var i = 0; i < heads.length; i++) {
      if (heads[i].childElementCount) continue; /* v1.14-089:只看葉節點,全頁 textContent 是 O(n²) 會凍結 */
      var t = (heads[i].textContent || '').trim();
      if ((t === '外觀' || t === 'Giao diện') && heads[i].parentNode) {
        var card = document.createElement('div');
        card.id = 'bkUsageCard'; card.dataset.lang = isVi() ? 'vi' : 'zh';
        heads[i].parentNode.appendChild(card);
        card.addEventListener('click', function (e) {
          var el = e.target.closest ? e.target.closest('[data-usage-toggle],[data-usage-shift],[data-usage-hmode],[data-usage-dmode],[data-usage-pick],[data-usage-reload]') : null;
          if (!el) return;
          if (el.dataset.usageToggle) { usageState.open = !usageState.open; renderUsageCard(); }
          else if (el.dataset.usageShift) {
            var base = usageState.date || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
            var dt = new Date(Date.parse(base + 'T00:00:00Z') + Number(el.dataset.usageShift) * 86400000);
            usageState.date = dt.toISOString().slice(0, 10); usageState.pick = null; loadUsageStats();
          }
          else if (el.dataset.usageHmode) { usageState.hMode = el.dataset.usageHmode; renderUsageCard(); }
          else if (el.dataset.usageDmode) { usageState.dMode = el.dataset.usageDmode; renderUsageCard(); }
          else if (el.dataset.usagePick) {
            var parts = el.dataset.usagePick.split('|');
            usageState.pick = { store: parts[0], code: parts[1] }; renderUsageCard();
          }
          else if (el.dataset.usageReload) loadUsageStats();
        });
        renderUsageCard(); loadUsageStats();
        return;
      }
    }
  }
  var usageInjectTimer = null;
  new MutationObserver(function () {
    if (usageInjectTimer) return; /* 合併連續 mutation,最多 250ms 掃一次 */
    usageInjectTimer = setTimeout(function () { usageInjectTimer = null; injectUsageCard(); }, 250);
  }).observe(document.documentElement, { childList: true, subtree: true });

})();
