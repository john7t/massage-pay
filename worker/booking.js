// 老點預約後端（booking）：老師做事中狀態、客人預約、時段鎖定、
// TG 綁定（老師端主流程）/通知/Mini App、新瀏覽器 TG 確認碼認領設備、
// LINE 主動式認證（備份/2 系列登入方式之二）、客人配對碼、客人查詢。
// D1 表：teacher_status / bookings / slot_locks / bind_codes / guest_pairs /
//        teacher_tg / pair_codes / teacher_line（schema 見 d1-schema-booking-v1.md）
// 既有表唯讀引用：s2_users（身分/店別）、staff_codes（編號存在）、
//        lv2_leaves / lv2_long（排休灰日期）、sync_tokens（編號+syncToken 驗證）
// Secrets：TG_BOT_TOKEN（既有）、LINE_CHANNEL_ACCESS_TOKEN（既有）、
//   TG_BOT_USERNAME（新，組 t.me 邀請連結）、TG_WEBHOOK_SECRET（新，選填，
//   setWebhook 時的 secret_token）、TG_MINIAPP_URL（新，選填，TG 按鈕開的預約頁）、
//   RM_GUEST（新，選填，客人配對後切換的 Rich Menu id，未填略過）、
//   BIND_CONFLICT_NOTIFY_CODE（選填，編號衝突通知對象老師編號，預設 122）、
//   LIFF_ID（既有選填，LINE 回覆預約按鈕用 ?bk=<編號>）
// Discord（老師自建通知，非店家官方；2026-12-27）：DISCORD_APPLICATION_ID、
//   DISCORD_PUBLIC_KEY、DISCORD_CLIENT_SECRET、DISCORD_BOT_TOKEN、DISCORD_GUILD_ID（皆秘密類型）
import { S, tpStr, who } from './gb2n2.js';
import { notifyAdminEvent, bindEnvLabel, envExtra } from './tgnotify.js';
import { syncS2FromIndex } from './safety2.js';

const BUSY_TIMEOUT_MS = 3 * 3600_000;      // 做事中 3 小時自動逾時回灰
const BIND_TTL_MS = 10 * 60_000;           // 綁定碼/邀請參數一次性 10 分鐘
const SLOT_MIN = 60;                        // 老師鎖定格長度（鎖一格擋 1 小時；客人登記每 30 分一格）
const GUEST_SLOT_MIN = 30;                  // 客人登記時段間隔（p68-v5）
// 項目以名片 Flex 價目頁為準（safety-report/index.html cardShare page3/page4，
// 對應 index SERVICES F1/B1/F2/B2/FB2/F3/B3/FB3）；加節為加購不列預約項目
const ITEMS = [
  { name: '腳底按摩 40分鐘', durationMin: 40 },
  { name: '身體按摩 35分鐘', durationMin: 35 },
  { name: '腳底+身體按摩 70分鐘', durationMin: 70 },
  { name: '腳底按摩 70分鐘', durationMin: 70 },
  { name: '身體按摩 70分鐘', durationMin: 70 },
  { name: '腳底按摩 110分鐘', durationMin: 110 },
  { name: '身體按摩 110分鐘', durationMin: 110 },
  { name: '腳底+身體按摩 120分鐘', durationMin: 120 },
];
const FALLBACK_WORK = { workStart: '09:00', workEnd: '21:00' }; // 名片預設上下工
const GUEST_IP_LIMIT_HOUR = 10;             // 客人送預約限流：同 IP 每小時
const GUEST_PHONE_LIMIT_DAY = 5;            // 同電話每 24 小時
const QUERY_CMDS = ['預約', '我的預約', '查詢預約', '查看老師狀態', '老師狀態', '查預約'];
const LIFF_DEFAULT = '2010673151-kemVP4Pi';
const STAFF_STORES = ['龍山寺店','東門店','古亭店','公館店'];

// ---------- 小工具 ----------
const now = () => Date.now();
const todayTp = () => tpStr().slice(0, 10);
export const normCode = v => { const d = S(v).replace(/\D/g, '').replace(/^0+(?=\d)/, ''); return d; };
const codeVariants = v => [...new Set([normCode(v), S(v).trim(), normCode(v).padStart(4, '0')].filter(Boolean))];
export const normPairCode = v => S(v)
  .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
  .replace(/[\s\-－—]/g, '');
const pad4 = code => normCode(code).padStart(4, '0');
function randDigits(n) {
  const a = crypto.getRandomValues(new Uint8Array(n));
  return [...a].map(x => String(x % 10)).join('');
}
function randAlnum(n) {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789abcdefghjkmnpqrstuvwxyz';
  const a = crypto.getRandomValues(new Uint8Array(n));
  return [...a].map(x => c[x % c.length]).join('');
}
async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function hmacHex(keyBytes, msg) {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
  return [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const weekday = date => new Date(date + 'T00:00:00Z').getUTCDay();
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(S(v)) && !isNaN(Date.parse(S(v) + 'T00:00:00Z'));
const isTime = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(S(v));
const toMin = t => { const [h, m] = S(t).split(':').map(Number); return h * 60 + m; };
export const overlaps = (t1, d1, t2, d2) => toMin(t1) < toMin(t2) + d2 && toMin(t2) < toMin(t1) + d1;
// 上下工 → 每 30 分登記時段（p68-v5：12 小時＝24 格，不含下工時刻本身，
// 如 10:00–22:00 為 10:00..21:30）。晚班跨午夜 17~05：17:00..23:30,24:00,00:30..04:30；
// time 存實際鐘點（24:00 顯示、值 00:00），dayOffset=1 表隔日，
// date 一律歸屬班別日（上工日），鎖定/預約/撞期都以此一致計算。
export function slotTimesFor(workStart, workEnd) {
  const start = toMin(workStart);
  let end = toMin(workEnd);
  if (end <= start) end += 1440;
  const out = [];
  for (let m = start; m < end && out.length < 48; m += GUEST_SLOT_MIN) {
    const clock = ((m % 1440) + 1440) % 1440;
    const hh = Math.floor(clock / 60), mm = clock % 60;
    out.push({ time: String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0'),
      label: (m === 1440 ? '24' : String(hh).padStart(2, '0')) + ':' + String(mm).padStart(2, '0'),
      dayOffset: m >= 1440 ? 1 : 0 });
  }
  return out;
}
const isCrossNight = w => toMin(w.workEnd) <= toMin(w.workStart);
// 班別日+鐘點 → 絕對分鐘（跨午夜且鐘點早於上工＝隔日）
export function absMin(date, time, work) {
  let m = Date.parse(date + 'T00:00:00Z') / 60000 + toMin(time);
  if (work && isCrossNight(work) && toMin(time) < toMin(work.workStart)) m += 1440;
  return m;
}
const nowAbsMinTp = () => Date.parse(tpStr().slice(0, 10) + 'T00:00:00Z') / 60000
  + toMin(tpStr().slice(11, 16));
const durationOf = item => {
  const hit = ITEMS.find(i => i.name === S(item).trim());
  if (hit) return hit.durationMin;
  const m = S(item).match(/(\d+)\s*分/);
  return m ? Math.min(240, Math.max(15, parseInt(m[1], 10))) : 60;
};
const newId = () => 'bk' + now().toString(36) + randAlnum(8).toLowerCase();

const ALLOWED_ORIGINS = ['https://john7t.github.io', 'https://app.massage122-tw.workers.dev', 'https://web.telegram.org'];
function corsHeaders(req) {
  const origin = req.headers.get('Origin') || '';
  let host = ''; try { host = new URL(origin).hostname; } catch (_e) {}
  const allow = ALLOWED_ORIGINS.includes(origin) || /\.workers\.dev$/.test(host) ? origin : ALLOWED_ORIGINS[1];
  return { 'Access-Control-Allow-Origin': allow, 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization', 'Vary': 'Origin' };
}
function json(req, data, status = 200) {
  return new Response(JSON.stringify(data), { status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(req) } });
}
const err = (req, code, message, status = 400, extra = {}) =>
  json(req, { ok: false, error: code, message, ...extra }, status);

// ---------- D1 存取（表未建時讀取類回空，不擋頁面） ----------
async function q1(env, sql, ...bind) {
  try { return await env.DB.prepare(sql).bind(...bind).first(); } catch (_e) { return null; }
}
async function qAll(env, sql, ...bind) {
  try { return (await env.DB.prepare(sql).bind(...bind).all()).results || []; } catch (_e) { return []; }
}
const inPh = arr => arr.map(() => '?').join(',');

// ---------- 老師存在/店別（s2_users 優先，staff_codes 次之） ----------
async function teacherInfo(env, codeRaw) {
  const code = normCode(codeRaw);
  if (!code) return null;
  const vs = codeVariants(codeRaw);
  const u = await q1(env,
    `SELECT code, store, lineUserId FROM s2_users WHERE code IN (${inPh(vs)}) AND role='teacher' AND COALESCE(left,'')<>'1' LIMIT 1`, ...vs);
  if (u) return { code, store: S(u.store), lineUid: S(u.lineUserId) };
  const s = await q1(env,
    `SELECT code, store FROM staff_codes WHERE code IN (${inPh(vs)}) AND active=1 LIMIT 1`, ...vs);
  if (s) return { code, store: S(s.store), lineUid: '' };
  return null;
}

// LINE 回覆認人標籤：分店+編號（官方帳號 app 直接認出是誰；查不到分店只給編號）
async function teacherLabel(env, code) {
  const info = code ? await teacherInfo(env, code) : null;
  const store = info ? S(info.store).trim() : '';
  return (store ? store + ' ' : '') + normCode(code) + ' 號老師';
}

// ---------- 上下工（在店資訊） ----------
// 來源：index 每日上傳 D1 的 personal_backups.profile_json（settings.workStart/workEnd，
// 在店資訊填寫）；取最新年度一筆。無資料 fallback 名片預設 09:00~21:00 並標 source。
async function workHours(env, code) {
  const vs = codeVariants(code);
  const rows = await qAll(env,
    `SELECT profile_json FROM personal_backups WHERE code IN (${inPh(vs)})
       AND profile_json IS NOT NULL ORDER BY year DESC, updated_at DESC LIMIT 5`, ...vs);
  let gender = '';
  for (const row of rows) {
    try {
      const pr = row && row.profile_json ? JSON.parse(row.profile_json) : null;
      if (!pr) continue;
      if (!gender && (pr.gender === 'M' || pr.gender === 'F')) gender = pr.gender;
      if (isTime(pr.workStart) && isTime(pr.workEnd))
        return { workStart: pr.workStart, workEnd: pr.workEnd, source: 'profile', gender };
    } catch (_e) {}
  }
  return { ...FALLBACK_WORK, source: 'fallback', gender };
}

// ---------- 狀態（3 小時逾時，讀取時判斷並懶更新回灰） ----------
export function effectiveStatus(row, atMs = now()) {
  if (!row || !row.busy) return { busy: false, since: null, expiresAt: null };
  const started = Number(row.started_at) || 0;
  if (!started || atMs - started >= BUSY_TIMEOUT_MS) return { busy: false, since: null, expiresAt: null, expired: true };
  return { busy: true, since: started, expiresAt: started + BUSY_TIMEOUT_MS };
}
// 老點預約開關（Chuan 2026-12-26）：完成綁定後老師可關閉，關閉後客人點名片
// 預約顯示未開放預約。表 lazy 建；無紀錄預設開放（既有老師不受影響）。
let bkSetReady=false;
async function ensureBookingSettings(env){
  if(bkSetReady) return true;
  try{ await env.DB.prepare(`CREATE TABLE IF NOT EXISTS teacher_booking_settings (
    code TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1, updated_at INTEGER)`).run();
    bkSetReady=true; return true; }catch(_e){ return false; }
}
async function bookingEnabled(env, code){
  const row=await q1(env,'SELECT enabled FROM teacher_booking_settings WHERE code=?',normCode(code));
  return !row || Number(row.enabled)!==0;
}
const BOOKING_CLOSED_MSG='未開放預約';
async function readStatus(env, code) {
  const row = await q1(env, 'SELECT * FROM teacher_status WHERE code=?', code);
  const st = effectiveStatus(row);
  if (st.expired) {
    try { await env.DB.prepare('UPDATE teacher_status SET busy=0, started_at=NULL, updated_at=? WHERE code=?')
      .bind(now(), code).run(); } catch (_e) {}
  }
  return { busy: st.busy, since: st.since,
    sinceText: st.since ? tpStr(new Date(st.since)).slice(11, 16) : null, expiresAt: st.expiresAt };
}

// ---------- 排休灰日期（lv2_leaves 已核准 + lv2_long 長假/固定休/隔日休已核准） ----------
async function restDates(env, code, from, to) {
  const vs = codeVariants(code);
  const out = new Set();
  const leaves = await qAll(env,
    `SELECT date FROM lv2_leaves WHERE code IN (${inPh(vs)}) AND status='approved' AND date>=? AND date<=?`,
    ...vs, from, to);
  leaves.forEach(r => { if (isDate(r.date)) out.add(S(r.date)); });
  const longs = await qAll(env,
    `SELECT kind, start, end, days FROM lv2_long WHERE code IN (${inPh(vs)}) AND status='approved'
       AND kind IN ('leave','rest','fixed','alt') AND start<=? AND (COALESCE(end,'')='' OR end>=?)`,
    ...vs, to, from);
  for (let d = from; d <= to; d = addDays(d, 1)) {
    for (const q of longs) {
      if (S(q.start) > d || (S(q.end) && S(q.end) < d)) continue;
      const hit = (q.kind === 'leave' || q.kind === 'rest') ? true
        : q.kind === 'fixed' ? S(q.days).split(',').includes(String(weekday(d)))
        : ((parseInt(d.slice(8), 10) % 2 === 1) === (S(q.days) === 'odd'));
      if (hit) { out.add(d); break; }
    }
  }
  return out;
}

// ---------- 撞期檢查（既有預約 + 鎖定時段；不回個資） ----------
async function findConflicts(env, code, date, time, durationMin, work) {
  const w = work || await workHours(env, code);
  const start = absMin(date, time, w), end = start + durationMin;
  const from = addDays(date, -1), to = addDays(date, 1);
  const out = [];
  const bks = await qAll(env,
    `SELECT date, time, duration_min FROM bookings WHERE teacher_code=? AND date>=? AND date<=? AND status IN ('pending','handled')`,
    code, from, to);
  bks.forEach(b => { const bs = absMin(S(b.date), S(b.time), w);
    if (start < bs + (Number(b.duration_min) || 60) && bs < end)
      out.push({ type: 'booking', time: S(b.time), durationMin: Number(b.duration_min) || 60 }); });
  const locks = await qAll(env,
    'SELECT date, time FROM slot_locks WHERE teacher_code=? AND date>=? AND date<=?', code, from, to);
  locks.forEach(l => { const ls = absMin(S(l.date), S(l.time), w);
    if (start < ls + SLOT_MIN && ls < end)
      out.push({ type: 'lock', time: S(l.time), durationMin: SLOT_MIN }); });
  return out;
}

// ---------- 身分 ----------
// 老師：LINE accessToken→s2_users/teacher_line（沿用 who() 方式）、
//       編號+syncToken（index 綁定後發的）、TG Mini App initData→teacher_tg。
async function teacherAuth(env, body) {
  let code = '', uid = '', via = '';
  if (body && body.tgInitData) {
    const v = await verifyTgInitData(env, S(body.tgInitData));
    if (v.ok && v.user && v.user.id != null) {
      const row = await q1(env, 'SELECT teacher_code FROM teacher_tg WHERE tg_user_id=? OR tg_chat_id=?',
        String(v.user.id), String(v.user.id));
      if (row) { code = normCode(row.teacher_code); via = 'tg'; }
    }
  }
  if (!code && body && body.accessToken) {
    uid = await who(env, body);
    if (uid) {
      const u = await q1(env,
        `SELECT code FROM s2_users WHERE lineUserId=? AND COALESCE(code,'')<>'' AND COALESCE(left,'')<>'1' LIMIT 1`, uid);
      if (u) { code = normCode(u.code); via = 'line-s2'; }
      else {
        const t = await q1(env, 'SELECT teacher_code FROM teacher_line WHERE line_uid=?', uid);
        if (t) { code = normCode(t.teacher_code); via = 'line-bind'; }
      }
    }
  }
  if (!code && body && body.code && body.syncToken) {
    const row = await q1(env, 'SELECT code, line_user_id FROM sync_tokens WHERE token_hash=?', await sha256Hex(S(body.syncToken)));
    if (row && normCode(row.code) === normCode(body.code)) { code = normCode(row.code); uid = S(row.line_user_id); via = 'sync-token'; }
  }
  if (!code) return null;
  /* 身分與指定編號不符時以登入身分為準（index 設定編號可能與 s2 登記編號不同），不擋下 */
  const info = await teacherInfo(env, code);
  return { code, store: info ? info.store : '', uid, via };
}
const guestUid = async (env, body) => (body && body.accessToken) ? await who(env, body) : '';

// ---------- 編號驗證（綁定前置流程用） ----------
// index 在 GitHub Pages/Safari 非 LIFF 環境沒有 accessToken，老師只打編號；
// 綁定碼本來就是去官方帳號貼碼驗證本人，所以產生綁定碼/查綁定狀態/取配對碼
// 只驗編號存在且未停用（staff_codes active 或 s2_users 在職老師），綁定完成才認 userId。
// 已綁定後的換綁/重產邀請仍要身分驗證，避免知道編號就能劫持綁定。
const BIND_GEN_LIMIT_CODE_HOUR = 10;   // 產生綁定碼/邀請限流：同編號每小時
const BIND_GEN_LIMIT_IP_HOUR = 30;     // 同 IP 每小時
async function codeTeacher(env, codeRaw) {
  const code = normCode(codeRaw);
  if (!code) return { error: 'code_required', message: '尚未設定老師編號，請先在設定填編號', status: 400 };
  const vs = codeVariants(codeRaw);
  const u = await q1(env,
    `SELECT code, store, lineUserId, left FROM s2_users WHERE code IN (${inPh(vs)}) AND role='teacher' LIMIT 1`, ...vs);
  const s = await q1(env,
    `SELECT code, store, active FROM staff_codes WHERE code IN (${inPh(vs)}) LIMIT 1`, ...vs);
  const s2Active = u && S(u.left) !== '1';
  const staffActive = s && Number(s.active) === 1;
  if (s2Active || staffActive)
    return { code, store: S((s2Active ? u : s).store), lineUid: s2Active ? S(u.lineUserId) : '' };
  if (u || s) return { error: 'code_disabled', message: '此編號已停用（離職或停用中），請聯絡主管', status: 403 };
  return { error: 'code_not_found', message: '查無此老師編號，請確認設定裡的編號', status: 404 };
}
// 產生類限流：借 download_log 記錄（method 區分，不影響覆蓋統計的 method='code'）
async function bindGenRateLimit(req, env, code, method) {
  const ipHash = await sha256Hex(req.headers.get('CF-Connecting-IP') || '');
  const since = now() - 3600_000;
  const byCode = await q1(env,
    `SELECT COUNT(*) AS n FROM download_log WHERE method=? AND code=? AND created_at>?`, method, code, since);
  if (byCode && Number(byCode.n) >= BIND_GEN_LIMIT_CODE_HOUR)
    return { error: 'rate_limited', message: '產生太頻繁，請一小時後再試', status: 429 };
  const byIp = await q1(env,
    `SELECT COUNT(*) AS n FROM download_log WHERE method=? AND ip_hash=? AND created_at>?`, method, ipHash, since);
  if (byIp && Number(byIp.n) >= BIND_GEN_LIMIT_IP_HOUR)
    return { error: 'rate_limited', message: '產生太頻繁，請一小時後再試', status: 429 };
  return { ipHash };
}
async function logBindGen(env, code, method, ipHash) {
  try { await env.DB.prepare(
    'INSERT INTO download_log (code,method,ip_hash,success,created_at) VALUES (?,?,?,?,?)')
    .bind(code, method, ipHash, 1, now()).run(); } catch (_e) {}
}

// ---------- TG Mini App initData 驗證（HMAC，secret=HMAC("WebAppData", botToken)） ----------
export async function verifyTgInitData(env, initData, atMs = now()) {
  if (!env.TG_BOT_TOKEN || !initData) return { ok: false, error: 'no_token_or_data' };
  const params = new URLSearchParams(initData);
  const hash = params.get('hash') || '';
  if (!hash) return { ok: false, error: 'no_hash' };
  const pairs = [];
  for (const [k, v] of params.entries()) if (k !== 'hash') pairs.push(k + '=' + v);
  pairs.sort();
  const secretHex = await hmacHex(new TextEncoder().encode('WebAppData'), env.TG_BOT_TOKEN);
  const secretBytes = new Uint8Array(secretHex.match(/../g).map(h => parseInt(h, 16)));
  const expected = await hmacHex(secretBytes, pairs.join('\n'));
  if (expected.length !== hash.length) return { ok: false, error: 'bad_hash' };
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ hash.charCodeAt(i);
  if (diff !== 0) return { ok: false, error: 'bad_hash' };
  const authDate = parseInt(params.get('auth_date') || '0', 10);
  if (!authDate || atMs / 1000 - authDate > 86400 || authDate - atMs / 1000 > 300)
    return { ok: false, error: 'stale' };
  let user = null;
  try { user = JSON.parse(params.get('user') || 'null'); } catch (_e) {}
  return { ok: true, user, authDate };
}

// ---------- LINE / TG 發送 ----------
async function lineReply(env, replyToken, messages) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN || !replyToken) return false;
  try {
    const r = await fetch('https://api.line.me/v2/bot/message/reply', {
      method: 'POST', headers: { 'Content-Type': 'application/json',
        Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN },
      body: JSON.stringify({ replyToken, messages }) });
    return r.ok;
  } catch (_e) { return false; }
}
const replyText = (env, tok, text) => lineReply(env, tok, [{ type: 'text', text }]);
async function tgSend(env, chatId, text, buttons) {
  if (!env.TG_BOT_TOKEN || !chatId) return false;
  const body = { chat_id: chatId, text };
  if (buttons && buttons.length) body.reply_markup = { inline_keyboard: [buttons] };
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return r.ok;
  } catch (_e) { return false; }
}
const miniAppBtn = env => env.TG_MINIAPP_URL
  ? [{ text: '📅 開啟預約頁', web_app: { url: S(env.TG_MINIAPP_URL) } }] : null;
async function notifyTeacherTg(env, code, text) {
  const row = await q1(env, 'SELECT tg_chat_id FROM teacher_tg WHERE teacher_code=?', code);
  if (!row) return false;
  return tgSend(env, row.tg_chat_id, text, miniAppBtn(env));
}
/* 客人預約頁免登入直連 booking2；不可走安全回報 LIFF（endpoint 是 safety-report，
   ?bk= 落地無人接手，且 booking2 內 init 該 LIFF 會 redirect_uri 不符 400） */
const bookingLiffUrl = (env, code) =>
  'https://app.massage122-tw.workers.dev/booking2.html?code=' + encodeURIComponent(code);
function teacherFlex(env, info, st) {
  return { type: 'flex', altText: `${info.code} 號老師${st.busy ? '做事中' : ''}`,
    contents: { type: 'bubble', body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'lg', contents: [
      { type: 'text', text: `✅ ${info.code} 號老師`, weight: 'bold', size: 'lg', wrap: true },
      { type: 'text', text: [info.store, '雲心閣養生會館'].filter(Boolean).join('・'), size: 'sm', color: '#888888', wrap: true },
      { type: 'text', text: st.busy ? `🔴 做事中，自 ${st.sinceText} 開始` : '⚪ 目前沒做事', size: 'md', wrap: true },
      { type: 'text', text: '點下面預約，選日期、時間和項目送出，老師會與您確認。', size: 'sm', color: '#555555', wrap: true },
    ] }, footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [
      { type: 'button', style: 'primary', color: '#6d4aa8', height: 'sm',
        action: { type: 'uri', label: `📅 預約 ${info.code} 老師`, uri: bookingLiffUrl(env, info.code) } },
    ] } } };
}
// 配對後切客人 Rich Menu（RM_GUEST 未填略過；已是員工帳號不切，避免蓋掉老師選單）
async function applyGuestMenu(env, uid) {
  if (!env.RM_GUEST || !env.LINE_CHANNEL_ACCESS_TOKEN || !uid) return false;
  const staff = await q1(env, 'SELECT code FROM s2_users WHERE lineUserId=? LIMIT 1', uid);
  if (staff) return false;
  try {
    const r = await fetch(`https://api.line.me/v2/bot/user/${uid}/richmenu/${env.RM_GUEST}`,
      { method: 'POST', headers: { Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN } });
    return r.ok;
  } catch (_e) { return false; }
}

