// counter2（主櫃牌況／訂單／候位／預約／交班結帳／支出）CF 版 — 第5批
// 移植自 GAS counter2.gs v1.0-017（+ leave2.gs 的請假判斷、safety2.gs 身分權限語意），
// action 名稱、參數、回傳形狀、離線佇列協定（cnBatch ops + id 去重）原樣保留，前端不需改協定。
// 身分/權限共用 gb2n2.js 的 who/ctx（讀 s2_users/s2_mgrs，perm.all=區經理以上＋管理者）。
// D1 表：cn_plates/cn_plate_log/cn_orders/cn_bookings/cn_guests/cn_waits/cn_shifts/
//        cn_expenses/cn_kiosks/cn_pcodes/cn_day_codes（欄位同 GAS 試算表，全 TEXT）
//        + cn_ops（離線操作去重，取代 GAS CacheService 'cnop:' 6 小時快取，保留 7 天）
//        + cn_fails（登入碼連錯鎖定，取代 GAS CacheService）
// 請假牌（預排休/長假）讀 lv2_leaves/lv2_long（leave2 批次的表，欄位同 GAS LV2Leaves/LV2Long）；
// 表不存在或未匯入時比照 GAS _cnLeaveSet 的 try/catch：視為無請假，不擋主櫃。
// Secrets：CN_CODE_SECRET（必填，必須抄 GAS Script Properties 原值！換值＝當日登入碼全失效、
//          已發 codeSession 全失效；缺值時相關 action 明確報錯，不自動產生、不降級）、
//          S2_ADMIN_IDS（既有，共用）。
//
// 【整合方式（主對話）】比照前批，在 worker/index.js 的 /api/action 路由最前面加：
//   import { handleCounter2 } from './counter2.js';
//   const cnr = await handleCounter2(env, body.action, body);
//   if (cnr !== null) return json(req, cnr);
// （cn* 與既有 gb2/n2/b2/sb2/s2/sf 無重名，放哪一層都可以；未知 action 回 null 續走後面。）
import { S, who, ctx, S2_LEVELS } from './gb2n2.js';

const CN_STORES = ['龍山寺店'];
const CN_POS = ['1','2','3','4','5','6','7','8','9','10','11','12','21','22','23','31','32','33','34','35','36','37','38','39','310','311'];
const CN_MIN = 60000, CN_HOUR = 3600e3, CN_DAY = 86400e3, CN_GREEN_LIMIT = 3600;
const CN_BIZ_CUT = 3; // 營業日換日小時（台北）：03:00 前仍算前一營業日
const ALL_IDX = 4;    // 區經理（S2_ALL_IDX）
const NO_SECRET = 'CN_CODE_SECRET 未設定,請在 Cloudflare 後台以「秘密」類型填入 GAS 原值';
const num = x => parseInt(x, 10) || 0;
const hr = v => { const n = parseInt(v, 10); return (n >= 1 && n <= 24) ? n : 0; };
const shiftNorm = v => { const x = S(v).trim().toLowerCase(); if (x === 'early' || x.indexOf('早') === 0) return 'early'; if (x === 'late' || x.indexOf('晚') === 0) return 'late'; return ''; };

// ── 台北時間（UTC+8 無 DST，直接位移算）──
const tp = ms => new Date(ms + 8 * CN_HOUR);
const dateKey = ms => tp(ms).toISOString().slice(0, 10);
const hm = ms => tp(ms).toISOString().slice(11, 16);
const hourNow = ms => tp(ms).getUTCHours();
const mid = ms => Math.floor((ms + 8 * CN_HOUR) / CN_DAY) * CN_DAY - 8 * CN_HOUR;
const bizDay = ms => dateKey(ms - CN_BIZ_CUT * CN_HOUR);
const bdayStart = d => Date.parse(d + 'T03:00:00+08:00');
function windowOf(now) { // 灰牌顯示時段（R5.16）
  const d0 = mid(now), hn = hourNow(now);
  if (hn >= 5 && hn < 11) return [d0 + 4 * CN_HOUR, d0 + 12 * CN_HOUR - 1];
  if (hn >= 11 && hn < 17) return [d0 + 12 * CN_HOUR, d0 + 17 * CN_HOUR];
  if (hn >= 17 && hn < 23) return [d0 + 18 * CN_HOUR, d0 + 24 * CN_HOUR];
  if (hn >= 23) return [d0 + 24 * CN_HOUR, d0 + 29 * CN_HOUR - 1];
  return [d0, d0 + 5 * CN_HOUR - 1];
}
function shiftKey(u, now) { // 班別歸屬日（R5.22）：跨午夜以下牌日期為準
  const on = hr(u.onHour), off = hr(u.offHour);
  if (on && off && off < on && hourNow(now) >= on) return dateKey(now + CN_DAY);
  return dateKey(now);
}
function dueOf(u, row, now, win) {
  const h = hr(u.onHour); if (!h) return 0;
  const d0 = mid(now), lastOn = row ? num(row.lastOn) : 0; let best = 0;
  [-1, 0, 1].forEach(k => {
    const D = d0 + k * CN_DAY + h * CN_HOUR;
    if (lastOn >= D - CN_HOUR) return;
    if (((D <= now && D >= now - 12 * CN_HOUR) || (D >= win[0] && D <= win[1])) && (!best || D < best)) best = D;
  });
  return best;
}
const opTime = ts => { const sn = Date.now(), t = parseInt(ts, 10); return (t >= sn - 72 * CN_HOUR && t <= sn + 60000) ? t : sn; };

// ── D1 小工具（全 TEXT，更新以自然鍵）──
async function q(env, sql, ...bind) { const r = await env.DB.prepare(sql).bind(...bind.map(S)).all(); return r.results || []; }
async function ins(env, tbl, obj) {
  const ks = Object.keys(obj);
  return env.DB.prepare(`INSERT INTO ${tbl} (${ks.join(',')}) VALUES (${ks.map(() => '?').join(',')})`).bind(...ks.map(k => S(obj[k]))).run();
}
async function updBy(env, tbl, where, obj) {
  const ks = Object.keys(obj), ws = Object.keys(where); if (!ks.length) return;
  await env.DB.prepare(`UPDATE ${tbl} SET ${ks.map(k => k + '=?').join(',')} WHERE ${ws.map(k => k + '=?').join(' AND ')}`)
    .bind(...ks.map(k => S(obj[k])), ...ws.map(k => S(where[k]))).run();
}
const allRows = async (env, tbl) => q(env, `SELECT * FROM ${tbl}`);

