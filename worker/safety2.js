// safety2（安全回報 2.0／人員登記審核／主管／Rich Menu）+ 舊 sf* 重寫併入 CF 版
// 移植自 GAS safety2.gs / SafetyReport.gs（sf*）/ 未命名.gs webhook 路由，語意原樣保留：
// 4 店、主管等級、perm.all（區經理以上＋管理者看全部店）、審核只能審低於自己且同店
// （區經理以上跨店）、櫃台組長 title-only（不收審核通知、不能審核/調整）、
// 網頁管理者等同管理者但只有真正管理者（S2_ADMIN_IDS）能核准/調整網頁管理者。
// 人員正本移 D1：s2_users / s2_mgrs（第1批唯讀副本升正本，schema/匯入不洗既有 62/9 筆）。
// sf* 重寫（暫定，待 Chuan 確認）：accessToken 身分（不信任前端 lineUserId）、共用
// s2_users/s2_mgrs、s2_reports 補 date 逐日保留、s2_surveys 補 scope、s2_users 補
// city/dist 保留、SafetyUsers 對照匯入不重複建、SafetySurveys/Reports 歷史全匯入保留舊 id。
// D1 表：s2_users(+city/dist)、s2_mgrs、s2_surveys、s2_reports、s2_pending、s2_mode、s2_settings
// Secrets：LINE_CHANNEL_ACCESS_TOKEN、S2_ADMIN_IDS（既有）；LINE_CHANNEL_SECRET（webhook 簽章，待填）、
//          RM_MENUS / RM_DEFAULT / RM_TEACHER（Rich Menu 對照，抄 GAS 指令碼屬性，待填；未填選單切換自動略過）
// 前端開關 CF_SAFETY2=false（common.js）未切前 GAS 照常運作、webhook 仍在 GAS，本檔只部署不接流量。
import { S, tpStr, rows, ins, upd, who, ctx, label, S2_LEVELS, S2_STORES } from './gb2n2.js';
import { notifyPendingReview } from './tgnotify.js';

const TITLE_ONLY = ['櫃台組長'];
const ALL_IDX = 4; // 區經理
const WEB_IDX = 6; // 網頁管理者
const LIFF_DEFAULT = '2010673151-kemVP4Pi';
const RM_STORES = [
  { key: 'longshan', name: '龍山寺店', addr: '台北市西園路一段218號', note: '龍山寺捷運站1號出口對面', map: 'https://maps.app.goo.gl/mco4AX52NrL7HaP9A?g_st=ic' },
  { key: 'dongmen', name: '東門店', addr: '106臺北市大安區信義路二段176號', note: '東門捷運站5號出口', map: 'https://maps.app.goo.gl/pVDzhGJsT2UAJjrH6?g_st=ic' },
  { key: 'guting', name: '古亭店', addr: '100臺北市中正區和平西路一段19號', note: '古亭捷運站7號出口走到和平西路右轉', map: 'https://maps.app.goo.gl/8HkE2QFALZDY2vfj8?g_st=ic' },
  { key: 'gongguan', name: '公館店', addr: '100臺北市中正區汀州路三段199號', note: '公館捷運站4號出口往52巷走', map: 'https://maps.app.goo.gl/J6UjtaBCbUdpPyCm7?g_st=ic' },
];

const today = () => tpStr().slice(0, 10);
const dOnly = v => { const m = S(v).match(/^\d{4}[-/]\d{2}[-/]\d{2}/); return m ? m[0].replace(/\//g, '-') : ''; };
const tStr = v => S(v).replace(/\//g, '-');
function randId(pre) { const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 8; i++) s += c[Math.floor(Math.random() * c.length)]; return pre + s; }
const shiftNorm = v => { const x = S(v).trim().toLowerCase(); if (x === 'early' || x.indexOf('早') === 0) return 'early'; if (x === 'late' || x.indexOf('晚') === 0) return 'late'; return ''; };
const hr = v => { const n = parseInt(v, 10); return (n >= 1 && n <= 24) ? n : 0; };
const segOf = u => { if (S(u.role) !== 'teacher') return 'c'; const sh = shiftNorm(u.shift); return sh === 'early' ? 'te' : sh === 'late' ? 'tl' : 'tn'; };
const cmpCode = (a, b) => { const x = parseFloat(a), y = parseFloat(b); return (isNaN(x) || isNaN(y)) ? S(a).localeCompare(S(b)) : x - y; };

// ── 設定（原 GAS Script Properties 的開關類，改存 D1 s2_settings；預設值同 GAS）──
async function settings(env) {
  const out = { detailOpen: '1', missingOpen: '1', hideAdmin: '0', createMgrOnly: '1', apvMode: 'auto', bizMax: '{}', welcome: '1', menuSyncEnabled: '0', botId: '' };
  try { (await rows(env, 's2_settings')).forEach(r => { if (S(r.key)) out[S(r.key)] = S(r.value); }); } catch (_e) { /* schema 未建時用預設 */ }
  return out;
}
async function setSetting(env, key, value) {
  await env.DB.prepare('INSERT INTO s2_settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .bind(key, S(value)).run();
}
const hideAdmin = cfg => cfg.hideAdmin === '1';
const detailOpen = cfg => cfg.detailOpen !== '0';
const missingOpen = cfg => cfg.missingOpen !== '0';
const createMgrOnly = cfg => cfg.createMgrOnly !== '0';
const apvMode = cfg => cfg.apvMode === 'notify' ? 'notify' : 'auto';
function bizMax(cfg, store) { let m = {}; try { m = JSON.parse(cfg.bizMax || '{}') || {}; } catch (_e) {} const n = parseInt(m[store], 10); return (n >= 0 && n <= 5) ? n : 1; }

// ── 身分/權限（共用 gb2n2 who/ctx，補 GAS _s2Perm 的 notify/initiator）──
async function auth(env, p) {
  const uid = await who(env, p);
  if (!uid) return { err: '登入驗證失敗,請重新開啟' };
  const c = await ctx(env, uid);
  c.perm.notify = c.m ? S(c.m.notify) !== '0' : true;
  c.perm.initiator = !!c.u || c.perm.admin || c.perm.idx >= 0;
  return { uid, ...c };
}
const adminIds = env => S(env.S2_ADMIN_IDS).split(',').map(s => s.trim()).filter(Boolean);
const liffId = env => S(env.LIFF_ID) || LIFF_DEFAULT;

function userOut(u, cfg) {
  return u ? { role: S(u.role), store: S(u.store), lang: S(u.lang || 'zh'), code: S(u.code), left: S(u.left) === '1',
    shift: shiftNorm(u.shift), onHour: hr(u.onHour), offHour: hr(u.offHour), gender: S(u.gender || ''), nation: S(u.nation || ''),
    city: S(u.city || ''), dist: S(u.dist || ''),
    status: S(u.status) === 'pending' ? 'pending' : '', bizPhone: S(u.bizPhone) === '1' ? '1' : (S(u.bizPhone) === 'req' ? 'req' : ''),
    botId: S(u.status) === 'pending' ? S(cfg && cfg.botId || '') : '' } : null;
}
async function botId(env, cfg) {
  if (S(env.S2_BOT_ID)) return S(env.S2_BOT_ID);
  if (cfg && cfg.botId) return cfg.botId;
  try {
    if (!env.LINE_CHANNEL_ACCESS_TOKEN) return '';
    const r = await fetch('https://api.line.me/v2/bot/info', { headers: { Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN } });
    if (!r.ok) return '';
    const id = S((await r.json().catch(() => ({}))).basicId || '');
    if (id) { try { await setSetting(env, 'botId', id); } catch (_e) {} }
    return id;
  } catch (_e) { return ''; }
}

// ── LINE 推播/回覆 ──
async function linePost(env, path, body) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN) return { ok: false };
  try {
    const r = await fetch('https://api.line.me/v2/bot/message/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN },
      body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status };
  } catch (_e) { return { ok: false }; }
}
const pushText = (env, to, text) => linePost(env, 'push', { to, messages: [{ type: 'text', text }] });
const pushFlex = (env, to, altText, contents) => linePost(env, 'push', { to, messages: [{ type: 'flex', altText, contents }] });
const replyText = (env, replyToken, text) => replyToken ? linePost(env, 'reply', { replyToken, messages: [{ type: 'text', text }] }) : Promise.resolve({ ok: false });
const replyMsgs = (env, replyToken, messages) => replyToken ? linePost(env, 'reply', { replyToken, messages }) : Promise.resolve({ ok: false });

// ── Rich Menu（RM_MENUS 等 secrets 未填時全部略過，不擋功能）──
function menuId(env, key) { try { return S(JSON.parse(S(env.RM_MENUS) || '{}')[key] || ''); } catch (_e) { return ''; } }
function menuKind(u, perm, modeOn) {
  if (u && S(u.left) === '1' && !perm.admin) return 'd';
  const t = (!!u && S(u.role) === 'teacher') || modeOn;
  const c = !!u && S(u.role) === 'counter';
  const m = perm.isMgr || perm.admin;
  return (t ? 't' : '') + (c ? 'c' : '') + (m ? 'm' : '') || 'd';
}
async function linkMenuId(env, uid, id) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN || !id || !uid || uid.indexOf('manual-') === 0) return false;
  try {
    const r = await fetch('https://api.line.me/v2/bot/user/' + uid + '/richmenu/' + id,
      { method: 'POST', headers: { Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN } });
    return r.ok;
  } catch (_e) { return false; }
}
async function applyMenu(env, uid, pre) {
  try {
    if (!env.RM_MENUS && !env.RM_DEFAULT) return false;
    const c = pre || await ctx(env, uid);
    let modeOn = false;
    try { modeOn = (await rows(env, 's2_mode')).some(r => S(r.lineUserId) === uid && S(r.modeOn) === '1'); } catch (_e) {}
    const store = S((c.u && c.u.store) || c.perm.store || RM_STORES[0].name);
    const k = menuKind(c.u, c.perm, modeOn);
    const id = menuId(env, 'V_' + k + '_' + store) || menuId(env, 'V_' + k + '_' + RM_STORES[0].name) || S(env.RM_DEFAULT);
    return id ? linkMenuId(env, uid, id) : false;
  } catch (_e) { return false; }
}
async function applyMenuOnce(env, uid, c) {
  try {
    if (!env.RM_MENUS && !env.RM_DEFAULT) return;
    let modeOn = false;
    try { modeOn = (await rows(env, 's2_mode')).some(r => S(r.lineUserId) === uid && S(r.modeOn) === '1'); } catch (_e) {}
    const sig = menuKind(c.u, c.perm, modeOn) + '|' + S((c.u && c.u.store) || c.perm.store || '') + '|' + S(env.RM_MENUS).slice(-30);
    const cfg = await settings(env);
    if (cfg['menuSig:' + uid] === sig) return;
    if (await applyMenu(env, uid, c)) await setSetting(env, 'menuSig:' + uid, sig);
  } catch (_e) {}
}
// 每日 Rich Menu 同步（Cron 台北 04:00，見 wrangler；s2_settings menuSyncEnabled=1 才跑，
// webhook/人員切換前預設關，避免與 GAS 每日 04:00 trigger 重複套用）
export async function syncMenus(env) {
  const cfg = await settings(env);
  if (cfg.menuSyncEnabled !== '1') return { ok: true, skipped: true };
  const users = await rows(env, 's2_users'), mgrs = await rows(env, 's2_mgrs');
  let mode = []; try { mode = await rows(env, 's2_mode'); } catch (_e) {}
  const ids = new Set();
  users.forEach(u => { if (S(u.lineUserId) && S(u.lineUserId).indexOf('manual-') !== 0) ids.add(S(u.lineUserId)); });
  mgrs.forEach(m => { if (S(m.lineUserId)) ids.add(S(m.lineUserId)); });
  mode.forEach(m => { if (S(m.lineUserId)) ids.add(S(m.lineUserId)); });
  let ok = 0;
  for (const id of ids) { if (await applyMenu(env, id)) ok++; }
  return { ok: true, total: ids.size, applied: ok };
}