// ---------- 綁定碼 / 配對碼 ----------
// 貼到官方帳號的文字帶前綴分用途（Chuan 2026-12-23）：
//   綁定碼 6 碼＝首次綁定此設備；確認碼 5 碼＝已綁其他設備的本人確認/認領。
// purpose 存 'line'（綁定碼）/ 'line-confirm'（確認碼），webhook 依前綴對應。
export const LINE_CODE_KINDS = {
  bind: { purpose: 'line', label: '綁定碼', digits: 6 },
  confirm: { purpose: 'line-confirm', label: '確認碼', digits: 5 },
};
// 解析貼上文字：帶前綴（確認碼 67996 / 綁定碼 678543）或舊純數字皆可。
// 回 {kind:'bind'|'confirm'|null, digits}；kind null＝未帶前綴（舊碼相容，依查到的碼用途判斷）
export function parseLineCodeText(text) {
  const t = S(text).trim();
  const m = t.match(/^(確認碼|綁定碼)\s*[:：]?\s*([0-9０-９][0-9０-９\s\-－—]*)$/);
  if (m) return { kind: m[1] === '確認碼' ? 'confirm' : 'bind', digits: normPairCode(m[2]) };
  const digits = normPairCode(t);
  if (/^\d+$/.test(digits) && digits === t.replace(/[\s\-－—]/g, '').replace(/[０-９]/g,
    c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))) return { kind: null, digits };
  return { kind: null, digits: '' };
}
async function createBindCode(env, code, purpose, kind = 'bind') {
  if (purpose === 'line') {
    await env.DB.prepare(
      `DELETE FROM bind_codes WHERE teacher_code=? AND purpose IN ('line','line-confirm') AND used_at IS NULL`)
      .bind(code).run();
  } else {
    await env.DB.prepare('DELETE FROM bind_codes WHERE teacher_code=? AND purpose=? AND used_at IS NULL')
      .bind(code, purpose).run();
  }
  const expiresAt = now() + BIND_TTL_MS;
  if (purpose === 'line') {
    // claimToken：產生綁定碼的這個瀏覽器專屬認領憑證（只存雜湊於 alt_value）。
    // 貼碼驗證通過後，瀏覽器憑 claimToken 向 bind/status 領 syncToken 綁定設備，一次性。
    const spec = LINE_CODE_KINDS[kind] || LINE_CODE_KINDS.bind;
    const claimToken = randAlnum(32);
    const claimHash = 'claim:' + await sha256Hex(claimToken);
    for (let i = 0; i < 20; i++) {
      const value = randDigits(spec.digits);
      try {
        await env.DB.prepare('INSERT INTO bind_codes (value,alt_value,teacher_code,purpose,expires_at,used_at,created_at) VALUES (?,?,?,?,?,NULL,?)')
          .bind(value, claimHash, code, spec.purpose, expiresAt, now()).run();
        return { value, expiresAt, claimToken, kind, label: spec.label,
          pasteText: spec.label + ' ' + value };
      } catch (_e) { /* 撞碼重試 */ }
    }
    throw new Error('bind_code_collision');
  }
  if (purpose === 'tg-device' || purpose === 'discord-device') {
    // 新瀏覽器認領：5 碼確認碼傳到老師 TG，index 輸入正確發 syncToken。
    // value 加前綴避免與 LINE 確認碼撞 bind_codes 主鍵；一次性 10 分鐘。
    for (let i = 0; i < 20; i++) {
      const digits = randDigits(5);
      try {
        await env.DB.prepare('INSERT INTO bind_codes (value,alt_value,teacher_code,purpose,expires_at,used_at,created_at) VALUES (?,NULL,?,?,?,?,?)')
          .bind((purpose === 'discord-device' ? 'dcdev:' : 'tgdev:') + digits, code, purpose, expiresAt, null, now()).run();
        return { value: digits, expiresAt };
      } catch (_e) { /* 撞碼重試 */ }
    }
    throw new Error('bind_code_collision');
  }
  const value = `bind_${code}_${randAlnum(10)}`;
  const alt = 'TG-' + randAlnum(6).toUpperCase();
  await env.DB.prepare('INSERT INTO bind_codes (value,alt_value,teacher_code,purpose,expires_at,used_at,created_at) VALUES (?,?,?,?,?,NULL,?)')
    .bind(value, alt, code, purpose, expiresAt, now()).run();
  return { value, alt, expiresAt,
    url: env.TG_BOT_USERNAME ? `https://t.me/${S(env.TG_BOT_USERNAME).replace(/^@/, '')}?start=${value}` : null };
}
// 回 {state:'ok'|'expired'|'used'|'not_found', row}
async function consumeBindCode(env, value, purpose) {
  const row = await q1(env, 'SELECT * FROM bind_codes WHERE (value=? OR alt_value=?) AND purpose=?', value, value, purpose);
  if (!row) return { state: 'not_found' };
  if (row.used_at) return { state: 'used', row };
  if (now() > Number(row.expires_at)) return { state: 'expired', row };
  const r = await env.DB.prepare('UPDATE bind_codes SET used_at=? WHERE value=? AND used_at IS NULL')
    .bind(now(), row.value).run();
  if (!r.meta || r.meta.changes !== 1) return { state: 'used', row };
  return { state: 'ok', row };
}
async function pairCodeOf(env, code, regenerate) {
  const ex = await q1(env, 'SELECT pair_code FROM pair_codes WHERE teacher_code=?', code);
  if (ex && !regenerate) return S(ex.pair_code);
  for (let i = 0; i < 20; i++) {
    const pc = pad4(code) + randDigits(4);
    try {
      await env.DB.prepare(`INSERT INTO pair_codes (teacher_code,pair_code,created_at,updated_at) VALUES (?,?,?,?)
        ON CONFLICT(teacher_code) DO UPDATE SET pair_code=excluded.pair_code, updated_at=excluded.updated_at`)
        .bind(code, pc, now(), now()).run();
      return pc;
    } catch (_e) { /* 與他人撞碼重試 */ }
  }
  throw new Error('pair_code_collision');
}
async function doPair(env, uid, pairCodeRaw) {
  const pc = normPairCode(pairCodeRaw);
  if (!/^\d{8}$/.test(pc)) return { ok: false, error: 'bad_pair_code', message: '配對碼是 8 位數字' };
  const row = await q1(env, 'SELECT teacher_code FROM pair_codes WHERE pair_code=?', pc);
  if (!row) return { ok: false, error: 'pair_code_not_found', message: '配對碼不正確，請確認後再輸入' };
  const info = await teacherInfo(env, row.teacher_code);
  if (!info) return { ok: false, error: 'unknown_teacher', message: '查無此老師' };
  const ex = await q1(env, 'SELECT created_at FROM guest_pairs WHERE guest_line_uid=? AND teacher_code=?', uid, info.code);
  if (!ex) await env.DB.prepare('INSERT INTO guest_pairs (guest_line_uid,teacher_code,created_at) VALUES (?,?,?)')
    .bind(uid, info.code, now()).run();
  await applyGuestMenu(env, uid);
  return { ok: true, already: !!ex, teacher: info, status: await readStatus(env, info.code) };
}

// 名片預約按鈕門檻（Chuan 2026-12-24）：設備綁定過 + TG（通知APP）已綁，兩者都綁才附。
// everDeviceBound＝sync_tokens 發過設備 token；只綁其一不附（客人送預約沒人收通知/老師沒認領設備）。
export async function teacherBookingReady(env, code) {
  const cv = codeVariants(code);
  await ensureDiscordTable(env);
  const [tg, dc, dev] = await Promise.all([
    q1(env, 'SELECT tg_chat_id FROM teacher_tg WHERE teacher_code=?', normCode(code)),
    q1(env, 'SELECT code FROM teacher_discord WHERE code=?', normCode(code)),
    q1(env, `SELECT code FROM sync_tokens WHERE code IN (${inPh(cv)}) LIMIT 1`, ...cv),
  ]);
  // 綁定自己改 Discord（Chuan 2026-12-27）；既有通知APP綁定保留完成資格
  return { tgBound: !!tg, discordBound: !!dc, everDeviceBound: !!dev,
    bookingReady: !!(tg || dc) && !!dev };
}
// 客人是否已配對該老師：LINE uid（OA 輸入配對碼/LIFF）或客人裝置 token
// （booking2 綁定畫面輸入配對碼後發，localStorage 存，後端只存雜湊於 guest_pairs）。
async function guestPaired(env, code, body) {
  const uid = await guestUid(env, body);
  if (uid) {
    const r = await q1(env, 'SELECT created_at FROM guest_pairs WHERE guest_line_uid=? AND teacher_code=?', uid, code);
    if (r) return { paired: true, uid, via: 'line' };
  }
  if (body && body.oaGuest) {
    const v = await oaVerifyGuestToken(env, code, body.oaGuest);
    if (v) return { paired: true, uid: v.uid, via: 'oa' };
  }
  if (body && body.guestToken) {
    const devUid = 'dev:' + await sha256Hex(S(body.guestToken));
    const r = await q1(env, 'SELECT created_at FROM guest_pairs WHERE guest_line_uid=? AND teacher_code=?', devUid, code);
    if (r) return { paired: true, uid: devUid, via: 'device' };
  }
  return { paired: false, uid };
}

// ---------- API handlers ----------
async function guestPage(env, codeRaw, daysRaw) {
  const info = await teacherInfo(env, codeRaw);
  if (!info) return { status: 404, data: { ok: false, error: 'unknown_teacher', message: '查無此老師' } };
  if (!(await bookingEnabled(env, info.code)))
    return { status: 200, data: { ok: true, bookingEnabled: false, message: BOOKING_CLOSED_MSG,
      teacher: { code: info.code, store: info.store }, status: await readStatus(env, info.code),
      items: [], workHours: null, days: [] } };
  const days = Math.min(30, Math.max(1, parseInt(daysRaw, 10) || 14));
  const from = todayTp(), to = addDays(from, days - 1);
  const [st, rest, bks, locks, work] = await Promise.all([
    readStatus(env, info.code), restDates(env, info.code, from, to),
    qAll(env, `SELECT date, time, duration_min FROM bookings WHERE teacher_code=? AND date>=? AND date<=? AND status IN ('pending','handled')`,
      info.code, addDays(from, -1), addDays(to, 1)),
    qAll(env, 'SELECT date, time FROM slot_locks WHERE teacher_code=? AND date>=? AND date<=?',
      info.code, addDays(from, -1), addDays(to, 1)),
    workHours(env, info.code),
  ]);
  const slotDefs = slotTimesFor(work.workStart, work.workEnd);
  const nowM = nowAbsMinTp();
  const dayList = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i), isRest = rest.has(date);
    dayList.push({ date, weekday: weekday(date), rest: isRest,
      slots: slotDefs.map(sd => {
        const start = absMin(date, sd.time, work);
        const past = start <= nowM;
        return { time: sd.time, label: sd.label, dayOffset: sd.dayOffset, past,
          available: !isRest && !past
            && !bks.some(b => { const bs = absMin(S(b.date), S(b.time), work);
              return start < bs + (Number(b.duration_min) || 60) && bs < start + GUEST_SLOT_MIN; })
            && !locks.some(l => { const ls = absMin(S(l.date), S(l.time), work);
              return start < ls + SLOT_MIN && ls < start + GUEST_SLOT_MIN; }) };
      }) });
  }
  return { status: 200, data: { ok: true, bookingEnabled: true, teacher: { code: info.code, store: info.store, gender: work.gender || '' },
    status: st, items: ITEMS, workHours: work, days: dayList } };
}

function validateBookingInput(body, { self }) {
  const date = S(body.date).trim(), time = S(body.time).trim(), item = S(body.item).trim().slice(0, 40);
  const name = S(body.name || body.guestName).trim().slice(0, 30);
  const phone = S(body.phone).replace(/[\s\-()]/g, '');
  if (!isDate(date) || date < todayTp() || date > addDays(todayTp(), 60))
    return { error: 'bad_date', message: '日期不正確（限今天起 60 天內）' };
  if (!isTime(time)) return { error: 'bad_time', message: '時間不正確' };
  if (!item) return { error: 'bad_item', message: '請選服務項目' };
  if (!self && !name) return { error: 'bad_name', message: '請填稱呼' };
  if (!self && !/^0\d{8,9}$/.test(phone)) return { error: 'bad_phone', message: '電話格式不正確' };
  return { date, time, item, durationMin: durationOf(item),
    name: name || '櫃台預約', phone, note: S(body.note).trim().slice(0, 100) };
}

async function insertBooking(env, code, v, { source, status, guestUid: uid, ipHash }) {
  const id = newId();
  await env.DB.prepare(`INSERT INTO bookings
    (id,teacher_code,date,time,duration_min,item,guest_name,phone,source,status,guest_line_uid,ip_hash,note,created_at,handled_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, code, v.date, v.time, v.durationMin, v.item, v.name, v.phone, source, status,
      uid || null, ipHash || null, v.note || null, now(), status === 'handled' ? now() : null).run();
  return id;
}
// 老師回覆（p70 Discord 按鈕）：status 新增 suggested（已建議其他時間）/rejected（不可以），
// 原時段不佔位；suggested_options 存 JSON [{date,time}]，客人 LIFF 點選後改期成立。
let bkReplyReady = false;
async function ensureBookingReplyColumns(env) {
  if (bkReplyReady) return true;
  for (const col of ['teacher_reply TEXT', 'suggested_options TEXT', 'suggested_note TEXT',
    'replied_at INTEGER', 'guest_reply TEXT', 'discord_channel_id TEXT', 'discord_message_id TEXT']) {
    try { await env.DB.prepare(`ALTER TABLE bookings ADD COLUMN ${col}`).run(); } catch (_e) {}
  }
  bkReplyReady = true; return true;
}
const parseSuggested = b => { try { const a = JSON.parse(S(b && b.suggested_options) || '[]');
  return Array.isArray(a) ? a.filter(o => o && isDate(o.date) && isTime(o.time)) : []; } catch (_e) { return []; } };
const bookingOut = b => ({ id: S(b.id), teacherCode: S(b.teacher_code), date: S(b.date), time: S(b.time),
  durationMin: Number(b.duration_min) || 60, item: S(b.item), name: S(b.guest_name), phone: S(b.phone),
  source: S(b.source), status: S(b.status), note: S(b.note), createdAt: Number(b.created_at) || null,
  handledAt: Number(b.handled_at) || null, teacherReply: S(b.teacher_reply),
  suggestedOptions: parseSuggested(b), suggestedNote: S(b.suggested_note),
  repliedAt: Number(b.replied_at) || null, guestReply: S(b.guest_reply) });
async function unhandledCount(env, code) {
  const r = await q1(env,
    `SELECT COUNT(*) AS n FROM bookings WHERE teacher_code=? AND status='pending' AND date>=?`, code, todayTp());
  return r ? Number(r.n) || 0 : 0;
}
async function bookingReady(env, code) {
  return (await teacherBookingReady(env, code)).bookingReady;
}

// 發 syncToken 綁定設備（與 worker/index.js issueSyncToken 同表同格式）
// token 輪換：每次綁定發新 token 並廢掉該編號舊 token，暫存沒清的舊 token 視為無效
async function issueDeviceToken(env, code, uid) {
  const raw = [...crypto.getRandomValues(new Uint8Array(32))]
    .map(b => b.toString(16).padStart(2, '0')).join('');
  try { await env.DB.prepare('DELETE FROM sync_tokens WHERE code=?').bind(code).run(); } catch (_e) {}
  await env.DB.prepare(
    'INSERT INTO sync_tokens (token_hash,code,line_user_id,bind_id,created_at,last_used_at) VALUES (?,?,?,?,?,?)')
    .bind(await sha256Hex(raw), code, uid || null, 'booking-claim', now(), now()).run();
  return raw;
}


// ---------- 歡迎頁主動式認證（不先輸入編號） ----------
// bind_codes purpose='line-onboard'：teacher_code 先空，貼碼後寫入已綁編號或 'uid:<userId>'；
// alt_value 先存瀏覽器 claim 雜湊，claim 後未綁者換成 onboard token 雜湊供填表送出綁定。
async function boundCodeByUid(env, uid) {
  const t = await q1(env, 'SELECT teacher_code FROM teacher_line WHERE line_uid=? LIMIT 1', uid);
  if (t) return normCode(t.teacher_code);
  const u = await q1(env,
    `SELECT code FROM s2_users WHERE lineUserId=? AND COALESCE(code,'')<>'' AND COALESCE(left,'')<>'1' LIMIT 1`, uid);
  if (u) return normCode(u.code);
  const b = await q1(env, 'SELECT code FROM personal_backups WHERE bound_line_user_id=? LIMIT 1', uid);
  return b ? normCode(b.code) : '';
}
async function boundUidByCode(env, code) {
  const t = await q1(env, 'SELECT line_uid FROM teacher_line WHERE teacher_code=?', code);
  if (t && S(t.line_uid)) return S(t.line_uid);
  const info = await teacherInfo(env, code);
  if (info && S(info.lineUid)) return S(info.lineUid);
  // 備份綁定（personal_backups.bound_line_user_id）也是已綁來源，須與 boundCodeByUid 一致，
  // 否則 bot 說已綁、bind/status 卻 lineBound=false，搬家彈窗永遠判定未綁重複認證。
  const vs = codeVariants(code);
  const b = await q1(env,
    `SELECT bound_line_user_id FROM personal_backups WHERE code IN (${inPh(vs)}) AND bound_line_user_id IS NOT NULL LIMIT 1`, ...vs)
    .catch(() => null);
  return b ? S(b.bound_line_user_id) : '';
}
// 已確認 uid 綁定該編號時回填 teacher_line，讓各判定來源一致。
// 196 漏發（2026-12-26）：s2 已知 uid 者走 line-lookup/claim/webhook 回填就完成
// 備份綁定，三處都沒通知。回填新插入＝backupBound 首次成立，在此統一通知
// （notifyAdminEvent 去重 key 擋重複，已通知者不重發）。
// webhook 無老師裝置 UA：環境取綁定進度 log 最近一筆（前端每步有送 env）
async function latestBindEnv(env, code) {
  try {
    const r = await q1(env,
      `SELECT env FROM bind_progress_log WHERE code=? AND env IS NOT NULL
         AND env NOT LIKE 'other%' ORDER BY created_at DESC LIMIT 1`, code);
    return r ? bindEnvLabel(null, { env: r.env }) : '';
  } catch (_e) { return ''; }
}
async function backfillTeacherLine(env, code, uid, envLabel) {
  if (!code || !uid) return;
  try {
    await env.DB.prepare('DELETE FROM teacher_line WHERE line_uid=? AND teacher_code<>?').bind(uid, code).run();
    const ins = await env.DB.prepare(`INSERT INTO teacher_line (teacher_code,line_uid,bound_at) VALUES (?,?,?)
      ON CONFLICT(teacher_code) DO NOTHING`).bind(code, uid, now()).run();
    if (ins.meta && ins.meta.changes === 1)
      await notifyAdminEvent(env, code, 'bind-line', 'LINE 綁定完成',
        envExtra(envLabel || await latestBindEnv(env, code)));
  } catch (_e) {}
}
// claim 續領（306 碼重生修復）：貼碼後切 App/PWA 回收，claim 可能已被自動檢查領取一次，
// 舊版 alt_value 被換成 onboard: 後 claim 查不到 -> 前端清暫存重產新碼、查詢未綁定。
// claim_alt 保留 claim 雜湊，24 小時內同 claim 可重複續領（輪換 onboardToken），不用重產碼。
let claimAltReady = false;
async function ensureClaimAlt(env) {
  if (claimAltReady) return;
  try { await env.DB.prepare('ALTER TABLE bind_codes ADD COLUMN claim_alt TEXT').run(); } catch (_e) {}
  try { await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_bind_codes_claim_alt ON bind_codes (claim_alt)').run(); } catch (_e) {}
  claimAltReady = true;
}
async function onboardRowByToken(env, token, prefix) {
  if (!token) return null;
  const hash = prefix + await sha256Hex(S(token));
  return q1(env, 'SELECT * FROM bind_codes WHERE alt_value=? AND purpose=?', hash, 'line-onboard');
}
async function lineDisplayName(env, uid) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN || !uid) return '';
  try {
    const r = await fetch('https://api.line.me/v2/bot/profile/' + encodeURIComponent(uid),
      { headers: { Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN } });
    if (!r.ok) return '';
    const j = await r.json().catch(() => ({}));
    return S(j.displayName).slice(0, 60);
  } catch (_e) { return ''; }
}

// ---------- 已存檔老師資料（帶出編號時一併帶出，Chuan 2026-12-29）----------
// 來源合併：s2_users（me2 註冊欄位）打底，personal_backups.profile_json
// （index 設定每日上傳）覆蓋，staff_codes 店別兜底。只在身分已驗證
// （LINE 登入/貼碼 claim/已認領設備）且 uid 與該編號綁定相符時回傳，
// 只打編號查不到，避免知道編號就看別人性別/國籍/上下工。
const profStore = v => { const s = S(v).trim();
  return STAFF_STORES.includes(s) ? s : STAFF_STORES.includes(s + '店') ? s + '店' : ''; };
const profShift = v => { const x = S(v).trim().toLowerCase();
  return (x === 'early' || x === 'day' || x.indexOf('早') === 0) ? 'day'
    : (x === 'late' || x === 'night' || x.indexOf('晚') === 0) ? 'night' : ''; };
const profNation = v => { const x = S(v).trim().toUpperCase();
  return ['TW', 'CN', 'VN'].includes(x) ? x
    : S(v).includes('台灣') || S(v).includes('臺灣') ? 'TW'
    : S(v).includes('中國') ? 'CN' : S(v).includes('越南') ? 'VN' : ''; };
const profTime = v => { const s = S(v).trim();
  if (isTime(s)) return s;
  const m = s.match(/^(\d{1,2})$/); if (!m) return '';
  const h = parseInt(m[1], 10); return h >= 1 && h <= 24 ? String(h % 24).padStart(2, '0') + ':00' : ''; };
async function savedProfile(env, codeRaw, uid) {
  const code = normCode(codeRaw);
  if (!code || !uid) return null;
  const vs = codeVariants(codeRaw);
  const out = {};
  const put = (k, v) => { if (v) out[k] = v; };
  const u = await q1(env,
    `SELECT * FROM s2_users WHERE code IN (${inPh(vs)}) AND role='teacher' AND COALESCE(left,'')<>'1' LIMIT 1`, ...vs);
  if (u && (!S(u.lineUserId) || S(u.lineUserId) === uid)) {
    put('store', profStore(u.store));
    put('lang', S(u.lang) === 'vi' ? 'vi' : S(u.lang) === 'zh' ? 'zh' : '');
    put('gender', ['M', 'F'].includes(S(u.gender).toUpperCase()) ? S(u.gender).toUpperCase() : '');
    put('shift', profShift(u.shift));
    put('nation', profNation(u.nation));
    put('workStart', profTime(u.onHour));
    put('workEnd', profTime(u.offHour));
  }
  const rows = await qAll(env,
    `SELECT profile_json, bound_line_user_id FROM personal_backups WHERE code IN (${inPh(vs)})
       AND profile_json IS NOT NULL ORDER BY year DESC, updated_at DESC LIMIT 5`, ...vs);
  for (const row of [...rows].reverse()) {
    if (row.bound_line_user_id && S(row.bound_line_user_id) !== uid) continue;
    let pr = null;
    try { pr = JSON.parse(row.profile_json); } catch (_e) {}
    if (!pr) continue;
    put('store', profStore(pr.store));
    put('lang', S(pr.lang) === 'vi' ? 'vi' : S(pr.lang) === 'zh' ? 'zh' : '');
    put('gender', ['M', 'F'].includes(S(pr.gender).toUpperCase()) ? S(pr.gender).toUpperCase() : '');
    put('shift', profShift(pr.shift));
    put('nation', profNation(pr.nation));
    put('workStart', profTime(pr.workStart));
    put('workEnd', profTime(pr.workEnd));
  }
  if (!out.store) {
    const info = await teacherInfo(env, code);
    put('store', profStore(info && info.store));
  }
  return Object.keys(out).length ? out : null;
}

const CONFLICT_MSG = '這個編號已經啟用，且已綁定 LINE 帳號。如果是你本人，請按此聯絡主管處理。';


// ---------- 綁定進度 log（Chuan 2026-12-25）----------
// 每位老師綁定作業每一步記一筆，看大家卡在哪一步、哪步一直循環。
// 只記編號/流程/步驟/事件/環境，絕不記綁定碼/claim 明文（前端也不送）。
// 表 lazy 建（CREATE IF NOT EXISTS），不用先貼 SQL；同一步 60 秒內去重不洗版。
let bpLogReady = false;
async function ensureBindProgressLog(env) {
  if (bpLogReady) return true;
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS bind_progress_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT, flow TEXT, step TEXT,
      event TEXT, env TEXT, created_at INTEGER)`).run();
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_bpl_code_time ON bind_progress_log(code, created_at)').run();
    try { await env.DB.prepare('ALTER TABLE bind_progress_log ADD COLUMN step_no INTEGER').run(); } catch (_e) {}
    bpLogReady = true; return true;
  } catch (_e) { return false; }
}
const BP_TOKEN = /^[a-zA-Z0-9_-]{1,40}$/;
// 彈窗導航步號（p53）：1閱讀說明 2驗證LINE 3綁定編號 4上傳備份；舊 log 無 step_no 以步驟名推。
const BP_POPUP_STEP_NO = { shown: 1, 'line-login': 2, 'active-auth': 2, failed: 2, binding: 3, uploading: 4, done: 4 };
function bpStepNo(flow, step, raw) {
  const n = parseInt(raw, 10);
  if (n >= 1 && n <= 9) return n;
  if (flow === 'popup') return BP_POPUP_STEP_NO[step] || 0;
  if (flow === 'activeAuth') return 2;
  return 0;
}
async function bindProgressLog(req, env, body) {
  const code = normCode(body.code);
  const flow = S(body.flow).trim(), step = S(body.step).trim();
  const event = S(body.event).trim() || 'enter';
  const envStr = S(body.env).trim().slice(0, 60);
  const stepNo = bpStepNo(flow, step, body.stepNo);
  if (!BP_TOKEN.test(flow) || !BP_TOKEN.test(step) || !BP_TOKEN.test(event))
    return err(req, 'bad_params', '參數不正確', 400);
  if (!(await ensureBindProgressLog(env))) return err(req, 'internal', '系統忙碌', 500);
  const t = now();
  const last = await q1(env,
    'SELECT created_at FROM bind_progress_log WHERE code=? AND flow=? AND step=? AND event=? ORDER BY created_at DESC LIMIT 1',
    code, flow, step, event);
  if (last && t - Number(last.created_at) < 60_000)
    return json(req, { ok: true, deduped: true });
  const hour = await q1(env,
    'SELECT COUNT(*) AS n FROM bind_progress_log WHERE code=? AND created_at>?', code, t - 3600_000);
  if (hour && Number(hour.n) >= 300) return json(req, { ok: true, deduped: true, rateLimited: true });
  await env.DB.prepare(
    'INSERT INTO bind_progress_log (code,flow,step,event,env,created_at,step_no) VALUES (?,?,?,?,?,?,?)')
    .bind(code, flow, step, event, envStr, t, stepNo).run();
  return json(req, { ok: true });
}
// 主管彙總：每位老師目前步、停留、循環次數（同 flow/step 重複進入）、最近步驟。
// 權限照 coverage：ADMIN_TOKEN / S2_ADMIN_IDS / s2_mgrs 主管（區經理以上全店、以下本店）。
// 身分三路：LINE accessToken（LIFF）、編號+syncToken（已認領設備，index 在
// Safari/PWA/GitHub Pages 沒有 LIFF accessToken，靠這路）、TG Mini App initData。
// syncToken/TG 只給編號，再以該編號已綁 LINE uid 查主管身分。
const BP_LEVELS = ['實習副理','櫃台組長','副理','經理','區經理','執行長','網頁管理者'];
async function bindProgressSummary(req, env, body) {
  let scopeStore = null, isAdmin = false;
  if ((env.ADMIN_TOKEN && (req.headers.get('Authorization') === 'Bearer ' + env.ADMIN_TOKEN
      || body.adminToken === env.ADMIN_TOKEN))) isAdmin = true;
  else {
    let uid = await who(env, body);
    if (!uid) {
      const auth = await teacherAuth(env, body);
      if (auth && auth.code) uid = auth.uid || await boundUidByCode(env, auth.code);
    }
    if (!uid) return err(req, 'login_required',
      '此設備尚未認領，請先完成上方「認領此設備」（通知APP確認碼）後再載入', 401);
    const admins = S(env.S2_ADMIN_IDS).split(',').map(x => x.trim()).filter(Boolean);
    const mgr = await q1(env, 'SELECT level, store FROM s2_mgrs WHERE lineUserId=?', uid);
    const idx = mgr ? BP_LEVELS.indexOf(mgr.level) : -1;
    if (admins.includes(uid) || idx === 6) isAdmin = true;
    else if (idx >= 0) scopeStore = idx >= 4 ? null : (mgr.store || null);
    else return err(req, 'forbidden', '僅主管可查看綁定進度', 403);
  }
  if (!(await ensureBindProgressLog(env))) return err(req, 'internal', '系統忙碌', 500);
  const days = Math.min(30, Math.max(1, parseInt(body.days, 10) || 7));
  const since = now() - days * 86400_000;
  const rows = await qAll(env,
    'SELECT code,flow,step,event,env,created_at,step_no FROM bind_progress_log WHERE created_at>? ORDER BY created_at DESC LIMIT 5000', since);
  const storeRows = await qAll(env, 'SELECT code, store FROM staff_codes WHERE active=1');
  const storeOf = {}; for (const r of storeRows) storeOf[normCode(r.code)] = S(r.store);
  // 備份上傳與綁定是不同事件：未綁老師每日開 index 也會自動上傳（編號無差別信任），
  // 不能把「已上傳」讀成綁定流程第4步完成。彙總分開帶備份狀態（不露 uid）。
  const backupOf = {};
  try {
    const brows = await qAll(env,
      'SELECT code, year, updated_at, bound_line_user_id FROM personal_backups ORDER BY updated_at DESC');
    for (const r of brows) { const c = normCode(r.code);
      if (c && !backupOf[c]) backupOf[c] = { exists: true, year: Number(r.year) || null,
        updatedAt: Number(r.updated_at) || null, bound: !!r.bound_line_user_id }; }
  } catch (_e) {}
  const byCode = new Map();
  for (const r of rows) {
    const c = normCode(r.code) || '(未知)';
    if (!isAdmin && scopeStore && storeOf[c] !== scopeStore) continue;
    if (!byCode.has(c)) byCode.set(c, { code: c, store: storeOf[c] || '', events: [] });
    byCode.get(c).events.push(r);
  }
  const t = now();
  const teachers = [...byCode.values()].map(x => {
    const evs = x.events; // desc
    const cur = evs[0];
    const counts = {}, noOf = {};
    for (const e of evs) { const k = e.flow + '/' + e.step; counts[k] = (counts[k] || 0) + 1;
      noOf[k] = bpStepNo(e.flow, e.step, e.step_no); }
    const loops = Object.entries(counts).filter(([, n]) => n >= 3)
      .map(([k, n]) => ({ step: k, stepNo: noOf[k] || 0, count: n })).sort((a, b) => b.count - a.count);
    const done = cur.event === 'done' || cur.step === 'done';
    return { code: x.code, store: x.store, flow: cur.flow, step: cur.step, stepNo: bpStepNo(cur.flow, cur.step, cur.step_no), event: cur.event,
      env: cur.env || '', lastAt: Number(cur.created_at), stuckMs: done ? 0 : t - Number(cur.created_at),
      done, total: evs.length, loops,
      backup: backupOf[x.code] || { exists: false, year: null, updatedAt: null, bound: false },
      recent: evs.slice(0, 8).reverse().map(e => ({ flow: e.flow, step: e.step, stepNo: bpStepNo(e.flow, e.step, e.step_no), event: e.event, at: Number(e.created_at) })) }; // 軌跡舊→新，避免誤讀成倒退
  }).sort((a, b) => (b.loops.length - a.loops.length) || (b.stuckMs - a.stuckMs));
  const stepCounts = {}, stepNoOf = {};
  for (const x of teachers) { const k = x.flow + '/' + x.step; stepCounts[k] = (stepCounts[k] || 0) + 1; stepNoOf[k] = x.stepNo || 0; }
  return json(req, { ok: true, days, updatedAt: t, scopeStore: isAdmin ? null : scopeStore,
    teachers, currentSteps: Object.entries(stepCounts).map(([step, n]) => ({ step, stepNo: stepNoOf[step] || 0, teachers: n }))
      .sort((a, b) => b.teachers - a.teachers) });
}