// ── 雜湊 / HMAC（演算法照 GAS：SHA-256 hex、HMAC-SHA256）──
const enc = new TextEncoder();
const hexOf = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function shaHex(s) { return hexOf(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
async function hmac(env, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(S(env.CN_CODE_SECRET)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
// 每日動態登入碼：HMAC(secret, uid|營業日|加值) 前 4 bytes 大端 % 1000000 取 6 位（同 GAS _cnDayCode）
async function dayCode(env, uid, day, add) {
  const sig = await hmac(env, uid + '|' + day + '|' + add);
  let n = 0; for (let i = 0; i < 4; i++) n = n * 256 + sig[i];
  return ('000000' + (n % 1000000)).slice(-6);
}
const dayHash = (day, code) => shaHex('mp-cn-d1|' + day + '|' + code);
const sessSign = async (env, pl) => hexOf(await hmac(env, 'cs1|' + pl));
const b64url = s => btoa(String.fromCharCode(...enc.encode(s))).replace(/\+/g, '-').replace(/\//g, '_'); // 保留 = padding，同 GAS base64EncodeWebSafe
async function sessVerify(env, tok) {
  try {
    const a = S(tok).split('.'); if (a.length !== 2 || a[1] !== await sessSign(env, a[0])) return null;
    const b64 = a[0].replace(/-/g, '+').replace(/_/g, '/');
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64 + '='.repeat((4 - b64.length % 4) % 4)), c => c.charCodeAt(0))));
    if (!o || o.e < Date.now() || CN_STORES.indexOf(o.s) < 0) return null;
    return o;
  } catch (_e) { return null; }
}

// ── 連錯鎖定（cn_fails 取代 CacheService；10 分鐘窗）──
async function failCount(env, key) {
  const r = await q(env, 'SELECT n,exp FROM cn_fails WHERE key=?', key);
  return (r[0] && num(r[0].exp) > Date.now()) ? num(r[0].n) : 0;
}
async function failBump(env, key) {
  const n = await failCount(env, key);
  await env.DB.prepare('INSERT INTO cn_fails (key,n,exp) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET n=excluded.n,exp=excluded.exp')
    .bind(key, S(n + 1), S(Date.now() + 600000)).run();
}
const failClear = (env, key) => env.DB.prepare('DELETE FROM cn_fails WHERE key=?').bind(key).run();

// ── 操作人與每日碼 ──
function operators(env, users, mgrs, store) {
  const out = {}, byUid = {};
  users.forEach(u => { byUid[S(u.lineUserId)] = u; });
  users.forEach(u => { if (S(u.role) === 'counter' && S(u.store) === store && S(u.left) !== '1') out[S(u.lineUserId)] = S(u.code || u.displayName || u.lineUserId).slice(0, 20); });
  mgrs.forEach(m => {
    const idx = S2_LEVELS.indexOf(S(m.level)); if (idx < 0) return;
    if (!(idx >= ALL_IDX || S(m.store) === store)) return;
    const uid = S(m.lineUserId), u = byUid[uid]; if (u && S(u.left) === '1') return;
    out[uid] = S((u && u.code) || m.label || m.level || uid).slice(0, 20);
  });
  S(env.S2_ADMIN_IDS).split(',').map(s => s.trim()).filter(Boolean).forEach(uid => {
    const u = byUid[uid]; if (u && S(u.left) === '1') return;
    if (!out[uid]) out[uid] = S((u && u.code) || '管理者').slice(0, 20);
  });
  return Object.keys(out).map(uid => ({ uid, name: out[uid] }));
}
// 取得某營業日全店操作人的碼；未發行者現在發行（加值 0 起，撞到同日已發行碼才遞增，先發行者不改）
async function dayCodes(env, users, mgrs, store, day) {
  const ops = operators(env, users, mgrs, store); if (!ops.length) return [];
  const readAdds = async () => {
    const m = {};
    (await q(env, 'SELECT uid,"add" AS addv FROM cn_day_codes WHERE day=? AND store=?', day, store)).forEach(r => { m[S(r.uid)] = parseInt(r.addv, 10) || 0; });
    return m;
  };
  let addOf = await readAdds();
  const used = {};
  for (const o of ops) if (addOf[o.uid] !== undefined) used[await dayCode(env, o.uid, day, addOf[o.uid])] = o.uid;
  let fresh = false;
  for (const o of ops) {
    if (addOf[o.uid] !== undefined) continue;
    let a = 0, c = await dayCode(env, o.uid, day, a);
    while (used[c] && a < 200) { a++; c = await dayCode(env, o.uid, day, a); }
    used[c] = o.uid; addOf[o.uid] = a; fresh = true;
    await env.DB.prepare('INSERT OR IGNORE INTO cn_day_codes (day,store,uid,"add",at) VALUES (?,?,?,?,?)')
      .bind(day, store, o.uid, S(a), S(Date.now())).run();
  }
  if (fresh) addOf = await readAdds(); // 併發發行時以已存入的加值為準
  const out = [];
  for (const o of ops) out.push({ uid: o.uid, name: o.name, code: await dayCode(env, o.uid, day, addOf[o.uid] || 0), add: addOf[o.uid] || 0 });
  return out;
}
async function opList(env, users, mgrs, store) { // 前一營業日（寬限）/今日/明日雜湊 {h,n,d}，供 iPad 離線驗證
  const now = Date.now(), out = [];
  for (const d of [bizDay(now - CN_DAY), bizDay(now), bizDay(now + CN_DAY)])
    for (const x of await dayCodes(env, users, mgrs, store, d)) out.push({ h: await dayHash(d, x.code), n: x.name, d });
  return out;
}

// ── 身分（_cnWho / _cnMgrWho）──
async function loadPeople(env) { return { users: await allRows(env, 's2_users'), mgrs: await allRows(env, 's2_mgrs') }; }
async function kioskDev(env, tok) {
  const t = S(tok).trim(); if (t.length < 20) return null;
  const r = await q(env, 'SELECT * FROM cn_kiosks WHERE tokenHash=?', await shaHex('dev|' + t));
  return r.find(x => S(x.revoked) !== '1') || null;
}
async function cnWho(env, p) {
  if (p && !p.kioskToken && p.codeSession) {
    if (!S(env.CN_CODE_SECRET)) return { err: NO_SECRET };
    const s = await sessVerify(env, p.codeSession);
    if (!s) return { err: '登入已過期,請重新輸入登入碼' };
    return { uid: 'code:' + s.u, u: null, perm: {}, store: s.s, by: S(s.n).slice(0, 20), codeSess: true, ...(await loadPeople(env)) };
  }
  if (p && p.kioskToken) {
    const d = await kioskDev(env, p.kioskToken);
    if (!d) return { err: '公務機通行證已失效,請由主管重新鎖定' };
    return { uid: 'kiosk:' + d.id, u: null, perm: {}, store: S(d.store), by: S(p.op || d.byName || '公務機').slice(0, 20), kiosk: true, ...(await loadPeople(env)) };
  }
  const uid = await who(env, p); if (!uid) return { err: '登入驗證失敗,請重新開啟' };
  const c = await ctx(env, uid), u = c.u, perm = c.perm;
  if (u && S(u.left) === '1' && !perm.admin) return { err: '此帳號已離職,無法使用' };
  const isCounter = !!u && S(u.role) === 'counter';
  if (!(perm.admin || perm.isMgr || isCounter)) return { err: '只有櫃台與主管可以使用' };
  const store = S(p.store || (u && u.store) || perm.store || '');
  if (CN_STORES.indexOf(store) < 0) return { err: '此功能目前只開放:' + CN_STORES.join('、') };
  if (!perm.admin && !perm.all && S(perm.store || (u && u.store) || '') !== store) return { err: '只能操作自己的店' };
  return { uid, u, perm, store, by: S((u && u.code) || perm.level || uid).slice(0, 20), users: c.users, mgrs: c.mgrs };
}
async function mgrWho(env, p) { // 經理以上、LINE 登入（鎖定/解除用）
  const uid = await who(env, p); if (!uid) return { err: '需要用 LINE 登入(登入驗證失敗)' };
  const c = await ctx(env, uid);
  return { uid, u: c.u, perm: c.perm, users: c.users, mgrs: c.mgrs,
    name: S((c.u && c.u.code) || c.perm.level || uid).slice(0, 20),
    store: S((c.u && c.u.store) || c.perm.store || ''),
    isBoss: !!(c.perm.admin || c.perm.idx >= S2_LEVELS.indexOf('經理')) };
}

// ── 店內資料載入（orders 預設只載近期＋進行中；報表/交班試算另載全店）──
async function loadStore(env, w, ordersMode) {
  const now = Date.now();
  w.plates = await q(env, 'SELECT * FROM cn_plates WHERE store=?', w.store);
  w.orders = ordersMode === 'all'
    ? await q(env, 'SELECT * FROM cn_orders WHERE store=?', w.store)
    : await q(env, "SELECT * FROM cn_orders WHERE store=? AND (status IN ('seating','serving','wait_pay') OR CAST(createdAt AS INTEGER)>=?)", w.store, S(now - 8 * CN_DAY));
  w.bookings = await q(env, 'SELECT * FROM cn_bookings WHERE store=? AND CAST(at AS INTEGER)>=?', w.store, S(now - CN_DAY));
  w.waits = await q(env, 'SELECT * FROM cn_waits WHERE store=? AND CAST(createdAt AS INTEGER)>=?', w.store, S(now - CN_DAY));
  w.guests = await q(env, 'SELECT * FROM cn_guests WHERE store=?', w.store);
  w.shifts = await q(env, 'SELECT * FROM cn_shifts WHERE store=?', w.store);
  w.expenses = await q(env, 'SELECT * FROM cn_expenses WHERE store=?', w.store);
  try { w.lvLeaves = await q(env, 'SELECT * FROM lv2_leaves WHERE store=?', w.store); } catch (_e) { w.lvLeaves = []; }
  try { w.lvLong = await q(env, 'SELECT * FROM lv2_long WHERE store=?', w.store); } catch (_e) { w.lvLong = []; }
  return w;
}
async function log(env, store, code, act, by, note) {
  try { await ins(env, 'cn_plate_log', { ts: Date.now(), store, code, act, by, note: note ? JSON.stringify(note) : '' }); } catch (_e) {}
}

// ── 預排休/長假：今天是否休假（同 GAS _cnLeaveSet，資料改讀 lv2_*）──
function leaveSet(w, now) {
  const set = {};
  try {
    const dates = {}; [dateKey(now - CN_DAY), dateKey(now), dateKey(now + CN_DAY)].forEach(d => { dates[d] = 1; });
    const users = {};
    w.users.forEach(u => { if (S(u.store) === w.store && S(u.role) === 'teacher') users[S(u.code).trim()] = u; });
    (w.lvLeaves || []).filter(r => S(r.store) === w.store && (S(r.status) === 'approved' || S(r.status) === 'pending') && dates[S(r.date)]).forEach(r => {
      const c = S(r.code || r.label || '').trim(), u = users[c]; if (!u) return;
      if (S(r.date) !== shiftKey(u, now)) return;
      const sh = shiftNorm(u.shift); if (S(r.shift) && sh && S(r.shift) !== sh) return;
      set[c] = 1;
    });
    const dow0 = date => new Date(date + 'T00:00:00Z').getUTCDay();
    (w.lvLong || []).filter(x => S(x.store) === w.store && S(x.status) === 'approved' && ['fixed','alt','leave','rest'].includes(S(x.kind))).forEach(x => {
      const c = S(x.code || '').trim(), u = users[c]; if (!u) return;
      const date = shiftKey(u, now);
      if (!(S(x.start) <= date && (!S(x.end) || S(x.end) >= date))) return;
      const sh = shiftNorm(u.shift); if (S(x.shift) && sh && S(x.shift) !== sh) return;
      const hit = (S(x.kind) === 'leave' || S(x.kind) === 'rest') ? true
        : S(x.kind) === 'fixed' ? S(x.days).split(',').indexOf(String(dow0(date))) >= 0
        : ((parseInt(date.slice(8), 10) % 2 === 1) === (S(x.days) === 'odd'));
      if (hit) set[c] = 1;
    });
  } catch (_e) {}
  return set;
}

// ── 牌況組裝（_cnBuild / _cnLedger / _cnOrders / _cnWaits / _cnBookings）──
const segsOf = r => { try { const a = JSON.parse(r.greenSegs || '[]'); return Array.isArray(a) ? a : []; } catch (_e) { return []; } };
const shOut = r => ({ id: S(r.id), kind: S(r.kind), at: num(r.at), by: S(r.by), since: num(r.since), petty: Number(r.petty) || 0, cash: Number(r.cash) || 0, expense: Number(r.expense) || 0, expNote: S(r.expNote), expected: Number(r.expected) || 0, actual: S(r.actual) === '' ? null : Number(r.actual), unpaid: num(r.unpaid), note: S(r.note) });
function ledger(w, now) {
  const day = bizDay(now);
  const shifts = w.shifts.filter(r => S(r.bday) === day).sort((a, b) => num(a.at) - num(b.at))
    .map(r => Object.assign(shOut(r), { bday: S(r.bday), id: S(r.id).replace(/^sh/, '') }));
  const prev = w.shifts.filter(r => S(r.bday) !== day).sort((a, b) => num(b.at) - num(a.at))[0];
  const exps = w.expenses.filter(r => S(r.bday) === day && S(r.void) !== '1').sort((a, b) => num(a.at) - num(b.at))
    .map(r => ({ id: S(r.id).replace(/^ex/, ''), at: num(r.at), by: S(r.by), amount: Number(r.amount) || 0, note: S(r.note), bday: S(r.bday) }));
  return { bday: day, shifts, exps, prevPetty: prev ? (Number(prev.petty) || 0) : 0 };
}
function ordersOut(w, now) {
  const closeAt = w.shifts.filter(r => S(r.kind) === 'close').reduce((a, r) => Math.max(a, num(r.at)), 0);
  return w.orders.filter(x => S(x.status) === 'seating' || S(x.status) === 'serving'
      || (S(x.status) === 'wait_pay' && now - num(x.doneAt) < 72 * CN_HOUR)
      || (S(x.status) === 'done' && now - num(x.paidAt) < 12 * CN_HOUR && Math.max(num(x.paidAt), num(x.doneAt)) > closeAt))
    .map(x => ({ id: S(x.id), code: S(x.code), item: S(x.item), pos0: S(x.pos0), pos: S(x.pos), start: num(x.start), end: num(x.end), transfer: num(x.transfer), createdAt: num(x.createdAt), status: S(x.status), doneAt: num(x.doneAt), paidAt: num(x.paidAt), openBy: S(x.openBy), paidBy: S(x.paidBy), title: S(x.title), src: S(x.src), gname: S(x.gname), ordAt: num(x.ordAt), ordBy: S(x.ordBy), gid: S(x.gid) || S(x.id), phone: S(x.phone), no: S(x.no), price: S(x.price) === '' ? null : num(x.price), payInfo: S(x.payInfo), prepaid: S(x.prepaid) === '1' ? '1' : '', start0: num(x.start0), doneBy: S(x.doneBy), movedAt: num(x.movedAt) }))
    .sort((a, b) => a.createdAt - b.createdAt);
}
function build(w, now) {
  now = now || Date.now();
  const win = windowOf(now), leave = leaveSet(w, now), byCode = {};
  w.plates.forEach(r => { byCode[S(r.code)] = r; });
  const mgrIds = {}; w.mgrs.forEach(m => { if (S2_LEVELS.indexOf(S(m.level)) >= 0) mgrIds[S(m.lineUserId)] = 1; });
  const out = [];
  w.users.filter(u => S(u.store) === w.store && S(u.role) === 'teacher' && S(u.left) !== '1' && S(u.status) !== 'pending' && S(u.code || '').trim()).forEach(u => {
    const code = S(u.code).trim(), r = byCode[code] || null;
    let st = r ? S(r.state) : 'off';
    const key = shiftKey(u, now);
    const o = { code, name: S(u.displayName), gender: S(u.gender), nation: S(u.nation), shift: shiftNorm(u.shift), onHour: hr(u.onHour), offHour: hr(u.offHour), mgr: !!mgrIds[S(u.lineUserId)], state: st, seq: r ? (parseFloat(r.seq) || 0) : 0 };
    if (st === 'white' || st === 'red' || st === 'green') {
      o.onAt = num(r.onAt); o.onBy = S(r.onBy); o.onNote = S(r.onNote); o.zhun = num(r.zhun);
      if (st === 'red') { o.redItem = S(r.redItem); o.redPos = S(r.redPos); o.redStart = num(r.redStart); o.redEnd = num(r.redEnd); o.redPos2 = S(r.redPos2); o.redTransfer = num(r.redTransfer); }
    }
    o.greenUsed = r && S(r.greenDate) === key ? num(r.greenUsed) : 0;
    o.greenSegs = r && S(r.greenDate) === key ? segsOf(r) : [];
    o.greenLimit = CN_GREEN_LIMIT;
    if (st === 'green') o.greenStart = num(r.greenStart);
    if (st === 'white' || st === 'red' || st === 'green') { out.push(o); return; }
    const tempLeave = st === 'leave' && (now - num(r.leaveAt)) < 16 * CN_HOUR;
    if (tempLeave || leave[code]) { o.state = 'leave'; o.leaveKind = tempLeave ? 'temp' : 'plan'; out.push(o); return; }
    const due = dueOf(u, r, now, win);
    if (due) { o.state = 'gray'; o.due = due; const lt = r ? num(r.lateTo) : 0; if (lt) { o.lateTo = lt; o.lateKind = S(r.lateKind) || 'late'; } out.push(o); return; }
    o.state = 'off'; out.push(o);
  });
  const by = s => out.filter(x => x.state === s);
  const codeCmp = (a, b) => (parseInt(a.code, 10) || 0) - (parseInt(b.code, 10) || 0);
  return {
    now, store: w.store, window: win, ledger: ledger(w, now),
    waits: w.waits.filter(x => S(x.status) === 'waiting' && now - num(x.createdAt) < 12 * CN_HOUR)
      .sort((a, b) => num(a.createdAt) - num(b.createdAt))
      .map(x => { let it = []; try { it = JSON.parse(x.items || '[]'); } catch (_e) {} return { id: S(x.id), phone: S(x.phone), name: S(x.name), title: S(x.title), src: S(x.src), sur: S(x.sur), items: it, createdAt: num(x.createdAt) }; }),
    orders: ordersOut(w, now),
    bookings: w.bookings.filter(x => S(x.status) === 'booked' && num(x.at) >= now - 3 * CN_HOUR && num(x.at) <= now + 14 * CN_DAY)
      .map(x => { let it = null; try { it = JSON.parse(x.it || 'null'); } catch (_e) {} return { id: S(x.id), code: S(x.code), at: num(x.at), it, item: S(x.item), title: S(x.title), sur: S(x.sur), giv: S(x.giv), phone: S(x.phone), src: S(x.src), createdBy: S(x.createdBy) }; })
      .sort((a, b) => a.at - b.at),
    white: out.filter(x => x.state === 'white' || x.state === 'green').sort((a, b) => a.seq - b.seq || (a.onAt - b.onAt)),
    gray: by('gray').sort((a, b) => (a.lateTo || a.due) - (b.lateTo || b.due) || a.due - b.due || codeCmp(a, b)),
    red: by('red').sort((a, b) => a.redStart - b.redStart),
    off: by('off').sort(codeCmp),
    leave: by('leave').sort(codeCmp),
  };
}

// ── 寫入小工具（同步更新記憶體副本，同一批 ops 依序看得到前一筆）──
const phoneOf = v => { const d = S(v).replace(/[^0-9]/g, ''); return (d.length >= 8 && d.length <= 15) ? d : ''; };
const titleOf = v => (S(v) === '先生' || S(v) === '小姐') ? S(v) : '';
const srcOf = v => ['現場','電話','自約'].includes(S(v)) ? S(v) : '';
async function savePlate(env, w, code, obj, expect) {
  const cur = w.plates.find(r => S(r.code) === code);
  if (cur) {
    if (expect !== undefined) { // 狀態條件更新：多台同時操作時後到者衝突失敗（取代 GAS LockService）
      const ks = Object.keys(obj);
      const res = await env.DB.prepare(`UPDATE cn_plates SET ${ks.map(k => k + '=?').join(',')} WHERE store=? AND code=? AND state=?`)
        .bind(...ks.map(k => S(obj[k])), w.store, code, expect).run();
      if (!res.meta || res.meta.changes === 0) return false;
    } else await updBy(env, 'cn_plates', { store: w.store, code }, obj);
    Object.assign(cur, Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, S(v)])));
    return true;
  }
  const o = Object.assign({ store: w.store, code, state: 'off', seq: '', onAt: '', lastOn: '', lateTo: '', lateKind: '', greenStart: '', greenUsed: '0', greenDate: '', greenSegs: '[]', redItem: '', redPos: '', redStart: '', redEnd: '', redPos2: '', redTransfer: '', onBy: '', onNote: '', orderId: '', zhun: '', leaveAt: '', updatedAt: '', updatedBy: '' }, obj);
  const row = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, S(v)]));
  w.plates.push(row); await ins(env, 'cn_plates', row); return true;
}
const existsId = async (env, tbl, id) => (await q(env, `SELECT id FROM ${tbl} WHERE id=?`, id)).length > 0;
const RACE = { ok: false, error: '牌況已被其他裝置更新,請重新同步' };
async function orderUpd(env, w, id, obj) {
  const r = w.orders.find(x => S(x.id) === S(id)); if (!r) return false;
  Object.assign(r, Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, S(v)])));
  await updBy(env, 'cn_orders', { id: S(id) }, obj); return true;
}
async function finishOrder(env, w, id, now, by) { // 先付直接已完成，否則待買單
  if (!id) return;
  const r = w.orders.find(x => S(x.id) === S(id)); if (!r) return;
  await orderUpd(env, w, id, { status: S(r.prepaid) === '1' ? 'done' : 'wait_pay', doneAt: now, doneBy: by || '' });
}
function orderNo(w, gid, now) {
  const same = w.orders.find(x => S(x.gid) === gid && S(x.no)); if (same) return S(same.no);
  const d = tp(now), pre = ('0' + (d.getUTCMonth() + 1)).slice(-2) + ('0' + d.getUTCDate()).slice(-2) + '-';
  let mx = 0; w.orders.forEach(x => { if (S(x.no).indexOf(pre) === 0) mx = Math.max(mx, parseInt(S(x.no).slice(5), 10) || 0); });
  return pre + ('00' + (mx + 1)).slice(-3);
}
async function guestUp(env, w, p, now) {
  try {
    const phone = phoneOf(p.phone), sur = S(p.sur || '').trim().slice(0, 6); if (!phone || !sur) return;
    const giv = S(p.giv || '').trim().slice(0, 8);
    const r = w.guests.find(x => S(x.phone) === phone && S(x.sur) === sur);
    if (r) {
      const set = { lastAt: now, updatedBy: w.by };
      if (giv) set.giv = giv; if (titleOf(p.title)) set.title = titleOf(p.title); if (srcOf(p.src)) set.src = srcOf(p.src);
      Object.assign(r, Object.fromEntries(Object.entries(set).map(([k, v]) => [k, S(v)])));
      await updBy(env, 'cn_guests', { store: w.store, phone, sur }, set); return;
    }
    const row = { store: w.store, phone, sur, giv, title: titleOf(p.title), src: srcOf(p.src), createdAt: S(now), lastAt: S(now), updatedBy: w.by };
    w.guests.push(row); await ins(env, 'cn_guests', row);
  } catch (_e) {}
}
const occOf = (w, except) => { const m = {}; w.plates.forEach(x => { if (S(x.state) !== 'red' || S(x.code) === except) return; if (S(x.redPos)) m[S(x.redPos)] = S(x.code); if (S(x.redPos2)) m[S(x.redPos2)] = S(x.code); }); return m; };
const teacherOf = (w, code) => w.users.find(u => S(u.store) === w.store && S(u.role) === 'teacher' && S(u.left) !== '1' && S(u.code || '').trim() === code);