// ── 審核權限（GAS _s2CanApprove/_s2Approvers 原樣）──
function canApprove(perm, store, levelIdx) {
  if (levelIdx >= WEB_IDX) return !!perm.realAdmin;
  if (perm.admin) return true;
  if (perm.idx < 0) return false;
  if (TITLE_ONLY.includes(perm.level)) return false;
  if (levelIdx >= perm.idx) return false;
  if (perm.all) return true;
  return !!(perm.store && perm.store === store);
}
function approvers(env, mgrs, store, levelIdx) {
  const ids = new Set(adminIds(env));
  mgrs.forEach(m => {
    const idx = S2_LEVELS.indexOf(S(m.level)); if (idx < 0) return;
    if (levelIdx >= WEB_IDX) return;
    if (TITLE_ONLY.includes(S(m.level))) return;
    if (idx <= levelIdx) return;
    if (idx >= ALL_IDX || S(m.store) === store) ids.add(S(m.lineUserId));
  });
  const off = new Set(mgrs.filter(m => S(m.notify) === '0').map(m => S(m.lineUserId)));
  return [...ids].filter(id => id && !off.has(id));
}
const bizCount = (users, store) => users.filter(u => S(u.store) === store && S(u.role) === 'counter' && S(u.left) !== '1' && S(u.bizPhone) === '1').length;
async function bizSetDo(env, cfg, users, t, on, quiet) {
  if (on) {
    if (S(t.role) !== 'counter') return { ok: false, error: '只有櫃台帳號可以設為公務機' };
    if (S(t.bizPhone) !== '1' && bizCount(users, S(t.store)) >= bizMax(cfg, S(t.store)))
      return { ok: false, full: true, error: S(t.store) + ' 公務機已達上限 ' + bizMax(cfg, S(t.store)) + ' 支,請先調高數量' };
    await upd(env, 's2_users', t._row, { bizPhone: '1' });
    if (!quiet) await pushText(env, S(t.lineUserId), '✅ 你已被設為「櫃台公務機」,之後出勤異動等通知會送到這個帳號。');
  } else await upd(env, 's2_users', t._row, { bizPhone: '' });
  return { ok: true };
}
function mgrsByNo(users, mgrs, store, no) {
  const out = []; const n = S(no).trim(); if (!n) return out;
  mgrs.forEach(m => {
    if (S2_LEVELS.indexOf(S(m.level)) < 0 || S(m.store) !== store) return;
    const u = users.find(x => S(x.lineUserId) === S(m.lineUserId));
    if (u && S(u.code).trim() === n) out.push({ id: S(m.lineUserId), level: S(m.level), notify: S(m.notify) !== '0' });
  });
  return out;
}
// 待審核 TG 收件主管編號：本店主管（非櫃台組長、未關通知）＋區經理以上跨店，
// 排除申請人本人；實際發送只到有 TG 綁定者（tgnotify 查 teacher_tg），管理者另發 TG_CHAT_ID。
function pendingMgrCodes(users, mgrs, store, excludeUid) {
  const codes = new Set();
  mgrs.forEach(m => {
    const idx = S2_LEVELS.indexOf(S(m.level));
    if (idx < 0 || TITLE_ONLY.includes(S(m.level)) || S(m.notify) === '0') return;
    if (S(m.lineUserId) === excludeUid) return;
    if (idx < ALL_IDX && S(m.store) !== store) return;
    const u = users.find(x => S(x.lineUserId) === S(m.lineUserId));
    if (u && S(u.code).trim()) codes.add(S(u.code).trim());
  });
  return [...codes];
}
function apvFlex(u, uid, title) {
  const sh = shiftNorm(u.shift), oh = hr(u.onHour), fh = hr(u.offHour);
  const lines = [
    { type: 'text', text: S(u.store) + ' ' + S(u.code) + (S(u.role) === 'teacher' ? ' 號' : ''), weight: 'bold', size: 'xl', wrap: true, margin: 'sm' },
    { type: 'text', text: '角色:' + (S(u.role) === 'teacher' ? '老師' : '櫃台' + (S(u.bizPhone) === 'req' ? '(申請為公務機)' : '')) + (sh ? '(' + (sh === 'early' ? '早班' : '晚班') + (oh && fh ? ' ' + oh + '~' + fh + ' 時' : '') + ')' : ''), size: 'sm', wrap: true, margin: 'sm' },
    { type: 'text', text: '所填主管編號:' + S(u.mgrNo || ''), size: 'sm', wrap: true },
    { type: 'text', text: '申請時間 ' + tpStr(), size: 'xs', color: '#888888', margin: 'sm' }];
  return { type: 'bubble', size: 'mega',
    body: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [{ type: 'text', text: title || '🆕 帳號審核', weight: 'bold', size: 'sm', color: '#6d4aa8' }].concat(lines) },
    footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'lg', contents: [
      { type: 'button', style: 'primary', color: '#6d4aa8', height: 'sm', action: { type: 'postback', label: '通過', data: 'apv=ok&u=' + encodeURIComponent(uid), displayText: '通過' } },
      { type: 'button', style: 'secondary', height: 'sm', action: { type: 'postback', label: '暫不處理', data: 'apv=skip', displayText: '暫不處理' } }] } };
}
async function userApproveDo(env, cfg, users, t, by) {
  await upd(env, 's2_users', t._row, { status: '', apvBy: by, apvAt: tpStr() });
  let bizFull = false, bizOk = false;
  if (S(t.bizPhone) === 'req') {
    const r = await bizSetDo(env, cfg, users, { ...t, bizPhone: '' }, true, true);
    if (r.ok) bizOk = true; else { bizFull = !!r.full; await upd(env, 's2_users', t._row, { bizPhone: '' }); }
  }
  await pushText(env, S(t.lineUserId), '✅ 你的帳號已開通,請重新開啟 LINE 內的功能頁。' + (bizOk ? '\n你已設為「櫃台公務機」。' : '') + (bizFull ? '\n(公務機名額已滿,這次未設為公務機,請洽主管)' : '') + '\nTài khoản của bạn đã được kích hoạt, vui lòng mở lại trang chức năng.');
  return { bizFull, bizOk };
}
async function setMgr(env, mgrs, targetId, level, store, lbl, by) {
  const m = mgrs.find(x => S(x.lineUserId) === targetId);
  if (!level) { if (m) await upd(env, 's2_mgrs', m._row, { level: '', updatedBy: by }); await applyMenu(env, targetId); return; }
  if (m) await upd(env, 's2_mgrs', m._row, { level, store, label: lbl, updatedBy: by });
  else await ins(env, 's2_mgrs', { lineUserId: targetId, level, store, label: lbl, notify: '1', since: tpStr(), updatedBy: by, duty: '' });
  await applyMenu(env, targetId);
}

// ── 通報可見性（GAS _s2CanSee/_s2CanDetail 原樣；scope 為 sf 併入欄，s2 清單不以 scope 過濾）──
const isClosed = s => { const e = dOnly(s.endDate); return !!e && today() > e; };
function canSee(cfg, s, perm) {
  if (S(s.hidden) === '1') return perm.admin && !hideAdmin(cfg);
  if (perm.admin || perm.all) return true;
  if (S(s.creatorId) === perm.uid) return true;
  return perm.idx >= 0;
}
function canDetail(s, perm) {
  if (perm.admin || perm.all) return true;
  if (S(s.creatorId) === perm.uid) return true;
  return perm.idx >= 0 && perm.store && S(s.creatorStore) === perm.store;
}
const mdLabel = v => { const m = dOnly(v).match(/^\d{4}-(\d{2})-(\d{2})/); return m ? (parseInt(m[1], 10) + '/' + parseInt(m[2], 10)) : ''; };
const surveyOut = (s, showCreator) => ({ id: S(s.id), title: S(s.title),
  creatorLabel: showCreator ? S(s.creatorLabel) : '', creatorStore: showCreator ? S(s.creatorStore) : '',
  endDate: dOnly(s.endDate), createdAt: tStr(s.createdAt), closed: isClosed(s), hidden: S(s.hidden) === '1',
  scope: S(s.scope || 'store'), dateLabel: mdLabel(s.endDate) });
// 逐日回報（暫定保留）：同一調查一人多日各一筆；「我的回報」取今日優先，否則最新一筆
function mineOf(reports, sid, uid) {
  const mine = reports.filter(r => S(r.surveyId) === sid && S(r.lineUserId) === uid)
    .sort((a, b) => (S(b.date) + S(b.time)).localeCompare(S(a.date) + S(a.time)));
  return mine.find(r => dOnly(r.date) === today()) || mine[0] || null;
}

// ── index 初始頁欄位接通 me2（Chuan 2026-12-29）──
// index 填的編號/店別/班別/性別/國籍/上下牌直接建 s2_users 待審核，
// 進 me2 只看審核中、不再重填；主管在人員清單核准（同 s2Register 待審核流程，
// 只是 index 沒有主管編號欄位，mgrNo 留空、TG 通知本店主管＋管理者）。
// 只在欄位齊全時建檔；既有老師只補空欄位、不覆蓋、不改狀態/角色，離職不復活，
// 同編號已被其他 LINE 登記時不建（交主管處理，避免冒名接管）。
const idxShift = v => { const x = S(v).trim().toLowerCase();
  return (x === 'early' || x === 'day' || x.indexOf('早') === 0) ? 'early'
    : (x === 'late' || x === 'night' || x.indexOf('晚') === 0) ? 'late' : ''; };
const idxNation = v => { const x = S(v).trim().toUpperCase();
  return ['TW', 'CN', 'VN'].includes(x) ? x
    : S(v).includes('台灣') || S(v).includes('臺灣') ? 'TW'
    : S(v).includes('中國') ? 'CN' : S(v).includes('越南') ? 'VN' : ''; };
const idxHour = v => { const m = S(v).trim().match(/^(\d{1,2})(?::\d{2})?/);
  if (!m) return 0; const n = parseInt(m[1], 10); return n === 0 ? 24 : (n >= 1 && n <= 24 ? n : 0); };
export function indexProfileNorm(prof) {
  const p = prof || {};
  const code = S(p.code).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const out = { code, store: S2_STORES.includes(S(p.store)) ? S(p.store) : '',
    lang: S(p.lang) === 'vi' ? 'vi' : 'zh', shift: idxShift(p.shift),
    gender: ['M', 'F'].includes(S(p.gender).toUpperCase()) ? S(p.gender).toUpperCase() : '',
    nation: idxNation(p.nation),
    onHour: idxHour(p.onHour || p.workStart), offHour: idxHour(p.offHour || p.workEnd),
    displayName: S(p.displayName || '').slice(0, 40) };
  out.complete = !!(code && /^[0-9]{1,6}$/.test(code) && out.store && out.shift
    && out.gender && out.nation && out.onHour && out.offHour);
  return out;
}
export async function syncS2FromIndex(env, uid, prof) {
  try {
    if (!uid) return { ok: false, skipped: 'no_uid' };
    const pr = indexProfileNorm(prof);
    if (!pr.code || !pr.store) return { ok: false, skipped: 'incomplete' };
    const users = await rows(env, 's2_users');
    const u = users.find(x => S(x.lineUserId) === uid) || null;
    const now = tpStr();
    if (u) {
      if (S(u.left) === '1' || S(u.role) !== 'teacher') return { ok: false, skipped: 'existing' };
      const fill = {};
      if (!shiftNorm(u.shift) && pr.shift) fill.shift = pr.shift;
      if (!hr(u.onHour) && pr.onHour) fill.onHour = S(pr.onHour);
      if (!hr(u.offHour) && pr.offHour) fill.offHour = S(pr.offHour);
      if (!S(u.gender) && pr.gender) fill.gender = pr.gender;
      if (!S(u.nation) && pr.nation) fill.nation = pr.nation;
      if (!Object.keys(fill).length) return { ok: true, existing: true };
      await upd(env, 's2_users', u._row, { ...fill, updatedAt: now });
      return { ok: true, filled: Object.keys(fill) };
    }
    if (!pr.complete) return { ok: false, skipped: 'incomplete' };
    const dup = users.find(x => S(x.role) === 'teacher'
      && S(x.code).replace(/^0+(?=\d)/, '') === pr.code);
    if (dup) return { ok: false, skipped: 'code_taken' };
    let disp = pr.displayName;
    if (!disp && env.LINE_CHANNEL_ACCESS_TOKEN) {
      try {
        const r = await fetch('https://api.line.me/v2/bot/profile/' + encodeURIComponent(uid),
          { headers: { Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN } });
        if (r.ok) disp = S((await r.json().catch(() => ({}))).displayName || '').slice(0, 40);
      } catch (_e) {}
    }
    await ins(env, 's2_users', { lineUserId: uid, role: 'teacher', store: pr.store, lang: pr.lang,
      code: pr.code, displayName: disp, shift: pr.shift, onHour: S(pr.onHour), offHour: S(pr.offHour),
      gender: pr.gender, nation: pr.nation, status: 'pending', mgrNo: '', apvBy: '', apvAt: '',
      bizPhone: '', registeredAt: now, updatedAt: now, left: '', leftAt: '', leftBy: '', leftDate: '', manual: '' });
    await applyMenu(env, uid);
    let mgrCodes = [];
    try { mgrCodes = pendingMgrCodes(users, await rows(env, 's2_mgrs'), pr.store, uid); } catch (_e) {}
    await notifyPendingReview(env, { uid, kind: 'account', code: pr.code, store: pr.store,
      roleLabel: '老師', extra: '由 index 初始頁自動帶入（未填主管編號）', mgrCodes,
      url: 'https://liff.line.me/' + liffId(env) + '?s2=staff' });
    return { ok: true, created: true, status: 'pending' };
  } catch (_e) { return { ok: false, skipped: 'error' }; }
}
// s2Me 進 me2 時的補接：index 已綁定（teacher_line）＋備份 profile 齊全但 s2 尚無此人
// （LINE 登入路徑、或接通前已填 index 的老師），當場建待審核，不跳註冊表。
async function syncS2FromIndexBackup(env, uid) {
  try {
    const t = await env.DB.prepare('SELECT teacher_code FROM teacher_line WHERE line_uid=? LIMIT 1')
      .bind(uid).first();
    let code = t ? S(t.teacher_code) : '';
    if (!code) {
      const b = await env.DB.prepare('SELECT code FROM personal_backups WHERE bound_line_user_id=? LIMIT 1')
        .bind(uid).first().catch(() => null);
      code = b ? S(b.code) : '';
    }
    if (!code) return null;
    const vs = [...new Set([code, code.replace(/^0+(?=\d)/, ''), code.padStart(4, '0')])];
    const ph = vs.map(() => '?').join(',');
    const bk = await env.DB.prepare(
      `SELECT profile_json FROM personal_backups WHERE code IN (${ph}) AND profile_json IS NOT NULL
       ORDER BY year DESC, updated_at DESC LIMIT 1`).bind(...vs).first().catch(() => null);
    let prof = {};
    try { prof = bk && bk.profile_json ? JSON.parse(bk.profile_json) : {}; } catch (_e) {}
    if (!prof.store) {
      const sc = await env.DB.prepare(
        `SELECT store FROM staff_codes WHERE code IN (${ph}) AND active=1 LIMIT 1`)
        .bind(...vs).first().catch(() => null);
      if (sc) prof.store = S(sc.store);
    }
    return syncS2FromIndex(env, uid, { ...prof, code });
  } catch (_e) { return null; }
}