// ---------- index 使用統計（Chuan 2026-12-26，p63）----------
// index 開啟記一筆（編號/店別/UA/瀏覽器/螢幕長寬），設定頁今日/昨日人次人數；
// 一般老師只看數字，主管展開明細（日期/早晚班/尖峰/每日/店別名單/裝置），
// 主管看本店、區經理以上全店。表 lazy 建，不用先貼 SQL。
let usageReady = false;
async function ensureUsageLog(env) {
  if (usageReady) return true;
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS index_open_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT, store TEXT, ua TEXT,
      browser TEXT, screen_w INTEGER, screen_h INTEGER, dpr REAL,
      env TEXT, theme TEXT, theme_default INTEGER, created_at INTEGER)`).run();
    // 既有表補主題欄（Chuan 2026-12-27）；已存在會丟錯，忽略
    try { await env.DB.prepare('ALTER TABLE index_open_log ADD COLUMN theme TEXT').run(); } catch (_e) {}
    try { await env.DB.prepare('ALTER TABLE index_open_log ADD COLUMN theme_default INTEGER').run(); } catch (_e) {}
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_iol_time ON index_open_log(created_at)').run();
    usageReady = true; return true;
  } catch (_e) { return false; }
}
async function usageOpen(req, env, body) {
  const code = normCode(body.code);
  if (!code) return json(req, { ok: true, skipped: true });
  if (!(await ensureUsageLog(env))) return err(req, 'internal', '系統忙碌', 500);
  const t = now();
  const last = await q1(env,
    'SELECT created_at FROM index_open_log WHERE code=? ORDER BY created_at DESC LIMIT 1', code);
  if (last && t - Number(last.created_at) < 60_000)
    return json(req, { ok: true, deduped: true });
  const info = await teacherInfo(env, code);
  const num = (v, mx) => { const n = Math.round(Number(v) || 0); return n > 0 && n <= mx ? n : 0; };
  const theme = ['snow', 'card', 'classic'].includes(S(body.theme)) ? S(body.theme) : 'snow';
  await env.DB.prepare(
    'INSERT INTO index_open_log (code,store,ua,browser,screen_w,screen_h,dpr,env,theme,theme_default,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(code, info ? info.store : S(body.store).slice(0, 30),
      S(req.headers.get('User-Agent') || body.ua).slice(0, 300),
      S(body.browser).slice(0, 60), num(body.screenW, 10000), num(body.screenH, 10000),
      Math.min(10, Math.max(0, Number(body.dpr) || 0)), S(body.env).slice(0, 60),
      theme, body.themeDefault ? 1 : 0, t).run();
  return json(req, { ok: true });
}

// ---------- 啟動漏斗（Chuan 2026-12-27）----------
// 啟動後卡在哪：1 登入 LINE（歡迎頁）2 填編號+免責 3 進主畫面。
// 登入前尚無編號，以裝置匿名 ID（前端 localStorage 隨機值）計人數；
// 只記階段/編號(已知時)/環境，不記 LINE uid。表 lazy 建。
let funnelReady = false;
async function ensureFunnelLog(env) {
  if (funnelReady) return true;
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS startup_funnel_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, device_id TEXT, stage TEXT,
      code TEXT, env TEXT, created_at INTEGER)`).run();
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sfl_time ON startup_funnel_log(created_at)').run();
    funnelReady = true; return true;
  } catch (_e) { return false; }
}
async function startupLog(req, env, body) {
  const stage = S(body.stage).trim();
  const deviceId = S(body.deviceId).trim().slice(0, 80);
  if (!['login', 'form', 'main'].includes(stage) || !/^[A-Za-z0-9_-]{8,80}$/.test(deviceId))
    return err(req, 'bad_params', '參數不正確', 400);
  if (!(await ensureFunnelLog(env))) return err(req, 'internal', '系統忙碌', 500);
  const t = now();
  const last = await q1(env,
    'SELECT stage, created_at FROM startup_funnel_log WHERE device_id=? ORDER BY created_at DESC, id DESC LIMIT 1', deviceId);
  if (last && last.stage === stage && t - Number(last.created_at) < 3600_000)
    return json(req, { ok: true, deduped: true });
  const hour = await q1(env,
    'SELECT COUNT(*) AS n FROM startup_funnel_log WHERE device_id=? AND created_at>?', deviceId, t - 3600_000);
  if (hour && Number(hour.n) >= 60) return json(req, { ok: true, deduped: true, rateLimited: true });
  await env.DB.prepare(
    'INSERT INTO startup_funnel_log (device_id,stage,code,env,created_at) VALUES (?,?,?,?,?)')
    .bind(deviceId, stage, normCode(body.code), S(body.env).slice(0, 60), t).run();
  return json(req, { ok: true });
}
// 近 7 日：reached=到達該階段人數（不重複裝置），current=目前停在該階段人數
// （每裝置以最後一筆為準；login/form 即卡住，main 即已進主畫面）。
async function funnelStats(env) {
  const empty = { days: 7, reached: { login: 0, form: 0, main: 0 },
    current: { login: 0, form: 0, main: 0 }, today: { login: 0, form: 0, main: 0 } };
  if (!(await ensureFunnelLog(env))) return empty;
  const since = now() - 7 * 86400_000;
  const rows = await qAll(env,
    'SELECT device_id,stage,created_at FROM startup_funnel_log WHERE created_at>? ORDER BY created_at ASC, id ASC LIMIT 20000', since);
  const reached = { login: new Set(), form: new Set(), main: new Set() };
  const todaySet = { login: new Set(), form: new Set(), main: new Set() };
  const latest = new Map(); const today = todayTp();
  for (const r of rows) {
    if (!reached[r.stage]) continue;
    reached[r.stage].add(r.device_id); latest.set(r.device_id, r.stage);
    if (tpDateOf(Number(r.created_at)) === today) todaySet[r.stage].add(r.device_id);
  }
  const current = { login: 0, form: 0, main: 0 };
  for (const st of latest.values()) current[st]++;
  const n = o => ({ login: o.login.size, form: o.form.size, main: o.main.size });
  return { days: 7, reached: n(reached), current, today: n(todaySet) };
}
const tpDateOf = ms => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
const tpHourOf = ms => new Date(ms + 8 * 3600_000).getUTCHours();
const tpTimeOf = ms => new Date(ms + 8 * 3600_000).toISOString().slice(11, 16);
async function usageStats(req, env, body) {
  if (!(await ensureUsageLog(env))) return err(req, 'internal', '系統忙碌', 500);
  // 身分三路同 bind-progress summary；查不到身分只給今日/昨日數字（不露明細）
  let uid = await who(env, body);
  if (!uid) {
    const auth = await teacherAuth(env, body);
    if (auth && auth.code) uid = auth.uid || await boundUidByCode(env, auth.code);
  }
  let mgr = false, scopeStore = null;
  if (env.ADMIN_TOKEN && (req.headers.get('Authorization') === 'Bearer ' + env.ADMIN_TOKEN
      || body.adminToken === env.ADMIN_TOKEN)) mgr = true;
  else if (uid) {
    const admins = S(env.S2_ADMIN_IDS).split(',').map(x => x.trim()).filter(Boolean);
    const m = await q1(env, 'SELECT level, store FROM s2_mgrs WHERE lineUserId=?', uid);
    const idx = m ? BP_LEVELS.indexOf(m.level) : -1;
    if (admins.includes(uid) || idx === 6) mgr = true;
    else if (idx >= 0) { mgr = true; scopeStore = idx >= 4 ? null : (m.store || null); }
  }
  const today = todayTp(), yesterday = addDays(today, -1);
  const since = Date.parse(addDays(today, -40) + 'T00:00:00Z') - 8 * 3600_000;
  const rows = await qAll(env,
    'SELECT code,store,ua,browser,screen_w,screen_h,dpr,env,theme,theme_default,created_at FROM index_open_log WHERE created_at>? ORDER BY created_at ASC LIMIT 20000', since);
  const agg = list => ({ pv: list.length, uv: new Set(list.map(r => normCode(r.code))).size });
  const byDate = d => rows.filter(r => tpDateOf(Number(r.created_at)) === d);
  const out = { ok: true, mgr, today: agg(byDate(today)), yesterday: agg(byDate(yesterday)) };
  if (!mgr) return json(req, out);
  const date = isDate(body.date) && body.date <= today ? body.date : today;
  const scoped = rows.filter(r => !scopeStore || S(r.store) === scopeStore);
  const dayRows = scoped.filter(r => tpDateOf(Number(r.created_at)) === date);
  // 早晚班/櫃台：s2_users role+shift（查不到歸未分）
  const segOf = {};
  for (const u of await qAll(env, 'SELECT code, role, shift FROM s2_users')) {
    const c = normCode(u.code); if (!c) continue;
    segOf[c] = S(u.role) !== 'teacher' ? 'counter'
      : S(u.shift) === 'early' || S(u.shift).indexOf('早') === 0 ? 'early'
      : S(u.shift) === 'late' || S(u.shift).indexOf('晚') === 0 ? 'late' : 'other';
  }
  const shift = {};
  for (const k of ['early', 'late', 'counter', 'other'])
    shift[k] = agg(dayRows.filter(r => (segOf[normCode(r.code)] || 'other') === k));
  const hoursOf = list => { const h = Array(24).fill(0);
    for (const r of list) h[tpHourOf(Number(r.created_at))]++; return h; };
  const month = date.slice(0, 7), dim = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();
  const days = [];
  for (let d = 1; d <= dim; d++)
    days.push(agg(scoped.filter(r => tpDateOf(Number(r.created_at)) === month + '-' + String(d).padStart(2, '0'))));
  const storeMap = new Map();
  for (const r of dayRows) {
    const st = S(r.store) || '未分店', c = normCode(r.code);
    if (!storeMap.has(st)) storeMap.set(st, new Map());
    const pm = storeMap.get(st);
    if (!pm.has(c)) pm.set(c, { code: c, count: 0, times: [], ua: '', browser: '', screenW: 0, screenH: 0, dpr: 0, env: '', theme: '', themeDefault: false });
    const p = pm.get(c); p.count++; p.times.push(tpTimeOf(Number(r.created_at)));
    p.ua = S(r.ua); p.browser = S(r.browser); p.screenW = Number(r.screen_w) || 0;
    p.screenH = Number(r.screen_h) || 0; p.dpr = Number(r.dpr) || 0; p.env = S(r.env);
    p.theme = S(r.theme); p.themeDefault = !!Number(r.theme_default);
  }
  const stores = [...storeMap.entries()].map(([store, pm]) => {
    const people = [...pm.values()].sort((a, b) => Number(a.code) - Number(b.code));
    return { store, pv: people.reduce((a, p) => a + p.count, 0), uv: people.length, people };
  }).sort((a, b) => b.pv - a.pv);
  return json(req, { ...out, funnel: await funnelStats(env), date, scopeLabel: scopeStore || '全店', scopeStore,
    day: agg(dayRows), shift, hoursDay: hoursOf(dayRows),
    hours30: hoursOf(scoped.filter(r => tpDateOf(Number(r.created_at)) > addDays(date, -30)
      && tpDateOf(Number(r.created_at)) <= date)),
    days, month, stores });
}