// ── 單一操作（_cnDo：牌況/訂單組/候位/預約/交班結帳/支出/還原）──
async function doLedger(env, w, p, now, act) {
  const id = S(p.id || '').slice(0, 40), day = bizDay(now);
  const nn = (v, mx) => { const n = Math.round(Number(v)); return (n >= 0 && n <= (mx || 9999999)) ? n : 0; };
  if (act === 'exp_add') {
    const amt = Math.round(Number(p.amount)); if (!(amt > 0 && amt <= 9999999)) return { ok: false, error: '支出金額不正確' };
    if (w.expenses.some(r => S(r.id) === 'ex' + id)) return { ok: true, dup: true };
    if (w.shifts.some(r => S(r.bday) === day && S(r.kind) === 'close')) return { ok: false, error: '本日已結帳,支出 ' + amt + ' 未記入' };
    const row = { id: 'ex' + id, store: w.store, bday: day, at: S(now), by: w.by, amount: S(amt), note: S(p.note || '').slice(0, 40), void: '' };
    w.expenses.push(row); await ins(env, 'cn_expenses', row); return { ok: true };
  }
  if (act === 'exp_del') {
    const eid = 'ex' + S(p.eid || ''), r = w.expenses.find(x => S(x.id) === eid);
    if (!r) return { ok: true, dup: true };
    r.void = '1'; await updBy(env, 'cn_expenses', { id: eid }, { void: '1' }); return { ok: true };
  }
  const kind = S(p.kind) === 'close' ? 'close' : 'shift';
  if (w.shifts.some(r => S(r.id) === 'sh' + id)) return { ok: true, dup: true };
  if (w.shifts.some(r => S(r.bday) === day && S(r.kind) === 'close')) return { ok: false, error: '本日已結帳,這次' + (kind === 'close' ? '結帳' : '交班') + '未記入' };
  const row = { id: 'sh' + id, store: w.store, bday: day, kind, at: S(now), by: w.by, since: S(nn(p.since, 9e15)), petty: S(nn(p.petty)), cash: S(nn(p.cash)), expense: S(nn(p.expense)), expNote: S(p.expNote || '').slice(0, 60), expected: S(Math.round(Number(p.expected)) || 0), actual: (p.actual === '' || p.actual == null) ? '' : S(nn(p.actual)), unpaid: S(nn(p.unpaid)), note: '' };
  w.shifts.push(row); await ins(env, 'cn_shifts', row);
  await log(env, w.store, '', kind === 'close' ? 'close' : 'shift', w.by, { bday: day, expected: num(row.expected), offline: true });
  return { ok: true };
}
async function doWait(env, w, p, now) {
  const act = S(p.act);
  if (act === 'wadd') {
    const id = S(p.id || '').slice(0, 40), phone = S(p.phone || '').replace(/[^0-9+]/g, ''), name = S(p.name || '').trim().slice(0, 12);
    if (!id) return { ok: false, error: '缺少候位編號' };
    if (phone.length < 8 || phone.length > 15) return { ok: false, error: '手機號碼格式不正確' };
    if (!name) return { ok: false, error: '請填客人的姓' };
    if (w.waits.some(x => S(x.id) === id) || await existsId(env, 'cn_waits', id)) return { ok: true };
    let items = '[]'; try { items = JSON.stringify(Array.isArray(p.items) ? p.items.slice(0, 4) : []); } catch (_e) {}
    const row = { id, store: w.store, phone, name, items, createdAt: S(now), status: 'waiting', doneAt: '', updatedBy: w.by, title: titleOf(p.title), src: srcOf(p.src), sur: S(p.sur || '').trim().slice(0, 6) };
    w.waits.push(row); await ins(env, 'cn_waits', row);
    await guestUp(env, w, p, now);
    await log(env, w.store, '', act, w.by, { id }); return { ok: true };
  }
  const r = w.waits.find(x => S(x.id) === S(p.wid || p.id || ''));
  if (!r) return { ok: false, error: '找不到這筆候位' };
  const st = S(p.status) === 'seated' ? 'seated' : 'cancel';
  Object.assign(r, { status: st, doneAt: S(now), updatedBy: w.by });
  await updBy(env, 'cn_waits', { id: S(r.id) }, { status: st, doneAt: now, updatedBy: w.by });
  await log(env, w.store, '', act, w.by, { id: S(r.id), st }); return { ok: true };
}
async function doBook(env, w, p, now) {
  const act = S(p.act);
  if (act === 'bk_cancel') {
    const id = S(p.wid || ''), r = w.bookings.find(x => S(x.id) === id);
    if (!r) return { ok: false, error: '找不到這筆預約' };
    if (S(r.status) !== 'booked') return { ok: false, error: '這筆預約已處理過' };
    Object.assign(r, { status: 'cancel', doneAt: S(now) });
    await updBy(env, 'cn_bookings', { id }, { status: 'cancel', doneAt: now });
    await log(env, w.store, S(r.code), act, w.by, { id }); return { ok: true };
  }
  const id = S(p.id || '').slice(0, 40); if (!id) return { ok: false, error: '缺少預約編號' };
  if (w.bookings.some(x => S(x.id) === id) || await existsId(env, 'cn_bookings', id)) return { ok: true };
  const code = S(p.code || '').trim();
  if (!teacherOf(w, code)) return { ok: false, error: '找不到老師編號 ' + code };
  const at = parseInt(p.at, 10); if (!(at >= now - CN_HOUR && at <= now + 60 * CN_DAY)) return { ok: false, error: '預約時間不正確' };
  let it = ''; try { it = JSON.stringify(typeof p.it === 'string' ? JSON.parse(p.it) : p.it || {}).slice(0, 400); } catch (_e) { it = ''; }
  const phone = phoneOf(p.phone), sur = S(p.sur || '').trim().slice(0, 6), giv = S(p.giv || '').trim().slice(0, 8);
  const row = { id, store: w.store, code, at: S(at), it, item: S(p.item || '').slice(0, 24), title: titleOf(p.title), sur, giv, phone, src: srcOf(p.src), status: 'booked', createdAt: S(now), createdBy: w.by, doneAt: '', gid: '' };
  w.bookings.push(row); await ins(env, 'cn_bookings', row);
  await guestUp(env, w, { phone, sur, giv, title: p.title, src: p.src }, now);
  await log(env, w.store, code, act, w.by, { id, at }); return { ok: true };
}
async function resetCore(env, w, now) { // 還原牌況（測試用，cnReset 與佇列 act=reset 共用）
  const d0 = mid(now), leave = leaveSet(w, now);
  const stamp = { updatedAt: S(now), updatedBy: w.by };
  const clear = { redItem: '', redPos: '', redStart: '', redEnd: '', redPos2: '', redTransfer: '', orderId: '', greenStart: '', greenUsed: '0', greenSegs: '[]', greenDate: '', lateTo: '', lateKind: '', leaveAt: '', zhun: '', onBy: '', onNote: '' };
  const us = w.users.filter(u => S(u.store) === w.store && S(u.role) === 'teacher' && S(u.left) !== '1' && S(u.status) !== 'pending' && S(u.code || '').trim())
    .sort((a, b) => (hr(a.onHour) || 0) - (hr(b.onHour) || 0) || (parseInt(a.code, 10) || 0) - (parseInt(b.code, 10) || 0));
  let on = 0, off = 0;
  for (let i = 0; i < us.length; i++) {
    const u = us[i], code = S(u.code).trim(), h = hr(u.onHour), oh = hr(u.offHour);
    let state = 'off', D = 0;
    if (h && !leave[code]) {
      [-1, 0].forEach(k => { const t = d0 + k * CN_DAY + h * CN_HOUR; if (t <= now && t > D) D = t; });
      if (D) { let end = 0; if (oh) end = D + (((oh - h) % 24 + 24) % 24 || 24) * CN_HOUR; if (!end || now < end) state = 'white'; }
    }
    if (state === 'white') { on++; await savePlate(env, w, code, Object.assign({ state: 'white', seq: S(D + i), onAt: S(D), lastOn: S(D) }, clear, { onBy: w.by, onNote: '還原' }, stamp)); }
    else { off++; await savePlate(env, w, code, Object.assign({ state: 'off', seq: '', lastOn: D ? S(D) : '' }, clear, stamp)); }
  }
  let voided = 0;
  for (const x of w.orders) if (['seating','serving','wait_pay'].includes(S(x.status))) { await orderUpd(env, w, S(x.id), { status: 'void' }); voided++; }
  await log(env, w.store, '', 'reset', w.by, { on, off, voided });
  return { on, off, voided };
}