const s2 = {
  async s2Me(env, p) {
    let a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    // index 已填欄位者進 me2 不重填：無 s2 帳號或老師欄位未齊時先由 index 帶入再回
    if (!a.u || (S(a.u.role) === 'teacher'
        && !(hr(a.u.onHour) && hr(a.u.offHour) && S(a.u.gender) && S(a.u.nation)))) {
      const synced = await syncS2FromIndexBackup(env, a.uid);
      if (synced && synced.ok && (synced.created || synced.filled)) a = await auth(env, p);
    }
    const cfg = await settings(env);
    if (a.u && S(a.u.status) === 'pending' && !cfg.botId) cfg.botId = await botId(env, cfg);
    await applyMenuOnce(env, a.uid, a);
    let pending = null, mode = false;
    try {
      const pr = await rows(env, 's2_pending');
      for (let i = pr.length - 1; i >= 0; i--)
        if (S(pr[i].lineUserId) === a.uid && S(pr[i].status) === 'pending') { pending = { level: S(pr[i].level) }; break; }
      mode = (await rows(env, 's2_mode')).some(r => S(r.lineUserId) === a.uid && S(r.modeOn) === '1');
    } catch (_e) { /* schema 未建 */ }
    return { ok: true, uid: a.uid, user: userOut(a.u, cfg), mode, admin: a.perm.admin, level: a.perm.level,
      all: a.perm.all, initiator: a.perm.initiator, notify: a.perm.notify,
      canCreate: !createMgrOnly(cfg) || a.perm.isMgr || a.perm.admin, hideAdmin: hideAdmin(cfg),
      pending, levels: S2_LEVELS, stores: S2_STORES };
  },

  async s2Register(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const cfg = await settings(env);
    const role = S(p.role), store = S(p.store), lang = S(p.lang || 'zh'), code = S(p.code).trim();
    if (role !== 'teacher' && role !== 'counter') return { ok: false, error: '請選擇角色' };
    if (!S2_STORES.includes(store)) return { ok: false, error: '請選擇店別' };
    if (lang !== 'zh' && lang !== 'vi') return { ok: false, error: '請選擇語系' };
    if (!code) return { ok: false, error: role === 'teacher' ? '請輸入編號' : '請輸入自訂名稱' };
    if (role === 'teacher' && !/^[0-9A-Za-z]{1,6}$/.test(code)) return { ok: false, error: '編號格式不正確' };
    if (code.length > 20) return { ok: false, error: '名稱太長(最多20字)' };
    let shift = S(p.shift || '');
    if (shift && shift !== 'early' && shift !== 'late') return { ok: false, error: '班別不正確' };
    if (role !== 'teacher') shift = '';
    let onH = 0, offH = 0; const hasHr = p.onHour !== undefined && p.onHour !== '' && p.onHour !== null;
    if (role === 'teacher' && hasHr) { onH = parseInt(p.onHour, 10); offH = parseInt(p.offHour, 10);
      if (!(onH >= 1 && onH <= 24) || !(offH >= 1 && offH <= 24)) return { ok: false, error: '請選擇上牌/下牌時間(1~24 時)' }; }
    let gd = '', nt = ''; const hasGn = (p.gender !== undefined && p.gender !== '') || (p.nation !== undefined && p.nation !== '');
    if (role === 'teacher' && hasGn) { gd = S(p.gender); nt = S(p.nation);
      if (gd !== 'F' && gd !== 'M') return { ok: false, error: '請選擇性別' };
      if (nt !== 'TW' && nt !== 'CN' && nt !== 'VN') return { ok: false, error: '請選擇國籍' }; }
    const u = a.u, now = tpStr();
    const isNew = !u, wasPend = !!u && S(u.status) === 'pending';
    let apv = {}, notifyIds = []; const mgrNo = S(p.mgrNo || '').trim();
    if (isNew || wasPend) {
      if (isNew && !mgrNo) return { ok: false, error: '請填寫所屬主管編號' };
      if (mgrNo.length > 10) return { ok: false, error: '主管編號太長' };
      const ms = mgrsByNo(a.users, a.mgrs, store, mgrNo);
      if (ms.length && apvMode(cfg) === 'auto') apv = { status: '', mgrNo, apvBy: 'auto:' + mgrNo, apvAt: now };
      else { apv = { status: 'pending', mgrNo: mgrNo || S(u && u.mgrNo || ''), apvBy: '', apvAt: '' };
        if (ms.length && apvMode(cfg) === 'notify') notifyIds = ms.filter(m => m.notify && !TITLE_ONLY.includes(m.level)).map(m => m.id); }
    }
    if (role === 'teacher' && !shift) shift = u ? shiftNorm(u.shift) : '';
    const curBiz = u ? S(u.bizPhone || '') : ''; let biz = '';
    if (role === 'counter' && S(p.bizPhone) === '1') biz = curBiz === '1' ? '1' : 'req';
    const bizNew = biz === 'req' && curBiz !== 'req';
    if (biz === 'req' && (isNew || wasPend)) {
      apv = { status: 'pending', mgrNo: mgrNo || S(u && u.mgrNo || ''), apvBy: '', apvAt: '' };
      notifyIds = mgrsByNo(a.users, a.mgrs, store, mgrNo).filter(m => m.notify && !TITLE_ONLY.includes(m.level)).map(m => m.id);
    }
    const disp = S(p.displayName || '').slice(0, 40);
    const extra = { ...(role === 'teacher' && hasHr ? { onHour: S(onH), offHour: S(offH) } : role !== 'teacher' ? { onHour: '', offHour: '', gender: '', nation: '' } : {}),
      ...(role === 'teacher' && hasGn ? { gender: gd, nation: nt } : {}),
      ...(p.city !== undefined || p.dist !== undefined ? { city: S(p.city || ''), dist: S(p.dist || '') } : {}),
      ...apv, bizPhone: biz };
    if (u) await upd(env, 's2_users', u._row, { role, store, lang, code, displayName: disp, shift, updatedAt: now, ...extra });
    else await ins(env, 's2_users', { lineUserId: a.uid, role, store, lang, code, displayName: disp, shift,
      registeredAt: now, updatedAt: now, left: '', leftAt: '', leftBy: '', leftDate: '', manual: '', ...extra });
    await applyMenu(env, a.uid);
    const fu = (await rows(env, 's2_users')).find(x => S(x.lineUserId) === a.uid) || null;
    if (bizNew && fu && S(fu.status) !== 'pending') {
      const fx = apvFlex(fu, a.uid, '📞 公務機申請'); const seen = new Set();
      for (const m of a.mgrs) {
        if (S(m.store) !== store || S2_LEVELS.indexOf(S(m.level)) < 0 || TITLE_ONLY.includes(S(m.level)) || S(m.notify) === '0') continue;
        const id = S(m.lineUserId); if (seen.has(id) || id === a.uid) continue; seen.add(id);
        await pushFlex(env, id, '公務機申請', fx);
      }
    }
    if (notifyIds.length && fu && S(fu.status) === 'pending') {
      const fx = apvFlex(fu, a.uid, biz === 'req' ? '📞 公務機帳號審核' : undefined);
      for (const id of notifyIds) await pushFlex(env, id, '帳號審核', fx);
    }
    // 待審核 TG 通知主管/管理者（新註冊、由已核准轉待審、公務機申請；重複送出去重每日一則）
    if (fu && S(fu.status) === 'pending' && (isNew || !wasPend || bizNew)) {
      await notifyPendingReview(env, { uid: a.uid, kind: 'account', code, store,
        roleLabel: role === 'teacher' ? '老師' : '櫃台' + (biz === 'req' ? '・申請公務機' : ''),
        extra: mgrNo ? '所填主管編號：' + mgrNo : '',
        mgrCodes: pendingMgrCodes(a.users, a.mgrs, store, a.uid),
        url: 'https://liff.line.me/' + liffId(env) + '?s2=staff' });
    }
    return { ok: true, user: userOut(fu, cfg) };
  },

  async s2CreateSurvey(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    const cfg = await settings(env);
    if (createMgrOnly(cfg) && !(a.perm.isMgr || a.perm.admin)) return { ok: false, error: '目前限制主管才能發起新回報' };
    if (!a.u) return { ok: false, error: '請先完成基本資料' };
    if (S(a.u.left) === '1') return { ok: false, error: '你已被設為離職,無法使用' };
    const title = S(p.title || '').trim();
    if (!title || title.length > 40) return { ok: false, error: '標題必填(最多40字)' };
    const id = randId('S');
    await ins(env, 's2_surveys', { id, title, creatorId: a.uid, creatorStore: S(a.u.store), creatorLabel: label(a.u),
      createdAt: tpStr(), endDate: today(), hidden: '0', hiddenAt: '', hiddenBy: '', scope: a.perm.all ? 'all' : 'store' });
    return { ok: true, id };
  },
  async s2Open(env, p) {
    const me = await s2.s2Me(env, p); if (!me.ok) return me;
    return { ok: true, me, sv: await s2.s2GetSurvey(env, p) };
  },
  async s2GetSurvey(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const cfg = await settings(env);
    const id = S(p.id || '').trim();
    const s = (await rows(env, 's2_surveys')).find(x => S(x.id) === id);
    if (!s) return { ok: false, error: '找不到這筆回報' };
    if (S(s.hidden) === '1' && !(a.perm.admin && !hideAdmin(cfg))) return { ok: false, error: '這筆回報已被刪除' };
    const r = mineOf(await rows(env, 's2_reports'), id, a.uid);
    const mine = r ? { status: S(r.status), otherText: S(r.otherText || ''), time: tStr(r.time), date: dOnly(r.date) } : null;
    const showC = a.perm.isMgr || a.perm.admin;
    return { ok: true, survey: surveyOut(s, showC), mine,
      canDetail: detailOpen(cfg) || canDetail(s, a.perm), canSeeCreator: showC };
  },
  async s2Report(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const id = S(p.id || '').trim(), status = S(p.status || ''), other = S(p.otherText || '').trim().slice(0, 200);
    if (!['ok', 'help', 'other'].includes(status)) return { ok: false, error: '請選擇狀況' };
    if (status === 'other' && !other) return { ok: false, error: '請填寫說明' };
    if (!a.u) return { ok: false, error: '請先完成基本資料' };
    if (S(a.u.left) === '1') return { ok: false, error: '你已被設為離職,無法回報,如有疑問請洽主管' };
    const s = (await rows(env, 's2_surveys')).find(x => S(x.id) === id);
    if (!s || S(s.hidden) === '1') return { ok: false, error: '找不到這筆回報' };
    if (isClosed(s)) return { ok: false, error: '這筆回報已截止' };
    const date = today();
    const ex = (await rows(env, 's2_reports')).find(r => S(r.surveyId) === id && S(r.lineUserId) === a.uid && dOnly(r.date) === date);
    const obj = { status, otherText: status === 'other' ? other : '', time: tpStr() };
    if (ex) await upd(env, 's2_reports', ex._row, obj);
    else await ins(env, 's2_reports', { surveyId: id, lineUserId: a.uid, date, ...obj });
    return { ok: true };
  },
  async s2GetList(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    if (!a.u) return { ok: false, error: '請先完成基本資料', needReg: true };
    const cfg = await settings(env);
    const id = S(p.id || '').trim();
    const s = (await rows(env, 's2_surveys')).find(x => S(x.id) === id);
    if (!s) return { ok: false, error: '找不到這筆回報' };
    if (S(s.hidden) === '1' && !(a.perm.admin && !hideAdmin(cfg))) return { ok: false, error: '這筆回報已被刪除' };
    const detail = detailOpen(cfg) || canDetail(s, a.perm);
    const byId = {}, total = {}, segTot = {};
    a.users.forEach(u => { if (S(u.left) === '1') return; byId[S(u.lineUserId)] = u; const st = S(u.store);
      total[st] = (total[st] || 0) + 1; const sg = segTot[st] = segTot[st] || { te: 0, tl: 0, tn: 0, c: 0 }; sg[segOf(u)]++; });
    const groups = {};
    S2_STORES.forEach(st => { groups[st] = { store: st, total: total[st] || 0, segTotals: segTot[st] || { te: 0, tl: 0, tn: 0, c: 0 }, items: [] }; });
    // 逐日：名單以每人最新一筆（今日優先）計，避免多日重複列
    const latest = {};
    (await rows(env, 's2_reports')).filter(r => S(r.surveyId) === id).forEach(r => {
      const k = S(r.lineUserId), cur = latest[k];
      if (!cur || (S(r.date) + S(r.time)) > (S(cur.date) + S(cur.time))) latest[k] = r;
    });
    const reported = {};
    Object.values(latest).forEach(r => {
      reported[S(r.lineUserId)] = 1;
      const u = byId[S(r.lineUserId)]; if (!u) return;
      const st = S(u.store);
      if (!groups[st]) groups[st] = { store: st, total: total[st] || 0, segTotals: segTot[st] || { te: 0, tl: 0, tn: 0, c: 0 }, items: [] };
      const it = { label: S(u.code), role: S(u.role), seg: segOf(u), status: S(r.status) };
      if (detail) { it.time = tStr(r.time); it.otherText = S(r.otherText || ''); it.date = dOnly(r.date); }
      groups[st].items.push(it);
    });
    const arr = S2_STORES.map(st => groups[st]).concat(Object.keys(groups).filter(k => !S2_STORES.includes(k)).map(k => groups[k]));
    const restricted = !a.perm.all;
    const shown = restricted ? arr.filter(g => g.store === a.perm.store) : arr;
    const showMissing = missingOpen(cfg) || canDetail(s, a.perm);
    if (showMissing) {
      const miss = {};
      a.users.forEach(u => { if (S(u.left) === '1' || reported[S(u.lineUserId)]) return;
        const st = S(u.store); (miss[st] = miss[st] || []).push(S(u.code)); });
      shown.forEach(g => { g.missing = (miss[g.store] || []).sort(cmpCode); });
    }
    shown.forEach(g => g.items.sort((x, y) => cmpCode(x.label, y.label)));
    return { ok: true, survey: surveyOut(s, a.perm.isMgr || a.perm.admin), stores: shown, restricted,
      myStore: a.perm.store, detail, showMissing, at: tpStr().slice(0, 16).replace(/-/g, '/') };
  },
  async s2MySurveys(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    if (!a.perm.initiator) return { ok: false, error: '請先完成基本資料' };
    const cfg = await settings(env);
    const latest = {};
    (await rows(env, 's2_reports')).forEach(r => { const k = S(r.surveyId) + '|' + S(r.lineUserId);
      if (!latest[k] || (S(r.date) + S(r.time)) > (S(latest[k].date) + S(latest[k].time))) latest[k] = r; });
    const cnt = {}, help = {};
    Object.values(latest).forEach(r => { cnt[S(r.surveyId)] = (cnt[S(r.surveyId)] || 0) + 1;
      if (S(r.status) === 'help') help[S(r.surveyId)] = (help[S(r.surveyId)] || 0) + 1; });
    const out = [];
    (await rows(env, 's2_surveys')).forEach(s => {
      if (!canSee(cfg, s, a.perm)) return;
      const o = surveyOut(s, true);
      o.count = cnt[o.id] || 0; o.help = help[o.id] || 0; o.mine = S(s.creatorId) === a.uid; o.canDelete = canDetail(s, a.perm);
      out.push(o);
    });
    out.sort((x, y) => S(y.createdAt).localeCompare(S(x.createdAt)));
    return { ok: true, surveys: out, groupByStore: a.perm.all || a.perm.idx >= 0, canRestore: a.perm.admin };
  },
  async s2TodaySurveys(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    if (!a.u) return { ok: false, error: '請先完成基本資料', needReg: true };
    const reports = await rows(env, 's2_reports');
    const out = [];
    (await rows(env, 's2_surveys')).forEach(s => {
      if (S(s.hidden) === '1' || isClosed(s)) return;
      const r = mineOf(reports, S(s.id), a.uid);
      out.push({ id: S(s.id), title: S(s.title), endDate: dOnly(s.endDate), createdAt: tStr(s.createdAt),
        mine: r ? { status: S(r.status), time: tStr(r.time), date: dOnly(r.date) } : null });
    });
    out.sort((x, y) => S(y.createdAt).localeCompare(S(x.createdAt)));
    return { ok: true, surveys: out.slice(0, 20), left: S(a.u.left) === '1' };
  },
  async s2MyReports(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    if (!a.u) return { ok: false, error: '請先完成基本資料', needReg: true };
    const sv = {}; (await rows(env, 's2_surveys')).forEach(x => { sv[S(x.id)] = x; });
    const out = [];
    (await rows(env, 's2_reports')).forEach(r => {
      if (S(r.lineUserId) !== a.uid) return;
      const x = sv[S(r.surveyId)]; if (!x || S(x.hidden) === '1') return;
      out.push({ id: S(x.id), date: dOnly(r.date) || dOnly(x.endDate), title: S(x.title), status: S(r.status),
        otherText: S(r.otherText || ''), time: tStr(r.time) });
    });
    out.sort((x, y) => S(y.time).localeCompare(S(x.time)));
    return { ok: true, reports: out.slice(0, 60) };
  },
  async s2DeleteSurvey(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    const s = (await rows(env, 's2_surveys')).find(x => S(x.id) === S(p.id || ''));
    if (!s) return { ok: false, error: '找不到這筆回報' };
    if (!canDetail(s, a.perm)) return { ok: false, error: '沒有權限' };
    await upd(env, 's2_surveys', s._row, { hidden: '1', hiddenAt: tpStr(), hiddenBy: a.uid });
    return { ok: true };
  },
  async s2RestoreSurvey(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!a.perm.admin) return { ok: false, error: '僅管理者可還原' };
    const s = (await rows(env, 's2_surveys')).find(x => S(x.id) === S(p.id || ''));
    if (!s) return { ok: false, error: '找不到這筆回報' };
    await upd(env, 's2_surveys', s._row, { hidden: '0', hiddenAt: '', hiddenBy: '' });
    return { ok: true };
  },
};