// ---------- Discord 通知（老師自建，非店家官方；Chuan 2026-12-27）----------
// 流程：設定頁產生專屬邀請連結（state 一次性附編號參數，10 分鐘）→ 老師授權
// identify+guilds.join → callback 換 token、bot 把老師拉進伺服器、開私人頻道
// （只有本人+管理者+bot 看得到）→ 客人預約發到私人頻道並 @ 老師（與 TG 並行）。
// 一次性連結只能加入伺服器，辨識編號靠 state 參數（Chuan 確認）。
// 表 teacher_discord lazy 建，不用先貼 SQL。
const DISCORD_REDIRECT = 'https://app.massage122-tw.workers.dev/api/discord/callback';
const DC_VIEW = 1024, DC_SEND = 2048, DC_HISTORY = 65536, DC_EMBED = 16384;
let dcTableReady = false;
async function ensureDiscordTable(env) {
  if (dcTableReady) return true;
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS teacher_discord (
      code TEXT PRIMARY KEY, discord_user_id TEXT, username TEXT,
      channel_id TEXT, bound_at INTEGER, updated_at INTEGER)`).run();
    dcTableReady = true; return true;
  } catch (_e) { return false; }
}
const discordConfigured = env => !!(env.DISCORD_APPLICATION_ID && env.DISCORD_CLIENT_SECRET
  && env.DISCORD_BOT_TOKEN && env.DISCORD_GUILD_ID);
async function discordApi(env, path, opts = {}) {
  try {
    const r = await fetch('https://discord.com/api/v10' + path, {
      method: opts.method || 'GET',
      headers: { Authorization: 'Bot ' + env.DISCORD_BOT_TOKEN,
        'Content-Type': 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined });
    const data = r.status === 204 ? null : await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  } catch (_e) { return { ok: false, status: 0, data: null }; }
}
async function ensurePrivateChannel(env, code, userId, existingId) {
  if (existingId) {
    const cur = await discordApi(env, '/channels/' + existingId);
    if (cur.ok && cur.data && cur.data.id) {
      if (S(cur.data.name) !== `${code}-通知頻道`)
        await discordApi(env, '/channels/' + existingId,
          { method: 'PATCH', body: { name: `${code}-通知頻道` } });
      return existingId;
    }
  }
  const allow = String(DC_VIEW | DC_SEND | DC_HISTORY | DC_EMBED);
  const overwrites = [
    { id: S(env.DISCORD_GUILD_ID), type: 0, deny: String(DC_VIEW) },
    { id: S(userId), type: 1, allow },
  ];
  if (env.DISCORD_APPLICATION_ID)
    overwrites.push({ id: S(env.DISCORD_APPLICATION_ID), type: 1, allow: String(DC_VIEW | DC_SEND | DC_HISTORY | DC_EMBED | 16) });
  const r = await discordApi(env, `/guilds/${env.DISCORD_GUILD_ID}/channels`, {
    method: 'POST',
    body: { name: `${code}-通知頻道`, type: 0,
      topic: `${code} 號老師私人預約通知（老師自建通知，非店家官方帳號）`,
      permission_overwrites: overwrites } });
  return r.ok && r.data && r.data.id ? S(r.data.id) : '';
}
const DC_STORES = ['龍山寺店', '東門店', '古亭店', '公館店'];
const dcStoreChannel = store => S(store).replace(/店$/, '') + '討論區';
const dcStoreMgrChannel = store => S(store).replace(/店$/, '') + '主管討論區';
const dcStoreMgrRole = store => S(store).replace(/店$/, '') + '主管';
// 討論區依店家 4 個（Chuan 2026-12-27）：每店一個身分組＋討論頻道（龍山寺討論區…），
// 頻道只給該店身分組看，不同身分進不同店；公告/問題回報全員共同。
async function ensureStoreDiscussions(env) {
  const out = {}, chanByName = {}, created = [];
  const [rolesR, chansR] = await Promise.all([
    discordApi(env, `/guilds/${env.DISCORD_GUILD_ID}/roles`),
    discordApi(env, `/guilds/${env.DISCORD_GUILD_ID}/channels`)]);
  const roles = rolesR.ok && Array.isArray(rolesR.data) ? rolesR.data : [];
  const chans = chansR.ok && Array.isArray(chansR.data) ? chansR.data : [];
  const chanNames = new Set(chans.map(c => S(c.name)));
  for (const c of chans) if (c.id) chanByName[S(c.name)] = S(c.id);
  // 類別整理（Chuan 2026-12-27）：分店討論區移「分店」類別、主管頻道移「主管」類別
  const ensureCategory = async name => {
    const ex = chans.find(c => S(c.name) === name && Number(c.type) === 4);
    if (ex) return S(ex.id);
    const cr = await discordApi(env, `/guilds/${env.DISCORD_GUILD_ID}/channels`,
      { method: 'POST', body: { name, type: 4 } });
    if (cr.ok && cr.data && cr.data.id) { created.push(name + '類別'); return S(cr.data.id); }
    return '';
  };
  const storeCatId = await ensureCategory('分店');
  const mgrCatId = await ensureCategory('主管');
  const ensureChannel = async (name, topic, overwrites, parentId) => {
    const ex = chans.find(c => S(c.name) === name && Number(c.type) !== 4);
    if (ex) {
      await discordApi(env, '/channels/' + ex.id, { method: 'PATCH',
        body: { name, permission_overwrites: overwrites,
          ...(parentId ? { parent_id: parentId } : {}) } });
      chanByName[name] = S(ex.id); return S(ex.id);
    }
    const cr = await discordApi(env, `/guilds/${env.DISCORD_GUILD_ID}/channels`, {
      method: 'POST', body: { name, type: 0, topic, permission_overwrites: overwrites,
        ...(parentId ? { parent_id: parentId } : {}) } });
    if (cr.ok && cr.data && cr.data.id) {
      chanByName[name] = S(cr.data.id); created.push(name); return S(cr.data.id);
    }
    return '';
  };
  // 全員頻道（Chuan 2026-12-27）：更新記錄全員可見不可討論（唯讀），
  // 我有問題/綜合大廳全員可討論；公告/問題回報維持共同。
  const readOnlyOverwrites = [{ id: S(env.DISCORD_GUILD_ID), type: 0,
    allow: String(DC_VIEW | DC_HISTORY), deny: String(DC_SEND) }];
  if (env.DISCORD_APPLICATION_ID)
    readOnlyOverwrites.push({ id: S(env.DISCORD_APPLICATION_ID), type: 1,
      allow: String(DC_VIEW | DC_SEND | DC_HISTORY | DC_EMBED) });
  const existingUpdate = chans.find(c => S(c.name) === '更新記錄');
  if (existingUpdate)
    await discordApi(env, '/channels/' + existingUpdate.id,
      { method: 'PATCH', body: { permission_overwrites: readOnlyOverwrites } });
  for (const [name, topic, overwrites] of [
    ['公告', '系統更新與重要通知', null],
    ['問題回報', '使用問題回報', null],
    ['更新記錄', '系統更新記錄（全員可見、不可討論）', readOnlyOverwrites],
    ['我有問題', '有問題在這裡問，全員可討論', null],
    ['綜合大廳', '全員綜合討論大廳', null],
  ])
    if (!chanNames.has(name)) {
      const cr = await discordApi(env, `/guilds/${env.DISCORD_GUILD_ID}/channels`,
        { method: 'POST', body: { name, type: 0, topic,
          ...(overwrites ? { permission_overwrites: overwrites } : {}) } });
      if (cr.ok && cr.data && cr.data.id) { chanByName[name] = S(cr.data.id); created.push(name); }
    }
  // 主管人員提供意見討論區（Chuan 2026-12-27）：各分店主管可進，主管身分組才看得到
  let mgrRole = roles.find(r => S(r.name) === '主管');
  if (!mgrRole) {
    const rr = await discordApi(env, `/guilds/${env.DISCORD_GUILD_ID}/roles`,
      { method: 'POST', body: { name: '主管', mentionable: false } });
    mgrRole = rr.ok ? rr.data : null;
  }
  const managerRoleId = mgrRole && mgrRole.id ? S(mgrRole.id) : '';
  if (managerRoleId) {
    const allow = String(DC_VIEW | DC_SEND | DC_HISTORY | DC_EMBED);
    const overwrites = [
      { id: S(env.DISCORD_GUILD_ID), type: 0, deny: String(DC_VIEW) },
      { id: managerRoleId, type: 0, allow }];
    if (env.DISCORD_APPLICATION_ID)
      overwrites.push({ id: S(env.DISCORD_APPLICATION_ID), type: 1, allow });
    const existingMgr = chans.find(c => ['主管人員提供意見討論區', '主管討論區', '管理討論群'].includes(S(c.name)));
    if (existingMgr && S(existingMgr.name) !== '主管人員提供意見討論區')
      chans.push({ ...existingMgr, name: '主管人員提供意見討論區' });
    await ensureChannel('主管人員提供意見討論區',
      '各分店主管人員提供意見討論區（老師自建通知，非店家官方帳號）', overwrites, mgrCatId);
  }
  const mgrRoles = {};
  for (const store of DC_STORES) {
    let role = roles.find(r => S(r.name) === store);
    if (!role) {
      const rr = await discordApi(env, `/guilds/${env.DISCORD_GUILD_ID}/roles`,
        { method: 'POST', body: { name: store, mentionable: false } });
      role = rr.ok ? rr.data : null;
    }
    if (!role || !role.id) continue;
    out[store] = S(role.id);
    const allow = String(DC_VIEW | DC_SEND | DC_HISTORY | DC_EMBED);
    const overwritesFor = roleId => {
      const ow = [
        { id: S(env.DISCORD_GUILD_ID), type: 0, deny: String(DC_VIEW) },
        { id: S(roleId), type: 0, allow }];
      if (env.DISCORD_APPLICATION_ID)
        ow.push({ id: S(env.DISCORD_APPLICATION_ID), type: 1, allow });
      return ow;
    };
    await ensureChannel(dcStoreChannel(store),
      `${store}老師討論區：需求、新功能與問題（老師自建通知，非店家官方帳號）`,
      overwritesFor(role.id), storeCatId);
    // 各店主管討論區（Chuan 2026-12-27，如龍山寺主管討論區）：該店主管專屬身分組才看得到
    let mgrRole2 = roles.find(r => S(r.name) === dcStoreMgrRole(store));
    if (!mgrRole2) {
      const rr = await discordApi(env, `/guilds/${env.DISCORD_GUILD_ID}/roles`,
        { method: 'POST', body: { name: dcStoreMgrRole(store), mentionable: false } });
      mgrRole2 = rr.ok ? rr.data : null;
    }
    if (mgrRole2 && mgrRole2.id) {
      mgrRoles[store] = S(mgrRole2.id);
      await ensureChannel(dcStoreMgrChannel(store),
        `${store}主管討論區（老師自建通知，非店家官方帳號）`,
        overwritesFor(mgrRole2.id), mgrCatId);
    }
  }
  // 類別本身權限：分店類別給各店身分組、主管類別給主管身分組，一般人看不到空類別
  const catOverwrites = roleIds => {
    const ow = [{ id: S(env.DISCORD_GUILD_ID), type: 0, deny: String(DC_VIEW) },
      ...roleIds.filter(Boolean).map(id => ({ id: S(id), type: 0, allow: String(DC_VIEW) }))];
    if (env.DISCORD_APPLICATION_ID)
      ow.push({ id: S(env.DISCORD_APPLICATION_ID), type: 1, allow: String(DC_VIEW | DC_SEND) });
    return ow;
  };
  if (storeCatId)
    await discordApi(env, '/channels/' + storeCatId, { method: 'PATCH',
      body: { permission_overwrites: catOverwrites(Object.values(out)) } });
  if (mgrCatId && managerRoleId)
    await discordApi(env, '/channels/' + mgrCatId, { method: 'PATCH',
      body: { permission_overwrites: catOverwrites([managerRoleId]) } });
  return { roles: out, managerRoleId, managerRolesByStore: mgrRoles,
    categories: { store: storeCatId, manager: mgrCatId },
    channels: chanByName, created };
}
// 主管身分（以已綁 LINE uid 查 s2_mgrs）：level 為職稱（副理/經理…），
// S2_ADMIN_IDS 管理者視為主管（無職稱時暱稱不加）。
async function discordManagerInfo(env, code) {
  try {
    const uid = await boundUidByCode(env, code);
    if (!uid) return { isManager: false, isAdmin: false, level: '', store: '' };
    const admins = S(env.S2_ADMIN_IDS).split(',').map(x => x.trim()).filter(Boolean);
    const mgr = await q1(env, 'SELECT level, store FROM s2_mgrs WHERE lineUserId=?', uid);
    const level = mgr && BP_LEVELS.includes(S(mgr.level)) ? S(mgr.level) : '';
    return { isManager: admins.includes(uid) || !!level, isAdmin: admins.includes(uid), level,
      store: mgr ? S(mgr.store) : '' };
  } catch (_e) { return { isManager: false, isAdmin: false, level: '', store: '' }; }
}
// 暱稱（Chuan 2026-12-27）：店家 編號，主管再加職稱，如「龍山寺 122」「古亭 196 副理」
const dcNickname = (store, code, level) =>
  [S(store).replace(/店$/, ''), normCode(code), S(level)].filter(Boolean).join(' ').slice(0, 32);
// 老師可進的店：本店；區經理以上/管理者全店
async function discordStoresFor(env, code, store, mgrInfo) {
  const mine = DC_STORES.includes(S(store)) ? [S(store)] : [];
  const info = mgrInfo || await discordManagerInfo(env, code);
  const idx = BP_LEVELS.indexOf(info.level);
  if (info.isAdmin || idx >= 4) return [...DC_STORES];
  return mine;
}

// 先建共同頻道＋發伺服器建立通知（Chuan 2026-12-27：不等第一位老師綁定，
// 先建更新記錄等頻道並在更新記錄新增一筆，驗證 bot 能運作）。
// 管理者可 POST /api/discord/setup-channels 手動觸發；另外首次 health 檢查
// 自動做一次（D1 標記防重複發），之後 health 只回狀態不重發。
let dcSetupReady = false;
async function ensureDiscordSetupTable(env) {
  if (dcSetupReady) return true;
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS discord_setup_state (
      key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)`).run();
    dcSetupReady = true; return true;
  } catch (_e) { return false; }
}
const DC_SETUP_TEXT = '📣 伺服器建立通知\n' +
  '老點預約討論區已建立（老師自建通知用途，非店家官方帳號）。\n' +
  '頻道：#公告、#更新記錄（全員可見、不可討論）、#我有問題、#綜合大廳、#問題回報，' +
  '以及「分店」類別下的各店討論區（龍山寺／東門／古亭／公館，依店別加入）、' +
  '「主管」類別下的 #主管人員提供意見討論區與各店主管討論區（如 #龍山寺主管討論區，該店主管可進）。\n' +
  '老師完成 Discord 綁定後，系統會自動開你的「編號-通知頻道」私人頻道，客人預約會通知到那裡。';
async function discordSetupChannels(env, announce) {
  if (!discordConfigured(env)) return { ok: false, error: 'discord_not_configured' };
  const setup = await ensureStoreDiscussions(env);
  const { channels, created } = setup;
  // 既有已綁定老師同步身分組（新類別/各店主管討論區不用重新綁定）
  await ensureDiscordTable(env);
  const bound = await qAll(env,
    'SELECT code, discord_user_id FROM teacher_discord WHERE discord_user_id IS NOT NULL');
  for (const row of bound) {
    const code = normCode(row.code), userId = S(row.discord_user_id);
    if (!code || !userId) continue;
    const mgrInfo = await discordManagerInfo(env, code);
    const info = await teacherInfo(env, code);
    const myStore = (info && info.store) || mgrInfo.store;
    const myStores = await discordStoresFor(env, code, myStore, mgrInfo);
    const setRole = (roleId, on) => roleId && discordApi(env,
      `/guilds/${env.DISCORD_GUILD_ID}/members/${userId}/roles/${roleId}`,
      { method: on ? 'PUT' : 'DELETE' });
    for (const store of DC_STORES) {
      await setRole(setup.roles[store], myStores.includes(store));
      await setRole(setup.managerRolesByStore[store],
        mgrInfo.isManager && myStores.includes(store));
    }
    await setRole(setup.managerRoleId, mgrInfo.isManager);
  }
  const updateId = channels['更新記錄'] || '';
  let posted = false;
  if (updateId)
    posted = await discordSend(env, updateId, S(announce).trim() || DC_SETUP_TEXT);
  return { ok: !!updateId && posted, created,
    channels: Object.keys(channels).filter(n =>
      ['公告', '問題回報', '更新記錄', '我有問題', '綜合大廳', '主管人員提供意見討論區'].includes(n)
      || n.endsWith('討論區')),
    postedTo: posted ? '更新記錄' : '' };
}
async function discordSetupOnce(env) {
  if (!(await ensureDiscordSetupTable(env))) return null;
  const row = await q1(env,
    "SELECT value FROM discord_setup_state WHERE key='channels_setup_v3'").catch(() => null);
  if (row) return { done: true, at: Number(row.value) || null };
  const r = await discordSetupChannels(env);
  if (r.ok)
    await env.DB.prepare(`INSERT INTO discord_setup_state (key,value,updated_at)
      VALUES ('channels_setup_v3',?,?) ON CONFLICT(key) DO UPDATE SET
      value=excluded.value, updated_at=excluded.updated_at`)
      .bind(String(now()), now()).run().catch(() => null);
  return { done: r.ok, ...r };
}
async function discordSend(env, channelId, content, userId) {
  const r = await discordApi(env, `/channels/${channelId}/messages`, {
    method: 'POST',
    body: { content: String(content).slice(0, 1900),
      allowed_mentions: userId ? { users: [S(userId)] } : { parse: [] } } });
  return r.ok;
}
export async function notifyTeacherDiscord(env, code, text) {
  if (!discordConfigured(env)) return false;
  await ensureDiscordTable(env);
  const row = await q1(env, 'SELECT * FROM teacher_discord WHERE code=?', normCode(code));
  if (!row || !row.discord_user_id) return false;
  const content = `<@${row.discord_user_id}>\n${text}`;
  if (row.channel_id && await discordSend(env, row.channel_id, content, row.discord_user_id))
    return true;
  // 頻道被刪：重建私人頻道再送一次
  const ch = await ensurePrivateChannel(env, normCode(code), row.discord_user_id, '');
  if (!ch) return false;
  await env.DB.prepare('UPDATE teacher_discord SET channel_id=?, updated_at=? WHERE code=?')
    .bind(ch, now(), normCode(code)).run().catch(() => null);
  return discordSend(env, ch, content, row.discord_user_id);
}

// ---------- Discord 登記按鈕（p70）＋客人 Flex 通知 ----------
const DC_WD = ['週日','週一','週二','週三','週四','週五','週六'];
const dcDateLabel = date => { const p = S(date).split('-');
  return p.length === 3 ? `${Number(p[1])}/${Number(p[2])} ${DC_WD[weekday(date)]}` : S(date); };
const bookingReplyLabel = b => b.status === 'handled' ? '✅ 已成立預約'
  : b.status === 'rejected' ? '❌ 已婉拒（不可以）'
  : b.status === 'suggested' ? '🕐 已建議其他時間，等待客人回覆'
  : b.status === 'cancelled' ? '⚪ 已取消' : '⏳ 等待老師確認';
function bookingDiscordPayload(env, b, userId) {
  const color = b.status === 'handled' ? 0x06c755 : b.status === 'rejected' ? 0xe53935
    : b.status === 'suggested' ? 0x7c3aed : b.status === 'cancelled' ? 0x9aa7b1 : 0xf5c542;
  const opts = parseSuggested(b);
  const fields = [
    { name: '客人', value: `${S(b.guest_name) || '客人'}${b.phone ? '・' + S(b.phone) : ''}`, inline: true },
    { name: '登記時段', value: `${dcDateLabel(b.date)} ${S(b.time)}`, inline: true },
    { name: '項目', value: S(b.item) || '-', inline: true },
  ];
  if (b.note) fields.push({ name: '備註', value: S(b.note).slice(0, 300) });
  if (b.status === 'suggested' && opts.length)
    fields.push({ name: '建議時間', value: opts.map(o => `${dcDateLabel(o.date)} ${o.time}`).join('／') });
  if (b.suggested_note) fields.push({ name: '給客人的話', value: S(b.suggested_note).slice(0, 300) });
  fields.push({ name: '狀態', value: bookingReplyLabel(b)
    + (b.guest_reply === 'accepted' ? '（客人已確認新時間）'
      : b.guest_reply === 'declined_suggestions' ? '（客人表示建議時間都不行）'
      : b.guest_reply === 'cancelled' ? '（客人取消）' : '') });
  const btn = (style, label, action) => ({ type: 2, style, label, custom_id: `bk:${action}:${b.id}` });
  const locked = b.guest_reply === 'accepted' || b.guest_reply === 'cancelled';
  const components = locked ? [] : b.status === 'pending'
    ? [{ type: 1, components: [btn(3, '✅ 可以', 'ok'), btn(4, '❌ 不可以', 'no')] },
       { type: 1, components: [btn(1, '🕐 建議其他時間', 'sug')] }]
    : [{ type: 1, components: [btn(2, '↩️ 改回覆', 'change')] }];
  return { content: userId ? `<@${userId}> 🔴 新預約需求（登記，先跟櫃台確認，再點按鈕回覆客人）` : '🔴 新登記需求',
    embeds: [{ title: `📋 ${normCode(b.teacher_code)} 號老師・客人登記`, color, fields,
      footer: { text: '老師自建通知，非店家官方帳號；客人回覆內容在登記頁查看' } }],
    components, allowed_mentions: userId ? { users: [S(userId)] } : { parse: [] } };
}
async function discordSendPayload(env, channelId, payload) {
  const r = await discordApi(env, `/channels/${channelId}/messages`, { method: 'POST', body: payload });
  return r.ok && r.data && r.data.id ? S(r.data.id) : '';
}
async function discordEditBookingMessage(env, b) {
  if (!discordConfigured(env) || !b.discord_channel_id || !b.discord_message_id) return false;
  await ensureDiscordTable(env);
  const row = await q1(env, 'SELECT discord_user_id FROM teacher_discord WHERE code=?', normCode(b.teacher_code));
  const r = await discordApi(env,
    `/channels/${b.discord_channel_id}/messages/${b.discord_message_id}`,
    { method: 'PATCH', body: bookingDiscordPayload(env, b, row && row.discord_user_id) });
  return r.ok;
}
export async function notifyTeacherDiscordBooking(env, booking) {
  if (!discordConfigured(env) || !booking) return false;
  await ensureDiscordTable(env); await ensureBookingReplyColumns(env);
  const code = normCode(booking.teacher_code);
  const row = await q1(env, 'SELECT * FROM teacher_discord WHERE code=?', code);
  if (!row || !row.discord_user_id) return false;
  let channelId = S(row.channel_id);
  let messageId = channelId
    ? await discordSendPayload(env, channelId, bookingDiscordPayload(env, booking, row.discord_user_id)) : '';
  if (!messageId) { // 頻道被刪：重建再送
    channelId = await ensurePrivateChannel(env, code, row.discord_user_id, '');
    if (!channelId) return false;
    await env.DB.prepare('UPDATE teacher_discord SET channel_id=?, updated_at=? WHERE code=?')
      .bind(channelId, now(), code).run().catch(() => null);
    messageId = await discordSendPayload(env, channelId, bookingDiscordPayload(env, booking, row.discord_user_id));
  }
  if (!messageId) return false;
  await env.DB.prepare('UPDATE bookings SET discord_channel_id=?, discord_message_id=? WHERE id=?')
    .bind(channelId, messageId, booking.id).run().catch(() => null);
  return true;
}
// 建議時間解析：老師填「今天 18:00 或 19:30」「明天 18:00」「12/28 19:30」皆可，最多 4 個。
export function parseSuggestedOptions(text, booking) {
  const raw = S(text).slice(0, 300);
  const out = [], seen = new Set(); let lastDate = '';
  const re = /(?:(今天|明天|後天)|(\d{4})[-/](\d{1,2})[-/](\d{1,2})|(\d{1,2})[/-](\d{1,2}))?\s*(上午|早上|中午|下午|晚上|晚間)?\s*(\d{1,2})[:：]([0-5]\d)/g;
  let m;
  while ((m = re.exec(raw)) && out.length < 4) {
    let date = lastDate || S(booking && booking.date) || todayTp();
    if (m[1]) date = addDays(todayTp(), m[1] === '明天' ? 1 : m[1] === '後天' ? 2 : 0);
    else if (m[2]) date = `${m[2]}-${String(m[3]).padStart(2, '0')}-${String(m[4]).padStart(2, '0')}`;
    else if (m[5]) {
      const y = Number(todayTp().slice(0, 4));
      date = `${y}-${String(m[5]).padStart(2, '0')}-${String(m[6]).padStart(2, '0')}`;
      if (date < todayTp()) date = `${y + 1}-${date.slice(5)}`;
    }
    let hh = Number(m[8]); const mm = m[9];
    if (['下午','晚上','晚間'].includes(m[7]) && hh < 12) hh += 12;
    if (m[7] === '中午' && hh < 11) hh += 12;
    if (hh > 23 || !['00','30'].includes(mm)) continue;
    const time = String(hh).padStart(2, '0') + ':' + mm;
    if (!isDate(date) || date < todayTp() || date > addDays(todayTp(), 60)) continue;
    lastDate = date;
    const key = date + ' ' + time;
    if (!seen.has(key)) { seen.add(key); out.push({ date, time }); }
  }
  return out;
}
// 客人 Flex 通知只送一則（算 1 則額度）：Flex 送出不能改，內容與建議時間在 LIFF 我的登記看。
async function notifyGuestOaFlex(env, b, kind) {
  const uid = S(b.guest_line_uid);
  if (!uid || uid.startsWith('dev:')) return false;
  await ensureOaTables(env);
  const code = normCode(b.teacher_code);
  const oa = await q1(env, `SELECT * FROM teacher_oa WHERE code=? AND status='active'`, code);
  if (!oa) return false;
  const guest = await q1(env, 'SELECT ack_at FROM oa_guests WHERE teacher_code=? AND guest_uid=?', code, uid);
  if (!guest || !guest.ack_at) return false;
  const token = await oaDecrypt(env, oa.token_enc), secret = await oaDecrypt(env, oa.secret_enc);
  if (!token || !secret) return false;
  const link = 'https://app.massage122-tw.workers.dev/booking2.html?code=' + code
    + '&view=mine&oaGuest=' + encodeURIComponent(await oaGuestToken(secret, code, uid));
  const conf = {
    ok: ['✅ 登記已成立預約', '#06a94b', `${dcDateLabel(b.date)} ${S(b.time)}・${S(b.item)}`],
    no: ['❌ 這次時段無法成立', '#e53935', '老師已回覆，詳情請點下方查看。'],
    suggest: ['🕐 老師建議其他時間', '#7c3aed', '請點下方查看建議時間並確認，內容以登記頁為準。'],
    cancelled: ['⚪ 登記已取消', '#7d8b96', '這筆登記已取消，詳情請點下方查看。'],
  }[kind] || ['📋 登記狀態更新', '#0077d6', '請點下方查看最新狀態。'];
  const flex = { type: 'flex', altText: conf[0] + '，點開查看我的登記',
    contents: { type: 'bubble', body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'lg', contents: [
      { type: 'text', text: conf[0], weight: 'bold', size: 'lg', color: conf[1], wrap: true },
      { type: 'text', text: `${code} 號老師（老師自建帳號，非公司官方帳號）`, size: 'sm', color: '#888888', wrap: true },
      { type: 'text', text: conf[2], size: 'md', wrap: true },
      { type: 'text', text: '🚫 等不及進線公司時，請不要說您有 LINE 登記／LINE 預約，因為公司看不到。',
        size: 'sm', color: '#b45309', wrap: true },
    ] }, footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [
      { type: 'button', style: 'primary', color: conf[1], height: 'sm',
        action: { type: 'uri', label: '查看我的登記', uri: link } },
    ] } } };
  const r = await oaLine(token, '/v2/bot/message/push',
    { method: 'POST', json: { to: uid, messages: [flex] } });
  return r.ok;
}
async function applyTeacherReply(env, booking, action, opts = {}) {
  await ensureBookingReplyColumns(env);
  const t = now();
  if (action === 'ok')
    await env.DB.prepare(`UPDATE bookings SET status='handled', teacher_reply='ok',
      suggested_options=NULL, suggested_note=NULL, replied_at=?, handled_at=? WHERE id=?`)
      .bind(t, t, booking.id).run();
  else if (action === 'no')
    await env.DB.prepare(`UPDATE bookings SET status='rejected', teacher_reply='no',
      suggested_options=NULL, suggested_note=NULL, replied_at=?, handled_at=? WHERE id=?`)
      .bind(t, t, booking.id).run();
  else if (action === 'suggest')
    await env.DB.prepare(`UPDATE bookings SET status='suggested', teacher_reply='suggest',
      suggested_options=?, suggested_note=?, replied_at=?, handled_at=NULL WHERE id=?`)
      .bind(JSON.stringify(opts.options || []), S(opts.note).slice(0, 200) || null, t, booking.id).run();
  else if (action === 'change')
    await env.DB.prepare(`UPDATE bookings SET status='pending', teacher_reply=NULL,
      suggested_options=NULL, suggested_note=NULL, replied_at=NULL, handled_at=NULL WHERE id=?`)
      .bind(booking.id).run();
  else if (action === 'cancelled')
    await env.DB.prepare(`UPDATE bookings SET status='cancelled', teacher_reply='cancelled',
      replied_at=?, handled_at=? WHERE id=?`).bind(t, t, booking.id).run();
  const updated = await q1(env, 'SELECT * FROM bookings WHERE id=?', booking.id);
  if (opts.updateDiscord !== false) await discordEditBookingMessage(env, updated).catch(() => false);
  // 改回覆本身不通知客人（避免多算額度），下一次正式回覆才送一則 Flex
  if (action !== 'change' && opts.notifyGuest !== false)
    await notifyGuestOaFlex(env, updated, action).catch(() => false);
  return updated;
}