async function doOp(env, w, p, now) {
  const code = S(p.code || '').trim(), act = S(p.act || '');
  if (act === 'exp_add' || act === 'exp_del' || act === 'shift') return doLedger(env, w, p, now, act);
  if (act === 'wadd' || act === 'wdone') return doWait(env, w, p, now);
  if (act === 'bk_add' || act === 'bk_cancel') return doBook(env, w, p, now);
  if (act === 'reset') { await resetCore(env, w, now); return { ok: true }; } // GAS _cnDo 未處理 reset（前端佇列送了會失敗）；CF 版接上 cnReset 同一核心
  if (act === 'dadan' || act === 'pay' || act === 'prepay') { // 以組（gid）為單位
    const key = S(p.wid || '');
    const g = w.orders.filter(x => S(x.id) === key || S(x.gid) === key);
    if (!g.length) return { ok: false, error: '找不到這筆訂單' };
    if (act === 'dadan') {
      const t = g.filter(x => S(x.status) === 'seating');
      if (!t.length) return { ok: false, error: g.some(x => S(x.status) === 'serving') ? '這組已經打單' : '這組已結束,不需打單' };
      for (const x of t) { // 以打單時間為服務開始，轉場/結束平移
        const sh0 = now - (num(x.start) || now);
        const nv = k => { const n = num(x[k]); return n > 0 ? n + sh0 : ''; };
        await orderUpd(env, w, S(x.id), { status: 'serving', ordAt: now, ordBy: w.by, start: now, end: nv('end'), transfer: nv('transfer') });
        const pr = w.plates.find(r => S(r.orderId) === S(x.id) && S(r.state) === 'red');
        if (pr) {
          const sv = k => { const n = num(pr[k]); return n > 0 ? S(n + sh0) : ''; };
          await savePlate(env, w, S(pr.code), { redStart: S(now), redEnd: sv('redEnd'), redTransfer: sv('redTransfer'), updatedAt: S(now), updatedBy: w.by });
        }
      }
    } else {
      const t = act === 'prepay'
        ? g.filter(x => (S(x.status) === 'seating' || S(x.status) === 'serving') && S(x.prepaid) !== '1')
        : g.filter(x => S(x.status) === 'wait_pay');
      if (!t.length) return { ok: false, error: act === 'prepay' ? '這組沒有可先付的單(已先付或已結束)'
        : (g.some(x => S(x.status) === 'done') && !g.some(x => S(x.status) === 'seating' || S(x.status) === 'serving') ? '這組已經買單' : '這組還在服務中') };
      let pm = {}; try { pm = JSON.parse(S(p.prices || '{}')) || {}; } catch (_e) {}
      let total = 0;
      const ok = t.every(x => { const v = pm[S(x.id)]; const n = (v === null || v === undefined || v === '') ? NaN : Number(v); if (!(n >= 0 && n <= 99999)) return false; total += Math.round(n); return true; });
      if (!ok) return { ok: false, error: '每位老師的金額都要填(0~99999)' };
      const method = S(p.method) === 'ticket' ? 'ticket' : 'cash';
      const t400 = method === 'ticket' ? Math.max(0, Math.min(50, parseInt(p.t400, 10) || 0)) : 0;
      const t200 = method === 'ticket' ? Math.max(0, Math.min(50, parseInt(p.t200, 10) || 0)) : 0;
      const tv = t400 * 400 + t200 * 200;
      const info = JSON.stringify({ method, t400, t200, total, cash: Math.max(0, total - tv), over: Math.max(0, tv - total) });
      for (let i = 0; i < t.length; i++) {
        const base = { paidAt: now, paidBy: w.by, price: Math.round(Number(pm[S(t[i].id)])), payInfo: i === 0 ? info : '' };
        await orderUpd(env, w, S(t[i].id), act === 'prepay' ? Object.assign(base, { prepaid: '1' }) : Object.assign(base, { status: 'done' }));
      }
    }
    await log(env, w.store, S(g[0].code), act, w.by, { id: key, n: g.length });
    return { ok: true };
  }
  const tu = teacherOf(w, code);
  if (!tu) return { ok: false, error: '找不到老師編號 ' + code };
  const r = w.plates.find(x => S(x.code) === code) || null;
  const cur = r ? S(r.state) : 'off';
  const stamp = { updatedAt: S(now), updatedBy: w.by };
  const key = shiftKey(tu, now);
  const closeGreen = () => {
    const same = r && S(r.greenDate) === key;
    const segs = same ? segsOf(r) : []; let used = same ? num(r.greenUsed) : 0;
    const st = num(r && r.greenStart) || now;
    segs.push([st, now]); used += Math.max(0, Math.round((now - st) / 1000));
    return { greenUsed: S(used), greenSegs: JSON.stringify(segs), greenDate: key, greenStart: '' };
  };
  const winNow = windowOf(now);
  const maxSeq = () => { let mx = 0; w.plates.forEach(x => { if (S(x.state) === 'white' || S(x.state) === 'green') mx = Math.max(mx, parseFloat(x.seq) || 0); }); return mx; };
  if (act === 'on') {
    if (cur === 'white' || cur === 'red' || cur === 'green') return { ok: false, error: code + ' 號已經在牌區' };
    const due = dueOf(tu, r, now, winNow);
    const early = due && due - now > 40 * CN_MIN ? Math.round((due - now) / CN_MIN) : 0;
    if (!await savePlate(env, w, code, Object.assign({ state: 'white', seq: S(Math.max(now, maxSeq() + 1)), onAt: S(now), lastOn: S(now), lateTo: '', lateKind: '', leaveAt: '', onBy: w.by, onNote: early ? '提前' + early + '分上牌(應到 ' + hm(due) + ')' : '' }, stamp), r ? cur : undefined)) return RACE;
  } else if (act === 'back') {
    if (cur === 'red') {
      const oid = S(r.orderId);
      if (!await savePlate(env, w, code, Object.assign({ state: 'white', seq: S(Math.max(now, maxSeq() + 1)), redItem: '', redPos: '', redStart: '', redEnd: '', redPos2: '', redTransfer: '', orderId: '' }, stamp), 'red')) return RACE;
      await finishOrder(env, w, oid, now, w.by);
    } else if (cur === 'green') {
      if (!await savePlate(env, w, code, Object.assign({ state: 'white' }, closeGreen(), stamp), 'green')) return RACE;
    } else return { ok: false, error: '這張牌不是紅牌或綠牌' };
  } else if (act === 'red') {
    if (cur !== 'white') return { ok: false, error: '只有白牌可以派工' };
    const pos = S(p.pos || '').trim(), pos2 = S(p.pos2 || '').trim();
    if (pos && CN_POS.indexOf(pos) < 0) return { ok: false, error: '位置 ' + pos + ' 不存在' };
    if (pos2 && (CN_POS.indexOf(pos2) < 0 || pos2 === pos)) return { ok: false, error: '轉場位置 ' + pos2 + ' 不正確' };
    const occ = occOf(w, code);
    if (pos && occ[pos]) return { ok: false, error: '位置 ' + pos + ' 已被 ' + occ[pos] + ' 號使用' };
    if (pos2 && occ[pos2]) return { ok: false, error: '轉場位置 ' + pos2 + ' 已被 ' + occ[pos2] + ' 號使用' };
    let st0 = parseInt(p.start, 10); if (!(st0 >= now - 2 * CN_HOUR && st0 <= now + 3 * CN_HOUR)) st0 = now;
    const oid = S(p.id || ('o' + now + Math.floor(Math.random() * 1000)));
    const gid = S(p.gid || oid).slice(0, 40);
    if (!await savePlate(env, w, code, Object.assign({ state: 'red', redItem: S(p.item || '').slice(0, 20), redPos: pos, redPos2: pos2, redStart: S(st0), redEnd: S(parseInt(p.end, 10) || ''), redTransfer: S(parseInt(p.transfer, 10) || ''), orderId: oid }, stamp), 'white')) return RACE;
    if (!w.orders.some(x => S(x.id) === oid) && !await existsId(env, 'cn_orders', oid)) { // 重送同一開單不重複建（GAS 靠 cnBatch 去重，這裡再擋一層）
      const row = { id: oid, store: w.store, code, item: S(p.item || '').slice(0, 20), pos0: pos, pos, start: S(st0), end: S(parseInt(p.end, 10) || ''), transfer: S(parseInt(p.transfer, 10) || ''), createdAt: S(now), status: 'seating', doneAt: '', paidAt: '', openBy: w.by, paidBy: '', title: titleOf(p.title), src: srcOf(p.src), gname: S(p.gname || '').slice(0, 12), ordAt: '', ordBy: '', gid, phone: phoneOf(p.phone), no: orderNo(w, gid, now), price: '', payInfo: '', prepaid: '', start0: S(st0), doneBy: '', movedAt: '' };
      w.orders.push(row); await ins(env, 'cn_orders', row);
    }
    await guestUp(env, w, p, now);
    if (p.bid) {
      const b = w.bookings.find(x => S(x.id) === S(p.bid));
      if (b) { Object.assign(b, { status: 'done', doneAt: S(now), gid }); await updBy(env, 'cn_bookings', { id: S(p.bid) }, { status: 'done', doneAt: now, gid }); }
    }
  } else if (act === 'move') {
    if (cur !== 'red') return { ok: false, error: '只有紅牌可以轉場' };
    const pos2 = S(p.pos2 || r.redPos2 || '').trim();
    if (!pos2 || CN_POS.indexOf(pos2) < 0) return { ok: false, error: '請選擇轉場位置' };
    const occ = occOf(w, code); if (occ[pos2]) return { ok: false, error: '位置 ' + pos2 + ' 已被 ' + occ[pos2] + ' 號使用' };
    await savePlate(env, w, code, Object.assign({ redPos: pos2, redPos2: '', redTransfer: '' }, stamp));
    await orderUpd(env, w, S(r.orderId), { pos: pos2, transfer: '', movedAt: now });
  } else if (act === 'replan') {
    if (cur !== 'red') return { ok: false, error: '只有紅牌可以改預定位置' };
    const tr = num(r.redTransfer); if (!(tr > 0)) return { ok: false, error: '這張牌沒有預定轉場' };
    const pos2 = S(p.pos2 || '').trim();
    if (!pos2 || CN_POS.indexOf(pos2) < 0 || pos2 === S(r.redPos)) return { ok: false, error: '預定位置不正確' };
    let bad = '';
    w.plates.forEach(x => {
      if (bad || S(x.state) !== 'red' || S(x.code) === code) return;
      if (S(x.redPos2) === pos2) bad = pos2 + ' 已被 ' + S(x.code) + ' 號預定';
      else if (S(x.redPos) === pos2) {
        const rel = (num(x.redTransfer) > 0 ? num(x.redTransfer) : num(x.redEnd)) || 0;
        if (!rel || rel > tr + 5 * 60000) bad = pos2 + ' 在轉場前(含調節 5 分)還有 ' + S(x.code) + ' 號使用';
      }
    });
    if (bad) return { ok: false, error: bad };
    await savePlate(env, w, code, Object.assign({ redPos2: pos2 }, stamp));
  } else if (act === 'adjust') {
    if (cur !== 'red') return { ok: false, error: '只有紅牌可以調節' };
    const o = {}, ou = {};
    if (p.transfer !== undefined) { o.redTransfer = S(parseInt(p.transfer, 10) || ''); ou.transfer = parseInt(p.transfer, 10) || ''; }
    if (p.end !== undefined) { o.redEnd = S(parseInt(p.end, 10) || ''); ou.end = parseInt(p.end, 10) || ''; }
    await savePlate(env, w, code, Object.assign(o, stamp));
    await orderUpd(env, w, S(r.orderId), ou);
  } else if (act === 'extend') {
    if (cur !== 'red') return { ok: false, error: '只有紅牌可以加時' };
    const n = Math.max(1, Math.min(4, parseInt(p.n, 10) || 1)), e0 = num(r.redEnd);
    if (!e0) return { ok: false, error: '這張牌沒有結束時間,無法加時' };
    const m = /^(.*?)(?:\+(\d+))?$/.exec(S(r.redItem || ''));
    const item2 = (m[1] + '+' + ((parseInt(m[2], 10) || 0) + n)).slice(0, 20);
    await savePlate(env, w, code, Object.assign({ redEnd: S(e0 + n * 30 * 60000), redItem: item2 }, stamp));
    await orderUpd(env, w, S(r.orderId), { end: e0 + n * 30 * 60000, item: item2 });
  } else if (act === 'green') {
    if (cur !== 'white') return { ok: false, error: '只有白牌可以翻綠' };
    const used = r && S(r.greenDate) === key ? num(r.greenUsed) : 0;
    if (!await savePlate(env, w, code, Object.assign({ state: 'green', greenStart: S(now), greenUsed: S(used), greenDate: key, greenSegs: r && S(r.greenDate) === key ? S(r.greenSegs) : '[]' }, stamp), 'white')) return RACE;
  } else if (act === 'late') {
    if (cur === 'white' || cur === 'red' || cur === 'green') return { ok: false, error: '已經上牌' };
    const to = parseInt(p.to, 10); if (!(to > now - CN_HOUR && to < now + 24 * CN_HOUR)) return { ok: false, error: '晚到時間不正確' };
    const due = dueOf(tu, r, now, winNow);
    await savePlate(env, w, code, Object.assign({ state: cur === 'leave' ? 'off' : cur, lateTo: S(to), lateKind: (due && now > due) ? 'after' : 'late', leaveAt: '' }, stamp));
  } else if (act === 'zhun') {
    if (cur !== 'white' && cur !== 'red' && cur !== 'green') return { ok: false, error: '老師不在牌區' };
    await savePlate(env, w, code, Object.assign({ zhun: S(p.on === '1' ? now : '') }, stamp));
  } else if (act === 'leave') {
    if (cur === 'white' || cur === 'red' || cur === 'green') return { ok: false, error: '已經上牌,請先下牌' };
    await savePlate(env, w, code, Object.assign({ state: 'leave', leaveAt: S(now), lateTo: '', lateKind: '' }, stamp));
  } else if (act === 'unleave') {
    await savePlate(env, w, code, Object.assign({ state: 'off', leaveAt: '' }, stamp));
  } else if (act === 'off') {
    const extra = cur === 'green' ? closeGreen() : {}, oid = cur === 'red' ? S(r.orderId) : '';
    if (!await savePlate(env, w, code, Object.assign({ state: 'off', seq: '', redItem: '', redPos: '', redStart: '', redEnd: '', redPos2: '', redTransfer: '', orderId: '', lateTo: '', lateKind: '', greenStart: '', zhun: '' }, extra, stamp), r ? cur : undefined)) return RACE;
    if (cur === 'red') await finishOrder(env, w, oid, now, w.by);
  } else return { ok: false, error: '未知的操作' };
  await log(env, w.store, code, act, w.by, p.note ? { n: S(p.note).slice(0, 40) } : (p.to ? { to: p.to } : null));
  return { ok: true };
}