// ── 主管功能 ──
Object.assign(s2, {
  async s2MgrApply(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    const lv = S(p.level || ''), idx = S2_LEVELS.indexOf(lv);
    if (idx < 0) return { ok: false, error: '請選擇職級' };
    if (!a.u) return { ok: false, error: '請先完成基本資料', needReg: true };
    const pr = await rows(env, 's2_pending');
    const ex = pr.find(r => S(r.lineUserId) === a.uid && S(r.status) === 'pending');
    const now = tpStr(); let rid;
    if (ex) { rid = S(ex.reqId); await upd(env, 's2_pending', ex._row, { level: lv, store: S(a.u.store), label: label(a.u), requestedAt: now }); }
    else { rid = 'P' + randId('').slice(0, 8);
      await ins(env, 's2_pending', { reqId: rid, lineUserId: a.uid, level: lv, store: S(a.u.store), label: label(a.u),
        requestedAt: now, status: 'pending', decidedBy: '', decidedAt: '' }); }
    const url = 'https://liff.line.me/' + liffId(env) + '?s2=apv&rid=' + rid;
    const flex = { type: 'bubble', body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'lg', contents: [
      { type: 'text', text: '🛡️ 主管設定申請', weight: 'bold', size: 'sm', color: '#6d4aa8' },
      { type: 'text', text: S(a.u.store) + ' ' + label(a.u), weight: 'bold', size: 'lg', wrap: true },
      { type: 'text', text: '申請職級:' + lv, size: 'md', wrap: true },
      { type: 'text', text: '申請時間 ' + now, size: 'xs', color: '#888888' }] },
      footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [
        { type: 'button', style: 'primary', color: '#6d4aa8', height: 'sm', action: { type: 'uri', label: '審核', uri: url } }] } };
    let sent = 0;
    for (const id of approvers(env, a.mgrs, S(a.u.store), idx)) {
      if (id === a.uid) continue;
      const r = await pushFlex(env, id, '主管設定申請', flex); if (r.ok) sent++;
    }
    await notifyPendingReview(env, { uid: a.uid, kind: 'mgr', code: S(a.u.code), store: S(a.u.store),
      extra: '申請職級：' + lv, mgrCodes: pendingMgrCodes(a.users, a.mgrs, S(a.u.store), a.uid),
      url });
    return { ok: true, notified: sent };
  },
  async s2MgrInfo(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: true, isMgr: false };
    const cfg = await settings(env);
    const pending = (await rows(env, 's2_pending'))
      .filter(r => S(r.status) === 'pending' && canApprove(a.perm, S(r.store), S2_LEVELS.indexOf(S(r.level))))
      .map(r => ({ reqId: S(r.reqId), level: S(r.level), store: S(r.store), label: S(r.label), requestedAt: tStr(r.requestedAt) }));
    const mgrs = a.mgrs.filter(m => S2_LEVELS.indexOf(S(m.level)) >= 0)
      .filter(m => a.perm.admin || a.perm.idx >= ALL_IDX || (S(m.store) === a.perm.store && a.perm.idx >= 0))
      .map(m => ({ lineUserId: S(m.lineUserId), level: S(m.level), store: S(m.store), label: S(m.label),
        canEdit: canApprove(a.perm, S(m.store), S2_LEVELS.indexOf(S(m.level))) }));
    return { ok: true, isMgr: true, admin: a.perm.admin,
      level: a.perm.admin && !a.perm.isMgr ? '管理者' : a.perm.level, all: a.perm.all, notify: a.perm.notify,
      hideAdmin: hideAdmin(cfg), pending, mgrs, levels: S2_LEVELS,
      settable: S2_LEVELS.filter((l, i) => canApprove(a.perm, a.perm.store, i)),
      realAdmin: a.perm.realAdmin, canSetOpen: !!(a.perm.all || a.perm.admin),
      detailOpen: detailOpen(cfg), missingOpen: missingOpen(cfg), apvMode: apvMode(cfg),
      biz: (TITLE_ONLY.includes(a.perm.level) && !a.perm.admin) ? null
        : { store: a.perm.store, stores: (a.perm.all || a.perm.admin) ? S2_STORES : [a.perm.store],
            byStore: S2_STORES.reduce((o, sn) => { o[sn] = { max: bizMax(cfg, sn), count: bizCount(a.users, sn) }; return o; }, {}) } };
  },
  async s2MgrApprove(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    const rid = S(p.rid || ''), approve = !!p.approve;
    const r = (await rows(env, 's2_pending')).find(x => S(x.reqId) === rid);
    if (!r) return { ok: false, error: '找不到申請' };
    if (S(r.status) !== 'pending') return { ok: false, error: '這筆申請已處理過了' };
    if (!canApprove(a.perm, S(r.store), S2_LEVELS.indexOf(S(r.level)))) return { ok: false, error: '你沒有核准這個職級的權限' };
    await upd(env, 's2_pending', r._row, { status: approve ? 'approved' : 'rejected', decidedBy: a.uid, decidedAt: tpStr() });
    if (approve) await setMgr(env, a.mgrs, S(r.lineUserId), S(r.level), S(r.store), S(r.label), a.uid);
    await pushText(env, S(r.lineUserId), approve ? ('✅ 你的主管設定申請已核准:' + S(r.level)) : '❌ 你的主管設定申請未通過');
    return { ok: true };
  },
  async s2MgrSet(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    const tid = S(p.targetId || ''), lv = S(p.level || '');
    const m = a.mgrs.find(x => S(x.lineUserId) === tid);
    if (!m) return { ok: false, error: '找不到這位主管' };
    const curIdx = S2_LEVELS.indexOf(S(m.level)), newIdx = lv ? S2_LEVELS.indexOf(lv) : -1;
    if (lv && newIdx < 0) return { ok: false, error: '職級不正確' };
    if (!canApprove(a.perm, S(m.store), Math.max(curIdx, newIdx))) return { ok: false, error: '沒有權限調整' };
    await upd(env, 's2_mgrs', m._row, { level: lv, updatedBy: a.uid });
    await applyMenu(env, tid);
    return { ok: true };
  },
  async s2MgrNotify(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '沒有權限' };
    const on = p.on ? '1' : '0';
    if (a.m) await upd(env, 's2_mgrs', a.m._row, { notify: on });
    else await ins(env, 's2_mgrs', { lineUserId: a.uid, level: '', store: a.perm.store, label: '管理者',
      notify: on, since: tpStr(), updatedBy: a.uid, duty: '' });
    return { ok: true };
  },
  async s2StaffList(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '沒有權限' };
    const web = new Set(a.mgrs.filter(m => S(m.level) === '網頁管理者').map(m => S(m.lineUserId)));
    const out = a.users.filter(u => a.perm.all || a.perm.admin || S(u.store) === a.perm.store)
      .map(u => ({ id: S(u.lineUserId), role: S(u.role), store: S(u.store), code: S(u.code), left: S(u.left) === '1',
        leftDate: dOnly(u.leftDate), manual: S(u.manual) === '1', name: S(u.displayName || ''), shift: shiftNorm(u.shift),
        onHour: hr(u.onHour), offHour: hr(u.offHour), pend: S(u.status) === 'pending', mgrNo: S(u.mgrNo || ''),
        biz: S(u.bizPhone) === '1' ? '1' : (S(u.bizPhone) === 'req' ? 'req' : ''), web: web.has(S(u.lineUserId)),
        city: S(u.city || ''), dist: S(u.dist || '') }));
    out.sort((x, y) => x.store === y.store ? cmpCode(x.code, y.code) : S(x.store).localeCompare(S(y.store)));
    return { ok: true, staff: out, stores: S2_STORES, all: !!(a.perm.all || a.perm.admin), myStore: a.perm.store, realAdmin: !!a.perm.realAdmin };
  },
  async s2StaffSetLeft(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '沒有權限' };
    const u = a.users.find(x => S(x.lineUserId) === S(p.targetId || ''));
    if (!u) return { ok: false, error: '找不到這位人員' };
    if (!(a.perm.all || a.perm.admin || S(u.store) === a.perm.store)) return { ok: false, error: '只能調整所屬店家的人員' };
    const left = p.left ? '1' : '0'; let ld = '';
    if (left === '1') { ld = S(p.leftDate || '').trim() || today();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ld)) return { ok: false, error: '離職日期格式不正確' }; }
    if (left === '0' && S(u.manual) === '1') {
      await env.DB.prepare('DELETE FROM s2_users WHERE rowid=?').bind(u._row).run();
      return { ok: true, removed: true };
    }
    await upd(env, 's2_users', u._row, { left, leftAt: left === '1' ? tpStr() : '', leftBy: left === '1' ? a.uid : '', leftDate: ld });
    if (S(u.manual) !== '1') await applyMenu(env, S(p.targetId || ''));
    return { ok: true };
  },
  async s2StaffAddLeft(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '沒有權限' };
    const store = S(p.store || '').trim() || a.perm.store, code = S(p.code || '').trim(), ld = S(p.leftDate || '').trim();
    if (!store || !code) return { ok: false, error: '請輸入店別與編號' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ld)) return { ok: false, error: '離職日期格式不正確' };
    if (!(a.perm.all || a.perm.admin || store === a.perm.store)) return { ok: false, error: '只能調整所屬店家的人員' };
    const us = a.users.filter(u => S(u.store) === store && S(u.code).trim() === code);
    if (us.some(u => S(u.left) !== '1')) return { ok: false, error: '「' + code + '」目前在職中,請在清單按「離職」' };
    const ex = us.find(u => S(u.manual) === '1') || us[0];
    if (ex) { await upd(env, 's2_users', ex._row, { left: '1', leftAt: tpStr(), leftBy: a.uid, leftDate: ld }); return { ok: true, updated: true }; }
    await ins(env, 's2_users', { lineUserId: 'manual-' + store + '-' + code, role: 'teacher', store, lang: 'zh', code,
      displayName: '(手動新增)', registeredAt: tpStr(), updatedAt: tpStr(), left: '1', leftAt: tpStr(), leftBy: a.uid,
      shift: '', leftDate: ld, manual: '1' });
    return { ok: true };
  },
  async s2WebAdminSet(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!a.perm.realAdmin) return { ok: false, error: '僅管理者可設定網頁管理者' };
    const tid = S(p.targetId || '');
    const u = a.users.find(x => S(x.lineUserId) === tid);
    if (!u) return { ok: false, error: '找不到這位人員(對方需先完成基本資料登記)' };
    if (p.on) await setMgr(env, a.mgrs, tid, '網頁管理者', S(u.store), label(u), a.uid);
    else { const m = a.mgrs.find(x => S(x.lineUserId) === tid);
      if (m && S(m.level) === '網頁管理者') await upd(env, 's2_mgrs', m._row, { level: '', updatedBy: a.uid }); }
    return { ok: true };
  },
  async s2OpenSet(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!(a.perm.all || a.perm.admin)) return { ok: false, error: '僅區經理以上或管理者可設定' };
    const which = S(p.which || '');
    if (which !== 'detail' && which !== 'missing') return { ok: false, error: '參數錯誤' };
    await setSetting(env, which === 'detail' ? 'detailOpen' : 'missingOpen', p.on ? '1' : '0');
    return { ok: true };
  },
  async s2AdminHide(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!a.perm.admin) return { ok: false, error: '僅管理者可設定' };
    await setSetting(env, 'hideAdmin', p.on ? '1' : '0');
    return { ok: true };
  },
  async s2UserApprove(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '沒有權限' };
    const t = a.users.find(x => S(x.lineUserId) === S(p.targetId || ''));
    if (!t) return { ok: false, error: '找不到這位人員' };
    if (!(a.perm.all || a.perm.admin || S(t.store) === a.perm.store)) return { ok: false, error: '只能開通所屬店家的帳號' };
    const cfg = await settings(env);
    if (S(t.status) !== 'pending') {
      if (S(t.bizPhone) === 'req') {
        if (S(p.reject) === '1') { await upd(env, 's2_users', t._row, { bizPhone: '' }); return { ok: true, rejected: true }; }
        return bizSetDo(env, cfg, a.users, t, true, false);
      }
      return { ok: true, already: true };
    }
    const r = await userApproveDo(env, cfg, a.users, t, a.uid);
    return { ok: true, bizFull: r.bizFull, bizOk: r.bizOk };
  },
  async s2BizSet(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '沒有權限' };
    const t = a.users.find(x => S(x.lineUserId) === S(p.targetId || ''));
    if (!t) return { ok: false, error: '找不到這位人員' };
    if (!(a.perm.all || a.perm.admin || S(t.store) === a.perm.store)) return { ok: false, error: '只能設定所屬店家' };
    return bizSetDo(env, await settings(env), a.users, t, S(p.on) === '1' || p.on === true, false);
  },
  async s2BizMaxSet(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '沒有權限' };
    if (TITLE_ONLY.includes(a.perm.level) && !a.perm.admin) return { ok: false, error: '沒有權限' };
    const store = S(p.store || a.perm.store);
    if (!S2_STORES.includes(store)) return { ok: false, error: '店別不正確' };
    if (!(a.perm.all || a.perm.admin || store === a.perm.store)) return { ok: false, error: '只能設定所屬店家' };
    const n = parseInt(p.max, 10);
    if (!(n >= 0 && n <= 5)) return { ok: false, error: '數量請設 0~5' };
    const cfg = await settings(env);
    let m = {}; try { m = JSON.parse(cfg.bizMax || '{}') || {}; } catch (_e) {}
    m[store] = n;
    await setSetting(env, 'bizMax', JSON.stringify(m));
    return { ok: true, store, max: n, count: bizCount(a.users, store) };
  },
  async s2ApvModeSet(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: '登入驗證失敗' };
    if (!a.perm.admin) return { ok: false, error: '僅管理者可設定' };
    await setSetting(env, 'apvMode', S(p.mode) === 'notify' ? 'notify' : 'auto');
    return { ok: true, mode: apvMode(await settings(env)) };
  },
});