const dcHtml = (title, body) => new Response(
  `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">` +
  `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>` +
  `<style>body{font-family:-apple-system,'PingFang TC',sans-serif;background:#1e1f22;color:#f2f3f5;` +
  `display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:20px;box-sizing:border-box}` +
  `.card{max-width:420px;background:#2b2d31;border-radius:16px;padding:28px 24px;text-align:center;line-height:1.7}` +
  `h1{font-size:21px;margin:0 0 12px}p{color:#b5bac1;margin:8px 0}</style></head>` +
  `<body><div class="card"><h1>${title}</h1>${body}</div></body></html>`,
  { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
async function discordCallback(req, env, url) {
  const fail = msg => dcHtml('Discord 綁定未完成',
    `<p>${msg}</p><p>請回預約設定頁重新產生專屬邀請連結再試一次。</p>`);
  if (!discordConfigured(env)) return fail('Discord 通知尚未設定完成，請聯絡管理者。');
  const codeParam = url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || '';
  if (url.searchParams.get('error')) return fail('你取消了授權，沒有完成綁定。');
  if (!codeParam || !state) return fail('連結參數不完整。');
  const consumed = await consumeBindCode(env, state, 'discord');
  if (consumed.state !== 'ok')
    return fail(consumed.state === 'used' ? '這個專屬連結已使用過。'
      : consumed.state === 'expired' ? '這個專屬連結已過期（10 分鐘）。' : '這個專屬連結不正確。');
  const teacherCode = normCode(consumed.row.teacher_code);
  // 換 access token（guilds.join 用，只用這一次、不保存）
  let accessToken = '';
  try {
    const tr = await fetch('https://discord.com/api/v10/oauth2/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: S(env.DISCORD_APPLICATION_ID),
        client_secret: S(env.DISCORD_CLIENT_SECRET), grant_type: 'authorization_code',
        code: codeParam, redirect_uri: DISCORD_REDIRECT }) });
    const tj = await tr.json().catch(() => ({}));
    accessToken = S(tj.access_token);
  } catch (_e) {}
  if (!accessToken) return fail('Discord 授權驗證失敗。');
  let me = null;
  try {
    const mr = await fetch('https://discord.com/api/v10/users/@me',
      { headers: { Authorization: 'Bearer ' + accessToken } });
    if (mr.ok) me = await mr.json().catch(() => null);
  } catch (_e) {}
  if (!me || !me.id) return fail('讀不到你的 Discord 帳號。');
  const userId = S(me.id), username = S(me.global_name || me.username).slice(0, 60);
  // 同一 Discord 帳號不能綁兩個編號（防誤綁/劫持）
  await ensureDiscordTable(env);
  const other = await q1(env,
    'SELECT code FROM teacher_discord WHERE discord_user_id=? AND code<>?', userId, teacherCode);
  if (other) return fail(`這個 Discord 帳號已綁定 ${normCode(other.code)} 號老師，不能再綁其他編號，請聯絡管理者處理。`);
  // 拉進伺服器（已在伺服器回 204）
  const join = await discordApi(env, `/guilds/${env.DISCORD_GUILD_ID}/members/${userId}`,
    { method: 'PUT', body: { access_token: accessToken } });
  if (!join.ok && join.status !== 204)
    return fail('加入伺服器失敗，請確認 Discord 帳號狀態後再試。');
  const existing = await q1(env, 'SELECT channel_id FROM teacher_discord WHERE code=?', teacherCode);
  const channelId = await ensurePrivateChannel(env, teacherCode, userId,
    existing ? S(existing.channel_id) : '');
  if (!channelId) return fail('私人頻道建立失敗，請聯絡管理者。');
  const t = now();
  await env.DB.prepare(`INSERT INTO teacher_discord
    (code,discord_user_id,username,channel_id,bound_at,updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET discord_user_id=excluded.discord_user_id,
      username=excluded.username, channel_id=excluded.channel_id, updated_at=excluded.updated_at`)
    .bind(teacherCode, userId, username, channelId, t, t).run();
  const { roles: roleByStore, managerRoleId, managerRolesByStore } =
    await ensureStoreDiscussions(env);
  const info = await teacherInfo(env, teacherCode);
  const mgrInfo = await discordManagerInfo(env, teacherCode);
  const myStore = (info && info.store) || mgrInfo.store;
  // 暱稱：店家 編號，主管加職稱（Chuan 2026-12-27）；需 bot「管理暱稱」權限，擁有者改不了
  await discordApi(env, `/guilds/${env.DISCORD_GUILD_ID}/members/${userId}`,
    { method: 'PATCH', body: { nick: dcNickname(myStore, teacherCode, mgrInfo.level) } });
  const myStores = await discordStoresFor(env, teacherCode, myStore, mgrInfo);
  for (const store of myStores)
    if (roleByStore[store])
      await discordApi(env,
        `/guilds/${env.DISCORD_GUILD_ID}/members/${userId}/roles/${roleByStore[store]}`,
        { method: 'PUT' });
  // 主管人員提供意見討論區：各分店主管給主管身分組；非主管移除（降職/誤給時收回）
  if (managerRoleId)
    await discordApi(env,
      `/guilds/${env.DISCORD_GUILD_ID}/members/${userId}/roles/${managerRoleId}`,
      { method: mgrInfo.isManager ? 'PUT' : 'DELETE' });
  // 各店主管討論區：主管給本店（區經理以上/管理者全店）主管身分組，非主管移除
  for (const store of DC_STORES)
    if (managerRolesByStore && managerRolesByStore[store])
      await discordApi(env,
        `/guilds/${env.DISCORD_GUILD_ID}/members/${userId}/roles/${managerRolesByStore[store]}`,
        { method: mgrInfo.isManager && myStores.includes(store) ? 'PUT' : 'DELETE' });
  const myDiscussions = myStores.map(st => '#' + dcStoreChannel(st)).join('、')
    + (mgrInfo.isManager
      ? '、#主管人員提供意見討論區、'
        + myStores.map(st => '#' + dcStoreMgrChannel(st)).join('、') : '');
  await discordSend(env, channelId,
    `<@${userId}> 🎉 ${teacherCode} 號老師 Discord 綁定完成！\n` +
    '客人送預約時會通知到這個私人頻道（只有你和管理者看得到）。\n' +
    (myDiscussions
      ? `你的店別討論區：${myDiscussions}，可以跟同店自建官方帳號的老師一起討論需求、新功能與問題。`
      : '店別討論區開通後會依你的店別加入。'), userId);
  await notifyAdminEvent(env, teacherCode, 'bind-discord', 'Discord 綁定完成',
    envExtra(await latestBindEnv(env, teacherCode)));
  return dcHtml('✅ Discord 綁定完成',
    `<p>${teacherCode} 號老師，你的私人頻道 <b>#${teacherCode}-通知頻道</b> 已開好。</p>` +
    '<p>客人送預約會通知到該頻道。請回預約設定頁按「檢查綁定情形」確認。</p>');
}
// Interactions endpoint（p70 按鈕/填寫框；Chuan 已填 Interactions Endpoint URL）
async function discordInteractions(req, env) {
  const sig = req.headers.get('x-signature-ed25519') || '';
  const ts = req.headers.get('x-signature-timestamp') || '';
  const raw = await req.text();
  let valid = false;
  try {
    const hex = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));
    const key = await crypto.subtle.importKey('raw', hex(S(env.DISCORD_PUBLIC_KEY)),
      { name: 'Ed25519' }, false, ['verify']);
    valid = await crypto.subtle.verify('Ed25519', key, hex(sig),
      new TextEncoder().encode(ts + raw));
  } catch (_e) { valid = false; }
  if (!valid) return new Response('bad signature', { status: 401 });
  let body = {}; try { body = JSON.parse(raw); } catch (_e) {}
  if (body.type === 1) return Response.json({ type: 1 });
  const ephemeral = content => Response.json({ type: 4, data: { content, flags: 64 } });
  const customId = S(body.data && body.data.custom_id);
  const m = customId.match(/^bk:(ok|no|sug|change|sugmodal):(.+)$/);
  if (!m) return ephemeral('已收到。');
  const [, action, bookingId] = m;
  await ensureBookingReplyColumns(env); await ensureDiscordTable(env);
  const booking = await q1(env, 'SELECT * FROM bookings WHERE id=?', bookingId);
  if (!booking) return ephemeral('查無這筆登記，可能已刪除。');
  const code = normCode(booking.teacher_code);
  const dc = await q1(env, 'SELECT discord_user_id FROM teacher_discord WHERE code=?', code);
  const actorId = S(body.member && body.member.user && body.member.user.id
    || body.user && body.user.id || '');
  if (!dc || !actorId || S(dc.discord_user_id) !== actorId)
    return ephemeral('只有這位老師本人可以回覆這筆登記。');
  // 記下訊息位置，客人之後在 LIFF 回覆時可同步更新這則 Discord 訊息
  const channelId = S(body.channel_id || body.channel && body.channel.id || booking.discord_channel_id);
  const messageId = S(body.message && body.message.id || booking.discord_message_id);
  if (channelId && messageId && (channelId !== booking.discord_channel_id || messageId !== booking.discord_message_id)) {
    await env.DB.prepare('UPDATE bookings SET discord_channel_id=?, discord_message_id=? WHERE id=?')
      .bind(channelId, messageId, booking.id).run().catch(() => null);
    booking.discord_channel_id = channelId; booking.discord_message_id = messageId;
  }
  if (booking.guest_reply === 'accepted' || booking.guest_reply === 'cancelled')
    return ephemeral('客人已確認／取消，這筆登記不能再改回覆。');
  if (body.type === 3 && action === 'sug') {
    return Response.json({ type: 9, data: {
      custom_id: 'bk:sugmodal:' + booking.id, title: '建議其他時間',
      components: [
        { type: 1, components: [{ type: 4, custom_id: 'suggested', style: 1,
          label: '櫃台建議時間（可填多個）', required: true, max_length: 120,
          placeholder: '例如：今天 18:00 或 19:30（每 30 分）' }] },
        { type: 1, components: [{ type: 4, custom_id: 'note', style: 2,
          label: '想跟客人說的話（選填）', required: false, max_length: 200,
          placeholder: '例如：原時段前面有客人，改這個時間比較穩' }] },
      ] } });
  }
  if (body.type === 5 && action === 'sugmodal') {
    const values = {};
    for (const row of body.data.components || [])
      for (const c of row.components || []) values[S(c.custom_id)] = S(c.value);
    const options = parseSuggestedOptions(values.suggested, booking);
    if (!options.length)
      return ephemeral('看不懂建議時間，請用「今天 18:00 或 19:30」「明天 18:00」「12/28 19:30」格式（每 30 分），再點一次建議其他時間。');
    const updated = await applyTeacherReply(env, booking, 'suggest',
      { options, note: values.note, updateDiscord: false });
    return Response.json({ type: 7, data: bookingDiscordPayload(env, updated, actorId) });
  }
  if (body.type === 3 && ['ok', 'no', 'change'].includes(action)) {
    const updated = await applyTeacherReply(env, booking, action, { updateDiscord: false });
    return Response.json({ type: 7, data: bookingDiscordPayload(env, updated, actorId) });
  }
  return ephemeral('已收到。');
}

// ---------- 老師自建 LINE 官方帳號（Chuan 2026-12-27 核准實作） ----------
// Rich Menu p66-v4（店名條各店色系＋查詢編號有空的時間/我的登記/電話/地址）、
// 歡迎詞 p67-v5（5 泡泡＋quick reply「我閱讀完了且我了解」記錄，點了只回一次）。
// Channel secret/access token 以 AES-GCM 加密存 D1（金鑰 OA_ENC_KEY 秘密，
// 未設時退 ADMIN_TOKEN；兩者皆無拒絕保存，不明文落庫）。
const OA_STORES = {
  '龍山寺店': { name: '雲心閣養生會館', color: '#0a3a6b', phone: '(02)2338-0193', addr: '台北市西園路一段218號', addrShort: '西園路一段218號', mapUrl: 'https://maps.app.goo.gl/mco4AX52NrL7HaP9A?g_st=ic' },
  '東門店': { name: '映禪養生館', color: '#0f766e', phone: '02 3322 6176', addr: '106臺北市大安區信義路二段176號', addrShort: '信義路二段176號', mapUrl: 'https://maps.app.goo.gl/pVDzhGJsT2UAJjrH6?g_st=ic' },
  '古亭店': { name: '禪云心養生會館', color: '#9a3412', phone: '02 2356 7017', addr: '100臺北市中正區和平西路一段19號', addrShort: '和平西路一段19號', mapUrl: 'https://maps.app.goo.gl/8HkE2QFALZDY2vfj8?g_st=ic' },
  '公館店': { name: '雲禪居養生會館', color: '#6d28d9', phone: '02 2362 0393', addr: '100臺北市中正區汀州路三段199號', addrShort: '汀州路三段199號', mapUrl: 'https://maps.app.goo.gl/J6UjtaBCbUdpPyCm7?g_st=ic' },
};
export const OA_ACK_TEXT = '我閱讀完了且我了解';
let oaReady = false;
async function ensureOaTables(env) {
  if (oaReady) return true;
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS teacher_oa (
      code TEXT PRIMARY KEY, channel_id TEXT, bot_basic_id TEXT, bot_user_id TEXT,
      display_name TEXT, store TEXT, secret_enc TEXT, token_enc TEXT,
      richmenu_id TEXT, status TEXT NOT NULL DEFAULT 'active',
      webhook_ok INTEGER, last_error TEXT, created_at INTEGER, updated_at INTEGER)`).run();
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS oa_guests (
      teacher_code TEXT NOT NULL, guest_uid TEXT NOT NULL, display_name TEXT,
      followed_at INTEGER, ack_at INTEGER, unfollowed_at INTEGER, updated_at INTEGER,
      PRIMARY KEY (teacher_code, guest_uid))`).run();
    oaReady = true; return true;
  } catch (_e) { return false; }
}
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function oaKey(env) {
  const material = S(env.OA_ENC_KEY || env.ADMIN_TOKEN || '');
  if (!material) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('oa-enc:' + material));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function oaEncrypt(env, plain) {
  const key = await oaKey(env); if (!key) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
  return b64(iv) + '.' + b64(ct);
}
async function oaDecrypt(env, enc) {
  const key = await oaKey(env); if (!key || !enc) return '';
  try {
    const [iv, ct] = S(enc).split('.');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
    return new TextDecoder().decode(pt);
  } catch (_e) { return ''; }
}
async function oaLine(token, path, opts = {}) {
  try {
    const r = await fetch('https://api.line.me' + path, {
      method: opts.method || 'GET',
      headers: { Authorization: 'Bearer ' + token, ...(opts.json ? { 'Content-Type': 'application/json' } : {}) },
      body: opts.json ? JSON.stringify(opts.json) : opts.body,
    });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  } catch (e) { return { ok: false, status: 0, data: { message: String(e && e.message || e) } }; }
}
const oaReply = (token, replyToken, messages) =>
  oaLine(token, '/v2/bot/message/reply', { method: 'POST', json: { replyToken, messages } });
export function oaWelcomeMessages(name) {
  const who = S(name).trim() || '○○○';
  return [
    { type: 'text', text: `👋 ${who}您好\n歡迎加入老師自建的 LINE 官方帳號。\n\n⚠️ 這裡不是公司的 LINE 官方帳號，所以無法透過櫃台來主動確認您的登記。請您留下想預約的時間後，老師會再跟櫃台確認，確認後回覆您，登記的時段是否有成立預約。\n\n🚫 如果你有登記但又等不及、進線公司時，請不要說你有 LINE 登記／LINE 預約，因為公司看不到，此為老師自建的。` },
    { type: 'text', text: '📅 老師會在系統上主動更新這個月的休假時間，您可以透過系統查看老師今天有沒有上班。\n\n⏰ 在老師上班的時候，也會先跟櫃台查詢哪些時段確定不能接；在登記頁您會看到灰色時段，就是無法選擇。其他時段送出後，仍需等老師去做確認的動作，不代表預約成功。' },
    { type: 'text', text: '💆 老師做事中可能無法立即回覆，急的話請直接打給櫃台最快。' },
    { type: 'text', text: '🏠 老師下牌後／上牌前，人不在公司也無法幫您確認，急的話請直接打給櫃台最快。' },
    { type: 'text', text: '🌴 老師休假時，人不在公司也無法幫您確認，急的話請直接打給櫃台最快。',
      quickReply: { items: [{ type: 'action', action: { type: 'postback', label: OA_ACK_TEXT, data: 'oa=ack', displayText: OA_ACK_TEXT } }] } },
  ];
}
const oaAckThanks = () => [{ type: 'text',
  text: '✅ 謝謝您閱讀並了解此為非官方帳號。\n\n📞 再次強調，急的話，請進線公司櫃台預約。' }];
async function oaGuestToken(secret, code, uid) {
  const payload = btoa(JSON.stringify({ c: code, u: uid, exp: now() + 30 * 86400_000 }))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const sig = await hmacHex(new TextEncoder().encode(secret), 'oa-guest:' + payload);
  return payload + '.' + sig;
}
async function oaVerifyGuestToken(env, code, token) {
  const [payload, sig] = S(token).split('.');
  if (!payload || !sig) return null;
  await ensureOaTables(env);
  const oa = await q1(env, `SELECT secret_enc FROM teacher_oa WHERE code=? AND status='active'`, code);
  if (!oa) return null;
  const secret = await oaDecrypt(env, oa.secret_enc);
  if (!secret) return null;
  const expected = await hmacHex(new TextEncoder().encode(secret), 'oa-guest:' + payload);
  if (expected !== sig) return null;
  let p = null;
  try { p = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))); } catch (_e) { return null; }
  if (!p || normCode(p.c) !== code || !p.u || Number(p.exp) < now()) return null;
  const g = await q1(env, 'SELECT ack_at FROM oa_guests WHERE teacher_code=? AND guest_uid=?', code, S(p.u));
  if (!g || !g.ack_at) return null;
  return { uid: S(p.u) };
}
function oaRichMenuBody(code, store) {
  const st = OA_STORES[store] || OA_STORES['龍山寺店'];
  const cell = (i, action) => ({ bounds: { x: i * 625, y: 170, width: 625, height: 673 }, action });
  return { size: { width: 2500, height: 843 }, selected: true,
    name: `老點登記-${code}`, chatBarText: `查詢${code}有空的時間`,
    areas: [
      cell(0, { type: 'postback', label: `查詢${code}有空的時間`, data: 'oa=query', displayText: `查詢${code}有空的時間` }),
      cell(1, { type: 'postback', label: '我的登記', data: 'oa=my', displayText: '我的登記' }),
      cell(2, { type: 'uri', label: '電話', uri: 'tel:' + st.phone.replace(/[^\d+]/g, '') }),
      cell(3, { type: 'uri', label: '地址', uri: st.mapUrl }),
    ] };
}
async function oaConnect(req, env, body) {
  const auth = await teacherAuth(env, body);
  if (!auth) return err(req, 'login_required', '請先完成綁定自己（Discord＋認領設備）再介接官方帳號', 401);
  const code = auth.code;
  const info = await teacherInfo(env, code);
  const store = (info && info.store) || auth.store || '龍山寺店';
  const channelId = S(body.channelId).trim();
  const channelSecret = S(body.channelSecret).trim();
  const accessToken = S(body.oaAccessToken || body.accessToken).trim(); // oaAccessToken 避免與 LINE 登入 accessToken 撞名
  let botBasicId = S(body.botBasicId).trim();
  if (botBasicId && !botBasicId.startsWith('@')) botBasicId = '@' + botBasicId;
  if (!/^\d+$/.test(channelId)) return err(req, 'bad_channel_id', 'Channel ID 應為數字，請回 Basic settings 複製');
  if (channelSecret.length < 16) return err(req, 'bad_secret', 'Channel secret 不完整，請回 Basic settings 複製');
  if (accessToken.length < 20) return err(req, 'bad_token', 'Channel access token 不完整，請回 Messaging API settings 複製');
  if (!botBasicId) return err(req, 'bad_basic_id', '請填 Bot basic ID（@ 開頭）');
  const imgB64 = S(body.richMenuImage).replace(/^data:image\/png;base64,/, '');
  let imgBytes = null;
  try { imgBytes = unb64(imgB64); } catch (_e) {}
  if (!imgBytes || imgBytes.length < 100 || imgBytes[0] !== 0x89 || imgBytes[1] !== 0x50)
    return err(req, 'bad_image', 'Rich Menu 圖片產生失敗，請重新整理後再試');
  if (imgBytes.length > 1024 * 1024) return err(req, 'image_too_large', 'Rich Menu 圖片超過 1MB');
  if (!(await oaKey(env)))
    return err(req, 'oa_enc_not_configured', '系統尚未設定加密金鑰（OA_ENC_KEY），請聯絡管理者', 503);
  await ensureOaTables(env);
  const dup = await q1(env, `SELECT code FROM teacher_oa WHERE channel_id=? AND code<>? AND status='active'`, channelId, code);
  if (dup) return err(req, 'channel_in_use', '這個官方帳號已介接給其他老師編號，如需更換請聯絡管理者', 409);
  const bot = await oaLine(accessToken, '/v2/bot/info');
  if (!bot.ok) return err(req, 'line_token_invalid', 'LINE 驗證失敗：access token 不正確或已失效，請確認後再試', 400);
  const realBasicId = S(bot.data.basicId);
  if (realBasicId && realBasicId.toLowerCase() !== botBasicId.toLowerCase())
    return err(req, 'basic_id_mismatch', `Bot basic ID 與 token 不符（token 對應 ${realBasicId}），請確認填的是同一個帳號`);
  const webhookUrl = 'https://app.massage122-tw.workers.dev/api/line/hook/' + code;
  const whSet = await oaLine(accessToken, '/v2/bot/channel/webhook/endpoint',
    { method: 'PUT', json: { endpoint: webhookUrl } });
  // 先存加密資料，webhook Verify 才查得到 secret 驗簽
  const prev = await q1(env, 'SELECT richmenu_id, created_at FROM teacher_oa WHERE code=?', code);
  await env.DB.prepare(`INSERT INTO teacher_oa
    (code,channel_id,bot_basic_id,bot_user_id,display_name,store,secret_enc,token_enc,richmenu_id,status,webhook_ok,last_error,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,'active',?,NULL,?,?)
    ON CONFLICT(code) DO UPDATE SET channel_id=excluded.channel_id,bot_basic_id=excluded.bot_basic_id,
      bot_user_id=excluded.bot_user_id,display_name=excluded.display_name,store=excluded.store,
      secret_enc=excluded.secret_enc,token_enc=excluded.token_enc,status='active',
      webhook_ok=excluded.webhook_ok,last_error=NULL,updated_at=excluded.updated_at`)
    .bind(code, channelId, realBasicId || botBasicId, S(bot.data.userId), S(bot.data.displayName), store,
      await oaEncrypt(env, channelSecret), await oaEncrypt(env, accessToken),
      prev ? S(prev.richmenu_id) : null, whSet.ok ? 1 : 0,
      prev && prev.created_at ? prev.created_at : now(), now()).run();
  const whTest = await oaLine(accessToken, '/v2/bot/channel/webhook/test',
    { method: 'POST', json: { endpoint: webhookUrl } });
  const webhookOk = !!(whTest.ok && whTest.data.success !== false);
  // Rich Menu：建選單→上傳圖→設為預設→刪舊選單
  const menu = await oaLine(accessToken, '/v2/bot/richmenu',
    { method: 'POST', json: oaRichMenuBody(code, store) });
  if (!menu.ok || !menu.data.richMenuId) {
    await env.DB.prepare('UPDATE teacher_oa SET last_error=?,updated_at=? WHERE code=?')
      .bind('richmenu_create_failed', now(), code).run().catch(() => null);
    return err(req, 'richmenu_failed', 'Rich Menu 建立失敗，請確認 Messaging API 已啟用後再試', 502);
  }
  const richMenuId = S(menu.data.richMenuId);
  let upOk = false;
  try {
    const up = await fetch(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'image/png' },
      body: imgBytes });
    upOk = up.ok;
  } catch (_e) {}
  if (!upOk) {
    await oaLine(accessToken, '/v2/bot/richmenu/' + richMenuId, { method: 'DELETE' });
    return err(req, 'richmenu_image_failed', 'Rich Menu 圖片上傳失敗，請再試一次', 502);
  }
  const setDefault = await oaLine(accessToken, '/v2/bot/user/all/richmenu/' + richMenuId, { method: 'POST' });
  if (prev && prev.richmenu_id && S(prev.richmenu_id) !== richMenuId)
    await oaLine(accessToken, '/v2/bot/richmenu/' + S(prev.richmenu_id), { method: 'DELETE' });
  await env.DB.prepare('UPDATE teacher_oa SET richmenu_id=?,webhook_ok=?,updated_at=? WHERE code=?')
    .bind(richMenuId, webhookOk ? 1 : 0, now(), code).run();
  return json(req, { ok: true, code, store, botBasicId: realBasicId || botBasicId,
    displayName: S(bot.data.displayName), richMenuId, richMenuDefault: setDefault.ok,
    webhookUrl, webhookOk,
    addFriendUrl: 'https://line.me/R/ti/p/' + encodeURIComponent(realBasicId || botBasicId),
    message: webhookOk ? '介接完成：Rich Menu 已套用，客人加好友會收到歡迎詞'
      : '介接完成，Rich Menu 已套用；webhook Verify 未通過，請回 Messaging API settings 確認 Webhook URL 與 Use webhook 已開啟' });
}
async function oaStatus(req, env, body) {
  const auth = await teacherAuth(env, body);
  if (!auth) return err(req, 'login_required', '請先登入', 401);
  await ensureOaTables(env);
  const oa = await q1(env, `SELECT bot_basic_id,display_name,store,status,webhook_ok,updated_at
    FROM teacher_oa WHERE code=?`, auth.code);
  const ack = await q1(env, `SELECT COUNT(*) AS n FROM oa_guests
    WHERE teacher_code=? AND ack_at IS NOT NULL`, auth.code);
  const guests = await q1(env, 'SELECT COUNT(*) AS n FROM oa_guests WHERE teacher_code=?', auth.code);
  return json(req, { ok: true, code: auth.code, connected: !!(oa && oa.status === 'active'),
    botBasicId: oa ? S(oa.bot_basic_id) : '', displayName: oa ? S(oa.display_name) : '',
    store: oa ? S(oa.store) : auth.store, webhookOk: !!(oa && oa.webhook_ok),
    guestCount: guests ? Number(guests.n) || 0 : 0, ackCount: ack ? Number(ack.n) || 0 : 0,
    addFriendUrl: oa && oa.bot_basic_id ? 'https://line.me/R/ti/p/' + encodeURIComponent(S(oa.bot_basic_id)) : '' });
}
async function oaDisconnect(req, env, body) {
  const auth = await teacherAuth(env, body);
  if (!auth) return err(req, 'login_required', '請先登入', 401);
  await ensureOaTables(env);
  const oa = await q1(env, 'SELECT token_enc,richmenu_id FROM teacher_oa WHERE code=?', auth.code);
  if (oa) {
    const token = await oaDecrypt(env, oa.token_enc);
    if (token) {
      await oaLine(token, '/v2/bot/user/all/richmenu', { method: 'DELETE' });
      if (oa.richmenu_id) await oaLine(token, '/v2/bot/richmenu/' + S(oa.richmenu_id), { method: 'DELETE' });
    }
    await env.DB.prepare(`UPDATE teacher_oa SET status='disabled',richmenu_id=NULL,updated_at=? WHERE code=?`)
      .bind(now(), auth.code).run();
  }
  return json(req, { ok: true, code: auth.code, connected: false,
    message: '已停用自建官方帳號介接，Rich Menu 已移除；客人改回配對碼方式' });
}
export async function handleTeacherOaWebhook(req, env, codeRaw) {
  const code = normCode(codeRaw);
  await ensureOaTables(env);
  const oa = code ? await q1(env, `SELECT * FROM teacher_oa WHERE code=? AND status='active'`, code) : null;
  if (!oa) return json(req, { ok: false, error: 'oa_not_found' }, 404);
  const raw = await req.text();
  const secret = await oaDecrypt(env, oa.secret_enc);
  const token = await oaDecrypt(env, oa.token_enc);
  if (!secret || !token) return json(req, { ok: false, error: 'oa_decrypt_failed' }, 500);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw));
  if (b64(mac) !== (req.headers.get('x-line-signature') || ''))
    return json(req, { ok: false, error: 'bad_signature' }, 401);
  let body = {}; try { body = JSON.parse(raw); } catch (_e) { return json(req, { ok: false, error: 'bad_json' }, 400); }
  for (const ev of body.events || []) {
    try { await oaHandleEvent(env, oa, token, secret, ev); } catch (_e) { /* 單一事件失敗不擋其他 */ }
  }
  return json(req, { ok: true });
}
async function oaHandleEvent(env, oa, token, secret, ev) {
  const code = normCode(oa.code);
  const uid = S(ev.source && ev.source.userId || '');
  if (!uid) return;
  if (ev.type === 'follow') {
    let name = '';
    const prof = await oaLine(token, '/v2/bot/profile/' + uid);
    if (prof.ok) name = S(prof.data.displayName);
    await env.DB.prepare(`INSERT INTO oa_guests (teacher_code,guest_uid,display_name,followed_at,unfollowed_at,updated_at)
      VALUES (?,?,?,?,NULL,?) ON CONFLICT(teacher_code,guest_uid) DO UPDATE SET
        display_name=excluded.display_name,followed_at=excluded.followed_at,unfollowed_at=NULL,updated_at=excluded.updated_at`)
      .bind(code, uid, name, now(), now()).run();
    if (ev.replyToken) await oaReply(token, ev.replyToken, oaWelcomeMessages(name));
    return;
  }
  if (ev.type === 'unfollow') {
    await env.DB.prepare('UPDATE oa_guests SET unfollowed_at=?,updated_at=? WHERE teacher_code=? AND guest_uid=?')
      .bind(now(), now(), code, uid).run().catch(() => null);
    return;
  }
  const data = ev.type === 'postback' ? S(ev.postback && ev.postback.data) : '';
  const text = ev.type === 'message' && ev.message && ev.message.type === 'text' ? S(ev.message.text).trim() : '';
  const guest = await q1(env, 'SELECT display_name,ack_at FROM oa_guests WHERE teacher_code=? AND guest_uid=?', code, uid);
  if (data === 'oa=ack' || text === OA_ACK_TEXT) {
    if (guest && guest.ack_at) return; // 已記錄，重複點不再重發
    await env.DB.prepare(`INSERT INTO oa_guests (teacher_code,guest_uid,followed_at,ack_at,updated_at)
      VALUES (?,?,?,?,?) ON CONFLICT(teacher_code,guest_uid) DO UPDATE SET ack_at=excluded.ack_at,updated_at=excluded.updated_at`)
      .bind(code, uid, now(), now(), now()).run();
    if (ev.replyToken) await oaReply(token, ev.replyToken, oaAckThanks());
    return;
  }
  const acked = !!(guest && guest.ack_at);
  const needAck = async () => {
    if (ev.replyToken) await oaReply(token, ev.replyToken, [
      { type: 'text', text: '登記前請先閱讀歡迎說明，並點下方「我閱讀完了且我了解」，留下您知道此為無法即時確認的紀錄後，就能查詢有空的時間。',
        quickReply: { items: [{ type: 'action', action: { type: 'postback', label: OA_ACK_TEXT, data: 'oa=ack', displayText: OA_ACK_TEXT } }] } }]);
  };
  if (data === 'oa=query' || ['查詢有空的時間', `查詢${code}有空的時間`, '線上登記', '登記', '預約'].includes(text)) {
    if (!acked) return needAck();
    if (!(await bookingEnabled(env, code))) {
      if (ev.replyToken) await oaReply(token, ev.replyToken, [{ type: 'text', text: BOOKING_CLOSED_MSG }]);
      return;
    }
    const st = await readStatus(env, code);
    const link = 'https://app.massage122-tw.workers.dev/booking2.html?code=' + code
      + '&oaGuest=' + encodeURIComponent(await oaGuestToken(secret, code, uid));
    if (ev.replyToken) await oaReply(token, ev.replyToken, [
      { type: 'text', text: `${st.busy ? `🔴 ${code} 號老師做事中，自 ${st.sinceText} 開始，可能無法立即回覆。` : `⚪ ${code} 號老師目前沒做事。`}\n點下面查詢有空的時間並登記，送出後仍需老師跟櫃台確認，不代表預約成功：\n${link}` }]);
    return;
  }
  if (data === 'oa=my' || text === '我的登記') {
    if (!acked) return needAck();
    await ensureBookingReplyColumns(env);
    const rows = await qAll(env, `SELECT date,time,item,status FROM bookings
      WHERE teacher_code=? AND guest_line_uid=? AND date>=?
      ORDER BY date,time LIMIT 10`, code, uid, addDays(todayTp(), -7));
    const upcoming = rows.filter(b => ['pending','handled','suggested'].includes(S(b.status))).length;
    const link = 'https://app.massage122-tw.workers.dev/booking2.html?code=' + code
      + '&view=mine&oaGuest=' + encodeURIComponent(await oaGuestToken(secret, code, uid));
    // 只送一則 Flex，登記內容/建議時間在 LIFF 看（Flex 送出後不能修改）
    const flex = { type: 'flex', altText: '我的登記，點開查看',
      contents: { type: 'bubble', body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'lg', contents: [
        { type: 'text', text: '📋 我的登記', weight: 'bold', size: 'lg', wrap: true },
        { type: 'text', text: `${code} 號老師（老師自建帳號，非公司官方帳號）`, size: 'sm', color: '#888888', wrap: true },
        { type: 'text', text: upcoming ? `目前有 ${upcoming} 筆進行中的登記，點下方查看狀態與老師回覆。`
          : '目前沒有進行中的登記，點下方可查看過去紀錄。', size: 'md', wrap: true },
      ] }, footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [
        { type: 'button', style: 'primary', color: '#0077d6', height: 'sm',
          action: { type: 'uri', label: '查看我的登記', uri: link } },
      ] } } };
    if (ev.replyToken) await oaReply(token, ev.replyToken, [flex]);
    return;
  }
  if (text && ev.replyToken) {
    await oaReply(token, ev.replyToken, [
      { type: 'text', text: `您好，這裡是 ${code} 號老師自建的官方帳號，非公司官方帳號，櫃台看不到這裡的訊息。\n查詢有空的時間請點下方選單；急的話請直接打給櫃台最快。` }]);
  }
}