// ── 交班/結帳/支出/日報表 ──
const unpaidGroups = w => {
  const g = {};
  w.orders.forEach(x => {
    if (!['seating','serving','wait_pay'].includes(S(x.status)) || S(x.prepaid) === '1') return;
    g[S(x.gid) || S(x.id)] = 1;
  });
  return Object.keys(g).length;
};
function paidSum(w, from, to) {
  const out = { cash: 0, ticket: 0, t400: 0, t200: 0, total: 0, n: 0 };
  w.orders.forEach(x => {
    if (!S(x.payInfo)) return;
    const t = num(x.paidAt); if (!(t > from && t <= to)) return;
    let i; try { i = JSON.parse(x.payInfo); } catch (_e) { return; } if (!i) return;
    out.cash += Number(i.cash) || 0; out.t400 += Number(i.t400) || 0; out.t200 += Number(i.t200) || 0; out.total += Number(i.total) || 0; out.n++;
  });
  out.ticket = out.t400 * 400 + out.t200 * 200;
  return out;
}
const expRows = w => w.expenses.filter(r => S(r.void) !== '1');
function lastShiftAt(w, day) {
  const r = w.shifts.filter(x => S(x.bday) === day && S(x.kind) === 'shift').sort((a, b) => num(b.at) - num(a.at))[0];
  return r ? num(r.at) : bdayStart(day) - 1;
}
const expOut = (r, lastAt) => ({ id: S(r.id), at: num(r.at), by: S(r.by), amount: Number(r.amount) || 0, note: S(r.note), canDel: num(r.at) > lastAt });
function shiftInfo(w, kind, now) {
  const day = bizDay(now);
  const recs = w.shifts.filter(r => S(r.bday) === day).sort((a, b) => num(a.at) - num(b.at));
  const last = recs[recs.length - 1] || null, dayStart = bdayStart(day);
  const since = kind === 'close' ? dayStart - 1 : (last ? (num(last.at) || dayStart) : dayStart - 1);
  const prev = w.shifts.filter(r => S(r.bday) !== day).sort((a, b) => num(b.at) - num(a.at))[0];
  const la = lastShiftAt(w, day);
  return { ok: true, bday: day, kind, since, now, paid: paidSum(w, since, now),
    petty: last ? Number(last.petty) || 0 : (prev ? Number(prev.petty) || 0 : 0),
    expenseBefore: kind === 'close' ? recs.filter(r => S(r.kind) === 'shift').reduce((a, r) => a + (Number(r.expense) || 0), 0) : 0,
    expBlock: expRows(w).filter(r => S(r.bday) === day && num(r.at) > la).reduce((a, r) => a + (Number(r.amount) || 0), 0),
    unpaid: unpaidGroups(w), closed: recs.some(r => S(r.kind) === 'close'), records: recs.map(shOut) };
}
const whoStore = async (env, p, mode) => { const w = await cnWho(env, p); if (w.err) return w; return loadStore(env, w, mode); };