// ── 舊 sf* 相容層（重寫併入 safety2 架構；身分一律 accessToken，忽略前端自報 lineUserId）──
// 封鎖/刪除人員 → s2_users.left；主管申請 → s2_pending 審核（不再直接授予）；
// 待註冊審核（GAS 本來無函式、已斷）→ 帳號 status=pending + 人員管理通過，reqId 對照存 s2_settings。
function sfProfile(u, m, perm) {
  if (!u) return null;
  const personType = perm && perm.realAdmin ? 'admin' : (m && S(m.level) ? 'manager' : S(u.role) === 'teacher' ? 'teacher' : 'frontdesk');
  return { lineUserId: S(u.lineUserId), displayName: S(u.displayName || ''), store: S(u.store), personType,
    subType: m ? S(m.level) : '', name: S(u.code), lang: S(u.lang || ''), gender: S(u.gender || ''),
    shift: shiftNorm(u.shift) === 'early' ? 'day' : shiftNorm(u.shift) === 'late' ? 'night' : S(u.shift || ''),
    city: S(u.city || ''), dist: S(u.dist || ''), blocked: S(u.left) === '1', code: S(u.code) };
}
const sfDisplay = u => !u ? '' : S(u.role) === 'teacher' ? S(u.code) : (S(u.code) || S(u.displayName || ''));
function disasterFlex(surveyId, title, lid) {
  const reportUrl = 'https://liff.line.me/' + lid + '?sid=' + surveyId;
  const shareUrl = reportUrl + '&action=share';
  return { type: 'bubble',
    body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'lg', contents: [
      { type: 'text', text: '⚠️ 天然災害安全回報', weight: 'bold', size: 'sm', color: '#f59e0b' },
      { type: 'text', text: title, weight: 'bold', size: 'lg', wrap: true, margin: 'sm', color: '#111111' },
      { type: 'text', text: '請點擊下方按鈕進行回報，或分享給其他同仁', size: 'sm', color: '#888888', margin: 'md', wrap: true }] },
    footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'lg', contents: [
      { type: 'button', style: 'primary', color: '#dc2626', height: 'sm', action: { type: 'uri', label: '回報', uri: reportUrl } },
      { type: 'button', style: 'secondary', height: 'sm', action: { type: 'uri', label: '分享', uri: shareUrl } }] } };
}
async function sfRegisterDo(env, a, p, pendingAccount) {
  const personType = S(p.personType || '');
  const role = personType === 'teacher' ? 'teacher'
    : personType === 'manager' || personType === 'admin'
      ? (/^[0-9A-Za-z]{1,6}$/.test(S(p.code || p.name || '').trim()) && S(p.code || '').trim() ? 'teacher' : 'counter')
      : 'counter';
  const code = (role === 'teacher' ? S(p.name || p.code || '') : S(p.name || p.code || '')).trim().slice(0, 20);
  const store = S(p.store || '').trim();
  if (!store || !code) return { ok: false, error: '缺店別或編號/名稱' };
  const shiftRaw = S(p.shift || '');
  const shift = role !== 'teacher' ? '' : shiftRaw === 'day' || shiftRaw === 'early' ? 'early' : shiftRaw === 'night' || shiftRaw === 'late' ? 'late' : shiftNorm(shiftRaw);
  const obj = { role, store, lang: S(p.lang || 'zh') === 'vi' ? 'vi' : 'zh', code,
    displayName: S(p.displayName || '').slice(0, 40), shift, gender: S(p.gender || ''),
    city: S(p.city || ''), dist: S(p.dist || ''), updatedAt: tpStr() };
  const sfWasPend = !!a.u && S(a.u.status) === 'pending';
  if (pendingAccount && (!a.u || sfWasPend)) obj.status = 'pending';
  if (a.u) await upd(env, 's2_users', a.u._row, obj);
  else await ins(env, 's2_users', { lineUserId: a.uid, registeredAt: tpStr(), left: '', manual: '', ...obj });
  let pendingMgr = false;
  const subType = S(p.subType || '');
  if (personType === 'manager' && S2_LEVELS.includes(subType) && !(a.m && S(a.m.level))) {
    pendingMgr = true;
    const users = await rows(env, 's2_users');
    const me = users.find(x => S(x.lineUserId) === a.uid);
    const pr = await rows(env, 's2_pending');
    const ex = pr.find(r => S(r.lineUserId) === a.uid && S(r.status) === 'pending');
    if (ex) await upd(env, 's2_pending', ex._row, { level: subType, store, label: label(me), requestedAt: tpStr() });
    else await ins(env, 's2_pending', { reqId: 'P' + randId('').slice(0, 8), lineUserId: a.uid, level: subType,
      store, label: label(me), requestedAt: tpStr(), status: 'pending', decidedBy: '', decidedAt: '' });
    for (const id of approvers(env, a.mgrs, store, S2_LEVELS.indexOf(subType)))
      if (id !== a.uid) await pushText(env, id, '🛡️ 主管設定申請:' + store + ' ' + label(me) + ' 申請 ' + subType + ',請至主管功能審核。');
    await notifyPendingReview(env, { uid: a.uid, kind: 'mgr', code, store,
      extra: '申請職級：' + subType, mgrCodes: pendingMgrCodes(users, a.mgrs, store, a.uid),
      url: 'https://liff.line.me/' + liffId(env) + '?s2=staff' });
  }
  if (pendingAccount && !sfWasPend) {
    const users2 = await rows(env, 's2_users');
    await notifyPendingReview(env, { uid: a.uid, kind: 'account', code, store,
      roleLabel: role === 'teacher' ? '老師' : '櫃台',
      mgrCodes: pendingMgrCodes(users2, a.mgrs, store, a.uid),
      url: 'https://liff.line.me/' + liffId(env) + '?s2=staff' });
  }
  await applyMenu(env, a.uid);
  return { ok: true, pendingMgr };
}
const sfSurveyVisible = (s, a) => a.perm.all || S(s.scope) === 'all' || S(s.creatorStore) === S((a.u && a.u.store) || a.perm.store) || S(s.creatorId) === a.uid;