export async function handleBooking(req, env, ctx, url) {
  const path = url.pathname;
  if (path === '/api/discord/callback' && req.method === 'GET')
    return discordCallback(req, env, url);
  if (path === '/api/discord/interactions' && req.method === 'POST')
    return discordInteractions(req, env);
  if (path === '/api/discord/setup-channels' && req.method === 'POST') {
    // 管理者觸發：建共同/店別頻道並在更新記錄發通知（可帶 announce 自訂文案）
    const body = await req.json().catch(() => ({}));
    let isAdmin = !!(env.ADMIN_TOKEN
      && (req.headers.get('Authorization') === 'Bearer ' + env.ADMIN_TOKEN
        || body.adminToken === env.ADMIN_TOKEN));
    if (!isAdmin) {
      let uid = await who(env, body);
      if (!uid) {
        const auth = await teacherAuth(env, body);
        if (auth && auth.code) uid = auth.uid || await boundUidByCode(env, auth.code);
      }
      if (uid) {
        const admins = S(env.S2_ADMIN_IDS).split(',').map(x => x.trim()).filter(Boolean);
        const mgr = await q1(env, 'SELECT level FROM s2_mgrs WHERE lineUserId=?', uid)
          .catch(() => null);
        if (admins.includes(uid) || (mgr && mgr.level === '網頁管理者')) isAdmin = true;
      }
    }
    if (!isAdmin) return err(req, 'forbidden', '僅管理者可建立 Discord 頻道', 403);
    if (!discordConfigured(env))
      return err(req, 'discord_not_configured', 'Discord 通知尚未設定完成', 503);
    const r = await discordSetupChannels(env, body.announce);
    if (r.ok && await ensureDiscordSetupTable(env))
      await env.DB.prepare(`INSERT INTO discord_setup_state (key,value,updated_at)
        VALUES ('channels_setup_v3',?,?) ON CONFLICT(key) DO UPDATE SET
        value=excluded.value, updated_at=excluded.updated_at`)
        .bind(String(now()), now()).run().catch(() => null);
    return json(req, r, r.ok ? 200 : 502);
  }
  if (path === '/api/health/discord') {
    const out = { configured: discordConfigured(env),
      hasAppId: !!env.DISCORD_APPLICATION_ID, hasPublicKey: !!env.DISCORD_PUBLIC_KEY,
      hasClientSecret: !!env.DISCORD_CLIENT_SECRET, hasBotToken: !!env.DISCORD_BOT_TOKEN,
      hasGuildId: !!env.DISCORD_GUILD_ID, botOk: false, guildOk: false };
    if (env.DISCORD_BOT_TOKEN) {
      const me = await discordApi(env, '/users/@me');
      out.botOk = me.ok; out.bot = me.data ? S(me.data.username) : null;
      if (env.DISCORD_GUILD_ID) {
        const g = await discordApi(env, '/guilds/' + env.DISCORD_GUILD_ID);
        out.guildOk = g.ok; out.guild = g.data ? S(g.data.name) : null;
      }
    }
    // 首次檢查自動先建頻道＋發伺服器建立通知（只一次，標記防重複）
    if (out.configured && out.botOk && out.guildOk)
      out.setup = await discordSetupOnce(env);
    return json(req, out);
  }
  if (path === '/api/tg/webhook') {
    if (req.method !== 'POST') return json(req, { ok: false, error: 'method' }, 405);
    if (env.TG_WEBHOOK_SECRET
      && req.headers.get('x-telegram-bot-api-secret-token') !== S(env.TG_WEBHOOK_SECRET))
      return json(req, { ok: false, error: 'bad_secret' }, 401);
    const update = await req.json().catch(() => ({}));
    return json(req, await handleTgUpdate(env, update));
  }
  if (!path.startsWith('/api/booking/')) return null;

  if (req.method === 'GET' && path === '/api/booking/guest') {
    const r = await guestPage(env, url.searchParams.get('code'), url.searchParams.get('days'));
    return json(req, r.data, r.status);
  }
  if (req.method !== 'POST') return json(req, { ok: false, error: 'method' }, 405);
  const body = await req.json().catch(() => ({}));

  if (path === '/api/booking/bind-progress/log') return bindProgressLog(req, env, body);
  if (path === '/api/booking/bind-progress/summary') return bindProgressSummary(req, env, body);
  if (path === '/api/booking/usage/open') return usageOpen(req, env, body);
  if (path === '/api/booking/startup/log') return startupLog(req, env, body);
  if (path === '/api/booking/usage/stats') return usageStats(req, env, body);
  if (path === '/api/booking/oa/connect') return oaConnect(req, env, body);
  if (path === '/api/booking/oa/status') return oaStatus(req, env, body);
  if (path === '/api/booking/oa/disconnect') return oaDisconnect(req, env, body);

  // ----- 帶出編號時帶存檔資料：身分驗證後才回 profile（暫存恢復補齊用）-----
  // accessToken（LINE 登入）或 syncToken（已認領設備）擇一；指定編號與綁定
  // 編號不符回 profile:null，不外洩他人資料。不發新 token、不換綁設備。
  if (path === '/api/booking/onboard/profile') {
    let uid = '', code = '';
    if (body.accessToken) {
      uid = await who(env, body);
      if (uid) code = await boundCodeByUid(env, uid);
    }
    if (!code && body.syncToken) {
      const row = await q1(env, 'SELECT code, line_user_id FROM sync_tokens WHERE token_hash=?',
        await sha256Hex(S(body.syncToken)));
      if (row) { code = normCode(row.code); uid = S(row.line_user_id); }
    }
    if (!code || !uid) return json(req, { ok: true, code: '', profile: null });
    if (body.code && normCode(body.code) !== code)
      return json(req, { ok: true, code: '', profile: null });
    return json(req, { ok: true, code, profile: await savedProfile(env, code, uid) });
  }
  // ----- 歡迎頁 LINE 登入：accessToken 驗 userId 後查綁定編號分流 -----
  // Safari LIFF 快取可能靜默已登入，前端不可只憑 isLoggedIn/getMyLineUserId 進填表；
  // 已綁帶編號、未綁發 onboardToken 供填表送出綁定（與主動式認證同一套）。
  if (path === '/api/booking/onboard/line-lookup') {
    const uid = await who(env, body);
    if (!uid) return err(req, 'line_verify_failed', 'LINE 登入驗證失敗，請重新登入或改以主動式認證方式驗證', 401);
    const onboardToken = randAlnum(32);
    let inserted = false;
    for (let i = 0; i < 30 && !inserted; i++) {
      try {
        await env.DB.prepare('INSERT INTO bind_codes (value,alt_value,teacher_code,purpose,expires_at,used_at,created_at) VALUES (?,?,?,?,?,?,?)')
          .bind(randDigits(6), 'onboard:' + await sha256Hex(onboardToken), 'uid:' + uid,
            'line-onboard', now() + 30 * 60_000, now(), now()).run();
        inserted = true;
      } catch (_e) { /* 撞碼重試 */ }
    }
    if (!inserted) return err(req, 'internal', '系統忙碌，請稍後再試', 500);
    const code = await boundCodeByUid(env, uid);
    if (code) {
      await backfillTeacherLine(env, code, uid, bindEnvLabel(req, body));
      const info = await teacherInfo(env, code);
      const syncToken = await issueDeviceToken(env, code, uid);
      return json(req, { ok: true, state: 'bound', code, store: info ? info.store : '', uid, syncToken, onboardToken,
        profile: await savedProfile(env, code, uid) });
    }
    return json(req, { ok: true, state: 'unbound', uid, onboardToken });
  }
  // ----- 歡迎頁主動式認證：不先輸入編號，貼碼後依 userId 分流 -----
  if (path === '/api/booking/onboard/line-code') {
    await ensureClaimAlt(env);
    const rl = await bindGenRateLimit(req, env, 'onboard', 'bk-onboard');
    if (rl.error) return err(req, rl.error, rl.message, rl.status);
    const claimToken = randAlnum(32);
    const claimHash = 'claim:' + await sha256Hex(claimToken);
    // 本機已知編號（搬家彈窗/設定頁）帶 hint，貼碼回覆可寫分店+編號認人；
    // hint 只供回覆顯示，不作綁定依據（綁定仍以貼碼 userId 查到的已綁編號為準）。
    const hintInfo = body.code ? await teacherInfo(env, body.code) : null;
    const hintMarker = hintInfo ? 'hint:' + hintInfo.code : '';
    const expiresAt = now() + BIND_TTL_MS;
    let value = '';
    for (let i = 0; i < 30 && !value; i++) {
      const cand = randDigits(6);
      try {
        await env.DB.prepare('INSERT INTO bind_codes (value,alt_value,teacher_code,purpose,expires_at,used_at,created_at,claim_alt) VALUES (?,?,?,?,?,NULL,?,?)')
          .bind(cand, claimHash, hintMarker, 'line-onboard', expiresAt, now(), claimHash).run();
        value = cand;
      } catch (_e) { /* 撞碼重試 */ }
    }
    if (!value) return err(req, 'internal', '系統忙碌，請稍後再試', 500);
    await logBindGen(env, 'onboard', 'bk-onboard', rl.ipHash);
    return json(req, { ok: true, bindCode: value, claimToken, codeKind: 'bind', codeLabel: '綁定碼',
      pasteText: '綁定碼 ' + value, expiresAt, ttlSec: BIND_TTL_MS / 1000 });
  }
  if (path === '/api/booking/onboard/claim') {
    await ensureClaimAlt(env);
    const claimHash = 'claim:' + await sha256Hex(S(body.claimToken));
    const row = body.claimToken
      ? await q1(env, "SELECT * FROM bind_codes WHERE purpose='line-onboard' AND (alt_value=? OR claim_alt=?)", claimHash, claimHash)
      : null;
    if (!row) return err(req, 'claim_not_found', '驗證已失效，請重新產生綁定碼', 404);
    if (!row.used_at) {
      if (now() > Number(row.expires_at))
        return err(req, 'claim_expired', '綁定碼已過期（10 分鐘），請重新產生', 409);
      return json(req, { ok: true, state: 'pending' });
    }
    // 已貼碼：claim token 一次性，領取即失效（Chuan 2026-12-26）；
    // 暫存沒清的舊 token 再查直接 claim_not_found，不自動續綁。每次綁定 token 都不同。
    if (now() > Number(row.created_at) + 24 * 3600_000)
      return err(req, 'claim_expired', '驗證已過期，請重新產生綁定碼', 409);
    const marker = S(row.teacher_code);
    // webhook 已 consume（used_at 有值）但 teacher_code 尚未寫入的競態窗：
    // 回 pending 讓前端續查，不可回 bound+空編號（13 切回碼變新碼真因之一）
    if (!marker || marker.startsWith('hint:')) return json(req, { ok: true, state: 'pending' });
    if (marker.startsWith('uid:')) {
      const uid = marker.slice(4);
      const onboardToken = randAlnum(32);
      await env.DB.prepare('UPDATE bind_codes SET alt_value=?, expires_at=?, claim_alt=NULL WHERE value=?')
        .bind('onboard:' + await sha256Hex(onboardToken), now() + 30 * 60_000, row.value).run();
      return json(req, { ok: true, state: 'unbound', uid, onboardToken });
    }
    const code = normCode(marker);
    await env.DB.prepare('UPDATE bind_codes SET alt_value=NULL, claim_alt=NULL WHERE value=?')
      .bind(row.value).run();
    const info = await teacherInfo(env, code);
    const uid = await boundUidByCode(env, code);
    await backfillTeacherLine(env, code, uid, bindEnvLabel(req, body));
    const syncToken = await issueDeviceToken(env, code, uid);
    return json(req, { ok: true, state: 'bound', code, store: info ? info.store : '', uid, syncToken,
      profile: await savedProfile(env, code, uid) });
  }
  if (path === '/api/booking/onboard/bind' || path === '/api/booking/onboard/conflict-notify') {
    const row = await onboardRowByToken(env, body.onboardToken, 'onboard:');
    if (!row || !row.used_at || !S(row.teacher_code).startsWith('uid:'))
      return err(req, 'onboard_not_found', '驗證已失效，請重新完成主動式認證', 404);
    if (now() > Number(row.expires_at))
      return err(req, 'onboard_expired', '驗證已過期，請重新完成主動式認證', 409);
    const uid = S(row.teacher_code).slice(4);
    const code = normCode(body.code);
    if (!code) return err(req, 'code_required', '請輸入老師編號', 400);
    const vs = codeVariants(body.code);
    let staff = await q1(env,
      `SELECT code, store, active FROM staff_codes WHERE code IN (${inPh(vs)}) LIMIT 1`, ...vs);
    if (staff && Number(staff.active) !== 1)
      return err(req, 'code_disabled', '此編號已停用（離職或停用中），請聯絡主管', 403);
    const boundUid = await boundUidByCode(env, code);
    const conflict = !!boundUid && boundUid !== uid;
    if (path === '/api/booking/onboard/conflict-notify') {
      if (!conflict) return err(req, 'no_conflict', '此編號目前沒有綁定衝突', 409);
      const ipHash = await sha256Hex(req.headers.get('CF-Connecting-IP') || '');
      const key = code + ':' + (await sha256Hex(uid)).slice(0, 16);
      const recent = await q1(env,
        `SELECT COUNT(*) AS n FROM download_log WHERE method='bk-conflict' AND code=? AND created_at>?`,
        key, now() - 10 * 60_000);
      if (recent && Number(recent.n) >= 1)
        return err(req, 'rate_limited', '已通知主管，請稍候主管處理，不要重複送出', 429);
      const ipCnt = await q1(env,
        `SELECT COUNT(*) AS n FROM download_log WHERE method='bk-conflict' AND ip_hash=? AND created_at>?`,
        ipHash, now() - 3600_000);
      if (ipCnt && Number(ipCnt.n) >= 5)
        return err(req, 'rate_limited', '通知太頻繁，請稍後再試', 429);
      const notifyCode = normCode(env.BIND_CONFLICT_NOTIFY_CODE || '122') || '122';
      const name = await lineDisplayName(env, uid);
      const sentDc = notifyTeacherDiscord(env, notifyCode,
        `⚠️ 編號綁定衝突\n申請編號：${code}\n申請人 LINE：${name || '（未取得名稱）'}\n時間：${tpStr()}（台北）\n此編號已啟用且已綁定其他 LINE 帳號，申請人表示是本人，請主管確認後處理（系統未自動放行）。`);
      const sent = await notifyTeacherTg(env, notifyCode,
        `⚠️ 編號綁定衝突\n申請編號：${code}\n申請人 LINE：${name || '（未取得名稱）'}\n時間：${tpStr()}（台北）\n此編號已啟用且已綁定其他 LINE 帳號，申請人表示是本人，請主管確認後處理（系統未自動放行）。`);
      await sentDc.catch(() => false);
      await logBindGen(env, key, 'bk-conflict', ipHash);
      return json(req, { ok: true, notified: !!sent, notifyCode,
        message: sent ? '已通知主管，請等主管處理' : '通知送出失敗，請直接聯絡主管' });
    }
    if (conflict) return err(req, 'code_conflict', CONFLICT_MSG, 409, { conflict: true, code });
    const otherCode = await boundCodeByUid(env, uid);
    if (otherCode && otherCode !== code)
      return err(req, 'uid_already_bound', `你的 LINE 已綁定 ${otherCode} 號老師，不能再綁其他編號，請聯絡主管處理。`, 409);
    if (!staff) {
      // 新老師（Chuan 2026-12-27）：已驗證 LINE 身分＋填分店即自動加入，
      // 不必等管理者先建編號；已停用編號與離職老師仍擋，不自動復活。
      const s2 = await q1(env,
        `SELECT code, store, left FROM s2_users WHERE code IN (${inPh(vs)}) AND role='teacher' LIMIT 1`, ...vs).catch(() => null);
      if (s2 && S(s2.left) === '1')
        return err(req, 'code_disabled', '此編號已停用（離職或停用中），請聯絡主管', 403);
      const store = STAFF_STORES.includes(S(body.store)) ? S(body.store)
        : (STAFF_STORES.includes(S(s2 && s2.store)) ? S(s2.store) : '');
      if (!store) return err(req, 'store_required', '請選擇分店後再送出', 400);
      await env.DB.prepare(`INSERT INTO staff_codes (code,store,active,updated_at) VALUES (?,?,1,?)
        ON CONFLICT(code) DO NOTHING`).bind(code, store, now()).run();
      staff = await q1(env, 'SELECT code, store, active FROM staff_codes WHERE code=? LIMIT 1', code);
      if (!staff || Number(staff.active) !== 1)
        return err(req, 'code_disabled', '此編號已停用（離職或停用中），請聯絡主管', 403);
    }
    await env.DB.prepare(`INSERT INTO teacher_line (teacher_code,line_uid,bound_at) VALUES (?,?,?)
      ON CONFLICT(teacher_code) DO UPDATE SET line_uid=excluded.line_uid, bound_at=excluded.bound_at`)
      .bind(code, uid, now()).run();
    // 主動式認證完成同時標記備份綁定，之後換機 LINE 登入可還原、彈窗不再跳
    try { await env.DB.prepare(
      'UPDATE personal_backups SET bound_line_user_id=?, claimed_at=COALESCE(claimed_at,?) WHERE code=?')
      .bind(uid, now(), code).run(); } catch (_e) {}
    const upd = await env.DB.prepare('UPDATE bind_codes SET alt_value=NULL, claim_alt=NULL WHERE value=? AND alt_value=?')
      .bind(row.value, row.alt_value).run();
    if (!upd.meta || upd.meta.changes !== 1)
      return err(req, 'onboard_used', '驗證已使用，請重新完成主動式認證', 409);
    const syncToken = await issueDeviceToken(env, code, uid);
    // index 初始頁欄位接通 me2（Chuan 2026-12-29）：填表欄位直接建 s2 待審核，
    // 進 me2 不再重填；失敗不擋綁定（進 me2 時 s2Me 會再由備份 profile 補接）。
    const s2sync = await syncS2FromIndex(env, uid,
      { ...(body.profile || {}), code, store: S(body.store || staff.store) });
    await notifyAdminEvent(env, code, 'bind-line', 'LINE 綁定完成', envExtra(bindEnvLabel(req, body)));
    return json(req, { ok: true, state: 'bound', code, store: S(body.store || staff.store), uid, syncToken,
      s2Status: s2sync && s2sync.created ? 'pending' : undefined });
  }

  // ----- 客人 -----
  if (path === '/api/booking/guest/submit') {
    const info = await teacherInfo(env, body.code || body.teacherCode);
    if (!info) return err(req, 'unknown_teacher', '查無此老師', 404);
    if (!(await bookingEnabled(env, info.code)))
      return err(req, 'booking_closed', BOOKING_CLOSED_MSG, 403);
    const gp = await guestPaired(env, info.code, body);
    if (!gp.paired)
      return err(req, 'need_pair', '尚未綁定，請先跟老師拿配對碼完成綁定後再預約', 403);
    const v = validateBookingInput(body, { self: false });
    if (v.error) return err(req, v.error, v.message);
    const ipHash = await sha256Hex(req.headers.get('CF-Connecting-IP') || '');
    const ipCnt = await q1(env, 'SELECT COUNT(*) AS n FROM bookings WHERE ip_hash=? AND created_at>?',
      ipHash, now() - 3600_000);
    if (ipCnt && Number(ipCnt.n) >= GUEST_IP_LIMIT_HOUR)
      return err(req, 'rate_limited', '送出太頻繁，請稍後再試', 429);
    const phCnt = await q1(env, 'SELECT COUNT(*) AS n FROM bookings WHERE phone=? AND created_at>?',
      v.phone, now() - 86400_000);
    if (phCnt && Number(phCnt.n) >= GUEST_PHONE_LIMIT_DAY)
      return err(req, 'rate_limited', '此電話今日送出次數已達上限', 429);
    if ((await restDates(env, info.code, v.date, v.date)).has(v.date))
      return err(req, 'rest_day', '老師該日排休，請選其他日期', 409);
    const work = await workHours(env, info.code);
    if (!ITEMS.some(i => i.name === v.item))
      return err(req, 'bad_item', '請選服務項目');
    if (!slotTimesFor(work.workStart, work.workEnd).some(sd => sd.time === v.time))
      return err(req, 'bad_time', '該時間不在老師上下工時段內，請選其他時間');
    if (absMin(v.date, v.time, work) <= nowAbsMinTp())
      return err(req, 'past_time', '該時段已過，請選其他時間', 409);
    const conflicts = await findConflicts(env, info.code, v.date, v.time, v.durationMin, work);
    if (conflicts.length)
      return err(req, 'conflict', '該時段已被預約，請選其他時間', 409, { conflicts });
    const uid = gp.uid || ''; // line/oa 存客人 LINE uid（我的登記查得到）；device 存 dev:雜湊
    const id = await insertBooking(env, info.code, v,
      { source: 'guest', status: 'pending', guestUid: uid, ipHash });
    const notifyText = `🔴 新預約需求\n${v.name} 想約 ${info.code} 號老師\n📅 ${v.date} ${v.time}\n💆 ${v.item}\n📱 ${v.phone}`
      + (v.note ? `\n📝 ${v.note}` : '');
    await ensureBookingReplyColumns(env);
    const bookingRow = await q1(env, 'SELECT * FROM bookings WHERE id=?', id);
    const notify = Promise.all([notifyTeacherTg(env, info.code, notifyText),
      notifyTeacherDiscordBooking(env, bookingRow)
        .then(sent => sent || notifyTeacherDiscord(env, info.code, notifyText))]);
    if (ctx && ctx.waitUntil) ctx.waitUntil(notify); else await notify;
    return json(req, { ok: true, id, teacher: { code: info.code, store: info.store },
      date: v.date, time: v.time, item: v.item, message: '已送出，老師會與您確認，不代表已訂位成功' });
  }
  if (path === '/api/booking/guest/pair-check') {
    const info = await teacherInfo(env, body.code || body.teacherCode);
    if (!info) return err(req, 'unknown_teacher', '查無此老師', 404);
    const gp = await guestPaired(env, info.code, body);
    const enabled = await bookingEnabled(env, info.code);
    return json(req, { ok: true, paired: gp.paired, via: gp.via || null, bookingEnabled: enabled,
      message: enabled ? undefined : BOOKING_CLOSED_MSG,
      teacher: { code: info.code, store: info.store } });
  }
  if (path === '/api/booking/guest/pair') {
    const pairInfo = await teacherInfo(env, body.code || body.teacherCode);
    if (pairInfo && !(await bookingEnabled(env, pairInfo.code)))
      return err(req, 'booking_closed', BOOKING_CLOSED_MSG, 403);
    const rl = await bindGenRateLimit(req, env, normCode(body.code || body.teacherCode) || 'guest', 'bk-guest-pair');
    if (rl.error) return err(req, rl.error, rl.message, rl.status);
    await logBindGen(env, normCode(body.code || body.teacherCode) || 'guest', 'bk-guest-pair', rl.ipHash);
    const uid = await guestUid(env, body);
    if (uid) {
      const r = await doPair(env, uid, body.pairCode);
      if (!r.ok) return err(req, r.error, r.message, r.error === 'unknown_teacher' ? 404 : 400);
      return json(req, { ok: true, already: r.already,
        teacher: { code: r.teacher.code, store: r.teacher.store }, status: r.status });
    }
    // 無 LINE 身分（名片直連 booking2，不觸發 LINE Login）：驗配對碼後發客人裝置 token，
    // 存客人手機 localStorage，之後 pair-check/送預約憑 token 認已綁定。
    const pc = normPairCode(body.pairCode);
    if (!/^\d{8}$/.test(pc)) return err(req, 'bad_pair_code', '配對碼是 8 位數字，請跟老師拿配對碼');
    const row = await q1(env, 'SELECT teacher_code FROM pair_codes WHERE pair_code=?', pc);
    if (!row) return err(req, 'pair_code_not_found', '配對碼不正確，請跟老師確認後再輸入');
    const info = await teacherInfo(env, row.teacher_code);
    if (!info) return err(req, 'unknown_teacher', '查無此老師', 404);
    const want = normCode(body.code || body.teacherCode);
    if (want && want !== info.code)
      return err(req, 'pair_code_mismatch', '這組配對碼不是這位老師的，請跟老師拿正確的配對碼');
    const guestToken = randAlnum(32);
    const devUid = 'dev:' + await sha256Hex(guestToken);
    await env.DB.prepare('INSERT INTO guest_pairs (guest_line_uid,teacher_code,created_at) VALUES (?,?,?)')
      .bind(devUid, info.code, now()).run();
    return json(req, { ok: true, already: false, guestToken,
      teacher: { code: info.code, store: info.store }, status: await readStatus(env, info.code) });
  }
  if (path === '/api/booking/guest/teachers') {
    const uid = await guestUid(env, body);
    if (!uid) return err(req, 'login_required', '請先用 LINE 登入', 401);
    const pairs = await qAll(env, 'SELECT teacher_code FROM guest_pairs WHERE guest_line_uid=? ORDER BY created_at', uid);
    const teachers = [];
    for (const p of pairs) {
      const info = await teacherInfo(env, p.teacher_code);
      if (info) teachers.push({ code: info.code, store: info.store, status: await readStatus(env, info.code) });
    }
    return json(req, { ok: true, teachers });
  }
  if (path === '/api/booking/guest/my' || path === '/api/booking/guest/cancel'
      || path === '/api/booking/guest/accept-suggestion'
      || path === '/api/booking/guest/decline-suggestion') {
    // 自建帳號 oaGuest／配對裝置 token 也能查與回覆自己的登記（p69）
    await ensureBookingReplyColumns(env);
    let uid = await guestUid(env, body);
    const myInfo = (body.code || body.teacherCode) ? await teacherInfo(env, body.code || body.teacherCode) : null;
    if (myInfo) {
      const gp = await guestPaired(env, myInfo.code, body);
      if (gp.paired && gp.uid) uid = gp.uid;
    }
    if (!uid) return err(req, 'login_required', '請先用 LINE 登入', 401);
    if (path === '/api/booking/guest/my') {
      const rows = myInfo
        ? await qAll(env,
          `SELECT * FROM bookings WHERE teacher_code=? AND guest_line_uid=? AND date>=?
           ORDER BY date, time LIMIT 50`, myInfo.code, uid, addDays(todayTp(), -30))
        : await qAll(env,
          `SELECT * FROM bookings WHERE guest_line_uid=? AND date>=?
           ORDER BY date, time LIMIT 50`, uid, addDays(todayTp(), -30));
      const work = myInfo ? await workHours(env, myInfo.code) : { gender: '' };
      return json(req, { ok: true,
        teacher: myInfo ? { code: myInfo.code, store: myInfo.store, gender: work.gender || '' } : null,
        status: myInfo ? await readStatus(env, myInfo.code) : null,
        bookings: rows.map(bookingOut) });
    }
    if (!myInfo) return err(req, 'unknown_teacher', '查無此老師', 404);
    const id = S(body.id).trim();
    const booking = id ? await q1(env,
      'SELECT * FROM bookings WHERE id=? AND teacher_code=? AND guest_line_uid=?',
      id, myInfo.code, uid) : null;
    if (!booking) return err(req, 'not_found', '查無這筆登記', 404);
    if (path === '/api/booking/guest/cancel') {
      if (booking.status === 'cancelled')
        return json(req, { ok: true, booking: bookingOut(booking), already: true });
      if (!['pending','handled','suggested'].includes(S(booking.status)))
        return err(req, 'not_cancellable', '這筆登記目前不能取消', 409);
      await env.DB.prepare(`UPDATE bookings SET status='cancelled', guest_reply='cancelled',
        handled_at=? WHERE id=?`).bind(now(), id).run();
      const updated = await q1(env, 'SELECT * FROM bookings WHERE id=?', id);
      const text = `⚪ 客人取消登記\n${S(updated.guest_name)} 取消 ${myInfo.code} 號老師\n📅 ${updated.date} ${updated.time}\n💆 ${updated.item}`;
      await Promise.all([notifyTeacherTg(env, myInfo.code, text),
        discordEditBookingMessage(env, updated).catch(() => false)]);
      return json(req, { ok: true, booking: bookingOut(updated),
        message: '已取消這筆登記，老師會收到通知，時段已釋出' });
    }
    if (booking.status !== 'suggested')
      return err(req, 'not_suggested', '這筆登記目前沒有待確認的建議時間', 409);
    if (path === '/api/booking/guest/decline-suggestion') {
      await env.DB.prepare(`UPDATE bookings SET status='rejected',
        guest_reply='declined_suggestions', handled_at=? WHERE id=?`).bind(now(), id).run();
      const updated = await q1(env, 'SELECT * FROM bookings WHERE id=?', id);
      const text = `❌ 客人表示建議時間都不行\n${S(updated.guest_name)}・${myInfo.code} 號老師\n原登記 ${updated.date} ${updated.time}・${updated.item}`;
      await Promise.all([notifyTeacherTg(env, myInfo.code, text),
        discordEditBookingMessage(env, updated).catch(() => false)]);
      return json(req, { ok: true, booking: bookingOut(updated),
        message: '已回覆老師這些時間都不行' });
    }
    // accept-suggestion：只能選老師建議的其中一個時間，重新檢查排休/上下工/撞期
    const date = S(body.date).trim(), time = S(body.time).trim();
    if (!parseSuggested(booking).some(o => o.date === date && o.time === time))
      return err(req, 'bad_suggestion', '請選擇老師建議的時間', 400);
    if ((await restDates(env, myInfo.code, date, date)).has(date))
      return err(req, 'rest_day', '老師該日排休，請選其他建議時間', 409);
    const work2 = await workHours(env, myInfo.code);
    if (!slotTimesFor(work2.workStart, work2.workEnd).some(sd => sd.time === time))
      return err(req, 'bad_time', '該時間不在老師上下工時段內，請選其他建議時間');
    if (absMin(date, time, work2) <= nowAbsMinTp())
      return err(req, 'past_time', '該時段已過，請選其他建議時間', 409);
    const conflicts2 = await findConflicts(env, myInfo.code, date, time,
      Number(booking.duration_min) || durationOf(booking.item), work2);
    if (conflicts2.length)
      return err(req, 'conflict', '該時段剛被預約，請選其他建議時間', 409, { conflicts: conflicts2 });
    await env.DB.prepare(`UPDATE bookings SET date=?, time=?, status='handled',
      guest_reply='accepted', handled_at=? WHERE id=?`).bind(date, time, now(), id).run();
    const updated = await q1(env, 'SELECT * FROM bookings WHERE id=?', id);
    const text = `✅ 客人確認建議時間，登記成立\n${S(updated.guest_name)}・${myInfo.code} 號老師\n📅 ${date} ${time}\n💆 ${updated.item}\n📱 ${S(updated.phone)}`;
    await Promise.all([notifyTeacherTg(env, myInfo.code, text),
      discordEditBookingMessage(env, updated).catch(() => false)]);
    return json(req, { ok: true, booking: bookingOut(updated),
      message: '已成立預約，老師會收到通知' });
  }

  // ----- 老師狀態（編號即可切換，未綁定設備也能用；狀態以編號存 D1，綁定後延續） -----
  if (path === '/api/booking/teacher/status' || path === '/api/booking/teacher/status/set') {
    let ct = await codeTeacher(env, body.code || body.teacherCode);
    if (ct.error) { const a = await teacherAuth(env, body);
      if (!a) return err(req, ct.error, ct.message, ct.status);
      ct = { code: a.code, store: a.store }; }
    if (path === '/api/booking/teacher/status/set') {
      const busy = body.busy === true || body.busy === 1 || body.busy === '1';
      const cur = await readStatus(env, ct.code);
      const startedAt = busy ? (cur.busy ? cur.since : now()) : null;
      await env.DB.prepare(`INSERT INTO teacher_status (code,busy,started_at,updated_at) VALUES (?,?,?,?)
        ON CONFLICT(code) DO UPDATE SET busy=excluded.busy, started_at=excluded.started_at, updated_at=excluded.updated_at`)
        .bind(ct.code, busy ? 1 : 0, startedAt, now()).run();
    }
    return json(req, { ok: true, code: ct.code, store: ct.store,
      status: await readStatus(env, ct.code), unhandledCount: await unhandledCount(env, ct.code),
      bookingReady: await bookingReady(env, ct.code) });
  }

  // ----- 綁定前置（編號驗證即可，不要求 LIFF 登入；有身分時以身分為準） -----
  if (['/api/booking/bind/line-code', '/api/booking/bind/tg-invite',
       '/api/booking/bind/status', '/api/booking/pair-code',
       '/api/booking/bind/discord-invite',
       '/api/booking/bind/tg-device-code', '/api/booking/bind/tg-device-verify',
       '/api/booking/bind/discord-device-code', '/api/booking/bind/discord-device-verify'].includes(path)) {
    const auth0 = await teacherAuth(env, body);
    const reqCode = normCode(body.code || body.teacherCode);
    // 設備綁定＝本瀏覽器 token（syncToken/LIFF）有效且對應目前編號；
    // token 無效或對應別的編號 → 未綁定設備（以指定編號查狀態，不以登入身分覆蓋）
    const deviceBound = !!auth0 && (!reqCode || auth0.code === reqCode);
    let code, store, lineUid = '';
    if (auth0 && deviceBound) { code = auth0.code; store = auth0.store; }
    else {
      const ct = await codeTeacher(env, body.code || body.teacherCode);
      if (ct.error) return err(req, ct.error, ct.message, ct.status);
      code = ct.code; store = ct.store; lineUid = ct.lineUid;
    }
    const [lineRow, tgRow] = await Promise.all([
      q1(env, 'SELECT line_uid, bound_at FROM teacher_line WHERE teacher_code=?', code),
      q1(env, 'SELECT tg_chat_id FROM teacher_tg WHERE teacher_code=?', code),
    ]);
    const info0 = await teacherInfo(env, code);
    const lineBound = !!lineRow || !!lineUid || !!(info0 && info0.lineUid) || !!(await boundUidByCode(env, code));
    // 備份綁定與 s2 帳號分開（196）：s2_users 有 userId 只代表能登 2 系列，
    // 不代表 index 本機已 LINE 登入/備份已綁；彈窗與設定頁須以 backupBound 引導。
    const bkRow = await q1(env,
      `SELECT bound_line_user_id FROM personal_backups WHERE code IN (${inPh(codeVariants(code))})
         AND bound_line_user_id IS NOT NULL LIMIT 1`, ...codeVariants(code)).catch(() => null);
    let backupBound = !!lineRow || !!bkRow;
    // 設備已有 LINE 綁定編號並已上傳 D1（122/196 型）：自動回填備份綁定，不再跳搬家彈窗，
    // 判定以 D1 backupBound 為準。來源：LINE accessToken uid 與 s2 登記相符，
    // 或本機 syncToken（綁定後發的設備憑證）帶的 uid 且與 s2 登記不衝突；uid 衝突不自動綁。
    const s2Uid = lineUid || (info0 && info0.lineUid) || '';
    if (!backupBound && path === '/api/booking/bind/status' && auth0 && auth0.uid &&
        auth0.code === code && (s2Uid === auth0.uid || (auth0.via === 'sync-token' && !s2Uid))) {
      await backfillTeacherLine(env, code, auth0.uid, bindEnvLabel(req, body));
      await env.DB.prepare(
        `UPDATE personal_backups SET bound_line_user_id=?, claimed_at=COALESCE(claimed_at,?)
         WHERE code IN (${inPh(codeVariants(code))}) AND bound_line_user_id IS NULL`)
        .bind(auth0.uid, now(), ...codeVariants(code)).run().catch(() => null);
      backupBound = true;
    }
    const s2LineKnown = !!(lineUid || (info0 && info0.lineUid));
    if (path === '/api/booking/bind/status') {
      // 補發安全網（196 已回填完成、transition 通知修好前就綁完）：近 7 天完成
      // 備份綁定但去重 key 不存在者，status 查詢時補通知一次；舊綁定不洗版。
      if (backupBound) {
        const claimedRow = await q1(env,
          `SELECT claimed_at FROM personal_backups WHERE code IN (${inPh(codeVariants(code))})
             AND bound_line_user_id IS NOT NULL AND claimed_at IS NOT NULL
             ORDER BY claimed_at DESC LIMIT 1`, ...codeVariants(code)).catch(() => null);
        const boundAt = Math.max(Number(lineRow && lineRow.bound_at) || 0,
          Number(claimedRow && claimedRow.claimed_at) || 0);
        if (boundAt && now() - boundAt < 7 * 24 * 3600_000) {
          const notified = await q1(env,
            'SELECT key FROM tg_event_notify WHERE key=?', `bind:bind-line:${code}`).catch(() => null);
          if (!notified) await notifyAdminEvent(env, code, 'bind-line', 'LINE 綁定完成',
            envExtra(bindEnvLabel(req, body) || await latestBindEnv(env, code)));
        }
      }
      const [guests, pc] = await Promise.all([
        q1(env, 'SELECT COUNT(*) AS n FROM guest_pairs WHERE teacher_code=?', code),
        q1(env, 'SELECT pair_code FROM pair_codes WHERE teacher_code=?', code),
      ]);
      // 設備認領：綁定碼已貼碼驗證（used_at 有值）→ 憑 claimToken 領 syncToken，一次性
      let syncToken = null, devBound = deviceBound;
      if (!devBound && body.claimToken) {
        const claimHash = 'claim:' + await sha256Hex(S(body.claimToken));
        const row = await q1(env,
          `SELECT value, used_at FROM bind_codes WHERE alt_value=? AND teacher_code=?
             AND purpose IN ('line','line-confirm')`,
          claimHash, code);
        if (row && row.used_at) {
          await env.DB.prepare('UPDATE bind_codes SET alt_value=NULL WHERE value=? AND alt_value=?')
            .bind(row.value, claimHash).run();
          const boundUid = (lineRow && S(lineRow.line_uid)) || lineUid || (info0 && info0.lineUid) || '';
          syncToken = await issueDeviceToken(env, code, boundUid);
          devBound = true;
        }
      }
      let lineName = '';
      if (devBound) {
        const nm = await q1(env, 'SELECT displayName FROM s2_users WHERE code=? LIMIT 1', code);
        if (nm) lineName = S(nm.displayName);
      }
      // 曾綁定設備＝後端真的發過設備 token（sync_tokens 有紀錄）。
      // 不能用 lineBound 推斷：LINE userId 可能來自既有 s2_users 登記，從未綁過設備。
      const cv = codeVariants(code);
      const everRow = await q1(env,
        `SELECT code FROM sync_tokens WHERE code IN (${cv.map(() => '?').join(',')}) LIMIT 1`, ...cv);
      const boundUid = devBound && backupBound
        ? ((lineRow && S(lineRow.line_uid)) || (bkRow && S(bkRow.bound_line_user_id)) || '') : '';
      await ensureDiscordTable(env);
      const dcRow = await q1(env, 'SELECT username, channel_id FROM teacher_discord WHERE code=?', code);
      await ensureOaTables(env);
      const oaRow = await q1(env, `SELECT bot_basic_id,display_name,webhook_ok FROM teacher_oa WHERE code=? AND status='active'`, code);
      const oaAckRow = await q1(env, `SELECT COUNT(*) AS n FROM oa_guests WHERE teacher_code=? AND ack_at IS NOT NULL`, code);
      return json(req, { ok: true, code, store, lineBound, backupBound, s2LineKnown, uid: boundUid, tgBound: !!tgRow,
        discordBound: !!dcRow, discordConfigured: discordConfigured(env),
        discordUsername: devBound && dcRow ? S(dcRow.username) : '',
        discordChannel: dcRow ? code + '-通知頻道' : '',
        oaConnected: !!oaRow, oaBotBasicId: oaRow ? S(oaRow.bot_basic_id) : '',
        oaDisplayName: oaRow ? S(oaRow.display_name) : '', oaWebhookOk: !!(oaRow && oaRow.webhook_ok),
        oaAckCount: oaAckRow ? Number(oaAckRow.n) || 0 : 0,
        deviceBound: devBound, everDeviceBound: !!everRow,
        bookingReady: !!(tgRow || dcRow) && !!everRow, bookingEnabled: await bookingEnabled(env, code),
        deviceLabel: devBound ? '已綁定設備' : '未綁定設備',
        lineName, syncToken,
        profile: devBound && auth0 && auth0.uid ? await savedProfile(env, code, auth0.uid) : null,
        guestCount: guests ? Number(guests.n) || 0 : 0,
        pairCode: pc ? S(pc.pair_code) : null,
        status: await readStatus(env, code), unhandledCount: await unhandledCount(env, code) });
    }
    if (path === '/api/booking/bind/discord-invite') {
      if (!discordConfigured(env))
        return err(req, 'discord_not_configured', 'Discord 通知尚未設定完成，請先用方案一通知APP', 503);
      // 綁定自己改 Discord（Chuan 2026-12-27）：未綁者編號驗證＋限流即可產生
      // 專屬連結加入（與通知APP首次綁定同信任模型）；已綁 Discord 者換綁須已驗身分，
      // 防知道編號就劫持私人頻道（會收到客人電話）。
      await ensureDiscordTable(env);
      const dcBoundRow = await q1(env, 'SELECT code FROM teacher_discord WHERE code=?', code);
      if (dcBoundRow && !deviceBound)
        return err(req, 'already_bound', '此編號已綁定 Discord，如需換綁請聯絡主管重置', 409);
      const rl = await bindGenRateLimit(req, env, code, 'bk-discord');
      if (rl.error) return err(req, rl.error, rl.message, rl.status);
      await env.DB.prepare(
        "DELETE FROM bind_codes WHERE teacher_code=? AND purpose='discord' AND used_at IS NULL")
        .bind(code).run();
      const state = 'dc_' + code + '_' + randAlnum(24);
      const expiresAt = now() + BIND_TTL_MS;
      await env.DB.prepare('INSERT INTO bind_codes (value,alt_value,teacher_code,purpose,expires_at,used_at,created_at) VALUES (?,NULL,?,?,?,?,?)')
        .bind(state, code, 'discord', expiresAt, null, now()).run();
      await logBindGen(env, code, 'bk-discord', rl.ipHash);
      const url = 'https://discord.com/oauth2/authorize?client_id='
        + encodeURIComponent(S(env.DISCORD_APPLICATION_ID))
        + '&response_type=code&redirect_uri=' + encodeURIComponent(DISCORD_REDIRECT)
        + '&scope=' + encodeURIComponent('identify guilds.join')
        + '&state=' + encodeURIComponent(state);
      return json(req, { ok: true, code, url, expiresAt, ttlSec: BIND_TTL_MS / 1000 });
    }
    if (path === '/api/booking/bind/discord-device-code' || path === '/api/booking/bind/discord-device-verify') {
      // 認領設備改 Discord：5 碼確認碼發到老師私人頻道，index 輸入正確發 syncToken
      await ensureDiscordTable(env);
      const dcRow2 = await q1(env, 'SELECT * FROM teacher_discord WHERE code=?', code);
      if (!dcRow2) return err(req, 'discord_not_bound', '此編號尚未綁定 Discord，請先完成 Discord 綁定', 409);
      if (path === '/api/booking/bind/discord-device-code') {
        if (deviceBound) return json(req, { ok: true, code, deviceBound: true, message: '此設備已綁定' });
        const rl = await bindGenRateLimit(req, env, code, 'bk-dcdev');
        if (rl.error) return err(req, rl.error, rl.message, rl.status);
        const r = await createBindCode(env, code, 'discord-device');
        await logBindGen(env, code, 'bk-dcdev', rl.ipHash);
        const sentOk = await notifyTeacherDiscord(env, code,
          `🔐 ${code} 號老師設備確認碼：${r.value}\n請在預約設定頁輸入完成本人確認（10 分鐘內有效、一次性）。不是你操作請忽略。`);
        if (!sentOk) return err(req, 'discord_send_failed', '確認碼傳送失敗，請稍後再試', 502);
        return json(req, { ok: true, code, sent: true, expiresAt: r.expiresAt, ttlSec: BIND_TTL_MS / 1000 });
      }
      const digits = normPairCode(S(body.confirmCode || '').replace(/^確認碼\s*[:：]?\s*/, ''));
      if (!/^\d{5}$/.test(digits)) return err(req, 'bad_confirm_code', '確認碼是 5 位數字，請看 Discord 私人頻道訊息輸入');
      const rl = await bindGenRateLimit(req, env, code, 'bk-dcdev-verify');
      if (rl.error) return err(req, rl.error, rl.message, rl.status);
      await logBindGen(env, code, 'bk-dcdev-verify', rl.ipHash);
      const row = await q1(env,
        `SELECT * FROM bind_codes WHERE value=? AND purpose='discord-device' AND teacher_code=?`,
        'dcdev:' + digits, code);
      if (!row) return err(req, 'confirm_code_wrong', '確認碼不正確，請確認 Discord 私人頻道訊息後再輸入', 400);
      if (row.used_at) return err(req, 'confirm_code_used', '這組確認碼已使用過，請重新傳送一組', 409);
      if (now() > Number(row.expires_at)) return err(req, 'confirm_code_expired', '確認碼已過期（10 分鐘），請重新傳送一組', 409);
      const upd = await env.DB.prepare('UPDATE bind_codes SET used_at=? WHERE value=? AND used_at IS NULL')
        .bind(now(), row.value).run();
      if (!upd.meta || upd.meta.changes !== 1)
        return err(req, 'confirm_code_used', '這組確認碼已使用過，請重新傳送一組', 409);
      const boundUid = (lineRow && S(lineRow.line_uid)) || lineUid || (info0 && info0.lineUid) || '';
      const syncToken = await issueDeviceToken(env, code, boundUid);
      return json(req, { ok: true, code, deviceBound: true, syncToken, message: '設備認領完成' });
    }
    if (path === '/api/booking/bind/tg-device-code') {
      // 新瀏覽器認領：編號已綁 TG 才傳確認碼到老師 TG（未綁先走 TG 邀請綁定）
      if (!tgRow) return err(req, 'tg_not_bound', '此編號尚未綁定通知APP，請先完成通知APP綁定', 409);
      if (deviceBound) return json(req, { ok: true, code, deviceBound: true, message: '此設備已綁定' });
      const rl = await bindGenRateLimit(req, env, code, 'bk-tgdev');
      if (rl.error) return err(req, rl.error, rl.message, rl.status);
      const r = await createBindCode(env, code, 'tg-device');
      await logBindGen(env, code, 'bk-tgdev', rl.ipHash);
      const sentOk = await tgSend(env, tgRow.tg_chat_id,
        `🔐 ${code} 號老師設備確認碼：${r.value}\n請在預約設定頁輸入完成本人確認（10 分鐘內有效、一次性）。不是你操作請忽略。`);
      if (!sentOk) return err(req, 'tg_send_failed', '確認碼傳送失敗，請稍後再試', 502);
      return json(req, { ok: true, code, sent: true, expiresAt: r.expiresAt, ttlSec: BIND_TTL_MS / 1000 });
    }
    if (path === '/api/booking/bind/tg-device-verify') {
      if (!tgRow) return err(req, 'tg_not_bound', '此編號尚未綁定通知APP，請先完成通知APP綁定', 409);
      const digits = normPairCode(S(body.confirmCode || '').replace(/^確認碼\s*[:：]?\s*/, ''));
      if (!/^\d{5}$/.test(digits)) return err(req, 'bad_confirm_code', '確認碼是 5 位數字，請看 TG 訊息輸入');
      const rl = await bindGenRateLimit(req, env, code, 'bk-tgdev-verify');
      if (rl.error) return err(req, rl.error, rl.message, rl.status);
      await logBindGen(env, code, 'bk-tgdev-verify', rl.ipHash);
      const row = await q1(env,
        `SELECT * FROM bind_codes WHERE value=? AND purpose='tg-device' AND teacher_code=?`,
        'tgdev:' + digits, code);
      if (!row) return err(req, 'confirm_code_wrong', '確認碼不正確，請確認 TG 訊息後再輸入', 400);
      if (row.used_at) return err(req, 'confirm_code_used', '這組確認碼已使用過，請重新傳送一組', 409);
      if (now() > Number(row.expires_at)) return err(req, 'confirm_code_expired', '確認碼已過期（10 分鐘），請重新傳送一組', 409);
      const upd = await env.DB.prepare('UPDATE bind_codes SET used_at=? WHERE value=? AND used_at IS NULL')
        .bind(now(), row.value).run();
      if (!upd.meta || upd.meta.changes !== 1)
        return err(req, 'confirm_code_used', '這組確認碼已使用過，請重新傳送一組', 409);
      const boundUid = (lineRow && S(lineRow.line_uid)) || lineUid || (info0 && info0.lineUid) || '';
      const syncToken = await issueDeviceToken(env, code, boundUid);
      return json(req, { ok: true, code, deviceBound: true, syncToken, message: '設備認領完成' });
    }
    if (path === '/api/booking/pair-code') {
      if (body.regenerate === true && !auth0)
        return err(req, 'login_required', '重新產生配對碼需先完成綁定身分驗證', 401);
      const pc = await pairCodeOf(env, code, body.regenerate === true);
      return json(req, { ok: true, code, pairCode: pc,
        formatted: pc.slice(0, 4) + ' ' + pc.slice(4) });
    }
    // 產生綁定碼/邀請：已綁定者換綁需身分，未綁定者編號驗證＋限流
    const isLine = path === '/api/booking/bind/line-code';
    // 已綁 LINE 但未綁定設備：允許產生綁定碼認領設備，貼碼時 webhook 比對 userId，
    // 同人才發 token、不同人擋下（見 handleBookingLineEvent），不會被劫持換綁。
    if (!auth0 && !isLine && tgRow)
      return err(req, 'already_bound', '此編號已綁定通知APP，如需換綁請聯絡主管重置', 409);
    const method = isLine ? 'bk-bind' : 'bk-tg';
    const rl = await bindGenRateLimit(req, env, code, method);
    if (rl.error) return err(req, rl.error, rl.message, rl.status);
    // 已綁其他設備（後端發過設備 token）且這台未綁 → 確認碼 5 碼本人確認；
    // 從未綁設備 → 綁定碼 6 碼首次綁定。
    let kind = 'bind';
    if (isLine && !deviceBound) {
      const cv = codeVariants(code);
      const everRow = await q1(env,
        `SELECT code FROM sync_tokens WHERE code IN (${cv.map(() => '?').join(',')}) LIMIT 1`, ...cv);
      if (everRow) kind = 'confirm';
    }
    const r = await createBindCode(env, code, isLine ? 'line' : 'tg', kind);
    await logBindGen(env, code, method, rl.ipHash);
    if (isLine)
      return json(req, { ok: true, code, bindCode: r.value, claimToken: r.claimToken,
        codeKind: r.kind, codeLabel: r.label, pasteText: r.pasteText,
        reclaim: r.kind === 'confirm', deviceBound,
        expiresAt: r.expiresAt, ttlSec: BIND_TTL_MS / 1000 });
    return json(req, { ok: true, code, param: r.value, manualCode: r.alt, url: r.url,
      expiresAt: r.expiresAt, ttlSec: BIND_TTL_MS / 1000 });
  }

  // ----- 老師（以下皆需身分） -----
  const auth = await teacherAuth(env, body);
  if (!auth) return err(req, 'unauthorized', '身分驗證失敗，請重新開啟', 401);
  const code = auth.code;

  if (path === '/api/booking/teacher/status')
    return json(req, { ok: true, code, store: auth.store, status: await readStatus(env, code),
      unhandledCount: await unhandledCount(env, code) });
  if (path === '/api/booking/teacher/status/set') {
    const busy = body.busy === true || body.busy === 1 || body.busy === '1';
    const cur = await readStatus(env, code);
    const startedAt = busy ? (cur.busy ? cur.since : now()) : null;
    await env.DB.prepare(`INSERT INTO teacher_status (code,busy,started_at,updated_at) VALUES (?,?,?,?)
      ON CONFLICT(code) DO UPDATE SET busy=excluded.busy, started_at=excluded.started_at, updated_at=excluded.updated_at`)
      .bind(code, busy ? 1 : 0, startedAt, now()).run();
    return json(req, { ok: true, code, status: await readStatus(env, code) });
  }
  if (path === '/api/booking/teacher/booking-enabled') {
    // 完成綁定後才提供開關：設備+通知APP都綁才可切（與名片預約鈕門檻一致）
    const ready = await teacherBookingReady(env, code);
    if (!ready.bookingReady)
      return err(req, 'not_bound', '請先完成綁定（Discord＋認領設備）後再設定老點預約開關', 403);
    if (!(await ensureBookingSettings(env))) return err(req, 'internal', '系統忙碌', 500);
    const enabled = !(body.enabled === false || body.enabled === 0 || body.enabled === '0');
    await env.DB.prepare(`INSERT INTO teacher_booking_settings (code,enabled,updated_at) VALUES (?,?,?)
      ON CONFLICT(code) DO UPDATE SET enabled=excluded.enabled, updated_at=excluded.updated_at`)
      .bind(code, enabled ? 1 : 0, now()).run();
    return json(req, { ok: true, code, bookingEnabled: enabled,
      message: enabled ? '老點預約已開放' : '老點預約已關閉，客人將看到未開放預約' });
  }
  if (path === '/api/booking/teacher/list') {
    const from = isDate(body.from) ? S(body.from) : todayTp();
    const to = isDate(body.to) ? S(body.to) : addDays(from, 14);
    const [rows, locks, rest, work] = await Promise.all([
      qAll(env, `SELECT * FROM bookings WHERE teacher_code=? AND status IN ('pending','handled','suggested')
                 AND ((date>=? AND date<=?) OR (status IN ('pending','suggested') AND date>=?))
                 ORDER BY date, time`, code, from, to, todayTp()),
      qAll(env, 'SELECT date, time FROM slot_locks WHERE teacher_code=? AND date>=? AND date<=? ORDER BY date, time', code, from, to),
      restDates(env, code, from, to),
      workHours(env, code),
    ]);
    return json(req, { ok: true, code, store: auth.store, status: await readStatus(env, code),
      unhandledCount: await unhandledCount(env, code),
      bookings: rows.map(bookingOut),
      locks: locks.map(l => ({ date: S(l.date), time: S(l.time) })),
      restDates: [...rest].sort(), workHours: work,
      slots: slotTimesFor(work.workStart, work.workEnd), items: ITEMS });
  }
  if (path === '/api/booking/teacher/add') {
    const v = validateBookingInput(body, { self: true });
    if (v.error) return err(req, v.error, v.message);
    // 自己輸入不擋：重疊或間隔 <30 分都回警告（預覽 p2 撞期提醒）
    const conflicts = await findConflicts(env, code, v.date, v.time, v.durationMin, await workHours(env, code));
    if (!conflicts.length) {
      const nm = Math.max(0, toMin(v.time) - 30);
      const nearTime = String(Math.floor(nm / 60)).padStart(2, '0') + ':' + String(nm % 60).padStart(2, '0');
      const near = await findConflicts(env, code, v.date, nearTime, v.durationMin + 60);
      near.forEach(c => conflicts.push({ ...c, type: 'near' }));
    }
    const id = await insertBooking(env, code, v, { source: 'self', status: 'handled' });
    return json(req, { ok: true, id, conflicts,
      warning: conflicts.length ? '與既有預約/鎖定接近或重疊，請確認是否撞期' : null });
  }
  if (path === '/api/booking/teacher/lock') {
    const date = S(body.date).trim(), time = S(body.time).trim();
    if (!isDate(date) || !isTime(time)) return err(req, 'bad_params', '日期/時間不正確');
    let locked = body.locked;
    if (locked === undefined) { // 未指定＝切換
      const ex = await q1(env, 'SELECT time FROM slot_locks WHERE teacher_code=? AND date=? AND time=?', code, date, time);
      locked = !ex;
    }
    if (locked) await env.DB.prepare(
      'INSERT OR IGNORE INTO slot_locks (teacher_code,date,time,created_at) VALUES (?,?,?,?)')
      .bind(code, date, time, now()).run();
    else await env.DB.prepare('DELETE FROM slot_locks WHERE teacher_code=? AND date=? AND time=?')
      .bind(code, date, time).run();
    return json(req, { ok: true, date, time, locked: !!locked });
  }
  if (path === '/api/booking/teacher/handle' || path === '/api/booking/teacher/cancel') {
    const id = S(body.id).trim();
    if (!id) return err(req, 'bad_params', '缺少預約 id');
    await ensureBookingReplyColumns(env);
    const booking = await q1(env,
      `SELECT * FROM bookings WHERE id=? AND teacher_code=? AND status<>'cancelled'`, id, code);
    if (!booking) return err(req, 'not_found', '查無此預約', 404);
    const cancel = path.endsWith('/cancel');
    const updated = await applyTeacherReply(env, booking, cancel ? 'cancelled' : 'ok');
    return json(req, { ok: true, id, status: updated.status, booking: bookingOut(updated),
      unhandledCount: await unhandledCount(env, code) });
  }
  return json(req, { ok: false, error: 'not_found' }, 404);
}