const ACTIONS = {
  async cnPlates(env, p) {
    const w = await whoStore(env, p); if (w.err) return { ok: false, error: w.err };
    return Object.assign({ ok: true }, build(w));
  },
  async cnAct(env, p) {
    const w = await whoStore(env, p); if (w.err) return { ok: false, error: w.err };
    const r = await doOp(env, w, p, opTime(p.ts));
    if (!r.ok) return { ok: false, error: r.error, plates: build(w) };
    return Object.assign({ ok: true }, build(w));
  },
  // 批次上傳（離線佇列）：ops 依序執行，id 以 cn_ops 去重（先登記再執行，併發重送只跑一次；
  // 失敗的 op 比照 GAS 也登記，重送回 dup 不再執行——衝突以先到者為準，結果在 results 告知前端）
  async cnBatch(env, p) {
    const w = await whoStore(env, p); if (w.err) return { ok: false, error: w.err };
    if (w.kiosk && !S(env.CN_CODE_SECRET)) return { ok: false, error: NO_SECRET }; // opList 產不出來就整批不收，前端佇列保留重試
    let ops;
    try { ops = Array.isArray(p.ops) ? p.ops : JSON.parse(S(p.ops || '[]')); } catch (_e) { return { ok: false, error: 'ops 格式錯誤' }; }
    if (!Array.isArray(ops) || ops.length > 60) return { ok: false, error: '一次最多 60 筆' };
    try { await env.DB.prepare('DELETE FROM cn_ops WHERE CAST(at AS INTEGER)<?').bind(S(Date.now() - 7 * CN_DAY)).run(); } catch (_e) {}
    const results = [];
    for (const o of ops) {
      const id = S((o && o.id) || '').slice(0, 40);
      if (!id) { results.push({ id, ok: false, error: '缺少 id' }); continue; }
      const claim = await env.DB.prepare('INSERT OR IGNORE INTO cn_ops (id,store,act,at,ok,error) VALUES (?,?,?,?,?,?)')
        .bind(id, w.store, S(o.act || ''), S(Date.now()), '', '').run();
      if (!claim.meta || claim.meta.changes === 0) { results.push({ id, ok: true, dup: true }); continue; }
      let r;
      try { r = await doOp(env, w.kiosk && o.by ? Object.assign({}, w, { by: S(o.by).slice(0, 20) }) : w, o, opTime(o.ts)); }
      catch (e) { r = { ok: false, error: '伺服器錯誤:' + e.message }; }
      await updBy(env, 'cn_ops', { id }, { ok: r.ok ? '1' : '0', error: S(r.error || '').slice(0, 120) });
      results.push({ id, ok: !!r.ok, error: r.error || '', code: S(o.code || ''), act: S(o.act || '') });
    }
    return Object.assign({ ok: true, results }, w.kiosk ? { opList: await opList(env, w.users, w.mgrs, w.store) } : {}, build(w));
  },
  async cnDay(env, p) {
    const w = await cnWho(env, p); if (w.err) return { ok: false, error: w.err };
    const d = S(p.date || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return { ok: false, error: '日期格式不正確' };
    const ms = Date.parse(d + 'T12:00:00+08:00'); if (!(ms > 0)) return { ok: false, error: '日期格式不正確' };
    await loadStore(env, w);
    const leave = leaveSet(w, ms);
    const list = w.users.filter(u => S(u.store) === w.store && S(u.role) === 'teacher' && S(u.left) !== '1' && S(u.status) !== 'pending' && S(u.code || '').trim())
      .map(u => ({ code: S(u.code).trim(), gender: S(u.gender), nation: S(u.nation), onHour: hr(u.onHour), offHour: hr(u.offHour) }))
      .filter(x => !leave[x.code])
      .sort((a, b) => (parseInt(a.code, 10) || 0) - (parseInt(b.code, 10) || 0));
    return { ok: true, date: d, teachers: list };
  },
  async cnReset(env, p) {
    const w = await whoStore(env, p); if (w.err) return { ok: false, error: w.err };
    const reset = await resetCore(env, w, Date.now());
    return Object.assign({ ok: true, reset }, build(w));
  },
  async cnGuest(env, p) {
    const w = await whoStore(env, p); if (w.err) return { ok: false, error: w.err };
    const qq = S(p.q || '').replace(/[^0-9]/g, ''); if (qq.length < 3) return { ok: true, list: [] };
    const list = w.guests.filter(x => S(x.phone).slice(-qq.length) === qq && qq.length <= S(x.phone).length)
      .sort((a, b) => num(b.lastAt) - num(a.lastAt)).slice(0, 8)
      .map(x => ({ phone: S(x.phone), sur: S(x.sur), giv: S(x.giv), title: S(x.title), src: S(x.src) }));
    return { ok: true, list };
  },
  async cnGuests(env, p) {
    const w = await whoStore(env, p); if (w.err) return { ok: false, error: w.err };
    const since = parseInt(p.since, 10) || 0;
    const list = w.guests.filter(x => num(x.lastAt) > since)
      .map(x => ({ phone: S(x.phone), sur: S(x.sur), giv: S(x.giv), title: S(x.title), src: S(x.src), lastAt: num(x.lastAt) }));
    return { ok: true, now: Date.now(), full: !since, list: list.slice(0, 5000), more: list.length > 5000 };
  },
  async cnExpList(env, p) {
    const w = await whoStore(env, p); if (w.err) return { ok: false, error: w.err };
    const day = bizDay(Date.now()), last = lastShiftAt(w, day);
    const list = expRows(w).filter(r => S(r.bday) === day).sort((a, b) => num(a.at) - num(b.at)).map(r => expOut(r, last));
    return { ok: true, bday: day, list, total: list.reduce((a, x) => a + x.amount, 0) };
  },
  async cnExpAdd(env, p) {
    const w = await whoStore(env, p); if (w.err) return { ok: false, error: w.err };
    const amt = Math.round(Number(p.amount)); if (!(amt > 0 && amt <= 9999999)) return { ok: false, error: '金額不正確' };
    const now = Date.now(), day = bizDay(now);
    if (w.shifts.some(r => S(r.bday) === day && S(r.kind) === 'close')) return { ok: false, error: '本日已結帳,不能再記支出' };
    const row = { id: 'ex' + now.toString(36) + Math.floor(Math.random() * 1296).toString(36), store: w.store, bday: day, at: S(now), by: w.by, amount: S(amt), note: S(p.note || '').slice(0, 40), void: '' };
    w.expenses.push(row); await ins(env, 'cn_expenses', row);
    await log(env, w.store, '', 'expense', w.by, { amount: amt, note: row.note });
    return { ok: true, id: row.id };
  },
  async cnExpDel(env, p) {
    const w = await whoStore(env, p); if (w.err) return { ok: false, error: w.err };
    const id = S(p.id || ''), day = bizDay(Date.now());
    if (w.shifts.some(r => S(r.bday) === day && S(r.kind) === 'close')) return { ok: false, error: '本日已結帳,不能刪' };
    const r = w.expenses.find(x => S(x.id) === id);
    if (!r) return { ok: false, error: '找不到這筆' };
    if (num(r.at) <= lastShiftAt(w, S(r.bday))) return { ok: false, error: '已交班,不能刪' };
    r.void = '1'; await updBy(env, 'cn_expenses', { id }, { void: '1' });
    await log(env, w.store, '', 'expense_del', w.by, { id });
    return { ok: true };
  },
  async cnShiftInfo(env, p) {
    const w = await whoStore(env, p, 'all'); if (w.err) return { ok: false, error: w.err };
    return shiftInfo(w, S(p.kind) === 'close' ? 'close' : 'shift', Date.now());
  },
  async cnShiftSet(env, p) {
    const w = await whoStore(env, p, 'all'); if (w.err) return { ok: false, error: w.err };
    const now = Date.now(), day = bizDay(now), kind = S(p.kind) === 'close' ? 'close' : 'shift';
    if (w.shifts.some(r => S(r.bday) === day && S(r.kind) === 'close')) return { ok: false, error: '本日已結帳' };
    const unpaid = unpaidGroups(w);
    if (kind === 'close' && unpaid > 0) return { ok: false, error: '未付有 ' + unpaid + ' 筆,請先完成付款再結帳', unpaid };
    const info = shiftInfo(w, kind, now);
    const nn = (v, mx) => { const n = Math.round(Number(v)); return (n >= 0 && n <= (mx || 9999999)) ? n : 0; };
    const petty = nn(p.petty), expense = nn(p.expense) + info.expBlock + (kind === 'close' ? info.expenseBefore : 0);
    const cash = info.paid.cash, expected = petty + cash - expense;
    const row = { id: 'sh' + now.toString(36) + Math.floor(Math.random() * 1296).toString(36), store: w.store, bday: day, kind, at: S(now), by: w.by, since: S(info.since), petty: S(petty), cash: S(cash), expense: S(expense), expNote: S(p.expNote || '').slice(0, 60), expected: S(expected), actual: (p.actual === '' || p.actual === undefined || p.actual === null) ? '' : S(nn(p.actual)), unpaid: S(unpaid), note: S(p.note || '').slice(0, 60) };
    w.shifts.push(row); await ins(env, 'cn_shifts', row);
    await log(env, w.store, '', kind === 'close' ? 'close' : 'shift', w.by, { bday: day, expected });
    return { ok: true, record: shOut(row) };
  },
  async cnReport(env, p) {
    const w = await whoStore(env, p, 'all'); if (w.err) return { ok: false, error: w.err };
    const now = Date.now();
    const day = /^\d{4}-\d{2}-\d{2}$/.test(S(p.date || '')) ? S(p.date) : bizDay(now);
    const orders = w.orders.filter(x => S(x.status) !== 'void' && bizDay(num(x.createdAt)) === day)
      .map(x => ({ id: S(x.id), code: S(x.code), item: S(x.item), pos: S(x.pos), createdAt: num(x.createdAt), status: S(x.status), doneAt: num(x.doneAt), paidAt: num(x.paidAt), openBy: S(x.openBy), paidBy: S(x.paidBy), title: S(x.title), gname: S(x.gname), src: S(x.src), gid: S(x.gid) || S(x.id), no: S(x.no), price: S(x.price) === '' ? null : num(x.price), payInfo: S(x.payInfo), prepaid: S(x.prepaid) === '1' ? '1' : '', start0: num(x.start0), ordAt: num(x.ordAt), ordBy: S(x.ordBy), doneBy: S(x.doneBy), movedAt: num(x.movedAt), transfer: num(x.transfer) }))
      .sort((a, b) => a.createdAt - b.createdAt);
    const st = bdayStart(day);
    const recs = w.shifts.filter(r => S(r.bday) === day).sort((a, b) => num(a.at) - num(b.at)).map(shOut);
    const la = lastShiftAt(w, day);
    const exps = expRows(w).filter(r => S(r.bday) === day).sort((a, b) => num(a.at) - num(b.at)).map(r => expOut(r, la));
    return { ok: true, date: day, today: bizDay(now), exps, orders, paid: paidSum(w, st - 1, st + 24 * CN_HOUR - 1), records: recs, closed: recs.some(r => S(r.kind) === 'close') };
  },
  // ── 登入碼 / 公務機 ──
  async cnCodeSet() { return { ok: false, error: '個人碼已改為每日動態登入碼,請到「我的」頁查看今日主櫃碼' }; },
  async cnKioskOps(env, p) {
    const w = await cnWho(env, p); if (w.err) return { ok: false, error: w.err };
    if (!w.kiosk) return { ok: false, error: '只有公務機可用' };
    if (!S(env.CN_CODE_SECRET)) return { ok: false, error: NO_SECRET };
    return { ok: true, opList: await opList(env, w.users, w.mgrs, w.store) };
  },
  async cnMyDayCode(env, p) {
    const uid = await who(env, p); if (!uid) return { ok: false, error: '登入驗證失敗,請重新開啟' };
    if (!S(env.CN_CODE_SECRET)) return { ok: false, error: NO_SECRET };
    const c = await ctx(env, uid), u = c.u, perm = c.perm;
    const store = S(p.store || (u && u.store) || perm.store || CN_STORES[0]);
    if (CN_STORES.indexOf(store) < 0) return { ok: false, error: '此功能目前只開放:' + CN_STORES.join('、') };
    const now = Date.now(), d0 = bizDay(now), d1 = bizDay(now + CN_DAY);
    const a = (await dayCodes(env, c.users, c.mgrs, store, d0)).find(x => x.uid === uid);
    const b = (await dayCodes(env, c.users, c.mgrs, store, d1)).find(x => x.uid === uid);
    if (!a) return { ok: false, notOp: true, error: '你不是這間店的櫃台或主管,沒有主櫃登入碼(目前辨識:身分=' + (u ? S(u.role) : '未登記') + ',店=' + (u ? S(u.store) : '-') + ',主管等級=' + (perm.level || '無') + ',系統管理者=' + (perm.realAdmin ? '是' : '否') + ',查詢店=' + store + ')' };
    return { ok: true, store, day: d0, code: a.code, nextDay: d1, nextCode: b ? b.code : '', name: a.name };
  },
  async cnKioskLock(env, p) {
    const m = await mgrWho(env, p); if (m.err) return { ok: false, error: m.err };
    if (!m.isBoss) return { ok: false, error: '經理以上才能把這台設成公務機' };
    if (!S(env.CN_CODE_SECRET)) return { ok: false, error: NO_SECRET };
    const store = S(p.store || m.store);
    if (CN_STORES.indexOf(store) < 0) return { ok: false, error: '此功能目前只開放:' + CN_STORES.join('、') };
    const tok = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, '');
    await ins(env, 'cn_kiosks', { id: 'kd' + Date.now().toString(36), tokenHash: await shaHex('dev|' + tok), store, byUid: m.uid, byName: m.name, at: S(Date.now()), revoked: '' });
    await log(env, store, '', 'kiosk_lock', m.name, {});
    return { ok: true, token: tok, store, by: m.name, opList: await opList(env, m.users, m.mgrs, store) };
  },
  async cnKioskUnlock(env, p) {
    const m = await mgrWho(env, p); if (m.err) return { ok: false, error: m.err };
    if (!m.isBoss) return { ok: false, error: '經理以上才能解除鎖定' };
    if (!S(env.CN_CODE_SECRET)) return { ok: false, error: NO_SECRET };
    if (await failCount(env, 'cnfail:' + m.uid) >= 5) return { ok: false, error: '輸錯太多次,請 10 分鐘後再試' };
    const dev = await kioskDev(env, p.kioskToken);
    const ustore = dev ? S(dev.store) : (m.store || CN_STORES[0]);
    const inCode = S(p.code || '').replace(/\D/g, '');
    let ok = false;
    for (const d of [bizDay(Date.now()), bizDay(Date.now() - CN_DAY)]) {
      const me = (await dayCodes(env, m.users, m.mgrs, ustore, d)).find(x => x.uid === m.uid);
      if (me && me.code === inCode) ok = true;
    }
    if (!ok) { await failBump(env, 'cnfail:' + m.uid); return { ok: false, error: '登入碼不正確(請看「我的」頁的今日主櫃碼)' }; }
    await failClear(env, 'cnfail:' + m.uid);
    if (dev) { await updBy(env, 'cn_kiosks', { id: S(dev.id) }, { revoked: '1' }); await log(env, S(dev.store), '', 'kiosk_unlock', m.name, {}); }
    return { ok: true };
  },
  async cnCodeLogin(env, p) { // 任何裝置輸入今日登入碼 → 12 小時 codeSession（不需 LINE）
    const store = S(p.store || CN_STORES[0]);
    if (CN_STORES.indexOf(store) < 0) return { ok: false, error: '此功能目前只開放:' + CN_STORES.join('、') };
    if (!S(env.CN_CODE_SECRET)) return { ok: false, error: NO_SECRET };
    const inCode = S(p.code || '').replace(/\D/g, '');
    if (inCode.length !== 6) return { ok: false, error: '請輸入 6 位數登入碼' };
    const fk = 'cncl:' + store;
    if (await failCount(env, fk) >= 8) return { ok: false, error: '輸錯太多次,請 10 分鐘後再試' };
    const { users, mgrs } = await loadPeople(env);
    let hit = null;
    for (const d of [bizDay(Date.now()), bizDay(Date.now() - CN_DAY)]) {
      if (hit) break;
      hit = (await dayCodes(env, users, mgrs, store, d)).find(y => y.code === inCode) || null;
    }
    if (!hit) { await failBump(env, fk); return { ok: false, error: '登入碼不正確' }; }
    await failClear(env, fk);
    const exp = Date.now() + 12 * CN_HOUR;
    const pl = b64url(JSON.stringify({ s: store, u: hit.uid, n: hit.name, e: exp }));
    await log(env, store, '', 'code_login', hit.name, {});
    return { ok: true, name: hit.name, store, session: pl + '.' + await sessSign(env, pl), exp };
  },
};

export const counter2Actions = ACTIONS;
export async function handleCounter2(env, action, p) {
  const fn = ACTIONS[action];
  if (!fn) return null;
  return fn(env, p || {});
}