const sf = {
  async sfConfig(env, p) {
    const app = S(p.app || 'safety').trim().toLowerCase();
    const id = app === 'safety' ? liffId(env) : S(env['LIFF_ID_' + app.toUpperCase()]) || liffId(env);
    return { ok: true, liffId: id };
  },
  async sfWarmup() { return { ok: true }; },
  async sfGetUser(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    if (!a.u) return { ok: true, exists: false };
    const profile = sfProfile(a.u, a.m, a.perm);
    return { ok: true, exists: true, profile, blocked: profile.blocked };
  },
  async sfRegister(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    return sfRegisterDo(env, a, p, false);
  },
  async sfRegisterRequest(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const r = await sfRegisterDo(env, a, p, true);
    if (!r.ok) return r;
    const reqId = randId('SF');
    await setSetting(env, 'sfReq:' + reqId, a.uid);
    return { ok: true, reqId, pendingMgr: r.pendingMgr };
  },
  async sfCheckPendingStatus(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const cfg = await settings(env);
    const targetUid = cfg['sfReq:' + S(p.reqId || '')];
    if (!targetUid || targetUid !== a.uid) return { ok: false, error: '查無此申請' };
    return { ok: true, status: a.u && S(a.u.status) === 'pending' ? 'pending' : 'approved' };
  },
  async sfGetPendingDetail(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '權限不足' };
    const cfg = await settings(env);
    const targetUid = cfg['sfReq:' + S(p.reqId || '')];
    const t = a.users.find(x => S(x.lineUserId) === targetUid);
    if (!t) return { ok: false, error: '查無此申請' };
    if (!(a.perm.all || a.perm.admin || S(t.store) === a.perm.store)) return { ok: false, error: '權限不足(不同店)' };
    const prof = sfProfile(t, a.mgrs.find(m => S(m.lineUserId) === targetUid), null);
    return { ok: true, detail: { ...prof, createdAt: tStr(t.registeredAt),
      status: S(t.status) === 'pending' ? 'pending' : 'approved' } };
  },
  async sfApprovePendingRegistration(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '權限不足' };
    const cfg = await settings(env);
    const targetUid = cfg['sfReq:' + S(p.reqId || '')];
    const t = a.users.find(x => S(x.lineUserId) === targetUid);
    if (!t) return { ok: false, error: '查無此申請' };
    if (!(a.perm.all || a.perm.admin || S(t.store) === a.perm.store)) return { ok: false, error: '權限不足(不同店)' };
    if (p.approve === true || S(p.approve) === 'true' || S(p.approve) === '1')
      await userApproveDo(env, cfg, a.users, t, a.uid);
    else await upd(env, 's2_users', t._row, { left: '1', leftAt: tpStr(), leftBy: a.uid, leftDate: today() });
    return { ok: true };
  },
  async sfListUsers(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '權限不足' };
    const list = a.users.filter(u => a.perm.all || a.perm.admin || S(u.store) === a.perm.store)
      .map(u => sfProfile(u, a.mgrs.find(m => S(m.lineUserId) === S(u.lineUserId)), null));
    return { ok: true, list };
  },
  async sfDeleteUser(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '權限不足' };
    const t = a.users.find(x => S(x.lineUserId) === S(p.targetLineUserId || ''));
    if (!t) return { ok: false, error: '查無此人員' };
    if (!(a.perm.all || a.perm.admin || S(t.store) === a.perm.store)) return { ok: false, error: '權限不足(不同店)' };
    await upd(env, 's2_users', t._row, { left: '1', leftAt: tpStr(), leftBy: a.uid, leftDate: today() });
    return { ok: true };
  },
  async sfBlockUser(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '權限不足' };
    const t = a.users.find(x => S(x.lineUserId) === S(p.targetLineUserId || ''));
    if (!t) return { ok: false, error: '查無此人員' };
    if (!(a.perm.all || a.perm.admin || S(t.store) === a.perm.store)) return { ok: false, error: '權限不足(不同店)' };
    const blocked = S(t.left) !== '1';
    await upd(env, 's2_users', t._row, blocked
      ? { left: '1', leftAt: tpStr(), leftBy: a.uid, leftDate: today() }
      : { left: '0', leftAt: '', leftBy: '', leftDate: '' });
    return { ok: true, blocked };
  },
  async sfCreateSurvey(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const title = S(p.title || '').trim();
    if (!title) return { ok: false, error: '缺標題' };
    if (!a.u) return { ok: false, error: '查無此使用者' };
    const id = randId('SF');
    await ins(env, 's2_surveys', { id, title, creatorId: a.uid, creatorStore: S(a.u.store), creatorLabel: label(a.u),
      createdAt: tpStr(), endDate: '', hidden: '0', hiddenAt: '', hiddenBy: '', scope: a.perm.all ? 'all' : 'store' });
    await pushFlex(env, a.uid, title, disasterFlex(id, title, liffId(env)));
    return { ok: true, id };
  },
  async sfEndSurvey(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const s = (await rows(env, 's2_surveys')).find(x => S(x.id) === S(p.id || ''));
    if (!s) return { ok: false, error: '查無此通報' };
    if (!(a.perm.admin || a.perm.all || S(s.creatorId) === a.uid || (a.perm.isMgr && S(s.creatorStore) === a.perm.store)))
      return { ok: false, error: '權限不足' };
    await upd(env, 's2_surveys', s._row, { endDate: today() });
    return { ok: true };
  },
  async sfDeleteSurvey(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    if (!a.perm.admin) return { ok: false, error: '權限不足' };
    const s = (await rows(env, 's2_surveys')).find(x => S(x.id) === S(p.id || ''));
    if (!s) return { ok: false, error: '查無此通報' };
    await upd(env, 's2_surveys', s._row, { hidden: '1', hiddenAt: tpStr(), hiddenBy: a.uid });
    return { ok: true };
  },
  async sfListSurveys(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const list = (await rows(env, 's2_surveys')).filter(s => S(s.hidden) !== '1' && sfSurveyVisible(s, a))
      .map(s => ({ id: S(s.id), title: S(s.title), creator: S(s.creatorId), createdAt: tStr(s.createdAt),
        endDate: dOnly(s.endDate), scope: S(s.scope || 'store'), creatorStore: S(s.creatorStore) }));
    return { ok: true, list };
  },
  async sfGetSurvey(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const s = (await rows(env, 's2_surveys')).find(x => S(x.id) === S(p.id || ''));
    if (!s || S(s.hidden) === '1') return { ok: true, survey: null };
    if ((a.u && S(a.u.left) === '1') || !sfSurveyVisible(s, a)) return { ok: true, survey: null, noPermission: true };
    return { ok: true, survey: { id: S(s.id), title: S(s.title), creator: S(s.creatorId), createdAt: tStr(s.createdAt),
      endDate: dOnly(s.endDate), scope: S(s.scope || 'store'), creatorStore: S(s.creatorStore) } };
  },
  async sfSubmitReport(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const surveyId = S(p.surveyId || '').trim(), status = S(p.status || '').trim().slice(0, 20), otherText = S(p.otherText || '').trim().slice(0, 200);
    if (!surveyId || (!status && !otherText)) return { ok: false, error: '缺參數' };
    if (!a.u) return { ok: false, error: '請先完成基本資料' };
    if (S(a.u.left) === '1') return { ok: false, error: '帳號已被封鎖' };
    const s = (await rows(env, 's2_surveys')).find(x => S(x.id) === surveyId);
    if (!s || S(s.hidden) === '1') return { ok: false, error: '查無此通報' };
    const date = today();
    const ex = (await rows(env, 's2_reports')).find(r => S(r.surveyId) === surveyId && S(r.lineUserId) === a.uid && dOnly(r.date) === date);
    if (ex) await upd(env, 's2_reports', ex._row, { status, otherText, time: tpStr() });
    else await ins(env, 's2_reports', { surveyId, lineUserId: a.uid, date, status, otherText, time: tpStr() });
    return { ok: true };
  },
  async sfMyReportedSurveys(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const ids = new Set((await rows(env, 's2_reports')).filter(r => S(r.lineUserId) === a.uid).map(r => S(r.surveyId)));
    const list = (await rows(env, 's2_surveys')).filter(s => ids.has(S(s.id)))
      .map(s => ({ id: S(s.id), title: S(s.title), endDate: dOnly(s.endDate) }));
    return { ok: true, list };
  },
  async sfTodayReports(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const surveyId = S(p.surveyId || '').trim();
    if (!surveyId) return { ok: false, error: '缺surveyId' };
    const byId = {}; a.users.forEach(u => { byId[S(u.lineUserId)] = u; });
    const list = (await rows(env, 's2_reports'))
      .filter(r => S(r.surveyId) === surveyId && dOnly(r.date) === today())
      .filter(r => { const u = byId[S(r.lineUserId)]; if (!u || S(u.left) === '1') return false;
        return a.perm.all || S(u.store) === S((a.u && a.u.store) || a.perm.store); })
      .map(r => { const u = byId[S(r.lineUserId)]; const m = a.mgrs.find(x => S(x.lineUserId) === S(r.lineUserId));
        return { display: sfDisplay(u), personType: m && S(m.level) ? 'manager' : S(u.role) === 'teacher' ? 'teacher' : 'frontdesk',
          subType: m ? S(m.level) : '', store: S(u.store), city: S(u.city || ''), dist: S(u.dist || ''), code: S(u.code),
          status: S(r.status), otherText: S(r.otherText || ''), time: tStr(r.time) }; })
      .sort((x, y) => S(y.time).localeCompare(S(x.time)));
    return { ok: true, list };
  },
  async sfDayStatus(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const surveyId = S(p.surveyId || '').trim(), date = dOnly(p.date);
    if (!surveyId || !date) return { ok: false, error: '缺參數' };
    const visible = a.users.filter(u => S(u.left) !== '1' && S(u.manual) !== '1' &&
      (a.perm.all || S(u.store) === S((a.u && a.u.store) || a.perm.store)));
    const reported = {};
    (await rows(env, 's2_reports')).filter(r => S(r.surveyId) === surveyId && dOnly(r.date) === date)
      .forEach(r => { reported[S(r.lineUserId)] = r; });
    const did = visible.filter(u => reported[S(u.lineUserId)])
      .map(u => ({ id: S(u.lineUserId), display: sfDisplay(u), store: S(u.store),
        status: S(reported[S(u.lineUserId)].status), otherText: S(reported[S(u.lineUserId)].otherText || ''),
        time: tStr(reported[S(u.lineUserId)].time) }));
    const notDid = visible.filter(u => !reported[S(u.lineUserId)]).map(u => sfDisplay(u));
    return { ok: true, did, notDid };
  },
  async sfGetFlexContent(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    const s = (await rows(env, 's2_surveys')).find(x => S(x.id) === S(p.id || ''));
    if (!s) return { ok: false, error: '查無此通報' };
    const lid = S(p.liffId || '').trim() || liffId(env);
    return { ok: true, title: S(s.title), flex: disasterFlex(S(s.id), S(s.title), lid) };
  },
  async sfPushFlexToMe(env, p) {
    const a = await auth(env, p); if (a.err) return { ok: false, error: a.err };
    if (!a.perm.isMgr && !a.perm.admin) return { ok: false, error: '權限不足' };
    const s = (await rows(env, 's2_surveys')).find(x => S(x.id) === S(p.id || ''));
    if (!s) return { ok: false, error: '查無此通報' };
    if (!sfSurveyVisible(s, a)) return { ok: false, error: '權限不足(不同店)' };
    const r = await pushFlex(env, a.uid, S(s.title), disasterFlex(S(s.id), S(s.title), liffId(env)));
    return r.ok ? { ok: true } : { ok: false, error: 'LINE 推播失敗' };
  },
};