// ---------- TG webhook（/start bind_… 或手動 TG-…） ----------
export async function handleTgUpdate(env, update) {
  const msg = update && update.message;
  if (!msg || !msg.chat || msg.chat.id == null) return { ok: true, ignored: true };
  const chatId = String(msg.chat.id);
  const userId = msg.from && msg.from.id != null ? String(msg.from.id) : chatId;
  const text = S(msg.text).trim();
  const m = text.match(/^\/start(?:@\S+)?\s+(\S+)$/) || text.match(/^(TG-[A-Za-z0-9]{6})$/i);
  if (m) {
    const value = m[1].toUpperCase().startsWith('TG-') ? m[1].toUpperCase() : m[1];
    const r = await consumeBindCode(env, value, 'tg');
    if (r.state === 'not_found') {
      await tgSend(env, chatId, '這個綁定連結不正確，請回預約設定頁重新產生邀請連結。');
      return { ok: true, handled: 'tg-bind-not-found' };
    }
    if (r.state !== 'ok') {
      await tgSend(env, chatId, r.state === 'used'
        ? '這個綁定連結已使用過，請回預約設定頁重新產生。'
        : '這個綁定連結已過期（10 分鐘），請回預約設定頁重新產生。');
      return { ok: true, handled: 'tg-bind-' + r.state };
    }
    const code = normCode(r.row.teacher_code);
    await env.DB.prepare('DELETE FROM teacher_tg WHERE tg_chat_id=? AND teacher_code<>?').bind(chatId, code).run();
    await env.DB.prepare(`INSERT INTO teacher_tg (teacher_code,tg_chat_id,tg_user_id,bound_at) VALUES (?,?,?,?)
      ON CONFLICT(teacher_code) DO UPDATE SET tg_chat_id=excluded.tg_chat_id,
        tg_user_id=excluded.tg_user_id, bound_at=excluded.bound_at`)
      .bind(code, chatId, userId, now()).run();
    await notifyAdminEvent(env, code, 'bind-tg', '通知APP綁定完成', envExtra(await latestBindEnv(env, code)));
    await tgSend(env, chatId,
      `🎉 ${code} 號老師綁定完成！\n客人送預約時會通知到這裡，點下面開啟你的預約頁。`, miniAppBtn(env));
    return { ok: true, handled: 'tg-bind-ok', code };
  }
  const bound = await q1(env, 'SELECT teacher_code FROM teacher_tg WHERE tg_chat_id=?', chatId);
  if (bound) {
    const n = await unhandledCount(env, normCode(bound.teacher_code));
    await tgSend(env, chatId,
      `${normCode(bound.teacher_code)} 號老師，目前未處理預約 ${n} 筆。客人送預約時會通知到這裡。`, miniAppBtn(env));
  } else {
    await tgSend(env, chatId, '這是雲心閣通知APP。請從預約設定頁點綁定設備按鈕加入，完成綁定後客人預約會通知到這裡。');
  }
  return { ok: true, handled: 'tg-info' };
}

// ---------- LINE webhook 前置處理（綁定碼/配對碼/查詢指令；未命中回 false 走 safety2） ----------
export async function handleBookingLineEvent(env, ev) {
  if (!ev || ev.type !== 'message' || !ev.message || ev.message.type !== 'text') return false;
  const uid = S(ev.source && ev.source.userId || '');
  if (!uid) return false;
  const text = S(ev.message.text).trim();
  const digits = normPairCode(text);

  // 綁定碼 6 碼/確認碼 5 碼（帶前綴「綁定碼 678543」「確認碼 67996」或舊純數字）。
  // 帶前綴＝確定是預約綁定，查無/打錯前綴也回人話提示；純數字查有此碼才接手。
  const parsed = parseLineCodeText(text);
  if (parsed.digits && /^\d{5,6}$/.test(parsed.digits)) {
    const row = await q1(env,
      `SELECT * FROM bind_codes WHERE value=? AND purpose IN ('line','line-confirm','line-onboard')`, parsed.digits);
    if (!row) {
      if (!parsed.kind) return false;
      const spec = LINE_CODE_KINDS[parsed.kind];
      await replyText(env, ev.replyToken, parsed.digits.length !== spec.digits
        ? `${spec.label}是 ${spec.digits} 碼，請回預約設定頁重新產生，整段複製貼上（例：${spec.label} ${'1'.repeat(spec.digits)}）。`
        : `查無這組${spec.label}，可能已失效，請回預約設定頁重新產生，整段複製貼上。`);
      return true;
    }
    const rowKind = row.purpose === 'line-confirm' ? 'confirm' : 'bind';
    if (row.purpose === 'line-onboard' && parsed.kind === 'confirm') {
      await replyText(env, ev.replyToken, '這組是綁定碼，請改貼「綁定碼 ' + row.value + '」整段送出。');
      return true;
    }
    const rowSpec = LINE_CODE_KINDS[rowKind];
    if (parsed.kind && parsed.kind !== rowKind) {
      await replyText(env, ev.replyToken,
        `這組是${rowSpec.label}，請改貼「${rowSpec.label} ${row.value}」整段送出。`);
      return true;
    }
    const r = await consumeBindCode(env, parsed.digits, row.purpose);
    if (r.state !== 'ok') {
      await replyText(env, ev.replyToken, r.state === 'used'
        ? `這組${rowSpec.label}已使用過，請回預約設定頁重新產生。`
        : `這組${rowSpec.label}已過期（10 分鐘），請回預約設定頁重新產生。`);
      return true;
    }
    if (r.row.purpose === 'line-onboard') {
      const boundCode = await boundCodeByUid(env, uid);
      const hintCode = S(r.row.teacher_code).startsWith('hint:')
        ? normCode(S(r.row.teacher_code).slice(5)) : '';
      const labelCode = boundCode || hintCode;
      const label = labelCode ? await teacherLabel(env, labelCode) : '';
      await env.DB.prepare('UPDATE bind_codes SET teacher_code=? WHERE value=?')
        .bind(boundCode || ('uid:' + uid), r.row.value).run();
      // 先回 LINE 再發 TG：backfill 會算搬家進度+發 TG，拖慢會讓 replyToken
      // 失效/老師以為沒回應（13 第一次貼碼 LINE 無回應、TG 卻已發），
      // 且 teacher_code 未寫入前切回網頁 claim 會拿到空編號。
      await replyText(env, ev.replyToken, boundCode
        ? `✅ 驗證完成，你的 LINE 已綁定 ${label}，請回網頁繼續。`
        : label
          ? `✅ 驗證完成（${label}），請回網頁填寫老師編號與分店完成綁定。`
          : '✅ 驗證完成，請回網頁填寫老師編號與分店完成綁定。');
      if (boundCode) await backfillTeacherLine(env, boundCode, uid);
      return true;
    }
    const code = normCode(r.row.teacher_code);
    // 已綁定者認領設備：userId 必須與已綁相同，不同人擋下不覆寫（防劫持）
    const exLine = await q1(env, 'SELECT line_uid FROM teacher_line WHERE teacher_code=?', code);
    const infoB = await teacherInfo(env, code);
    const boundUid = (exLine && S(exLine.line_uid)) || (infoB && infoB.lineUid) || '';
    if (boundUid && boundUid !== uid) {
      await replyText(env, ev.replyToken,
        `這組${rowSpec.label}屬於 ${code} 號老師，但你的 LINE 與已綁定的帳號不同，無法認領。如需換綁請聯絡主管重置。`);
      return true;
    }
    const reclaim = !!exLine; // 已有 teacher_line 才是設備認領；僅 s2 有 uid 視為首次綁定（附 TG 邀請）
    await env.DB.prepare('DELETE FROM teacher_line WHERE line_uid=? AND teacher_code<>?').bind(uid, code).run();
    await env.DB.prepare(`INSERT INTO teacher_line (teacher_code,line_uid,bound_at) VALUES (?,?,?)
      ON CONFLICT(teacher_code) DO UPDATE SET line_uid=excluded.line_uid, bound_at=excluded.bound_at`)
      .bind(code, uid, now()).run();
    let tgLine = '';
    if (!reclaim) try {
      const inv = await createBindCode(env, code, 'tg');
      tgLine = inv.url
        ? `\n✈️ 預約通知走 Telegram，如尚未綁定請加入完成綁定（10 分鐘內有效）：\n${inv.url}\n或加入 bot 後輸入個人唯一碼：${inv.alt}`
        : `\n✈️ 加入 Telegram 預約通知 bot 後，輸入個人唯一碼完成綁定（10 分鐘內有效）：${inv.alt}`;
    } catch (_e) {}
    const label2 = await teacherLabel(env, code);
    await replyText(env, ev.replyToken, reclaim
      ? `✅ ${label2}，${rowSpec.label}正確！這個設備已認領綁定，請回預約設定頁查看。`
      : `✅ ${label2}，${rowSpec.label}正確！LINE 主動式認證完成（備份認證），客人配對碼已可使用。${tgLine}`);
    if (!reclaim) await notifyAdminEvent(env, code, 'bind-line', 'LINE 綁定完成', envExtra(await latestBindEnv(env, code)));
    return true;
  }

  // 8 位客人配對碼（前 4 位為補零編號；老師存在才接手）
  if (/^\d{8}$/.test(digits)) {
    const row = await q1(env, 'SELECT teacher_code FROM pair_codes WHERE pair_code=?', digits);
    if (!row && !(await teacherInfo(env, digits.slice(0, 4)))) return false;
    const r = await doPair(env, uid, digits);
    if (!r.ok) { await replyText(env, ev.replyToken, r.message + '（配對碼格式：0122 4839）'); return true; }
    await lineReply(env, ev.replyToken, [
      { type: 'text', text: r.already ? `你已配對 ${r.teacher.code} 號老師 ✅` : `已新增 ${r.teacher.code} 號老師 ✅` },
      teacherFlex(env, r.teacher, r.status),
    ]);
    return true;
  }

  // 查詢指令
  if (QUERY_CMDS.includes(text)) {
    const pairs = await qAll(env, 'SELECT teacher_code FROM guest_pairs WHERE guest_line_uid=? ORDER BY created_at', uid);
    if (!pairs.length) {
      await replyText(env, ev.replyToken,
        '你還沒有配對老師。請輸入老師給的 8 位配對碼（例：0122 4839），配對後就能預約。');
      return true;
    }
    const msgs = [];
    for (const p of pairs.slice(0, 4)) {
      const info = await teacherInfo(env, p.teacher_code);
      if (info) msgs.push(teacherFlex(env, info, await readStatus(env, info.code)));
    }
    const mine = await qAll(env,
      `SELECT teacher_code, date, time, item, status FROM bookings
       WHERE guest_line_uid=? AND status<>'cancelled' AND date>=? ORDER BY date, time LIMIT 5`, uid, todayTp());
    if (mine.length) msgs.push({ type: 'text', text: '你的預約：\n' + mine.map(b =>
      `・${b.date} ${b.time} ${b.teacher_code} 號老師 ${b.item}${b.status === 'pending' ? '（待老師確認）' : ''}`).join('\n') });
    await lineReply(env, ev.replyToken, msgs.slice(0, 5));
    return true;
  }
  return false;
}