// ── LINE webhook（122 切選單等指令照 GAS safety2.gs；簽章驗證見 verifyLineSignature）──
const WELCOME_PAGES = [
  {ic:'👋',c1:'#6D5DFC',c2:'#46C2CB',t:'歡迎使用',tv:'Chào mừng bạn',d:'你的個人薪資記帳工具。資料只存在你的手機,不會上傳。',dv:'Công cụ ghi lương cá nhân. Dữ liệu chỉ lưu trên điện thoại của bạn.',tip:'用 Safari / Chrome 加到主畫面更好用\nThêm vào màn hình chính để dùng tiện hơn'},
  {ic:'📝',c1:'#F6A04D',c2:'#F0627A',t:'記錄支數',tv:'Ghi số lượt',d:'做完客人,打開按 +1 +2 +3,簡單快速,立刻算出今天多少支、多少錢。點開明細可勾選老點。',dv:'Làm xong khách, mở app bấm +1 +2 +3, đơn giản và nhanh, lập tức tính ra hôm nay được bao nhiêu lượt, bao nhiêu tiền. Mở chi tiết để đánh dấu khách chỉ định (老點).'},
  {ic:'📅',c1:'#3CB7A0',c2:'#3B82C4',t:'月報表及月曆',tv:'Báo cáo tháng & lịch',d:'一眼就看出上期多少、下期多少;系統直接算出截止到月底前累積多少支數、老點及薪水。',dv:'Nhìn một cái là biết kỳ trước bao nhiêu, kỳ sau bao nhiêu; hệ thống tự tính đến cuối tháng đã tích lũy bao nhiêu lượt, khách chỉ định (老點) và tiền lương.'},
  {ic:'🪪',c1:'#B469E0',c2:'#6D7BF0',t:'客戶管理與名片',tv:'Quản lý khách hàng & danh thiếp',d:'輸入客人的「手機+姓」,就能納入客戶管理資料庫;之後用手機號碼快速查詢,還能加上標籤分類管理客戶。',dv:'Nhập “số điện thoại + họ” của khách là đưa vào cơ sở dữ liệu quản lý khách hàng; sau đó tra cứu nhanh bằng số điện thoại và gắn thẻ để phân loại.',tip:'另可製作個人名片分享給客人\nCó thể tạo danh thiếp cá nhân để chia sẻ cho khách'},
  {ic:'☁️',c1:'#4B8DE0',c2:'#5A6BD8',t:'備份與換手機',tv:'Sao lưu & đổi điện thoại',d:'資料只存在手機,換新手機就會不見。定時匯出備份檔,可隨時復原舊資料。',dv:'Dữ liệu chỉ lưu trong điện thoại, đổi máy mới sẽ mất. Hãy xuất tệp sao lưu định kỳ, có thể khôi phục dữ liệu cũ bất cứ lúc nào.'},
  {ic:'🏢',c1:'#2F9E6F',c2:'#1F7A8C',t:'員工專區',tv:'Khu nhân viên',d:'公告、安全回報、手套團購、拒接名單,都在這裡。',dv:'Thông báo, báo cáo an toàn, mua chung găng tay, danh sách từ chối.',tip:'第一次使用請先登記角色、店別、編號\nLần đầu vui lòng đăng ký vai trò, chi nhánh, số KTV'}
];
function welcomeFlex() {
  const n = WELCOME_PAGES.length;
  const bubbles = WELCOME_PAGES.map((p, i) => {
    const body = [
      { type: 'text', text: p.t, weight: 'bold', size: 'xl', color: '#111111', wrap: true },
      { type: 'text', text: p.tv, size: 'xs', color: '#888888', wrap: true, margin: 'xs' },
      { type: 'text', text: p.d, size: 'sm', color: '#333333', wrap: true, margin: 'lg' },
      { type: 'text', text: p.dv, size: 'xs', color: '#777777', wrap: true, margin: 'sm' }];
    if (p.tip) body.push({ type: 'box', layout: 'vertical', margin: 'lg', backgroundColor: '#E8F7EE', cornerRadius: '8px', paddingAll: '8px',
      contents: [{ type: 'text', text: p.tip, size: 'xs', color: '#06803A', wrap: true }] });
    return { type: 'bubble', size: 'mega',
      hero: { type: 'box', layout: 'vertical', height: '140px', justifyContent: 'center', alignItems: 'center',
        background: { type: 'linearGradient', angle: '135deg', startColor: p.c1, endColor: p.c2 },
        contents: [{ type: 'text', text: p.ic, size: '5xl', align: 'center' },
          { type: 'box', layout: 'vertical', position: 'absolute', offsetTop: '10px', offsetEnd: '12px', backgroundColor: '#00000040',
            cornerRadius: '10px', paddingTop: '2px', paddingBottom: '2px', paddingStart: '9px', paddingEnd: '9px',
            contents: [{ type: 'text', text: (i + 1) + '/' + n, size: 'xs', color: '#FFFFFF' }] }] },
      body: { type: 'box', layout: 'vertical', paddingAll: '18px', contents: body } };
  });
  return { type: 'flex', altText: '歡迎使用 / Chào mừng bạn(滑動看 ' + n + ' 頁介紹)', contents: { type: 'carousel', contents: bubbles } };
}
const MENU_CMDS = ['/功能表', '/預排休', '/menu', '/越南文', '/thực đơn', '/danh mục', '/chức năng', '/bảng chọn'];
function isMenuCmd(t) {
  let x = S(t).trim().toLowerCase().replace(/^／/, '/'); if (x.charAt(0) !== '/') return '';
  if (x === '/功能表') return 'zh';
  if (x === '/越南文') return 'vi';
  if (x === '/指令') return 'zh+';
  if (x === '/cmd') return 'bi+';
  x = x.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/\s+/g, ' ');
  if (x === '/menu') return 'bi';
  if (x === '/lenh') return 'vi+';
  return ['/thuc don', '/thucdon', '/danh muc', '/danhmuc', '/chuc nang', '/chucnang', '/cac chuc nang', '/bang chon', '/bangchon'].includes(x) ? 'vi' : '';
}
function menuFlex(env, lang) {
  const open = /\+$/.test(lang || ''); lang = S(lang).replace('+', '');
  const BACK = { zh: '/功能表', bi: '/menu', vi: '/越南文' }, OPENC = { zh: '/指令', bi: '/cmd', vi: '/lệnh' };
  const liff = 'https://liff.line.me/' + liffId(env);
  const L = { my: ['我的', 'Của tôi'], gl: ['手套', 'Găng tay'], nt: ['公告', 'Thông báo'], sf: ['安全回報', 'Báo cáo an toàn'],
    lv: ['休假', 'Nghỉ phép'], bl: ['拒接', 'Từ chối nhận'], ti: ['功能表', 'Thực đơn'], cm: ['可接受的指令', 'Lệnh hỗ trợ'] };
  const T = k => lang === 'vi' ? L[k][1] : lang === 'bi' ? L[k][0] + ' ' + L[k][1] : L[k][0];
  const items = [['👤', 'my', '?my2=1', '#6d4aa8'], ['🧤', 'gl', '?gb2=l', '#2f7d6d'], ['📢', 'nt', '?n2=l', '#3b6fb6'],
    ['🛡', 'sf', '?s2=my', '#c2562f'], ['🗓', 'lv', '?lv2=l', '#8a5cc2'], ['🚫', 'bl', '?b2=l', '#7a7f87']];
  return { type: 'flex', altText: T('ti'), contents: { type: 'bubble', size: 'kilo',
    header: { type: 'box', layout: 'vertical', paddingAll: 'md', contents: [{ type: 'text', text: T('ti'), weight: 'bold', size: 'md', align: 'center' }] },
    body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'md',
      contents: items.map(a => ({ type: 'button', style: 'primary', color: a[3], height: 'sm',
        action: { type: 'uri', label: a[0] + ' ' + T(a[1]), uri: liff + a[2] } })) },
    footer: { type: 'box', layout: 'vertical', spacing: 'xs', paddingAll: 'md', contents: open
      ? [{ type: 'button', style: 'link', height: 'sm', action: { type: 'message', label: T('cm') + ' ▲', text: BACK[lang] } }]
          .concat(MENU_CMDS.map(c => ({ type: 'button', style: 'link', height: 'sm', action: { type: 'message', label: c, text: c } })))
      : [{ type: 'button', style: 'link', height: 'sm', action: { type: 'message', label: T('cm') + ' ▼', text: OPENC[lang] } }] } } };
}
const LV_PROMO = [["🏖️", "#6D5DFC", "#46C2CB", "預排休假上線了", "Lịch nghỉ phép trước đã có", "不用再排隊寫紙本,用手機就能排下個月的休假,誰排了、還剩幾個名額,一目了然。", "Không cần xếp hàng viết giấy nữa, dùng điện thoại là đăng ký được ngày nghỉ tháng sau, ai đã đăng ký và còn mấy suất đều thấy rõ.", ["", ""]], ["📝", "#E8A33D", "#E0674B", "上線階段 1:測試階段", "Giai đoạn 1: Chạy thử", "仍請依公司規定寫休假小白單,於指定時間送櫃台;主管再依小白單順序,排定老師線上申請的順序。", "Vẫn viết phiếu nghỉ nhỏ màu trắng theo quy định công ty và nộp cho quầy vào thời gian chỉ định; quản lý sẽ sắp thứ tự đăng ký trực tuyến của nhân viên theo thứ tự phiếu.", ["・小白單照常填寫、照常送櫃台\n・線上申請的順序,由主管依小白單順序排定\n・這段期間,可以先熟悉線上操作", "・Phiếu nhỏ vẫn viết và nộp cho quầy như bình thường\n・Thứ tự đăng ký trực tuyến do quản lý sắp xếp theo thứ tự phiếu\n・Trong thời gian này, bạn có thể làm quen với thao tác trực tuyến"]], ["🚀", "#E0674B", "#C2417A", "上線階段 2:正式上線", "Giai đoạn 2: Chính thức", "改由線上進行預排休申請。", "Đăng ký nghỉ phép trước hoàn toàn trực tuyến.", ["・不再需要寫小白單、送櫃台\n・每月 10 日 00:00 開放送出,12 日 24:00 前送出\n・誰排了、還剩幾個名額,在系統上一目了然", "・Không cần viết phiếu nhỏ và nộp cho quầy nữa\n・Mở gửi từ 00:00 ngày 10 hàng tháng, gửi trước 24:00 ngày 12\n・Ai đã đăng ký, còn mấy suất, đều xem được trên hệ thống"]], ["📅", "#F6A04D", "#F0627A", "點月曆,一下就排", "Chạm vào lịch là đăng ký xong", "選早班或晚班,點日期就登記,再點一次取消。可先「暫存」慢慢調整,確定了再「送出」。", "Chọn ca sáng hoặc ca tối, chạm vào ngày là đăng ký, chạm lại để hủy. Có thể “Lưu nháp” để chỉnh dần, chắc chắn rồi mới “Gửi”.", ["每人每月可休 6 天", "Mỗi người, mỗi tháng được nghỉ 6 ngày"]], ["⏰", "#3CB7A0", "#3B82C4", "什麼時候排?", "Khi nào đăng ký?", "休假月份的前一個月 10 日開放送出,到 12 日 24:00 前送出,進入預排休假流程;更早也能先暫存。", "Từ ngày 10 của tháng trước tháng nghỉ là bắt đầu gửi được, gửi trước 24:00 ngày 12 sẽ vào quy trình đăng ký nghỉ trước; có thể lưu nháp sớm hơn.", ["例:11 月休假 → 10/10 開放,10/12 24:00 前送出,進入預排休假流程", "Ví dụ: nghỉ tháng 11 → mở 10/10, gửi trước 24:00 ngày 12/10 để vào quy trình"]], ["👥", "#B469E0", "#6D7BF0", "名額一看就懂", "Nhìn là biết còn suất", "日曆小字顯示每日可休剩餘名額。老師只看到自己的編號與空位,不會看到別人。", "Số nhỏ trên lịch là số suất nghỉ còn lại của mỗi ngày. Bạn chỉ thấy số của mình và chỗ trống, không thấy của người khác.", ["✦ 已有人休　✧ 還有空位", "✦ đã có người nghỉ　✧ còn chỗ"]], ["🔢", "#4B8DE0", "#5A6BD8", "依申請順序,公平處理", "Xử lý công bằng theo thứ tự đăng ký", "名額依申請順序排。若超過名額,會標示「超額排休」,請改休或由主管協調核假。", "Suất được xếp theo thứ tự đăng ký. Nếu vượt suất sẽ ghi “Vượt hạn mức”, vui lòng đổi ngày hoặc nhờ quản lý duyệt.", ["超額排休,請改休 / 主管已核假", "Vượt hạn mức, vui lòng đổi ngày / Quản lý đã duyệt"]], ["📌", "#2F9E6F", "#1F7A8C", "長假、固定休也能申請", "Nghỉ dài hạn, nghỉ cố định cũng đăng ký được", "因回國、課業實習,可申請長假或固定休,送出後由主管核准,列在總休表最下方。", "Khi về nước, học hoặc thực tập, có thể đăng ký nghỉ dài hạn hoặc nghỉ cố định — gửi xong chờ quản lý duyệt, hiển thị cuối bảng tổng.", ["現在就打開「休假」試試看", "Hãy mở “Nghỉ phép” và thử ngay"]]];
function lvCmd(t) {
  let x = S(t).trim().toLowerCase().replace(/^／/, '/').replace(/\s+/g, ''); if (x.charAt(0) !== '/') return '';
  if (x === '/預排休' || x === '/預排休入口') return 'entry';
  if (x === '/預排休介紹') return 'zh';
  if (x === '/預排休介紹越南文') return 'vi';
  if (x === '/預排休介紹大字') return 'big';
  x = x.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
  if (x === '/gioithieu' || x === '/gioithieunghiphep') return 'vi';
  return '';
}
function lvEntryFlex(env) {
  const liff = 'https://liff.line.me/' + liffId(env);
  const msg = (label, text) => ({ type: 'button', style: 'secondary', height: 'sm', action: { type: 'message', label, text } });
  return { type: 'flex', altText: '線上預排休開放測試了', contents: { type: 'bubble', size: 'mega',
    hero: { type: 'box', layout: 'vertical', paddingAll: '18px', paddingTop: '34px', paddingBottom: '30px', alignItems: 'center',
      background: { type: 'linearGradient', angle: '135deg', startColor: '#6D5DFC', endColor: '#46C2CB' },
      contents: [{ type: 'text', text: '🏖️', size: '4xl', align: 'center' },
        { type: 'text', text: '線上預排休\n開放測試了', weight: 'bold', size: 'xl', color: '#FFFFFF', align: 'center', wrap: true, margin: 'md' }] },
    footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '16px', contents: [
      { type: 'button', style: 'primary', color: '#6d4aa8', height: 'sm', action: { type: 'uri', label: '進入預排休', uri: liff + '?lv2=l&src=entry' } },
      msg('預排休介紹(中文)', '/預排休介紹'), msg('Giới thiệu nghỉ phép', '/預排休介紹越南文'), msg('預排休介紹(大字)', '/預排休介紹大字'),
      { type: 'button', style: 'secondary', height: 'sm', action: { type: 'uri', label: '分享此頁', uri: liff + '?lv2=share' } }] } } };
}
function lvIntroFlex(env, variant) {
  const liff = 'https://liff.line.me/' + liffId(env), n = LV_PROMO.length;
  const vi = variant === 'vi', big = variant === 'big';
  const sz = big ? { b: 'xxl', t: 'xxl', tip: 'xxl' } : { b: 'md', t: 'xl', tip: 'sm' };
  return { type: 'flex', altText: vi ? 'Lịch nghỉ phép trước' : '預排休假介紹',
    contents: { type: 'carousel', contents: LV_PROMO.map((p, i) => {
      const title = vi ? p[4] : p[3], body = vi ? p[6] : p[5], tip = vi ? p[7][1] : p[7][0];
      const b = { type: 'bubble', size: 'mega',
        hero: { type: 'box', layout: 'vertical', paddingAll: '18px', paddingTop: '34px', alignItems: 'center',
          background: { type: 'linearGradient', angle: '135deg', startColor: p[1], endColor: p[2] },
          contents: [{ type: 'text', text: p[0], size: '4xl', align: 'center' },
            { type: 'text', text: title, weight: 'bold', size: sz.t, color: '#FFFFFF', align: 'center', wrap: true, margin: 'md' },
            { type: 'box', layout: 'vertical', position: 'absolute', offsetTop: '10px', offsetEnd: '12px', backgroundColor: '#00000040',
              cornerRadius: '10px', paddingTop: '2px', paddingBottom: '2px', paddingStart: '9px', paddingEnd: '9px',
              contents: [{ type: 'text', text: (i + 1) + '/' + n, size: 'xs', color: '#FFFFFF' }] }] },
        body: { type: 'box', layout: 'vertical', paddingAll: '18px', contents: [{ type: 'text', text: body, size: sz.b, color: '#333333', wrap: true }] } };
      if (tip) b.body.contents.push({ type: 'box', layout: 'vertical', margin: 'lg', backgroundColor: '#E8F7EE', cornerRadius: '8px',
        paddingAll: '8px', contents: [{ type: 'text', text: tip, size: sz.tip, color: '#06803A', wrap: true }] });
      if (i === n - 1) b.footer = { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [
        { type: 'button', style: 'primary', color: '#6d4aa8', height: 'sm',
          action: { type: 'uri', label: vi ? 'Mở Nghỉ phép' : '開啟預排休假', uri: liff + '?lv2=l' } }] };
      return b;
    }) } };
}
const parseData = d => { const o = {}; S(d).split('&').forEach(kv => { const i = kv.indexOf('=');
  if (i > 0) { try { o[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1)); } catch (_e) {} } }); return o; };

async function postbackNav(env, ev, uid) {
  const d = parseData(ev.postback && ev.postback.data);
  if (d.info === 'traffic') {
    const st = RM_STORES.find(x => x.name === S(d.store || ''));
    if (st) await replyText(env, ev.replyToken, st.name + ' 交通方式\n地址:' + st.addr + '\n' + st.note + '\n地圖:' + st.map);
    return;
  }
  const c = await ctx(env, uid);
  c.perm.notify = c.m ? S(c.m.notify) !== '0' : true;
  c.perm.initiator = !!c.u || c.perm.admin || c.perm.idx >= 0;
  if (d.apv) {
    if (!c.perm.isMgr && !c.perm.admin) { await replyText(env, ev.replyToken, '沒有權限'); return; }
    if (d.apv === 'skip') { await replyText(env, ev.replyToken, '已略過,之後可在人員管理的「待審核」開通'); return; }
    const t = c.users.find(x => S(x.lineUserId) === S(d.u || ''));
    if (!t) { await replyText(env, ev.replyToken, '找不到這位帳號'); return; }
    if (!(c.perm.all || c.perm.admin || S(t.store) === c.perm.store)) { await replyText(env, ev.replyToken, '只能開通所屬店家的帳號'); return; }
    const cfg = await settings(env);
    if (S(t.status) !== 'pending') {
      if (S(t.bizPhone) === 'req') { const r0 = await bizSetDo(env, cfg, c.users, t, true, false);
        await replyText(env, ev.replyToken, r0.ok ? '✅ 已設為公務機:' + S(t.store) + ' ' + S(t.code) : (r0.error || '失敗')); return; }
      await replyText(env, ev.replyToken, '這個帳號已經開通了'); return;
    }
    const r1 = await userApproveDo(env, cfg, c.users, t, uid);
    await replyText(env, ev.replyToken, '✅ 已開通 ' + S(t.store) + ' ' + S(t.code) + (S(t.role) === 'teacher' ? ' 號' : '') +
      (r1.bizOk ? '(公務機)' : '') + (r1.bizFull ? '\n⚠ 公務機名額已滿,這次未設為公務機' : ''));
    return;
  }
  if (d.nav === 'home') { await applyMenu(env, uid, c); return; }
  if (d.nav === 'deny') { await replyText(env, ev.replyToken, '此功能尚未開啟'); return; }
  if (d.nav === 'counter') {
    const okc = (c.u && S(c.u.role) === 'counter' && S(c.u.left) !== '1') || c.perm.isMgr || c.perm.admin;
    if (okc) await applyMenu(env, uid, c); else await replyText(env, ev.replyToken, '此功能尚未開啟');
    return;
  }
  if (d.nav !== 'mgr' && d.nav !== 'mgrpage') return;
  const lf = liffId(env);
  if (c.perm.isMgr || c.perm.admin) {
    await replyMsgs(env, ev.replyToken, [{ type: 'flex', altText: '主管專區', contents: { type: 'bubble',
      body: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [
        { type: 'text', text: '🛡️ 主管專區', weight: 'bold', size: 'lg', color: '#6d4aa8' },
        { type: 'text', text: '人員管理、通報、公告、拒接名單', size: 'sm', color: '#888888', wrap: true }] },
      footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [
        { type: 'button', style: 'primary', color: '#6d4aa8', height: 'sm',
          action: { type: 'uri', label: '開啟主管功能', uri: 'https://liff.line.me/' + lf + '?s2=mgr' } }] } } }]);
    return;
  }
  await replyMsgs(env, ev.replyToken, [{ type: 'flex', altText: '主管功能', contents: { type: 'bubble',
    body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'lg', contents: [
      { type: 'text', text: '🛡️ 主管功能', weight: 'bold', size: 'lg', color: '#6d4aa8' },
      { type: 'text', text: '你目前尚未設定為主管，是否要送出設定申請？', wrap: true, size: 'md' }] },
    footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [
      { type: 'button', style: 'primary', color: '#6d4aa8', height: 'sm',
        action: { type: 'uri', label: '申請主管職級', uri: 'https://liff.line.me/' + lf + '?s2=mgr' } }] } } }]);
}

export async function handleLineWebhook(env, body) {
  for (const ev of (body && body.events) || []) {
    const uid = S(ev.source && ev.source.userId || '');
    if (!uid) continue;
    try {
      if (ev.type === 'postback') { await postbackNav(env, ev, uid); continue; }
      if (ev.type === 'follow') {
        await applyMenu(env, uid);
        const cfg = await settings(env);
        if (cfg.welcome !== '0') await replyMsgs(env, ev.replyToken, [welcomeFlex()]);
        continue;
      }
      if (ev.type !== 'message' || !ev.message || ev.message.type !== 'text') continue;
      const text = S(ev.message.text || '').trim();
      const mc = isMenuCmd(text);
      if (mc) { await replyMsgs(env, ev.replyToken, [menuFlex(env, mc)]); continue; }
      const lc = lvCmd(text);
      if (lc) { await replyMsgs(env, ev.replyToken, [lc === 'entry' ? lvEntryFlex(env) : lvIntroFlex(env, lc)]); continue; }
      if (text === '詢問帳號審核情況') {
        const c = await ctx(env, uid); const iu = c.u;
        const zhM = !iu ? '你還沒有完成註冊,請先開啟功能頁完成基本資料。'
          : S(iu.status) === 'pending' ? '你的帳號目前審核中。\n請直接找店內主管面對面確認(告訴主管你的編號 ' + S(iu.code) + '),主管開通後會通知你。'
          : '你的帳號已開通,可以正常使用。';
        const viM = !iu ? 'Bạn chưa đăng ký. Vui lòng mở trang chức năng và điền thông tin cơ bản.'
          : S(iu.status) === 'pending' ? 'Tài khoản của bạn đang chờ duyệt.\nVui lòng gặp trực tiếp quản lý của cửa hàng để xác nhận (cho quản lý biết số ' + S(iu.code) + '), khi được duyệt bạn sẽ nhận thông báo.'
          : 'Tài khoản của bạn đã được kích hoạt, có thể sử dụng bình thường.';
        await replyText(env, ev.replyToken, iu && S(iu.lang) === 'zh' ? zhM : iu && S(iu.lang) === 'vi' ? viM : zhM + '\n\n' + viM);
        continue;
      }
      if (text !== '122') { await applyMenu(env, uid); continue; }
      // 122：切老師選單並記進 s2_mode（與功能權限無關，再傳狀態不變）
      try {
        const mode = await rows(env, 's2_mode');
        const ex = mode.find(r => S(r.lineUserId) === uid);
        if (!ex) await ins(env, 's2_mode', { lineUserId: uid, modeOn: '1', updatedAt: tpStr() });
        else if (S(ex.modeOn) !== '1') await upd(env, 's2_mode', ex._row, { modeOn: '1', updatedAt: tpStr() });
      } catch (_e) { /* schema 未建時仍回覆切換 */ }
      await applyMenu(env, uid);
      await replyText(env, ev.replyToken, '已切換為老師選單 ✅');
    } catch (_e) { /* 單一事件失敗不擋其他事件，webhook 一律回 200 避免 LINE 重送 */ }
  }
  return { ok: true };
}

// LINE 簽章：x-line-signature = base64(HMAC-SHA256(channelSecret, rawBody))
export async function verifyLineSignature(env, rawBody, signature) {
  const secret = S(env.LINE_CHANNEL_SECRET);
  if (!secret || !signature) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

const ACTIONS = { ...s2, ...sf };
export async function handleSafety2(env, action, p) {
  const fn = ACTIONS[action];
  if (!fn) return null;
  return fn(env, p || {});
}
