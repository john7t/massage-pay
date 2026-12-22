// leave2（預排休/長假/固定班/總休表/調整）+ fd2（櫃台打卡/排班/加班請假/人資）CF 版
// 移植自 GAS leave2.gs / fd2.gs，規則原樣：每月前月 10~12 日免審批登記、個人每班別
// >6 天待簽字、每店每班別每日名額（平日預設 6、週六日 0，可各店設定）、超額即時計算
// 進調整表、13 日 00:10 自動發調整表、fd2 離線 ops 佇列（op id 去重）不變。
// 身分/權限共用 gb2n2.js who/ctx（accessToken 驗 LINE userId、s2_users/s2_mgrs、
// perm.all=區經理以上+管理者跨店、其餘強制本店，前端傳的 store 不被信任）。
// D1 表：lv2_leaves/lv2_long/lv2_seq/lv2_entry/fd2_punch/fd2_sched/fd2_req/fd2_hr
//        lvfd_settings（LV2_CFG/LV2_REVOFF/FD2_CFG/FD2_SENT，原 GAS Script Properties）
//        lvfd_cron_log（自動調整同日只跑一次標記）、delegations（第0批已建，本批補 note/nTo/nFrom）
// Secrets 沿用：LINE_CHANNEL_ACCESS_TOKEN、S2_ADMIN_IDS（無新增；LIFF_ID 可選）
//
// 【整合方式（主對話改 index.js/wrangler/common.js 時照此）】
//   index.js：import { handleLeaveFd, lv2AutoAdjustCron } from './leavefd.js';
//     /api/action 分派鏈加（放在 handleAction 之前即可，action 名不與前批重疊）：
//       const lfr = await handleLeaveFd(env, body.action, body);
//       if (lfr !== null) return json(req, lfr);
//     scheduled 加：if (event.cron === '10 16 * * *') { ctx.waitUntil(lv2AutoAdjustCron(env)); return; }
//   wrangler.jsonc crons 加 "10 16 * * *"（UTC 16:10 = 台北隔日 00:10）。
//     注意：cron 函式內有閘門 lvfd_settings.lv2AutoAdjustEnabled，預設關；
//     切換當下才設 '1' 並停用 GAS lv2AutoAdjust 每日 trigger，避免兩邊重複發送。
//   common.js 前端開關建議：const CF_LEAVEFD = false;
//     toWorker 加 (CF_LEAVEFD && /^(lv2|fd2)[A-Z]/.test(action))
//   標題 CF 位置建議：殼層入口卡「預排休假」→「預排休假 CF」、櫃台入口→「櫃台人員 CF」，
//     且 leave2.js/fd2.js 頁內標題與 document.title 同步加 CF（比照前批）。
//
// 【櫃台組長/代理（2026-12-22 定義 + 本批暫定，待 Chuan 確認）】
//   組長等級等同經理（本店範圍）但只協助：fd2 可看本店櫃台事務、排班/人資準備、
//   打卡提醒/分享推播；正規核准（fd2 請假加班/班表/到職日審核、打卡修正）須
//   經理以上本店（perm.all/admin 跨店），或經理授權的有效代理（delegations，
//   scope=fd2 或 all、期間內、未收回），代理核准留紀錄（decidedBy/editBy 帶「代理」字樣）。
//   月薪修改限經理以上（idx>=3 或 admin，2026-12-23 Chuan 定案），組長/副理即使有代理也不行。
//   leave2 審核照 GAS 主管可簽本店，但櫃台組長簽老師預排休須有效代理（scope=leave2/all）。
//   代理授權/收回走既有 lv2DelegSet/lv2DelegDel（新增 p.scope，預設 leave2；
//   fd2/all 需前端或手動呼叫），寫入 delegations 表、收回只標 revoked_at 留紀錄。
//   delegations.manager_code/delegate_code 存 lineUserId（判斷時同時比對編號，
//   手動以編號建的列也有效）；starts_at/ends_at 為 epoch ms（台北日期起訖含當日）。
import { S, tpStr, rows, ins, upd, who, ctx, label, S2_LEVELS, S2_STORES } from './gb2n2.js';

const LV2_MAX_PERSON = 6;
const LV2_OPEN_DAY = 10, LV2_CLOSE_DAY = 12;
const LV2_KIND_NAME = {leave:'長假',rest:'長休',fixed:'固定休',alt:'固定隔日休',holiday:'假日可休',part:'兼職',note:'見人再壓',school:'課業固定上班日'};
const FD2_SHIFTS = {A1:['08:00','18:00'],A2:['10:00','20:00'],B:['12:00','22:00'],C1:['16:00','02:00'],C2:['18:00','04:00'],D:['22:00','08:00']};
const FD2_LB = {A1:'早1',A2:'早2',B:'午',C1:'晚1',C2:'晚2',D:'夜'};
const FD2_LV = {ot:'加班',al:'特休',pl:'事假',sl:'病假'};
const ALL_IDX = 4, MGR_IDX = 3, DEPUTY_IDX = 2; // 區經理/經理/副理
const LIFF_DEFAULT = '2010673151-kemVP4Pi';

const today = () => tpStr().slice(0, 10);
const nowStr = () => tpStr();
const shiftNorm = v => { const x = S(v).trim().toLowerCase(); if (x === 'early' || x.indexOf('早') === 0) return 'early'; if (x === 'late' || x.indexOf('晚') === 0) return 'late'; return ''; };
function rid(pre) { const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for (let i = 0; i < 7; i++) s += c[Math.floor(Math.random() * c.length)]; return pre + s; }
const addDays = (d, n) => { const t = new Date(d + 'T12:00:00+08:00').getTime() + n * 86400000; return tpStr(new Date(t)).slice(0, 10); };
const addMonth = (m, n) => { const y = parseInt(m.slice(0, 4), 10), mo = parseInt(m.slice(5, 7), 10) - 1 + n; const yy = y + Math.floor(mo / 12), mm = ((mo % 12) + 12) % 12; return yy + '-' + (mm < 9 ? '0' : '') + (mm + 1); };
const isMonth = m => /^\d{4}-\d{2}$/.test(S(m));
const liffId = env => S(env.LIFF_ID) || LIFF_DEFAULT;

async function delRow(env, tbl, rowid) { await env.DB.prepare(`DELETE FROM ${tbl} WHERE rowid=?`).bind(rowid).run(); }
async function load(env) {
  const [leaves, long, seq, entry, punch, sched, req, hr, settings, deleg] = await Promise.all([
    rows(env, 'lv2_leaves'), rows(env, 'lv2_long'), rows(env, 'lv2_seq'), rows(env, 'lv2_entry'),
    rows(env, 'fd2_punch'), rows(env, 'fd2_sched'), rows(env, 'fd2_req'), rows(env, 'fd2_hr'),
    rows(env, 'lvfd_settings').catch(() => []), rows(env, 'delegations').catch(() => []),
  ]);
  const set = {}; settings.forEach(r => { set[S(r.key)] = S(r.value); });
  return { leaves, long, seq, entry, punch, sched, req, hr, set, deleg };
}
async function setSetting(env, D, key, value) {
  D.set[key] = S(value);
  await env.DB.prepare('INSERT INTO lvfd_settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .bind(key, S(value)).run();
}
const jparse = (s, dflt) => { try { return JSON.parse(s || '') || dflt; } catch (_e) { return dflt; } };

// ── LINE 推播（同 safety2 linePost；未填 token 自動略過不擋功能）──
async function linePost(env, body) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN) return { ok: false };
  try {
    const r = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN },
      body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status };
  } catch (_e) { return { ok: false }; }
}
const pushText = (env, to, text) => (to && !S(to).startsWith('paper-'))
  ? linePost(env, { to: S(to), messages: [{ type: 'text', text }] }) : Promise.resolve({ ok: false });
const pushFlex = (env, to, altText, contents) => (to && !S(to).startsWith('paper-'))
  ? linePost(env, { to: S(to), messages: [{ type: 'flex', altText, contents }] }) : Promise.resolve({ ok: false });

// ── 身分（共用 gb2n2 who/ctx；perm 補 notify/isMgr 語意同 GAS _s2Perm）──
async function auth(env, p) {
  const uid = await who(env, p);
  if (!uid) return { err: '登入驗證失敗' };
  const c = await ctx(env, uid);
  c.perm.notify = c.m ? S(c.m.notify) !== '0' : true;
  c.perm.isMgr = c.perm.idx >= 0;
  return { uid, ...c };
}
const userOf = (D, uid) => D.users.find(x => S(x.lineUserId) === S(uid)) || null;

// ── 代理 delegations ──
// 列形狀：{id,store,manager_code,delegate_code,scope,starts_at,ends_at,revoked_at,created_at,note,nTo,nFrom}
// scope：'leave2' 老師預排休審核 / 'fd2' 櫃台事務核准 / 'all' 兩者
const msOfDate = d => new Date(d + 'T00:00:00+08:00').getTime();
const dateOfMs = ms => tpStr(new Date(+ms)).slice(0, 10);
function delegRows(D, store, scope) {
  return D.deleg.filter(r => S(r.store) === S(store) && !r.revoked_at &&
    (S(r.scope) === scope || S(r.scope) === 'all' || !S(r.scope)));
}
function delegActive(r, nowMs) {
  const t = nowMs || Date.now();
  return (+r.starts_at || 0) <= t && (!r.ends_at || t <= +r.ends_at);
}
// w 是否為 store 的有效代理（scope 涵蓋）；回傳代理列或 null。比對 uid 與編號兩種存法。
function activeDeleg(D, w, store, scope, nowMs) {
  return delegRows(D, store, scope).find(r => delegActive(r, nowMs) &&
    (S(r.delegate_code) === w.uid || (w.code && S(r.delegate_code) === S(w.code)))) || null;
}
// 通知對象套用代理：原主管預設暫停（nFrom=1 才也收）、代理人加入（nTo=0 不加）
function applyDeleg(D, ids, store, scope) {
  delegRows(D, store, scope).forEach(r => {
    if (!delegActive(r)) return;
    const from = uidOfCode(D, S(r.manager_code)), to = uidOfCode(D, S(r.delegate_code));
    if (from && ids[from] && S(r.nFrom) !== '1') delete ids[from];
    if (to && S(r.nTo) !== '0') ids[to] = 1;
  });
  return ids;
}
function uidOfCode(D, v) {
  if (!v) return '';
  if (D.users.some(u => S(u.lineUserId) === v) || D.mgrs.some(m => S(m.lineUserId) === v)) return v;
  const u = D.users.find(x => S(x.code).trim() === v);
  return u ? S(u.lineUserId) : v; // 查不到就原樣（推播會失敗但不擋流程）
}
// 代理核准留紀錄字樣：decidedBy/editBy 用
const actorLabel = (w, deleg) => deleg ? (w.label + '（代理）') : w.label;

// ════════════════ leave2 ════════════════
const lvCfgAll = D => jparse(D.set.LV2_CFG, {});
function lvGroups(v) {
  if (typeof v === 'string') v = jparse(v, []);
  if (!Array.isArray(v)) return [];
  const out = [];
  v.forEach(gr => { if (!Array.isArray(gr)) return; const seen = {}, a = [];
    gr.forEach(c => { c = S(c).replace(/\D/g, '').replace(/^0+(?=\d)/, ''); if (c && !seen[c]) { seen[c] = 1; a.push(c); } });
    if (a.length >= 2) out.push(a); });
  return out.slice(0, 30);
}
const lvExcl = (groups, code) => { const set = {}; const c = S(code);
  groups.forEach(gr => { if (gr.indexOf(c) >= 0) gr.forEach(x => { if (x !== c) set[x] = 1; }); }); return set; };
const apprNorm = v => (v === 'none' || v === 'all') ? v : 'window';
function idArr(v) {
  if (typeof v === 'string') { const t = v.trim(); v = t.charAt(0) === '[' ? jparse(t, [t]) : (t ? [t] : []); }
  if (!Array.isArray(v)) return [];
  const seen = {}, out = []; v.forEach(x => { x = S(x).trim(); if (x && !seen[x]) { seen[x] = 1; out.push(x); } });
  return out.slice(0, 20);
}
// 代理清單（前端形狀）：delegations 表未收回者（全 scope 顯示，scope 欄區分，
// fd2 代理也要能在設定頁看到/收回；權限判斷另走 activeDeleg 的 scope 過濾）
function delegList(D, store) {
  const t = today();
  return D.deleg.filter(r => S(r.store) === S(store) && !r.revoked_at).map(r => {
    const start = dateOfMs(r.starts_at), end = r.ends_at ? dateOfMs(r.ends_at) : '9999-12-31';
    return { id: S(r.id), from: uidOfCode(D, S(r.manager_code)), to: uidOfCode(D, S(r.delegate_code)),
      start, end, note: S(r.note), nTo: S(r.nTo) === '0' ? '0' : '1', nFrom: S(r.nFrom) === '1' ? '1' : '0',
      scope: S(r.scope) || 'leave2', st: end < t ? 'ended' : (start > t ? 'wait' : 'on'), _row: r._row };
  }).sort((a, b) => a.start < b.start ? -1 : 1);
}
function lvCfg(D, store) {
  const o = lvCfgAll(D)[S(store)] || {};
  const wd = parseInt(o.wd, 10), we = parseInt(o.we, 10);
  const du = o.duty && typeof o.duty === 'object' ? o.duty : {};
  return { wd: isNaN(wd) || wd < 0 ? 6 : wd, we: isNaN(we) || we < 0 ? 0 : we,
    seqMode: S(o.seqMode || 'paper') === 'time' ? 'time' : 'paper', groups: lvGroups(o.groups),
    duty: { early: idArr(du.early), late: idArr(du.late) }, deleg: delegList(D, store),
    paper: { p1: !!(o.paper && o.paper.p1), p2: !!(o.paper && o.paper.p2) },
    adminFlow: { leave: !!(o.adminFlow && o.adminFlow.leave), change: !!(o.adminFlow && o.adminFlow.change), cancel: !!(o.adminFlow && o.adminFlow.cancel) },
    apprMode: apprNorm(o.apprMode) };
}
async function lvCfgSave(env, D, store, cfg) {
  const all = lvCfgAll(D);
  const { deleg, ...rest } = cfg; // deleg 正本在 delegations 表，不寫回 CFG
  all[S(store)] = rest;
  await setSetting(env, D, 'LV2_CFG', JSON.stringify(all));
}
const revOff = (D, store) => !!jparse(D.set.LV2_REVOFF, {})[S(store)];

const lvActive = r => S(r.status) === 'approved' || S(r.status) === 'pending';
const lActiveOn = (r, date) => S(r.status) === 'approved' && S(r.start) <= date && (!S(r.end) || S(r.end) >= date);
const lOverlap = (r, month) => S(r.start) <= month + '-31' && (!S(r.end) || S(r.end) >= month + '-01');
const qOut = q => q ? { k: S(q.kind), s: S(q.start), e: S(q.end), by: S(q.decidedBy), sh: S(q.shift), dy: S(q.days), qt: S(q.quota), oc: S(q.occupy) === '1' ? 1 : 0, rs: S(q.reason).slice(0, 40) } : null;
const lOut = r => ({ id: S(r.id), code: S(r.code), store: S(r.store), kind: S(r.kind), start: S(r.start), end: S(r.end), days: S(r.days), reason: S(r.reason), status: S(r.status), decidedBy: S(r.decidedBy), shift: S(r.shift), quota: S(r.quota), occupy: S(r.occupy) === '1' ? '1' : '' });
const weekStart = date => { const d = new Date(date + 'T00:00:00Z'); const off = (d.getUTCDay() + 6) % 7; return new Date(d.getTime() - off * 86400000).toISOString().slice(0, 10); };
const isWeekend = date => { const d = new Date(date + 'T12:00:00+08:00').getUTCDay(); return d === 0 || d === 6; };
const capOf = (date, cfg) => isWeekend(date) ? cfg.we : cfg.wd;

async function lvWho(env, p) {
  const a = await auth(env, p); if (a.err) return a;
  const D = await load(env); D.users = a.users; D.mgrs = a.mgrs;
  const { uid, u, perm } = a;
  if (u && S(u.left) === '1' && !perm.admin) return { err: '此帳號已離職,無法使用' };
  if (!u && !perm.admin && !perm.isMgr) return { err: '請先完成人員登記' };
  const isTeacher = !!u && S(u.role) === 'teacher' && !!S(u.code).trim();
  const store0 = S((u && u.store) || perm.store || '');
  const noLeave = S(perm.level) === '櫃台組長' || (!!u && S(u.role) === 'counter');
  const canLeave = !noLeave && !!store0 && (isTeacher || (!!(perm.admin || perm.isMgr) && (!!u || perm.isMgr)));
  return { env, D, uid, u, perm, isTeacher, canLeave, store: store0, code: S(u && u.code),
    label: u ? label(u) : (perm.level || '管理者'),
    isMgr: !!(perm.admin || perm.isMgr),
    canSeq: !!(perm.admin || perm.isMgr || (u && S(u.role) === 'counter')) };
}
const blockedKind = (D, uid) => { const t = today(); let k = '';
  D.long.forEach(r => { if (S(r.userId) === uid && (S(r.kind) === 'part' || S(r.kind) === 'note') && lActiveOn(r, t)) k = S(r.kind); }); return k; };
const canProxy = (w, store) => !!(w.perm.admin || ((w.isMgr || w.canSeq) && (w.perm.all || w.store === store || w.perm.store === store)));
const canLongEdit = (w, store) => !!(w.perm.admin || (w.isMgr && (w.perm.all || w.store === store || w.perm.store === store)));
// 簽核：主管本店/perm.all/admin（照 GAS）；櫃台組長須有效代理（暫定，見表頭）
function canSign(w, store) {
  if (w.perm.admin || (w.perm.isMgr && (w.perm.all || w.perm.store === store))) {
    if (S(w.perm.level) === '櫃台組長' && !w.perm.all)
      return activeDeleg(w.D, w, store, 'leave2') ? 'deleg' : false;
    return true;
  }
  if (w.perm.isMgr && activeDeleg(w.D, w, store, 'leave2')) return 'deleg';
  return false;
}
const canDuty = (w, store) => !!(w.perm.admin || w.perm.all || (w.perm.idx >= MGR_IDX && w.perm.store === S(store)));
const isDuty = (w, store) => { const c = lvCfg(w.D, store).duty; return c.early.indexOf(w.uid) >= 0 || c.late.indexOf(w.uid) >= 0; };
const canDeleg = (w, store) => !!(w.isMgr && (canDuty(w, store) || (S(w.perm.store) === S(store) && isDuty(w, store))));
function adjActs(w, store) {
  if (w.perm.admin || S(w.perm.level) !== '實習副理' || activeDeleg(w.D, w, store, 'leave2')) return { early: true, late: true };
  const d = lvCfg(w.D, store).duty;
  return { early: !d.early.length || d.early.indexOf(w.uid) >= 0, late: !d.late.length || d.late.indexOf(w.uid) >= 0 };
}
function storeSups(D, store) {
  const out = [], seen = {};
  D.mgrs.forEach(m => { const li = S2_LEVELS.indexOf(S(m.level));
    if (li < 0 || S(m.level) === '網頁管理者' || S(m.store) !== S(store)) return;
    const id = S(m.lineUserId); if (!id || seen[id]) return; seen[id] = 1;
    const u = userOf(D, id); const code = u ? S(u.code).trim() : '';
    out.push({ id, level: S(m.level), label: ((code ? code + ' ' : '') + S(m.label || m.level)).trim() || id }); });
  return out;
}
function delegOut(D, store, w) {
  const sups = storeSups(D, store), nm = {}; sups.forEach(x => { nm[x.id] = x.label; });
  const list = delegList(D, store).map(d => ({ id: d.id, from: d.from, fromName: nm[d.from] || d.from,
    to: d.to, toName: nm[d.to] || d.to, start: d.start, end: d.end, note: d.note, nTo: d.nTo, nFrom: d.nFrom, st: d.st }));
  return { list, sups, mine: list.filter(d => d.to === w.uid && d.st === 'on') };
}
function dutyCands(D, store) {
  const out = [], seen = {};
  D.mgrs.forEach(m => { if (S(m.level) !== '實習副理' || S(m.store) !== S(store)) return;
    const id = S(m.lineUserId); if (!id || seen[id]) return; seen[id] = 1;
    const u = userOf(D, id); const code = u ? S(u.code).trim() : '';
    out.push({ id, label: ((code ? code + ' ' : '') + S(m.label)).trim() || id }); });
  return out;
}
function lvState(month, nowMs) {
  nowMs = nowMs || Date.now();
  const cur = today().slice(0, 7);
  if (month < cur) return { state: 'past' };
  const prev = addMonth(month, -1);
  const opens = msOfDate(prev + '-' + LV2_OPEN_DAY), closes = msOfDate(prev + '-' + (LV2_CLOSE_DAY + 1));
  const draftFrom = msOfDate(addMonth(month, -2) + '-01');
  const o = { opens: tpStr(new Date(opens)).slice(0, 16), closes: tpStr(new Date(closes)).slice(0, 16) };
  o.state = nowMs < draftFrom ? 'tooEarly' : nowMs < opens ? 'draft' : nowMs < closes ? 'open' : 'late';
  return o;
}
function leftMap(D, store) {
  const lm = {};
  const us = D.users.filter(u => S(u.store) === store);
  us.forEach(u => { if (S(u.left) === '1') { const ld = S(u.leftDate).slice(0, 10); const c = S(u.code).trim();
    if (c && /^\d{4}-\d{2}-\d{2}$/.test(ld) && (!lm[c] || lm[c] < ld)) lm[c] = ld; } });
  us.forEach(u => { if (S(u.left) !== '1') delete lm[S(u.code).trim()]; });
  return lm;
}
const seqMap = (D, month, store) => { const m = {};
  D.seq.filter(r => S(r.month) === month).forEach(r => { if (!store || S(r.store) === store) { const n = parseInt(r.seq, 10); if (!isNaN(n)) m[S(r.userId)] = n; } }); return m; };
function sortRows(rowsIn, sm, cfg) {
  return rowsIn.slice().sort((x, y) => {
    if (cfg.seqMode === 'paper') {
      const a = sm[S(x.userId)], b = sm[S(y.userId)];
      if (a !== undefined && b !== undefined && a !== b) return a - b;
      if (a !== undefined && b === undefined) return -1;
      if (a === undefined && b !== undefined) return 1;
    }
    const a1 = S(x.submittedAt || x.createdAt), b1 = S(y.submittedAt || y.createdAt);
    return a1 < b1 ? -1 : a1 > b1 ? 1 : (x._row - y._row);
  });
}
// 每月名單標超額（照 GAS _lv2Compute）：佔名額規則先佔位、固定休不佔、假日可休額度、離職後不佔
function lvCompute(D, month, store) {
  const cfg = lvCfg(D, store), sm = seqMap(D, month, store), lm = leftMap(D, store);
  const isGone = r => { const ld = lm[S(r.code || r.label).trim()]; return !!ld && S(r.date) > ld && S(r.mgr) !== '1'; };
  const act0 = D.leaves.filter(r => S(r.month) === month && S(r.store) === store && lvActive(r));
  const act = act0.filter(r => !isGone(r)), ghosts = act0.filter(isGone);
  const sorted = sortRows(act, sm, cfg);
  const cnt = {}, out = [], hol = {}, holCnt = {};
  D.long.forEach(r => { if (S(r.kind) === 'holiday' && S(r.status) === 'approved' && S(r.store) === store) (hol[S(r.userId)] = hol[S(r.userId)] || []).push(r); });
  const dow0 = date => new Date(date + 'T00:00:00Z').getUTCDay();
  const hit = (q, date) => (S(q.kind) === 'leave' || S(q.kind) === 'rest') ? true
    : S(q.kind) === 'fixed' ? S(q.days).split(',').indexOf(String(dow0(date))) >= 0
    : ((parseInt(date.slice(8), 10) % 2 === 1) === (S(q.days) === 'odd'));
  const allRules = D.long.filter(q => ['fixed', 'alt', 'leave', 'rest'].includes(S(q.kind)) && S(q.status) === 'approved' && S(q.store) === store);
  const fxRules = allRules.filter(q => S(q.kind) !== 'leave' && S(q.kind) !== 'rest' && S(q.occupy) !== '1');
  const fxRule = r => fxRules.find(q => S(q.code) === S(r.code || r.label) && lActiveOn(q, S(r.date)) && (!S(q.shift) || S(q.shift) === S(r.shift)) && hit(q, S(r.date))) || null;
  const occRules = allRules.filter(q => S(q.occupy) === '1' && S(q.shift) && lOverlap(q, month));
  const mgrIds = {}; D.mgrs.forEach(m => { mgrIds[S(m.lineUserId)] = 1; });
  const occRule = r => occRules.find(q => S(q.code) === S(r.code || r.label) && lActiveOn(q, S(r.date)) && S(q.shift) === S(r.shift) && hit(q, S(r.date))) || null;
  const first = [], rest = [];
  sorted.forEach(r => { (S(r.mgr) !== '1' && occRule(r) ? first : rest).push(r); });
  first.forEach(r => { const k = S(r.date) + '|' + S(r.shift); cnt[k] = (cnt[k] || 0) + 1;
    out.push({ r, pos: cnt[k], cap: capOf(S(r.date), cfg), x: false, h: false, f: false, oc: true, o: false, q: occRule(r) }); });
  const have = {}; first.forEach(r => { have[S(r.code || r.label) + '|' + S(r.date) + '|' + S(r.shift)] = 1; });
  const nd = new Date(parseInt(month.slice(0, 4), 10), parseInt(month.slice(5, 7), 10), 0).getDate();
  occRules.forEach(q => {
    if (mgrIds[S(q.userId)]) return;
    for (let dd = 1; dd <= nd; dd++) { const date = month + '-' + (dd < 10 ? '0' : '') + dd;
      if (!lActiveOn(q, date) || !hit(q, date)) continue;
      if (lm[S(q.code)] && date > lm[S(q.code)]) continue;
      const cap = capOf(date, cfg); if (cap <= 0) continue;
      const hk = S(q.code) + '|' + date + '|' + S(q.shift); if (have[hk]) continue; have[hk] = 1;
      const k = date + '|' + S(q.shift); cnt[k] = (cnt[k] || 0) + 1;
      out.push({ r: { id: 'O' + S(q.id) + date, userId: S(q.userId), code: S(q.code), label: S(q.label), store, date, shift: S(q.shift), month, status: 'approved', mgr: '', signBy: '', flags: '', _row: 0 },
        pos: cnt[k], cap, x: false, h: false, f: false, oc: true, v: true, o: false, q });
    }
  });
  rest.forEach(r => {
    const k = S(r.date) + '|' + S(r.shift), isM = S(r.mgr) === '1', cap = capOf(S(r.date), cfg);
    let pos = 0, x = false, h = false, f = false, qq = null;
    if (!isM && (qq = fxRule(r))) f = true;
    else if (!isM) {
      const rules = hol[S(r.userId)];
      if (rules) { const dow = dow0(S(r.date));
        const rule = rules.find(q => lActiveOn(q, S(r.date)) && S(q.days).split(',').indexOf(String(dow)) >= 0 && (!S(q.shift) || S(q.shift) === S(r.shift)));
        if (rule) { const wk = S(r.userId) + '|' + weekStart(S(r.date));
          const lim = parseInt(rule.quota, 10) || S(rule.days).split(',').length;
          if ((holCnt[wk] || 0) < lim) { holCnt[wk] = (holCnt[wk] || 0) + 1; h = true; qq = rule; } } }
      if (!h) { cnt[k] = (cnt[k] || 0) + 1; pos = cnt[k]; x = pos > cap; }
    }
    out.push({ r, pos, cap, x, h, f, o: x && !S(r.signBy), q: qq });
  });
  ghosts.forEach(r => out.push({ r, pos: 0, cap: capOf(S(r.date), cfg), x: false, h: false, f: false, o: false, lf: true, q: null }));
  return out;
}
function logBuild(D, month, store) {
  const out = [], auto = /^(自動|主管排休|紙本匯入)/;
  D.leaves.forEach(r => {
    if (S(r.store) !== store || !S(r.decidedAt)) return; const by = S(r.decidedBy);
    if (S(r.status) === 'cancelled') out.push({ t: S(r.decidedAt), k: 'day', a: 'cancel', c: S(r.code || r.label), d: S(r.date), sh: S(r.shift), by: by.replace(/\s*取消$/, '') });
    else if ((S(r.status) === 'approved' || S(r.status) === 'rejected') && by && !auto.test(by))
      out.push({ t: S(r.decidedAt), k: 'day', a: S(r.status) === 'approved' ? 'approve' : 'reject', c: S(r.code || r.label), d: S(r.date), sh: S(r.shift), by });
  });
  D.long.forEach(r => {
    if (S(r.store) !== store || !S(r.decidedAt) || !lOverlap(r, month)) return; const by = S(r.decidedBy);
    if (/代登$/.test(by)) return;
    if (S(r.status) === 'cancelled') out.push({ t: S(r.decidedAt), k: 'long', a: 'cancel', c: S(r.code || r.label), kind: S(r.kind), start: S(r.start), end: S(r.end), days: S(r.days), shift: S(r.shift), by: by.replace(/\s*取消$/, '') });
    else if (S(r.status) === 'approved' || S(r.status) === 'rejected')
      out.push({ t: S(r.decidedAt), k: 'long', a: S(r.status) === 'approved' ? 'approve' : 'reject', c: S(r.code || r.label), kind: S(r.kind), start: S(r.start), end: S(r.end), days: S(r.days), shift: S(r.shift), by });
  });
  out.sort((a, b) => a.t < b.t ? 1 : a.t > b.t ? -1 : 0);
  return out.slice(0, 150);
}

async function lv2Track(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  await ins(env, 'lv2_entry', { time: nowStr(), userId: w.uid, code: w.code, store: w.store,
    shift: w.u ? shiftNorm(w.u.shift) : '', src: S(p.src || 'entry').slice(0, 20) });
  return { ok: true };
}
async function lv2Stats(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.isMgr && !w.canSeq) return { ok: false, error: '沒有權限' };
  const D = w.D;
  let store = w.store; if (p.store && (w.perm.all || w.perm.admin)) store = S(p.store);
  const month = isMonth(p.month) ? S(p.month) : addMonth(today().slice(0, 7), 1);
  const users = D.users.filter(u => S(u.store) === store);
  const mgrCodes = {};
  D.mgrs.forEach(m => { if (S2_LEVELS.indexOf(S(m.level)) < 0) return;
    if (!(S2_LEVELS.indexOf(S(m.level)) >= ALL_IDX || S(m.store) === store)) return;
    const u = userOf(D, S(m.lineUserId)); if (u) mgrCodes[S(u.code).trim()] = 1; });
  const rowsAll = D.leaves.filter(r => S(r.month) === month && S(r.store) === store);
  const Dm = {}; const ent = c => Dm[c] || (Dm[c] = { sh: { early: 0, late: 0 }, draft: 0, sent: 0 });
  rowsAll.forEach(r => { const c = S(r.code || r.label).trim(); if (!c || S(r.mgr) === '1' || mgrCodes[c]) return;
    if (S(r.status) === 'draft' || !lvActive(r)) return;
    const e = ent(c); if (S(r.shift) === 'early' || S(r.shift) === 'late') e.sh[S(r.shift)]++;
    if (S(r.userId).indexOf('paper-') !== 0) e.sent++; });
  D.long.filter(r => S(r.status) === 'approved' && S(r.store) === store && lOverlap(r, month)).forEach(r => {
    const c = S(r.code).trim(); if (!c || mgrCodes[c]) return; const e = ent(c);
    if (S(r.shift) === 'early' || S(r.shift) === 'late') e.sh[S(r.shift)]++; });
  const draftOut = {};
  rowsAll.forEach(r => { if (S(r.status) !== 'draft' || S(r.mgr) === '1') return;
    const c = S(r.code || r.label).trim(); if (!c || mgrCodes[c]) return;
    if (Dm[c]) { if (S(r.userId).indexOf('paper-') !== 0) Dm[c].draft++; } else draftOut[c] = (draftOut[c] || 0) + 1; });
  const regOf = {}, shOf = {};
  users.forEach(u => { if (S(u.left) === '1') return; const c = S(u.code).trim(); if (!c) return;
    const pend = S(u.status) === 'pending'; if (regOf[c] !== 'reg') regOf[c] = pend ? 'pend' : 'reg';
    const sf = shiftNorm(u.shift); if (sf && !pend) shOf[c] = sf; else if (sf && !shOf[c]) shOf[c] = sf; });
  const shiftOfCode = c => { if (shOf[c]) return shOf[c]; const e = Dm[c];
    if (e) { if (e.sh.early > e.sh.late) return 'early'; if (e.sh.late > e.sh.early) return 'late'; } return 'unk'; };
  const num = (a, b) => { const x = parseFloat(a), y = parseFloat(b); return (isNaN(x) || isNaN(y)) ? S(a).localeCompare(S(b)) : x - y; };
  const grp = () => ({ early: [], late: [], unk: [] });
  const codes = Object.keys(Dm).sort(num);
  const denom = { n: codes.length, early: 0, late: 0, unk: 0 };
  const reg = { reg: 0, pend: 0, none: 0, noneBy: grp(), pendBy: [] };
  codes.forEach(c => { const sf = shiftOfCode(c); denom[sf]++; const rs = regOf[c] || 'none'; reg[rs]++;
    if (rs === 'none') reg.noneBy[sf].push(c); else if (rs === 'pend') reg.pendBy.push(c); });
  const t = today(), log = D.entry.filter(r => S(r.src) === 'entry' && S(r.store) === store);
  const clicks = {}, people = {}; let todayN = 0;
  log.forEach(r => { const c = S(r.code).trim(); if (c) clicks[c] = (clicks[c] || 0) + 1;
    people[S(r.userId)] = 1; if (S(r.time).slice(0, 10) === t) todayN++; });
  const clickBy = grp(), clickOut = [];
  Object.keys(clicks).sort(num).forEach(c => { if (Dm[c]) clickBy[shiftOfCode(c)].push({ c, n: clicks[c] }); else clickOut.push({ c, n: clicks[c] }); });
  const notClicked = grp(); codes.forEach(c => { if (!clicks[c]) notClicked[shiftOfCode(c)].push(c); });
  const draftBy = grp(), notFilled = grp(); let nDraft = 0, nSent = 0, nUnf = 0;
  const tot = { early: 0, late: 0, unk: 0 }, drCnt = { early: 0, late: 0, unk: 0 };
  codes.forEach(c => { const e = Dm[c], sf = shiftOfCode(c); tot[sf]++;
    if (e.draft > 0) { nDraft++; drCnt[sf]++; draftBy[sf].push({ c, d: e.draft }); }
    else if (e.sent > 0) nSent++;
    else { nUnf++; notFilled[sf].push(c); } });
  return { ok: true, store, stores: (w.perm.all || w.perm.admin) ? S2_STORES : [], month, denom,
    reg: Object.assign(reg, { rate: denom.n ? Math.round((reg.reg / denom.n) * 100) : 0 }),
    entry: { total: log.length, people: Object.keys(people).length, today: todayN, by: clickBy, notClicked, outside: clickOut },
    draft: { n: nDraft, sent: nSent, unfilled: nUnf, tot, cnt: drCnt, by: draftBy, notFilled,
      outside: Object.keys(draftOut).sort(num).map(c => ({ c, d: draftOut[c] })) } };
}

async function lv2Month(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  const D = w.D;
  const month = S(p.month || today().slice(0, 7)); if (!isMonth(month)) return { ok: false, error: '月份格式不正確' };
  let store = w.store; if (w.isMgr && p.store && (w.perm.all || w.perm.admin)) store = S(p.store);
  const st = lvState(month);
  const rowsAll = D.leaves, rowsM = rowsAll.filter(r => S(r.month) === month);
  const mine = [], counts = {}, roster = {}, pending = [], pendRaw = [], adjust = { early: [], late: [] };
  const anon = !(w.isMgr || w.canSeq);
  const lm = anon ? {} : leftMap(D, store), slots = {};
  const cfg = lvCfg(D, store), comp = lvCompute(D, month, store), overById = {};
  const lvByCode = {};
  if (!anon) D.mgrs.forEach(m => { const lv = S(m.level); if (S2_LEVELS.indexOf(lv) < 0) return;
    if (!(S2_LEVELS.indexOf(lv) >= ALL_IDX || S(m.store) === store)) return;
    const u = userOf(D, S(m.lineUserId)); const c = u ? S(u.code).trim() : ''; if (c) lvByCode[c] = lv; });
  const admIds = new Set(S(env.S2_ADMIN_IDS).split(',').map(s => s.trim()).filter(Boolean));
  comp.forEach(e => {
    const r = e.r, isM = S(r.mgr) === '1';
    if (!isM && !e.h && !e.f && !e.lf) { const c = counts[S(r.date)] || (counts[S(r.date)] = { early: 0, late: 0 }); c[S(r.shift)]++; }
    if (anon) {
      const sl = slots[S(r.date)] || (slots[S(r.date)] = { early: { o: 0, me: '', over: 0, sign: '', h: 0 }, late: { o: 0, me: '', over: 0, sign: '', h: 0 } });
      const s1 = sl[S(r.shift)];
      if (!isM && s1) {
        if (S(r.userId) === w.uid && lvActive(r)) { s1.me = S(r.code || w.code || r.label); s1.over = e.x ? 1 : 0; s1.sign = e.x ? S(r.signBy) : ''; s1.h = (e.h || e.f) ? 1 : 0; if (e.oc) s1.oc = 1; }
        else if (e.pos > 0 && !e.x) s1.o++;
      }
      if (e.o) overById[S(r.id)] = 1;
      return;
    }
    const ro = roster[S(r.date)] || (roster[S(r.date)] = { early: [], late: [] });
    const qo = qOut(e.q);
    const rent = { id: S(r.id), c: S(r.code || r.label), p: S(r.status) === 'pending' ? 1 : 0, m: isM ? 1 : 0,
      s: S(r.signBy), x: e.x ? 1 : 0, o: e.o ? 1 : 0, f: e.f ? 1 : 0, h: e.h ? 1 : 0, oc: e.oc ? 1 : 0 };
    if (e.lf) rent.lf = 1;
    if (isM) rent.lv = admIds.has(S(r.userId)) ? '管理者' : (lvByCode[S(r.code).trim()] || '');
    if (e.oc && qo) rent.rk = qo.k === 'leave' || qo.k === 'rest' ? '長' : '固';
    if (w.isMgr) { rent.db = S(r.decidedBy); rent.dt = S(r.decidedAt).slice(0, 16);
      if (S(r.flags)) rent.fl = S(r.flags); if (e.v) rent.v = 1;
      if (e.x) rent.pos = e.pos + '/' + e.cap; if (qo) rent.q = qo; }
    if (ro[S(r.shift)]) ro[S(r.shift)].push(rent);
    if (e.o) overById[S(r.id)] = 1;
    if (w.isMgr && e.x && canSign(w, store)) adjust[S(r.shift)].push({ id: S(r.id), date: S(r.date), code: S(r.code || r.label),
      pos: e.pos, cap: e.cap, over: e.pos - e.cap, signBy: S(r.signBy), notifiedAt: S(r.notifiedAt), submittedAt: S(r.submittedAt) });
  });
  ['early', 'late'].forEach(sh => adjust[sh].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.pos - b.pos));
  const nd = new Date(parseInt(month.slice(0, 4), 10), parseInt(month.slice(5, 7), 10), 0).getDate();
  if (!anon) D.long.filter(r => (S(r.kind) === 'fixed' || S(r.kind) === 'alt') && S(r.occupy) !== '1' &&
      S(r.status) === 'approved' && S(r.store) === store && lOverlap(r, month)).forEach(r => {
    const sft = S(r.shift) === 'late' ? 'late' : 'early';
    for (let dd = 1; dd <= nd; dd++) { const date = month + '-' + (dd < 10 ? '0' : '') + dd;
      if (!lActiveOn(r, date)) continue;
      const dow = new Date(date + 'T00:00:00Z').getUTCDay();
      const hit = S(r.kind) === 'fixed' ? S(r.days).split(',').indexOf(String(dow)) >= 0 : ((dd % 2 === 1) === (S(r.days) === 'odd'));
      if (!hit) continue;
      if (lm[S(r.code)] && date > lm[S(r.code)]) continue;
      const ro = roster[date] || (roster[date] = { early: [], late: [] });
      const ex = ro[sft].find(e => e.c === S(r.code));
      if (ex) { ex.f = 1; if (w.isMgr && !ex.q) ex.q = qOut(r); }
      else ro[sft].unshift(Object.assign({ id: 'F' + S(r.id) + date, c: S(r.code), p: 0, m: 0, s: '', x: 0, o: 0, f: 1 },
        w.isMgr ? { v: 1, q: qOut(r) } : {}));
    }
  });
  rowsM.forEach(r => {
    if (S(r.userId) === w.uid && S(r.status) !== 'cancelled')
      mine.push({ id: S(r.id), date: S(r.date), shift: S(r.shift), status: S(r.status), flags: S(r.flags),
        over: overById[S(r.id)] ? 1 : 0, signBy: S(r.signBy), cx: S(r.cxReq) === '1' ? 1 : 0, pair: S(r.pairId) });
    if (w.isMgr && (S(r.status) === 'pending' || S(r.cxReq) === '1') && canSign(w, S(r.store))) pendRaw.push(r);
  });
  { const pg = {}, ord = [];
    pendRaw.forEach(r => { const k = S(r.pairId) || S(r.id); if (!pg[k]) { pg[k] = []; ord.push(k); } pg[k].push(r); });
    ord.forEach(k => { const g = pg[k];
      const cx = g.filter(x => S(x.cxReq) === '1'), ad = g.filter(x => S(x.cxReq) !== '1' && S(x.status) === 'pending');
      const f = cx[0] || ad[0];
      pending.push({ id: S(f.id), date: S(f.date), shift: S(f.shift), code: S(f.code || f.label), store: S(f.store),
        flags: S(ad[0] && ad[0].flags), submittedAt: S((ad[0] || f).submittedAt),
        kind: cx.length && ad.length ? 'change' : cx.length ? 'cancel' : 'add',
        cancel: cx.map(x => ({ date: S(x.date), shift: S(x.shift) })),
        add: ad.map(x => ({ date: S(x.date), shift: S(x.shift) })) }); }); }
  const paper = { n: 0, total: 0, items: [], rules: [] };
  if (w.isTeacher && w.code) { const pid = 'paper-' + w.code;
    rowsAll.forEach(r => { if (S(r.userId) === pid && S(r.store) === w.store && S(r.status) !== 'cancelled') {
      paper.total++; if (S(r.month) === month) { paper.n++; paper.items.push({ date: S(r.date), shift: S(r.shift), signBy: S(r.signBy) }); } } });
    D.long.forEach(r => { if (S(r.userId) === pid && S(r.store) === w.store && (S(r.status) === 'approved' || S(r.status) === 'pending'))
      paper.rules.push(LV2_KIND_NAME[S(r.kind)] || S(r.kind)); });
    paper.items.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.shift < b.shift ? -1 : 1); }
  const blocked = w.isTeacher ? blockedKind(D, w.uid) : '';
  const mySeq = D.seq.filter(x => S(x.month) === month && S(x.userId) === w.uid)[0];
  let seqList = [];
  if ((w.canSeq || w.isTeacher) && (w.perm.admin || w.perm.all || w.store === store)) {
    const seen = {};
    rowsM.forEach(r => { if (S(r.store) === store && lvActive(r) && S(r.mgr) !== '1' && !seen[S(r.userId)])
        seen[S(r.userId)] = { userId: S(r.userId), code: S(r.code || r.label), n: 0, first: S(r.submittedAt || r.createdAt) };
      if (seen[S(r.userId)] && S(r.store) === store && lvActive(r)) seen[S(r.userId)].n++; });
    const sm = seqMap(D, month, store);
    seqList = Object.keys(seen).map(k => ({ userId: w.canSeq ? k : 'c-' + seen[k].code, code: seen[k].code,
      n: w.canSeq ? seen[k].n : 0, seq: sm[k] !== undefined ? sm[k] : '', first: seen[k].first }))
      .sort((a, b) => { const x = a.seq === '' ? 1e9 : a.seq, y = b.seq === '' ? 1e9 : b.seq; return x - y || (a.first < b.first ? -1 : 1); });
  }
  pending.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const my = { early: 0, late: 0 };
  mine.forEach(x => { if (x.status === 'approved' || x.status === 'pending') my[x.shift]++; });
  const longOut = { board: [], mine: [], pending: [] };
  D.long.filter(r => S(r.status) !== 'cancelled' && S(r.status) !== 'rejected').forEach(r => {
    if (S(r.status) === 'approved' && S(r.store) === store && lOverlap(r, month) &&
        (w.isMgr || w.canSeq || (S(r.userId) === w.uid && S(r.kind) !== 'part' && S(r.kind) !== 'note'))) longOut.board.push(lOut(r));
    if (S(r.userId) === w.uid) longOut.mine.push(lOut(r));
    if (w.isMgr && S(r.status) === 'pending' && canSign(w, S(r.store))) longOut.pending.push(lOut(r));
  });
  longOut.board.sort((a, b) => a.start < b.start ? -1 : 1);
  return { ok: true, long: longOut, month, state: st.state, opens: st.opens || '', closes: st.closes || '',
    store, stores: (w.perm.all || w.perm.admin) ? S2_STORES : [],
    isTeacher: w.isTeacher, canLeave: w.canLeave && !blocked, blocked,
    staff: !!(w.isMgr || w.canSeq), isMgr: w.isMgr,
    me: { code: w.code, store: w.store, shift: w.u ? shiftNorm(w.u.shift) : '' },
    limits: { person: LV2_MAX_PERSON, weekday: cfg.wd, weekend: cfg.we }, slip: cfg.paper,
    adminFlow: w.perm.admin ? cfg.adminFlow : null, apprMode: cfg.apprMode,
    revOff: w.isMgr ? revOff(D, store) : false, groups: w.isMgr ? cfg.groups : [],
    duty: w.isMgr ? cfg.duty : { early: [], late: [] }, dutyCands: w.isMgr ? dutyCands(D, store) : [],
    canDuty: w.isMgr ? canDuty(w, store) : false,
    deleg: w.isMgr ? delegOut(D, store, w) : { list: [], sups: [], mine: [] }, myId: w.uid,
    adjCan: adjActs(w, store), canDeleg: w.isMgr ? canDeleg(w, store) : false,
    isDutyMe: w.isMgr ? isDuty(w, store) : false, seqMode: cfg.seqMode,
    mySeq: mySeq && S(mySeq.seq) !== '' ? parseInt(mySeq.seq, 10) : null,
    canSeq: w.canSeq, seqList, adjust, log: anon ? [] : logBuild(D, month, store),
    left: lm, mine, my, paper, counts, roster: anon ? {} : roster, slots: anon ? slots : {},
    anon, pending, today: today() };
}

const PAPER_MSG = {
  p1: { zh: '📝 預排休假提醒\n{L1}\n目前預排休假仍在測試階段,線上送出後,請依公司規定另外填寫「小白單」,並親自張貼於櫃台指定位置。\n測試期間,排休順序一律以小白單上的順序為準。',
        vi: '📝 Nhắc nhở đăng ký nghỉ trước\n{L1}\nHiện chức năng đăng ký nghỉ trước vẫn đang trong giai đoạn thử nghiệm: sau khi gửi trực tuyến, vui lòng điền thêm "phiếu giấy nhỏ" theo quy định của công ty và tự dán tại vị trí quy định ở quầy.\nTrong thời gian thử nghiệm, thứ tự đăng ký nghỉ được tính theo thứ tự trên phiếu giấy.' },
  p2: { zh: '📝 改休／取消休假提醒\n{L2}\n目前預排休假仍在測試階段,改休、臨時休、增加休假或取消休假,線上送出後,仍請依公司規定填寫「小白單」交給主管,並說明原因。',
        vi: '📝 Nhắc nhở đổi nghỉ / hủy nghỉ\n{L2}\nHiện chức năng đăng ký nghỉ trước vẫn đang trong giai đoạn thử nghiệm: đổi nghỉ, nghỉ đột xuất, thêm ngày nghỉ hoặc hủy nghỉ — sau khi gửi trực tuyến, vẫn phải viết "phiếu giấy nhỏ" gửi cho quản lý và nêu rõ lý do theo quy định của công ty.' } };
async function paperPush(env, w, kinds, info) {
  if (!w || !w.uid || /^paper-/.test(w.uid)) return;
  info = info || {}; const vi = S(w.u && w.u.lang || 'zh') === 'vi';
  const dn = d => String(parseInt(S(d).slice(8, 10), 10));
  const md = d => parseInt(S(d).slice(5, 7), 10) + '/' + parseInt(S(d).slice(8, 10), 10);
  const M = info.month ? parseInt(S(info.month).slice(5, 7), 10) : 0;
  const days = info.days || [], add = info.added || [], can = info.cancelled || [];
  const L1 = { zh: M && days.length ? '你的 ' + M + ' 月 ' + days.length + ' 天休假（' + days.map(dn).join('、') + '）已在線上送出。' : '你的休假已在線上送出。',
               vi: M && days.length ? 'Đơn nghỉ ' + days.length + ' ngày trong tháng ' + M + ' của bạn (ngày ' + days.map(dn).join(', ') + ') đã được gửi trực tuyến.' : 'Đơn nghỉ của bạn đã được gửi trực tuyến.' };
  const pz = [], pv = [];
  if (add.length) { pz.push('新增 ' + add.map(md).join('、')); pv.push('thêm ' + add.map(md).join(', ')); }
  if (can.length) { pz.push('取消 ' + can.map(md).join('、')); pv.push('hủy ' + can.map(md).join(', ')); }
  const L2 = { zh: pz.length ? '你的申請（' + pz.join('；') + '）已在線上送出。' : '你的申請已在線上送出。',
               vi: pv.length ? 'Yêu cầu của bạn (' + pv.join('; ') + ') đã được gửi trực tuyến.' : 'Yêu cầu của bạn đã được gửi trực tuyến.' };
  const fill = (t, l) => t.replace('{L1}', L1[l]).replace('{L2}', L2[l]);
  const txt = kinds.map(k => vi ? fill(PAPER_MSG[k].zh, 'zh') + '\n\n' + fill(PAPER_MSG[k].vi, 'vi') : fill(PAPER_MSG[k].zh, 'zh'))
    .join('\n\n──────────\n\n');
  await pushText(env, w.uid, txt);
}
const pendUrl = (env, month, shift) => 'https://liff.line.me/' + liffId(env) + '?lv2=pend&month=' + month + (shift ? '&shift=' + shift : '');
function pendFlex(store, code, month, n, btns) {
  const row = (k, v) => ({ type: 'box', layout: 'baseline', spacing: 'md', contents: [
    { type: 'text', text: k, size: 'sm', color: '#8c8c8c', flex: 2 },
    { type: 'text', text: String(v), size: 'sm', color: '#222222', flex: 5, wrap: true, weight: 'bold' }] });
  return { type: 'bubble',
    header: { type: 'box', layout: 'vertical', paddingAll: '14px', backgroundColor: '#FDE7F0',
      contents: [{ type: 'text', text: '📩 預排休假 待簽核', weight: 'bold', size: 'md', color: '#B0306A' }] },
    body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '14px',
      contents: [row('店別', store), row('老師', code + ' 號'), row('月份', month), row('待簽核', n + ' 筆')] },
    footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px',
      contents: btns.map((x, i) => ({ type: 'button', style: i === 0 ? 'primary' : 'secondary',
        color: i === 0 ? '#E0528F' : undefined, height: 'sm',
        action: { type: 'uri', label: x.label, uri: x.uri } })) } };
}
async function notifyMgrs(env, w, month, n, shifts) {
  const D = w.D;
  if (revOff(D, w.store)) return;
  const ids = {};
  D.mgrs.forEach(m => {
    if (S2_LEVELS.indexOf(S(m.level)) < 0 || S(m.notify) === '0' || S(m.lineUserId) === w.uid) return;
    if (S(m.store) === w.store || S2_LEVELS.indexOf(S(m.level)) >= ALL_IDX) ids[S(m.lineUserId)] = 1;
  });
  applyDeleg(D, ids, w.store, 'leave2');
  const SN = { early: '早班', late: '晚班' }, sl = shifts && shifts.length ? shifts : [''];
  const alt = '📩 預排休假:' + w.store + ' ' + w.code + ' 號老師送出 ' + month + ' 休假,' + n + ' 筆待簽核';
  const flex = pendFlex(w.store, w.code, month, n, sl.map(sf => ({ label: sf ? '審核' + SN[sf] : '前往審核', uri: pendUrl(env, month, sf) })));
  for (const id of Object.keys(ids)) {
    const r = await pushFlex(env, id, alt, flex);
    if (!r.ok) await pushText(env, id, alt + '\n請到「員工專區 › 預排休假」的待簽核處理。');
  }
}

async function lv2Save(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.canLeave) return { ok: false, error: '只有已登記的老師或主管可以登記休假' };
  const blk = blockedKind(w.D, w.uid);
  if (blk) return { ok: false, error: '你屬於「' + LV2_KIND_NAME[blk] + '」,不排休,請洽櫃台' };
  const month = S(p.month); if (!isMonth(month)) return { ok: false, error: '月份格式不正確' };
  let items = p.items; if (typeof items === 'string') items = jparse(items, []);
  if (!Array.isArray(items)) items = [];
  const submit = p.submit === true || p.submit === 'true' || p.submit === 1 || p.submit === '1';
  const st = lvState(month);
  if (st.state === 'past') return { ok: false, error: '這個月已過,不能登記' };
  if (st.state === 'tooEarly') return { ok: false, error: '還沒開放暫存(最早可從 ' + addMonth(month, -2) + '-01 開始)' };
  if (submit && st.state === 'draft') return { ok: false, error: '尚未開放送出(開放時間 ' + st.opens + '),可以先暫存' };
  const t = today(), seen = {}, clean = [];
  items.forEach(it => {
    const date = S(it && it.date), shift = S(it && it.shift);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.slice(0, 7) !== month) return;
    if (shift !== 'early' && shift !== 'late') return;
    if (date < t) return;
    const k = date + '|' + shift; if (seen[k]) return; seen[k] = 1; clean.push({ date, shift });
  });
  clean.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.shift < b.shift ? -1 : 1);
  const D = w.D;
  // 先刪我這個月的暫存
  for (const r of D.leaves.filter(r => S(r.userId) === w.uid && S(r.month) === month && S(r.status) === 'draft'))
    await delRow(env, 'lv2_leaves', r._row);
  D.leaves = D.leaves.filter(r => !(S(r.userId) === w.uid && S(r.month) === month && S(r.status) === 'draft'));
  const rowsM = () => D.leaves.filter(r => S(r.month) === month);
  const now = nowStr();
  if (!submit) {
    let n = 0;
    for (const c of clean) {
      if (rowsM().some(r => S(r.userId) === w.uid && S(r.date) === c.date && S(r.shift) === c.shift && lvActive(r))) continue;
      const obj = { id: rid('L'), userId: w.uid, code: w.code || w.label, store: w.store, label: w.label,
        date: c.date, shift: c.shift, status: 'draft', flags: '', month, createdAt: now,
        submittedAt: '', decidedBy: '', decidedAt: '', mgr: '', signBy: '', notifiedAt: '', pairId: '', cxReq: '' };
      await ins(env, 'lv2_leaves', obj); D.leaves.push({ ...obj, _row: 0 }); n++;
    }
    return { ok: true, saved: n, submitted: false };
  }
  if (w.isMgr && w.code) {
    const ex = lvExcl(lvCfg(D, w.store).groups, w.code);
    if (Object.keys(ex).length) {
      const bad = [];
      clean.forEach(c => rowsM().forEach(r => {
        if (S(r.store) === w.store && S(r.date) === c.date && S(r.mgr) === '1' && lvActive(r) &&
            S(r.userId) !== w.uid && ex[S(r.code || r.label)]) {
          const k = c.date.slice(5).replace('-', '/') + ' ' + S(r.code || r.label) + ' 號';
          if (bad.indexOf(k) < 0) bad.push(k); } }));
      if (bad.length) return { ok: false, error: '同組主管不能同時排休:' + bad.join('、') + ' 已排休', conflicts: bad };
    }
  }
  let cancelIds = p.cancel; if (typeof cancelIds === 'string') cancelIds = jparse(cancelIds, []);
  if (!Array.isArray(cancelIds)) cancelIds = [];
  const cxRows = rowsM().filter(r => cancelIds.indexOf(S(r.id)) >= 0 && S(r.userId) === w.uid &&
    S(r.status) === 'approved' && S(r.cxReq) !== '1' && S(r.date) >= t);
  const apprM = lvCfg(D, w.store).apprMode;
  const lateS = apprM === 'all' ? true : apprM === 'none' ? false : st.state === 'late';
  const aF = w.perm.admin ? lvCfg(D, w.store).adminFlow : null;
  const chgMode = cxRows.length > 0 && clean.length > 0;
  const admCx = !!(aF && cxRows.length && (chgMode ? aF.change : aF.cancel));
  const admNew = !!(aF && clean.length && (chgMode ? aF.change : aF.leave));
  const pairId = (cxRows.length && ((lateS && !w.isMgr) || admCx)) ? rid('L') : '';
  let cxNow = 0, cxPend = 0; const pendShifts = {};
  for (const r of cxRows) {
    if (w.isMgr ? !admCx : !lateS) {
      await upd(env, 'lv2_leaves', r._row, { status: 'cancelled', decidedBy: '本人取消', decidedAt: now });
      r.status = 'cancelled'; cxNow++;
    } else {
      await upd(env, 'lv2_leaves', r._row, { cxReq: '1', pairId });
      r.cxReq = '1'; r.pairId = pairId; cxPend++; pendShifts[S(r.shift)] = 1;
    }
  }
  const personCnt = { early: 0, late: 0 };
  rowsM().forEach(r => { if (S(r.userId) === w.uid && lvActive(r) && S(r.cxReq) !== '1') personCnt[S(r.shift)]++; });
  let ok = 0, pend = 0; const detail = [];
  for (const c of clean) {
    if (rowsM().some(r => S(r.userId) === w.uid && S(r.date) === c.date && S(r.shift) === c.shift && lvActive(r))) continue;
    const flags = [];
    if (w.isMgr && admNew) flags.push('admin');
    if (!w.isMgr) {
      personCnt[c.shift]++;
      if (apprM === 'all') flags.push('all');
      else if (apprM === 'window') {
        if (lateS) flags.push('late');
        if (personCnt[c.shift] > LV2_MAX_PERSON) flags.push('person');
      }
    }
    const status = flags.length ? 'pending' : 'approved';
    const obj = { id: rid('L'), userId: w.uid, code: w.code || w.label, store: w.store, label: w.label,
      date: c.date, shift: c.shift, status, flags: flags.join(','), month, createdAt: now, submittedAt: now,
      decidedBy: status === 'approved' ? (w.isMgr ? '主管排休' : '自動(免審批)') : '',
      decidedAt: status === 'approved' ? now : '', mgr: w.isMgr ? '1' : '', signBy: '', notifiedAt: '',
      pairId: status === 'pending' ? pairId : '', cxReq: '' };
    await ins(env, 'lv2_leaves', obj); D.leaves.push({ ...obj, _row: 0 });
    if (status === 'approved') ok++; else { pend++; pendShifts[c.shift] = 1; }
    detail.push({ date: c.date, shift: c.shift, status, flags: flags.join(',') });
  }
  const nn = pend > 0 ? pend : cxPend;
  if (nn > 0) await notifyMgrs(env, w, month, nn, Object.keys(pendShifts));
  try {
    const pc = lvCfg(D, w.store).paper, dom = parseInt(today().slice(8, 10), 10);
    const kinds = [];
    if (pc.p1 && dom >= 10 && dom <= 12 && clean.length > 0) kinds.push('p1');
    if (pc.p2 && (cxNow + cxPend > 0 || st.state === 'late') && (clean.length > 0 || cxNow + cxPend > 0)) kinds.push('p2');
    if (kinds.length) {
      const mine = D.leaves.filter(r => S(r.userId) === w.uid && S(r.month) === month && lvActive(r));
      const dset = {}; mine.forEach(r => { dset[S(r.date)] = 1; });
      await paperPush(env, w, kinds, { month, days: Object.keys(dset).sort(),
        added: clean.map(c => c.date).filter((d, i, a) => a.indexOf(d) === i),
        cancelled: cxRows.map(r => S(r.date)).filter((d, i, a) => a.indexOf(d) === i) });
    }
  } catch (_e) {}
  return { ok: true, submitted: true, approved: ok, pending: pend, detail, cancelled: cxNow, cxPending: cxPend };
}

const pairOf = (D, r) => !S(r.pairId) ? [r]
  : D.leaves.filter(x => S(x.pairId) === S(r.pairId) && (S(x.status) === 'pending' || S(x.cxReq) === '1'));

async function lv2Cancel(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  const id = S(p.id); if (!id) return { ok: false, error: '缺代碼' };
  const D = w.D, r = D.leaves.find(x => S(x.id) === id);
  if (!r) return { ok: false, error: '查無這筆' };
  if (S(r.month) && lvState(S(r.month)).state === 'past') return { ok: false, error: '這個月已過,資料已鎖定' };
  if (S(r.userId) !== w.uid && !(w.isMgr && canSign(w, S(r.store)))) return { ok: false, error: '只能取消自己的休假' };
  if (S(r.status) === 'draft') { await delRow(env, 'lv2_leaves', r._row); return { ok: true }; }
  if (S(r.userId) === w.uid && (S(r.cxReq) === '1' || (S(r.pairId) && S(r.status) === 'pending'))) {
    for (const x of pairOf(D, r)) {
      if (S(x.cxReq) === '1') await upd(env, 'lv2_leaves', x._row, { cxReq: '', pairId: '' });
      else if (S(x.status) === 'pending')
        await upd(env, 'lv2_leaves', x._row, { status: 'cancelled', decidedBy: '本人撤回', decidedAt: nowStr() });
    }
    return { ok: true, withdrawn: true };
  }
  if (!lvActive(r)) return { ok: false, error: '這筆已經不是有效休假' };
  if (S(r.date) < today()) return { ok: false, error: '日期已過,不能取消' };
  if (S(r.userId) === w.uid && !w.isMgr && S(r.status) === 'approved' && lvState(S(r.month)).state === 'late') {
    await upd(env, 'lv2_leaves', r._row, { cxReq: '1', pairId: '' });
    await notifyMgrs(env, w, S(r.month), 1, [S(r.shift)]);
    if (lvCfg(D, S(r.store)).paper.p2) await paperPush(env, w, ['p2'], { cancelled: [S(r.date)] });
    return { ok: true, pending: true };
  }
  if (S(r.userId) === w.uid && w.perm.admin && S(r.status) === 'approved' && lvCfg(D, S(r.store)).adminFlow.cancel) {
    await upd(env, 'lv2_leaves', r._row, { cxReq: '1', pairId: '' });
    await notifyMgrs(env, w, S(r.month), 1, [S(r.shift)]);
    return { ok: true, pending: true };
  }
  await upd(env, 'lv2_leaves', r._row, { status: 'cancelled',
    decidedBy: S(r.userId) === w.uid ? '本人取消' : w.label + ' 取消', decidedAt: nowStr() });
  return { ok: true };
}

async function lv2Decide(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.isMgr) return { ok: false, error: '只有主管可以簽核' };
  const id = S(p.id); if (!id) return { ok: false, error: '缺代碼' };
  const approve = p.approve !== false && p.approve !== 'false';
  const D = w.D, r = D.leaves.find(x => S(x.id) === id);
  if (!r) return { ok: false, error: '查無這筆' };
  if (S(r.month) && lvState(S(r.month)).state === 'past') return { ok: false, error: '這個月已過,資料已鎖定' };
  const cs = canSign(w, S(r.store));
  if (!cs) return { ok: false, error: '只有 ' + S(r.store) + ' 的主管可以簽核' };
  if (S(r.status) !== 'pending' && S(r.cxReq) !== '1') return { ok: false, error: '這筆已經處理過了' };
  if (S(r.userId) === w.uid && w.perm.admin && (S(r.flags).indexOf('admin') >= 0 || S(r.cxReq) === '1' || S(r.pairId)))
    return { ok: false, error: '自己的休假變動需由其他主管簽核' };
  const now = nowStr(), by = actorLabel(w, cs === 'deleg');
  const gone = [], kept = [], added = [];
  for (const x of pairOf(D, r)) {
    if (S(x.cxReq) === '1') {
      if (approve) { await upd(env, 'lv2_leaves', x._row, { status: 'cancelled', decidedBy: by, decidedAt: now, cxReq: '' }); gone.push(x); }
      else { await upd(env, 'lv2_leaves', x._row, { cxReq: '', pairId: '' }); kept.push(x); }
    } else if (S(x.status) === 'pending') {
      await upd(env, 'lv2_leaves', x._row, { status: approve ? 'approved' : 'rejected', decidedBy: by, decidedAt: now });
      added.push(x);
    }
  }
  const ds = x => S(x.date).slice(5).replace('-', '/') + (S(x.shift) === 'early' ? ' 早班' : ' 晚班');
  let msg;
  if (gone.length || kept.length) {
    const was = (gone.length ? gone : kept).map(ds).join('、'), nw = added.map(ds).join('、');
    msg = approve ? (nw ? '✅ 改假已核准:取消 ' + was + ' → 新增 ' + nw : '✅ 取消休假已核准:' + was)
      : ('❌ ' + (nw ? '改假' : '取消休假') + '申請被退回,維持原休假:' + was + (nw ? '(新日期 ' + nw + ' 未生效)' : ''));
  } else msg = (approve ? '✅ 休假已簽核通過:' : '❌ 休假被退回:') + S(r.date) +
    (S(r.shift) === 'early' ? ' 早班' : ' 晚班') + '(' + S(r.store) + ')';
  await pushText(env, S(r.userId), msg);
  return { ok: true };
}
async function lv2DecideBatch(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.isMgr) return { ok: false, error: '只有主管可以簽核' };
  let ids = p.ids; if (typeof ids === 'string') ids = jparse(ids, [ids]);
  if (!Array.isArray(ids) || !ids.length) return { ok: false, error: '沒有勾選任何申請' };
  ids = ids.slice(0, 60); const okIds = [], fail = [];
  for (const id of ids) {
    let r; try { r = await lv2Decide(env, { ...p, id: S(id), approve: true }); }
    catch (e) { r = { ok: false, error: S(e && e.message || e) }; }
    if (r && r.ok) okIds.push(id); else fail.push({ id, error: (r && r.error) || '失敗' });
  }
  return { ok: true, done: okIds.length, failed: fail.length, fail };
}

// ── 長假/固定班 ──
async function lv2LongSave(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  const D = w.D, kind = S(p.kind);
  if (!['leave', 'rest', 'fixed', 'alt', 'holiday', 'part', 'note'].includes(kind)) return { ok: false, error: '類型不正確' };
  const staff = !!(w.isMgr || w.canSeq);
  const codeIn = S(p.code).trim(), proxy = !!codeIn;
  if ((kind === 'part' || kind === 'note') && !staff) return { ok: false, error: '只有主管或櫃台可以新增' };
  let T = { uid: w.uid, code: w.code, store: w.store, label: w.label, shift: w.u ? shiftNorm(w.u.shift) : '' };
  if (proxy) {
    if (!staff) return { ok: false, error: '只有主管或櫃台可以替老師新增' };
    if (!/^\d{1,4}$/.test(codeIn)) return { ok: false, error: '編號格式不正確' };
    const store = (w.perm.admin || w.perm.all) && p.store ? S(p.store) : w.store;
    if (!canProxy(w, store)) return { ok: false, error: '只能替本店老師新增' };
    const u = D.users.filter(x => S(x.code).trim() === codeIn && S(x.left) !== '1' && S(x.store) === store)[0] || null;
    T = u ? { uid: S(u.lineUserId), code: codeIn, store, label: label(u), shift: shiftNorm(u.shift) }
          : { uid: 'paper-' + codeIn, code: codeIn, store, label: codeIn, shift: '' };
  } else {
    if (kind === 'part' || kind === 'note') return { ok: false, error: '請輸入老師編號' };
    if (!w.isTeacher) return { ok: false, error: '只有已登記的老師可以申請' };
  }
  const okd = x => /^\d{4}-\d{2}-\d{2}$/.test(x);
  let start = S(p.start), end = S(p.end);
  if (!start && (proxy || kind === 'part' || kind === 'note')) start = today();
  if (!okd(start)) return { ok: false, error: '請選開始日期' };
  if (!proxy && start < today()) return { ok: false, error: '開始日期不能是過去(要事前提出)' };
  if (kind === 'leave' && !okd(end)) return { ok: false, error: '長假要選結束日期(沒有結束日請改選長休)' };
  if (kind === 'rest') end = '';
  if (end && !okd(end)) return { ok: false, error: '結束日期不正確' };
  if (end && end < start) return { ok: false, error: '結束日期不能早於開始日期' };
  let days = '', shift = '', quota = '';
  const occupy = (staff && S(p.occupy) === '1' && ['leave', 'rest', 'fixed', 'alt'].includes(kind)) ? '1' : '';
  if ((kind === 'leave' || kind === 'rest') && occupy) {
    shift = S(p.shift || T.shift);
    if (shift !== 'early' && shift !== 'late') return { ok: false, error: '佔名額的長假要選早班或晚班' };
  }
  if (kind === 'fixed' || kind === 'alt' || kind === 'holiday') {
    shift = S(p.shift || T.shift);
    if (shift !== 'early' && shift !== 'late') return { ok: false, error: '請選早班或晚班' };
  }
  if (kind === 'fixed') {
    const u = {}; S(p.days).split(/[,\s]+/).filter(x => /^[0-6]$/.test(x)).forEach(x => { u[x] = 1; });
    days = Object.keys(u).sort().join(',');
    if (!days) return { ok: false, error: '請選固定休的星期' };
  } else if (kind === 'alt') {
    days = S(p.days); if (days !== 'odd' && days !== 'even') return { ok: false, error: '請選單號日或雙號日' };
  } else if (kind === 'holiday') {
    const u = {}; S(p.days).split(/[,\s]+/).filter(x => x === '0' || x === '6').forEach(x => { u[x] = 1; });
    days = Object.keys(u).sort().join(',');
    if (!days) return { ok: false, error: '請選可休的假日(六、日)' };
    const n = days.split(',').length; let q = parseInt(p.quota, 10); if (isNaN(q)) q = n;
    if (q < 1 || q > n) return { ok: false, error: '每週額度要在 1~' + n + ' 之間' };
    quota = String(q);
  }
  const reason = S(p.reason).trim().slice(0, 100);
  for (const r of D.long) {
    if (S(r.userId) !== T.uid || S(r.kind) !== kind || (S(r.status) !== 'pending' && S(r.status) !== 'approved')) continue;
    if (S(r.start) <= (end || '9999-12-31') && (!S(r.end) || S(r.end) >= start))
      return { ok: false, error: '和已有的同類型期間重疊(' + S(r.start) + '~' + (S(r.end) || '未定') + ')' };
  }
  const id = rid('L'), now = nowStr(), status = proxy ? 'approved' : 'pending';
  await ins(env, 'lv2_long', { id, userId: T.uid, code: T.code, store: T.store, label: T.label, kind,
    start, end, days, reason, status, createdAt: now,
    decidedBy: proxy ? w.label + ' 代登' : '', decidedAt: proxy ? now : '', shift, quota, occupy });
  if (!proxy && !revOff(D, w.store)) {
    const ids = {};
    D.mgrs.forEach(m => { if (S2_LEVELS.indexOf(S(m.level)) < 0 || S(m.notify) === '0') return;
      if (S(m.store) === w.store || S2_LEVELS.indexOf(S(m.level)) >= ALL_IDX) ids[S(m.lineUserId)] = 1; });
    applyDeleg(D, ids, w.store, 'leave2');
    for (const i2 of Object.keys(ids))
      await pushText(env, i2, '📩 預排休假:' + w.store + ' ' + w.code + ' 號老師申請' + LV2_KIND_NAME[kind] +
        ' ' + start + '~' + (end || '未定') + ',請到「預排休假」頁審核。');
  }
  return { ok: true, id, status };
}
async function lv2LongDecide(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.isMgr) return { ok: false, error: '只有主管可以審核' };
  const approve = p.approve !== false && p.approve !== 'false';
  const r = w.D.long.find(x => S(x.id) === S(p.id));
  if (!r) return { ok: false, error: '查無這筆' };
  const cs = canSign(w, S(r.store));
  if (!cs) return { ok: false, error: '只有 ' + S(r.store) + ' 的主管可以審核' };
  if (S(r.status) !== 'pending') return { ok: false, error: '這筆已經處理過了' };
  await upd(env, 'lv2_long', r._row, { status: approve ? 'approved' : 'rejected',
    decidedBy: actorLabel(w, cs === 'deleg'), decidedAt: nowStr() });
  await pushText(env, S(r.userId), (approve ? '✅ ' : '❌ ') + (LV2_KIND_NAME[S(r.kind)] || '申請') +
    (approve ? '已核准:' : '被退回:') + S(r.start) + '~' + (S(r.end) || '未定'));
  return { ok: true };
}
async function lv2LongCancel(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  const r = w.D.long.find(x => S(x.id) === S(p.id));
  if (!r) return { ok: false, error: '查無這筆' };
  if (S(r.userId) !== w.uid && !canLongEdit(w, S(r.store))) return { ok: false, error: '只能取消自己的申請(一般櫃台不可取消)' };
  if (S(r.status) !== 'pending' && S(r.status) !== 'approved') return { ok: false, error: '這筆已不是有效申請' };
  await upd(env, 'lv2_long', r._row, { status: 'cancelled',
    decidedBy: S(r.userId) === w.uid ? '本人取消' : w.label + ' 取消', decidedAt: nowStr() });
  return { ok: true };
}
async function lv2LongOccupy(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!(w.isMgr || w.canSeq)) return { ok: false, error: '只有主管或櫃台可以設定' };
  const r = w.D.long.find(x => S(x.id) === S(p.id));
  if (!r) return { ok: false, error: '查無這筆' };
  if (!canProxy(w, S(r.store))) return { ok: false, error: '只能設定本店' };
  if (!['leave', 'rest', 'fixed', 'alt'].includes(S(r.kind))) return { ok: false, error: '這個類型沒有佔名額設定' };
  const on = S(p.occupy) === '1', patch = { occupy: on ? '1' : '' };
  if (on && (S(r.kind) === 'leave' || S(r.kind) === 'rest') && S(r.shift) !== 'early' && S(r.shift) !== 'late') {
    const s2 = S(p.shift);
    if (s2 !== 'early' && s2 !== 'late') return { ok: false, error: '長假要先選早班或晚班' };
    patch.shift = s2;
  }
  await upd(env, 'lv2_long', r._row, patch);
  return { ok: true, occupy: on ? '1' : '' };
}
async function lv2LongEnd(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  const end = S(p.end); if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) return { ok: false, error: '結束日期不正確' };
  const r = w.D.long.find(x => S(x.id) === S(p.id));
  if (!r) return { ok: false, error: '查無這筆' };
  if (S(r.userId) !== w.uid && !canLongEdit(w, S(r.store))) return { ok: false, error: '只能修改自己的申請(一般櫃台不可修改)' };
  if (S(r.status) !== 'approved' && S(r.status) !== 'pending') return { ok: false, error: '這筆已不是有效申請' };
  if (end < S(r.start)) return { ok: false, error: '結束日期不能早於開始日期' };
  await upd(env, 'lv2_long', r._row, { end });
  return { ok: true };
}

// ── 設定/代理/順序/調整 ──
async function lv2Settings(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  const store = (w.perm.admin || w.perm.all) && p.store ? S(p.store) : w.store;
  const c = lvCfg(w.D, store);
  return { ok: true, store, wd: c.wd, we: c.we, seqMode: c.seqMode, groups: c.groups, canSet: w.isMgr,
    slip: c.paper, adminFlow: w.perm.admin ? c.adminFlow : null, duty: c.duty,
    dutyCands: dutyCands(w.D, store), canDuty: canDuty(w, store),
    deleg: w.isMgr ? delegOut(w.D, store, w) : { list: [], sups: [], mine: [] },
    canDeleg: w.isMgr ? canDeleg(w, store) : false };
}
async function lv2DelegSet(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  const D = w.D;
  const store = S((w.perm.admin || w.perm.all) && p.store ? p.store : (p.store || w.store));
  if (!store) return { ok: false, error: '缺店別' };
  if (!canDeleg(w, store)) return { ok: false, error: '只有該店經理或休假調整表負責人可以設定代理人' };
  const from = S(p.from || w.uid), to = S(p.to);
  const scope = ['leave2', 'fd2', 'all'].includes(S(p.scope)) ? S(p.scope) : 'leave2';
  const sups = storeSups(D, store).map(x => x.id);
  if (!canDuty(w, store) && from !== w.uid) return { ok: false, error: '負責人只能設定自己的代理人' };
  if (sups.indexOf(from) < 0 && !(from === w.uid && w.perm.isMgr)) return { ok: false, error: '原主管不是本店主管' };
  if (!to || to === from) return { ok: false, error: '請選擇代理人' };
  if (sups.indexOf(to) < 0) return { ok: false, error: '代理人必須是本店主管' };
  const re = /^\d{4}-\d{2}-\d{2}$/, a = S(p.start), b = S(p.end);
  if (!re.test(a) || !re.test(b)) return { ok: false, error: '請選擇開始日與結束日' };
  if (a > b) return { ok: false, error: '結束日不可早於開始日' };
  if (b < today()) return { ok: false, error: '結束日已過' };
  const overlap = delegList(D, store).some(d => d.from === from && d.start <= b && a <= d.end &&
    (d.scope === scope || d.scope === 'all' || scope === 'all'));
  if (overlap) return { ok: false, error: '這位主管在該期間已有代理設定,請先取消再重設' };
  await ins(env, 'delegations', { store, manager_code: from, delegate_code: to, scope,
    starts_at: msOfDate(a), ends_at: msOfDate(b) + 86400000 - 1, revoked_at: null,
    created_at: Date.now(), note: S(p.note).slice(0, 40),
    nTo: S(p.nTo) === '0' ? '0' : '1', nFrom: S(p.nFrom) === '1' ? '1' : '0' });
  const D2 = await load(env); D2.users = D.users; D2.mgrs = D.mgrs;
  return { ok: true, deleg: delegOut(D2, store, w) };
}
async function lv2DelegDel(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  const D = w.D;
  const store = S((w.perm.admin || w.perm.all) && p.store ? p.store : (p.store || w.store));
  if (!canDeleg(w, store)) return { ok: false, error: '只有該店經理或休假調整表負責人可以取消代理人' };
  const d = delegList(D, store).find(x => x.id === S(p.id));
  if (!d) return { ok: false, error: '找不到這筆代理設定' };
  if (!canDuty(w, store) && d.from !== w.uid) return { ok: false, error: '負責人只能取消自己的代理設定' };
  // 收回只標 revoked_at 留紀錄，不刪列
  await env.DB.prepare('UPDATE delegations SET revoked_at=? WHERE rowid=?').bind(Date.now(), d._row).run();
  const D2 = await load(env); D2.users = D.users; D2.mgrs = D.mgrs;
  return { ok: true, deleg: delegOut(D2, store, w) };
}
async function lv2SettingsSet(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.isMgr) return { ok: false, error: '只有主管可以設定' };
  const D = w.D, store = S(p.store || w.store);
  if (!store) return { ok: false, error: '缺店別' };
  if (!(w.perm.admin || w.perm.all || w.perm.store === store)) return { ok: false, error: '只能設定本店' };
  const wd = parseInt(p.wd, 10), we = parseInt(p.we, 10);
  if (isNaN(wd) || wd < 0 || wd > 99 || isNaN(we) || we < 0 || we > 99) return { ok: false, error: '名額請輸入 0~99' };
  const mode = S(p.seqMode) === 'time' ? 'time' : 'paper';
  const cur = lvCfg(D, store);
  const cfg = { wd, we, seqMode: mode,
    groups: p.groups === undefined ? cur.groups : lvGroups(p.groups),
    duty: cur.duty, paper: cur.paper, adminFlow: cur.adminFlow, apprMode: cur.apprMode };
  if (p.apprMode !== undefined) {
    if (!w.perm.admin) return { ok: false, error: '只有管理者可以設定審批方式' };
    cfg.apprMode = apprNorm(p.apprMode);
  }
  if (p.adminFlow !== undefined) {
    if (!w.perm.admin) return { ok: false, error: '沒有權限設定' };
    let av = p.adminFlow; if (typeof av === 'string') av = jparse(av, {}); av = av || {};
    const tf = x => x === true || x === '1' || x === 'true';
    cfg.adminFlow = { leave: tf(av.leave), change: tf(av.change), cancel: tf(av.cancel) };
  }
  if (p.paper !== undefined) {
    let pv = p.paper; if (typeof pv === 'string') pv = jparse(pv, {}); pv = pv || {};
    cfg.paper = { p1: pv.p1 === true || pv.p1 === '1' || pv.p1 === 'true',
                  p2: pv.p2 === true || pv.p2 === '1' || pv.p2 === 'true' };
  }
  if (p.duty !== undefined) {
    if (!canDuty(w, store)) return { ok: false, error: '只有該店經理可以指定休假調整表負責人' };
    let dv = p.duty; if (typeof dv === 'string') dv = jparse(dv, {}); dv = dv || {};
    const ids = dutyCands(D, store).map(x => x.id);
    const pk = a => idArr(a).filter(x => ids.indexOf(x) >= 0);
    cfg.duty = { early: pk(dv.early), late: pk(dv.late) };
  }
  await lvCfgSave(env, D, store, cfg);
  const c2 = lvCfg(D, store);
  return { ok: true, store, wd, we, seqMode: mode, groups: c2.groups, duty: c2.duty, paper: c2.paper,
    adminFlow: w.perm.admin ? c2.adminFlow : null, apprMode: c2.apprMode };
}
async function lv2SeqSet(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.canSeq) return { ok: false, error: '只有櫃台或主管可以填順序編號' };
  const D = w.D, month = S(p.month);
  if (!isMonth(month)) return { ok: false, error: '月份格式不正確' };
  if (lvState(month).state === 'past') return { ok: false, error: '這個月已過,資料已鎖定' };
  const userId = S(p.userId); if (!userId) return { ok: false, error: '缺人員' };
  let u = userOf(D, userId);
  if (!u && userId.indexOf('paper-') === 0) {
    const pr = D.leaves.find(r => S(r.userId) === userId) || D.long.find(r => S(r.userId) === userId);
    if (pr) u = { store: S(pr.store), code: S(pr.code) || userId.slice(6) };
  }
  if (!u) return { ok: false, error: '查無人員' };
  const store = S(u.store);
  if (!(w.perm.admin || w.perm.all || w.store === store)) return { ok: false, error: '只能填本店的順序' };
  const raw = S(p.seq).trim(); let seq = '';
  if (raw !== '') { const n = parseInt(raw, 10);
    if (isNaN(n) || n < 1 || n > 9999) return { ok: false, error: '順序請輸入 1~9999' }; seq = String(n); }
  const rowsM = D.seq.filter(r => S(r.month) === month);
  if (seq) { const dup = rowsM.find(r => S(r.store) === store && S(r.seq) === seq && S(r.userId) !== userId);
    if (dup) return { ok: false, error: '順序 ' + seq + ' 已經給了 ' + S(dup.code) + ' 號' }; }
  const mine = rowsM.find(r => S(r.userId) === userId);
  if (mine) {
    if (!seq) { await delRow(env, 'lv2_seq', mine._row); return { ok: true, seq: '' }; }
    await upd(env, 'lv2_seq', mine._row, { seq, setBy: w.label, setAt: nowStr() });
  } else if (seq) {
    await ins(env, 'lv2_seq', { month, userId, code: S(u.code), store, seq, setBy: w.label, setAt: nowStr() });
  }
  return { ok: true, seq };
}
async function lv2Sign(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.isMgr) return { ok: false, error: '只有主管可以簽核' };
  const on = !(p.on === false || p.on === 'false');
  const r = w.D.leaves.find(x => S(x.id) === S(p.id));
  if (!r) return { ok: false, error: '查無這筆' };
  if (S(r.month) && lvState(S(r.month)).state === 'past') return { ok: false, error: '這個月已過,資料已鎖定' };
  if (!canSign(w, S(r.store))) return { ok: false, error: '只有 ' + S(r.store) + ' 的主管可以簽核' };
  if (!lvActive(r)) return { ok: false, error: '這筆已不是有效休假' };
  if (adjActs(w, S(r.store))[S(r.shift)] === false)
    return { ok: false, error: '你不是這個班別的調整表負責人(代理期間才可操作)' };
  const by = S(w.code || w.label || '主管');
  await upd(env, 'lv2_leaves', r._row, { signBy: on ? by : '' });
  return { ok: true, signBy: on ? by : '' };
}
async function lv2PaperNotify(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.isMgr) return { ok: false, error: '只有主管可以推播' };
  const D = w.D;
  let ids = p.ids; if (typeof ids === 'string') ids = jparse(ids, [ids]);
  if (!Array.isArray(ids)) ids = [];
  const want = {}; ids.forEach(i => { want[S(i)] = 1; });
  const byUser = {}; let n = 0;
  const stores = {}; D.leaves.forEach(r => { if (want[S(r.id)]) stores[S(r.store) + '|' + S(r.month)] = 1; });
  Object.keys(stores).forEach(k => {
    const [store, month] = k.split('|');
    if (!canSign(w, store)) return;
    if (!lvCfg(D, store).paper.p1) return;
    const acts = adjActs(w, store);
    lvCompute(D, month, store).forEach(e => {
      if (!e.o || !want[S(e.r.id)] || acts[S(e.r.shift)] === false) return;
      const u = byUser[S(e.r.userId)] = byUser[S(e.r.userId)] || { code: S(e.r.code || e.r.label), d: [] };
      const ds = parseInt(S(e.r.date).slice(5, 7), 10) + '/' + parseInt(S(e.r.date).slice(8), 10);
      if (u.d.indexOf(ds) < 0) u.d.push(ds); n++;
    });
  });
  for (const uid of Object.keys(byUser)) {
    const u = byUser[uid];
    await pushText(env, uid, u.code + ' 老師您好:\n有關' + u.d.join('、') +
      '的休假申請\n目前線上申請為測試階段\n仍請依公司規定寫小白單給主管並說明原因');
  }
  return { ok: true, notified: n, people: Object.keys(byUser).length };
}
async function lv2Notify(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.isMgr) return { ok: false, error: '只有主管可以推播' };
  const D = w.D;
  let ids = p.ids; if (typeof ids === 'string') ids = jparse(ids, [ids]);
  if (!Array.isArray(ids)) ids = [];
  const want = {}; ids.forEach(i => { want[S(i)] = 1; });
  const byUser = {}; let n = 0; const now = nowStr();
  const stores = {}; D.leaves.forEach(r => { if (want[S(r.id)]) stores[S(r.store) + '|' + S(r.month)] = 1; });
  for (const k of Object.keys(stores)) {
    const [store, month] = k.split('|');
    if (!canSign(w, store)) continue;
    const acts = adjActs(w, store);
    for (const e of lvCompute(D, month, store)) {
      if (!e.o || !want[S(e.r.id)] || acts[S(e.r.shift)] === false) continue;
      await upd(env, 'lv2_leaves', e.r._row, { notifiedAt: now });
      (byUser[S(e.r.userId)] = byUser[S(e.r.userId)] || [])
        .push(S(e.r.date).slice(5).replace('-', '/') + (S(e.r.shift) === 'early' ? '早' : '晚')); n++;
    }
  }
  for (const uid of Object.keys(byUser))
    await pushText(env, uid, '📢 休假需調整:你申請的 ' + byUser[uid].join('、') +
      ' 當天排休已超過名額,請與主管確認休假必要性,或改休其他天。');
  return { ok: true, notified: n, people: Object.keys(byUser).length };
}
async function lv2RevNotifySet(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.isMgr) return { ok: false, error: '只有主管可以設定' };
  const D = w.D, store = S(p.store || w.store);
  if (!store) return { ok: false, error: '缺店別' };
  if (!(w.perm.admin || w.perm.all || w.perm.store === store)) return { ok: false, error: '只能設定本店' };
  const off = S(p.off) === '1';
  if (off && !w.perm.admin) return { ok: false, error: '只有管理者可以停用審核通知' };
  const all = jparse(D.set.LV2_REVOFF, {});
  if (off) all[store] = 1; else delete all[store];
  await setSetting(env, D, 'LV2_REVOFF', JSON.stringify(all));
  if (off) {
    const ids = {};
    D.mgrs.forEach(m => { if (S2_LEVELS.indexOf(S(m.level)) < 0 || S(m.lineUserId) === w.uid) return;
      if (S(m.store) === store || S2_LEVELS.indexOf(S(m.level)) >= ALL_IDX) ids[S(m.lineUserId)] = 1; });
    for (const id of Object.keys(ids))
      await pushText(env, id, '🔕 ' + (w.code || w.label || '管理者') + ' 已關閉了 ' + store +
        ' 預排休假的審核LINE通知。\n可在「預排休假」的設定頁打開「審核LINE通知」。');
  }
  return { ok: true, store, revOff: off };
}
async function lv2Claim(env, p) {
  const w = await lvWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.isTeacher || !w.code) return { ok: false, error: '只有已登記編號的老師可以綁定' };
  const D = w.D, pid = 'paper-' + w.code;
  const lrows = D.long.filter(r => S(r.userId) === pid && S(r.store) === w.store && S(r.status) !== 'cancelled');
  for (const r of lrows) await upd(env, 'lv2_long', r._row, { userId: w.uid, label: w.label });
  for (const r of D.seq.filter(r => S(r.userId) === pid && S(r.store) === w.store))
    await upd(env, 'lv2_seq', r._row, { userId: w.uid });
  const rowsC = D.leaves.filter(r => S(r.userId) === pid && S(r.store) === w.store && S(r.status) !== 'cancelled');
  for (const r of rowsC) {
    const patch = { userId: w.uid, label: w.label };
    if (w.isMgr) patch.mgr = '1';
    await upd(env, 'lv2_leaves', r._row, patch);
  }
  return { ok: true, n: rowsC.length + lrows.length };
}

// ── 13 日自動調整表（GAS lv2AdjustSend/lv2AutoAdjust）──
function adjustFlex(env, store, month, shift, items, cfg) {
  const byDate = {}; items.forEach(e => { (byDate[S(e.r.date)] = byDate[S(e.r.date)] || []).push(S(e.r.code || e.r.label)); });
  const dates = Object.keys(byDate).sort();
  const wk = ['日', '一', '二', '三', '四', '五', '六'];
  const lines = dates.slice(0, 6).map(d => {
    const dd = new Date(d + 'T12:00:00+08:00').getUTCDay();
    return { type: 'text', size: 'sm', wrap: true, color: '#333333',
      text: '・' + parseInt(d.slice(5, 7), 10) + '/' + parseInt(d.slice(8), 10) + '(' + wk[dd] + ') 名額 ' +
        capOf(d, cfg) + ':' + byDate[d].join('、') };
  });
  if (dates.length > 6) lines.push({ type: 'text', size: 'xs', color: '#888888',
    text: '…另有 ' + (dates.length - 6) + ' 天,請開啟調整表查看' });
  return { type: 'bubble', size: 'mega',
    header: { type: 'box', layout: 'vertical', backgroundColor: '#F0627A', paddingAll: '14px',
      contents: [{ type: 'text', text: '📋 ' + parseInt(month.slice(5, 7), 10) + ' 月休假需調整表(' +
        (shift === 'early' ? '早班' : '晚班') + ')', weight: 'bold', color: '#FFFFFF', size: 'md', wrap: true }] },
    body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '14px', contents: [
      { type: 'text', text: store + '　超過名額共 ' + items.length + ' 人、涉及 ' + dates.length + ' 天',
        size: 'sm', weight: 'bold', wrap: true }].concat(lines).concat([
      { type: 'text', text: '請先與同仁確認休假必要性,再推播通知調整或簽核保留。',
        size: 'xs', color: '#666666', wrap: true, margin: 'md' }]) },
    footer: { type: 'box', layout: 'vertical', paddingAll: '12px', contents: [
      { type: 'button', style: 'primary', color: '#06C755',
        action: { type: 'uri', label: '開啟休假調整表',
          uri: 'https://liff.line.me/' + liffId(env) + '?lv2=l&tab=adjust' } }] } };
}
const dutyHas = (m, shift) => S(m.duty).split(/[,，、\s]+/).some(x => shiftNorm(x) === shift);
// 發送調整表；force=true 忽略已發送標記（手動重發）。標記存 lvfd_cron_log（key 唯一）
export async function lv2AdjustSend(env, month, force) {
  month = month || addMonth(today().slice(0, 7), 1);
  const c = await ctx(env, ''); // 只借 users/mgrs（uid 空 perm 無權限，不影響名單）
  const D = await load(env); D.users = c.users; D.mgrs = c.mgrs;
  const res = [];
  for (const store of S2_STORES) {
    const comp = lvCompute(D, month, store).filter(e => e.o);
    for (const shift of ['early', 'late']) {
      const items = comp.filter(e => S(e.r.shift) === shift);
      if (!items.length) continue;
      const key = 'LV2_ADJ_' + month + '_' + store + '_' + shift;
      if (!force) {
        const hit = await env.DB.prepare('SELECT key FROM lvfd_cron_log WHERE key=?').bind(key).first().catch(() => null);
        if (hit) continue;
      }
      const dutyIds = lvCfg(D, store).duty[shift];
      let rcv = dutyIds.length ? D.mgrs.filter(m => dutyIds.indexOf(S(m.lineUserId)) >= 0 && S(m.notify) !== '0') : [];
      if (!rcv.length) rcv = D.mgrs.filter(m => S(m.level) === '實習副理' && S(m.store) === store &&
        S(m.notify) !== '0' && dutyHas(m, shift));
      D.mgrs.forEach(m => { if (S(m.level) === '櫃台組長' && S(m.store) === store && S(m.notify) !== '0' &&
        S(m.lineUserId) && rcv.indexOf(m) < 0) rcv.push(m); });
      if (!rcv.length) rcv = D.mgrs.filter(m => S2_LEVELS.indexOf(S(m.level)) >= 0 &&
        S(m.store) === store && S(m.notify) !== '0');
      { const idm = {}; rcv.forEach(m => { idm[S(m.lineUserId)] = 1; });
        const before = Object.keys(idm).join(','); applyDeleg(D, idm, store, 'leave2');
        if (Object.keys(idm).join(',') !== before) {
          const out = Object.keys(idm).map(id => D.mgrs.find(x => S(x.lineUserId) === id))
            .filter(m => m && S(m.notify) !== '0');
          if (out.length) rcv = out;
        } }
      const flex = adjustFlex(env, store, month, shift, items, lvCfg(D, store));
      const sent = [];
      for (const m of rcv) {
        const r = await pushFlex(env, S(m.lineUserId),
          '📋 ' + store + ' ' + month + ' 休假需調整表(' + (shift === 'early' ? '早班' : '晚班') + ')', flex);
        if (r.ok) sent.push(S(m.label || m.lineUserId));
      }
      await env.DB.prepare('INSERT INTO lvfd_cron_log (key,ranAt,detail) VALUES (?,?,?) ' +
        'ON CONFLICT(key) DO UPDATE SET ranAt=excluded.ranAt, detail=excluded.detail')
        .bind(key, nowStr(), JSON.stringify({ people: items.length, sent })).run().catch(() => {});
      res.push({ store, shift, people: items.length, sent });
    }
  }
  return res;
}
// 每日 00:10 台北（wrangler cron "10 16 * * *" UTC）：13 日才發下月調整表。
// 防重：lvfd_cron_log 日標記 LV2_AUTOADJ_<台北日期> 先搶先贏（INSERT OR IGNORE），
// 同一天重跑/多實例只跑一次；每店每班另有 LV2_ADJ_ 標記（force 才重發）。
// 閘門：lvfd_settings.lv2AutoAdjustEnabled='1' 才跑（切換時開、同時停 GAS trigger）。
export async function lv2AutoAdjustCron(env, nowMs) {
  const t = tpStr(nowMs ? new Date(nowMs) : new Date()).slice(0, 10);
  let enabled = '0';
  try {
    const r = await env.DB.prepare("SELECT value FROM lvfd_settings WHERE key='lv2AutoAdjustEnabled'").first();
    enabled = r ? S(r.value) : '0';
  } catch (_e) { return { skipped: 'no_settings' }; }
  if (enabled !== '1') return { skipped: 'disabled' };
  if (t.slice(8, 10) !== '13') return { skipped: 'not_13th', date: t };
  const claim = await env.DB.prepare('INSERT OR IGNORE INTO lvfd_cron_log (key,ranAt,detail) VALUES (?,?,?)')
    .bind('LV2_AUTOADJ_' + t, nowStr(), '').run();
  if (!claim.meta || claim.meta.changes !== 1) return { skipped: 'already_ran', date: t };
  const res = await lv2AdjustSend(env, addMonth(t.slice(0, 7), 1), false);
  await env.DB.prepare('UPDATE lvfd_cron_log SET detail=? WHERE key=?')
    .bind(JSON.stringify(res), 'LV2_AUTOADJ_' + t).run().catch(() => {});
  return { ok: true, date: t, res };
}

// ════════════════ fd2 ════════════════
function fdCfg(D, store) {
  const c = jparse(D.set.FD2_CFG, {})[store] || {};
  const u = c.unit || {}, U = k => u[k] === 'h' ? 'h' : 'd';
  return { lat: +c.lat || 0, lng: +c.lng || 0, radius: +c.radius || 150,
    ips: Array.isArray(c.ips) ? c.ips : [], gps: c.gps !== false, ip: c.ip !== false,
    unit: { al: U('al'), pl: U('pl'), sl: U('sl') },
    mgrLv: Array.isArray(c.mgrLv) ? c.mgrLv : ['經理'],
    fullAtt: c.fullAtt === undefined || c.fullAtt === '' ? 2000 : Math.max(0, +c.fullAtt || 0),
    grace: Math.max(0, +c.grace || 0), attMode: c.attMode === 'keep' ? 'keep' : 'cut' };
}
function fdStaff(D, store) {
  const out = D.users.filter(u => S(u.role) === 'counter' && S(u.store) === store &&
      S(u.left) !== '1' && S(u.status) !== 'pending')
    .map(u => ({ uid: S(u.lineUserId), name: label(u), code: S(u.code) }));
  const lv = fdCfg(D, store).mgrLv, has = {}; out.forEach(s => { has[s.uid] = 1; });
  const nick = {}; D.hr.forEach(r => { if (S(r.store) === store && S(r.nick)) nick[S(r.uid)] = S(r.nick); });
  D.mgrs.forEach(m => { const id = S(m.lineUserId);
    if (has[id] || S(m.store) !== store || lv.indexOf(S(m.level)) < 0) return;
    const u = userOf(D, id); has[id] = 1;
    out.push({ uid: id, name: S(m.label) || (u ? label(u) : '') || S(m.level),
      code: u ? S(u.code) : '', mgr: S(m.level) }); });
  out.forEach(s => { if (nick[s.uid]) s.name = nick[s.uid]; });
  return out;
}
async function fdWho(env, p) {
  const a = await auth(env, p);
  if (a.err) return { err: '登入驗證失敗,請重新開啟' };
  const D = await load(env); D.users = a.users; D.mgrs = a.mgrs;
  const { uid, u, perm } = a;
  const isCounter = !!u && S(u.role) === 'counter' && S(u.left) !== '1' && S(u.status) !== 'pending';
  const isSup = !!(perm.admin || perm.isMgr);
  if (!isCounter && !isSup) return { err: '櫃台人員頁只開放已審核的櫃台人員與主管' };
  let store = S((u && u.store) || perm.store || '');
  if (p.store && (perm.admin || perm.all)) store = S(p.store);
  const staff = fdStaff(D, store), me = staff.find(s => s.uid === uid);
  return { env, D, uid, u, perm, isCounter, isSup, isStaff: !!me, staff, store,
    code: S(u && u.code),
    name: me ? me.name : (u ? label(u) : (perm.level || '管理者')),
    label: me ? me.name : (u ? label(u) : (perm.level || '管理者')) };
}
// 正規核准權：經理以上本店（perm.all/admin 跨店）或有效代理 scope=fd2/all。
// 回傳 true / 'deleg' / false。櫃台組長/副理/實習副理無代理時只能看與準備。
function fdApprove(w, store) {
  if (w.perm.admin || w.perm.all) return true;
  if (w.perm.idx >= MGR_IDX && w.perm.store === S(store)) return true;
  if (w.isSup && activeDeleg(w.D, w, store, 'fd2')) return 'deleg';
  return false;
}
// 月薪修改：經理以上（idx>=3）本店或 admin/all；組長/副理即使有代理也不行（2026-12-23 定案）
const fdSalaryOk = (w, store) => !!(w.perm.admin || w.perm.all ||
  (w.perm.idx >= MGR_IDX && w.perm.store === S(store)));
function fdSups(w, store, except) {
  const loc = {}, hi = {};
  w.D.mgrs.forEach(m => { const idx = S2_LEVELS.indexOf(S(m.level)), id = S(m.lineUserId);
    if (idx < 0 || S(m.notify) === '0' || id === S(except)) return;
    if (S(m.store) === store) loc[id] = 1; else if (idx >= ALL_IDX) hi[id] = 1; });
  const ids = Object.keys(loc).length ? loc : hi;
  applyDeleg(w.D, ids, store, 'fd2'); // 代理人加入、原主管依 nFrom；組長本來就在 loc 收副本
  if (except) delete ids[S(except)];
  return Object.keys(ids);
}
const fdUrl = (env, tab) => 'https://liff.line.me/' + liffId(env) + '?fd2=' + (tab || 'p');
function fdFlex(title, lines, btn, tab, env) {
  return { type: 'bubble',
    header: { type: 'box', layout: 'vertical', paddingAll: '14px', backgroundColor: '#FDE7F0',
      contents: [{ type: 'text', text: title, weight: 'bold', size: 'md', color: '#B0306A', wrap: true }] },
    body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '14px',
      contents: lines.map(t => ({ type: 'text', text: String(t), size: 'sm', color: '#222222', wrap: true })) },
    footer: { type: 'box', layout: 'vertical', paddingAll: '12px', contents: [
      { type: 'button', style: 'primary', color: '#E0528F', height: 'sm',
        action: { type: 'uri', label: btn || '開啟櫃台人員頁', uri: fdUrl(env, tab) } }] } };
}
async function fdSend(env, P) {
  for (const x of P) {
    const alt = x.title + '\n' + x.lines.join('\n');
    const fx = fdFlex(x.title, x.lines, x.btn, x.tab, env);
    for (const id of (x.to || [])) {
      const r = await pushFlex(env, id, alt, fx);
      if (!r.ok) await pushText(env, id, alt + '\n(員工專區 › 櫃台人員)');
    }
  }
}
const mdOf = d => S(d).slice(5).replace('-', '/');
const fmtTs = ts => tpStr(new Date(+ts)).slice(5, 16).replace('-', '/');

async function fdApply(env, w, o, now, P) {
  const D = w.D, a = S(o.act);
  if (a === 'punch') {
    if (!w.isStaff) return { ok: false, error: '只有本店排班人員可以打卡' };
    if (D.punch.some(r => S(r.id) === S(o.id))) return { ok: true, dup: true };
    const ts = +o.ts || now; if (ts > now + 5 * 60000) return { ok: false, error: '打卡時間不正確' };
    if (!['in', 'out', 'bs', 'be'].includes(o.type)) return { ok: false, error: '打卡類型不正確' };
    const date = /^\d{4}-\d{2}-\d{2}$/.test(o.date || '') ? o.date : tpStr(new Date(ts)).slice(0, 10);
    const late = now - ts > 6 * 3600000;
    const obj = { id: S(o.id), store: w.store, uid: w.uid, date, type: o.type, ts, at: now,
      lat: o.lat || '', lng: o.lng || '', acc: o.acc || '', ip: o.ip || '', loc: o.loc || 'unk',
      dist: o.dist || '', early: o.early || '', apply: o.apply ? 1 : '', payStart: o.payStart || '',
      late: late ? 1 : '', edit: '', orig: '', reason: '', editBy: '', editAt: '' };
    await ins(env, 'fd2_punch', obj); D.punch.push({ ...obj, _row: 0 });
    if (late) P.push({ to: fdSups(w, w.store, w.uid), title: '📵 離線打卡補上傳',
      lines: [w.store + ' ' + w.name,
        ({ in: '上班', out: '下班', bs: '開始休息', be: '結束休息' })[o.type] + '打卡 ' + fmtTs(ts),
        '超過 6 小時才上傳,請確認'], tab: 'x' });
    return { ok: true };
  }
  if (a === 'punch_edit') {
    const ap = fdApprove(w, w.store);
    if (!ap) return { ok: false, error: '打卡修正需經理或代理人核准' };
    const tu = S(o.uid), tgt = w.staff.find(x => x.uid === tu);
    if (!tgt) return { ok: false, error: '不是本店排班人員' };
    if (tu === w.uid) return { ok: false, error: '不能修改自己的打卡' };
    const reason = S(o.reason).trim().slice(0, 40); if (!reason) return { ok: false, error: '請選擇修改原因' };
    const ex = D.punch.find(r => S(r.id) === S(o.id));
    const TN = { in: '上班', out: '下班', bs: '開始休息', be: '結束休息' };
    const by = actorLabel(w, ap === 'deleg');
    let line = '';
    if (o.del) {
      if (!ex || !ex._row) return { ok: true, dup: true };
      if (S(ex.edit) === 'del') return { ok: true, dup: true };
      await upd(env, 'fd2_punch', ex._row, { edit: 'del', reason, editBy: by, editAt: now });
      ex.edit = 'del'; line = '刪除 ' + TN[S(ex.type)] + ' ' + fmtTs(ex.ts);
    } else {
      const ts = +o.ts;
      if (!ts || ts > now + 12 * 3600000) return { ok: false, error: '時間不正確' };
      if (!TN[o.type]) return { ok: false, error: '打卡類型不正確' };
      const date = /^\d{4}-\d{2}-\d{2}$/.test(o.date || '') ? o.date : tpStr(new Date(ts)).slice(0, 10);
      if (ex && ex._row) {
        if (S(ex.uid) !== tu) return { ok: false, error: '打卡資料不符' };
        const rec = { type: o.type, ts, date, edit: S(ex.edit) === 'add' ? 'add' : 'mod',
          orig: S(ex.orig) || S(ex.ts), reason, editBy: by, editAt: now };
        if (o.type === 'in') rec.payStart = ts;
        await upd(env, 'fd2_punch', ex._row, rec); Object.assign(ex, rec);
        line = '修改 ' + TN[o.type] + ' ' + fmtTs(ts) + (S(rec.orig) !== S(ts) ? '(原 ' + fmtTs(rec.orig) + ')' : '');
      } else {
        if (ex) return { ok: true, dup: true };
        const obj = { id: S(o.id), store: w.store, uid: tu, date, type: o.type, ts, at: now,
          lat: '', lng: '', acc: '', ip: '', loc: 'sup', dist: '', early: '', apply: '',
          payStart: o.type === 'in' ? ts : '', late: '', edit: 'add', orig: '', reason, editBy: by, editAt: now };
        await ins(env, 'fd2_punch', obj); D.punch.push({ ...obj, _row: 0 });
        line = '補登 ' + TN[o.type] + ' ' + fmtTs(ts);
      }
    }
    P.push({ to: [tu], title: '✏️ 主管調整了你的打卡', lines: [line + '・' + reason], tab: 'm', merge: 1 });
    return { ok: true };
  }
  if (a === 'req_add') {
    if (D.req.some(r => S(r.id) === S(o.id))) return { ok: true, dup: true };
    if (!w.isStaff) return { ok: false, error: '只有本店排班人員可以申請' };
    const type = S(o.type || 'ot'); if (!FD2_LV[type]) return { ok: false, error: '申請類型不正確' };
    const date = S(o.date); if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: '日期不正確' };
    let min = parseInt(o.min, 10) || 0, date2 = date;
    if (type === 'ot') { if (min <= 0 || min > 240) return { ok: false, error: '加班時間要在 4 小時以內' }; }
    else {
      date2 = /^\d{4}-\d{2}-\d{2}$/.test(o.date2 || '') ? S(o.date2) : date;
      if (date2 < date) return { ok: false, error: '結束日期不能早於開始日期' };
      if (o.start) {
        if (date2 !== date) return { ok: false, error: '按小時請假只能同一天' };
        if (min <= 0 || min > 480 || min % 60) return { ok: false, error: '按小時請假要整點、最多 8 小時' };
      } else if (min < 480 || min > 480 * 31) return { ok: false, error: '請假天數不正確' };
    }
    const r = { id: S(o.id), store: w.store, uid: w.uid, type, date, date2: type === 'ot' ? '' : date2,
      start: o.start || '', end: o.end || '', min, reason: S(o.reason).slice(0, 40),
      note: S(o.note).slice(0, 200), status: 'pending', createdAt: now, decidedBy: '', decidedAt: '' };
    await ins(env, 'fd2_req', r); D.req.push({ ...r, _row: 0 });
    const what = type === 'ot'
      ? mdOf(date) + ' ' + (r.start && r.end ? r.start + '–' + r.end + ' ' : '') + min + ' 分(' + r.reason + ')'
      : mdOf(date) + (date2 !== date ? '~' + mdOf(date2) : '') + ' ' +
        (r.start ? r.start + '–' + r.end + '(' + min / 60 + ' 小時)' : (min / 480) + ' 天') +
        (r.reason ? '・' + r.reason : '');
    P.push({ to: fdSups(w, w.store, w.uid), title: '📩 ' + FD2_LV[type] + '申請 待審核',
      lines: [w.store + ' ' + w.name, what], btn: '前往審核', tab: 'x' });
    return { ok: true };
  }
  if (a === 'req_cancel') {
    const r = D.req.find(x => S(x.id) === S(o.id));
    if (!r || S(r.uid) !== w.uid) return { ok: false, error: '找不到申請' };
    if (S(r.status) !== 'pending') return { ok: false, error: '已審核,不能取消' };
    await upd(env, 'fd2_req', r._row, { status: 'cancelled', decidedAt: now }); r.status = 'cancelled';
    return { ok: true };
  }
  if (a === 'req_decide') {
    const r = D.req.find(x => S(x.id) === S(o.id));
    if (!r || S(r.store) !== w.store) return { ok: false, error: '找不到申請' };
    const ap = fdApprove(w, S(r.store));
    if (!ap) return { ok: false, error: '審核需經理或代理人核准' };
    if (S(r.status) !== 'pending') return { ok: true, dup: true };
    const st = o.ok ? 'approved' : 'rejected', by = actorLabel(w, ap === 'deleg');
    await upd(env, 'fd2_req', r._row, { status: st, decidedBy: by, decidedAt: now }); r.status = st;
    P.push({ to: [S(r.uid)], title: (o.ok ? '✅ ' : '↩️ ') + FD2_LV[S(r.type)] + '申請' + (o.ok ? '已核准' : '未核准'),
      lines: [mdOf(r.date) + (S(r.date2) && S(r.date2) !== S(r.date) ? '~' + mdOf(r.date2) : '') + ' ' +
        (S(r.type) === 'ot' ? S(r.min) + ' 分' : S(r.start) ? S(r.start) + '–' + S(r.end) : (+r.min / 480) + ' 天'),
        '審核:' + by], tab: 'a' });
    return { ok: true };
  }
  if (a === 'sched_set' || a === 'sched_submit') {
    const tu = S(o.uid || w.uid), other = tu !== w.uid;
    if (other && !w.isSup) return { ok: false, error: '只能排自己的班' };
    if (!w.staff.some(x => x.uid === tu)) return { ok: false, error: '不是本店排班人員' };
    const m = S(o.month); if (!/^\d{4}-\d{2}$/.test(m)) return { ok: false, error: '月份不正確' };
    const r = D.sched.filter(x => S(x.uid) === tu && S(x.month) === m && S(x.store) === w.store).pop();
    if (r && S(r.status) === 'approved' && !w.isSup) return { ok: false, error: '主管已核准這個月的班表,不能再修改' };
    if (a === 'sched_set') {
      const days = o.days && typeof o.days === 'object' ? o.days : {};
      const base = FD2_SHIFTS[o.base] ? o.base : ((r && S(r.base)) || '');
      const keep = w.isSup && r && S(r.status) && S(r.status) !== 'draft';
      const rec = { uid: tu, store: w.store, month: m, base, days: JSON.stringify(days),
        status: keep ? S(r.status) : 'draft', viol: keep ? S(r.viol) : '', updatedAt: now,
        submittedAt: r ? S(r.submittedAt) : '', decidedBy: r ? S(r.decidedBy) : '', decidedAt: r ? S(r.decidedAt) : '' };
      if (r) { await upd(env, 'fd2_sched', r._row, rec); Object.assign(r, rec); }
      else { await ins(env, 'fd2_sched', rec); D.sched.push({ ...rec, _row: 0 }); }
      return { ok: true };
    }
    if (!r) return { ok: false, error: '還沒有排班資料' };
    if (S(r.status) === 'submitted') return { ok: true, dup: true };
    const viol = parseInt(o.viol, 10) || 0;
    await upd(env, 'fd2_sched', r._row, { status: 'submitted', viol, submittedAt: now, updatedAt: now });
    r.status = 'submitted';
    if (!other) P.push({ to: fdSups(w, w.store, w.uid), title: '📅 班表送出 待確認',
      lines: [w.store + ' ' + w.name, m.replace('-', '/') + ' 月班表(' + (FD2_LB[S(r.base)] || S(r.base)) + ')',
        viol ? '⚠ 勞基法檢查 ' + viol + ' 項' : '勞基法檢查沒有問題'], btn: '前往審核', tab: 'x' });
    return { ok: true };
  }
  if (a === 'sched_decide') {
    const r = D.sched.filter(x => S(x.uid) === S(o.uid) && S(x.month) === S(o.month) && S(x.store) === w.store).pop();
    if (!r) return { ok: false, error: '找不到班表' };
    const ap = fdApprove(w, S(r.store));
    if (!ap) return { ok: false, error: '審核班表需經理或代理人核准' };
    const st = o.ok ? 'approved' : 'returned', by = actorLabel(w, ap === 'deleg');
    await upd(env, 'fd2_sched', r._row, { status: st, decidedBy: by, decidedAt: now }); r.status = st;
    P.push({ to: [S(r.uid)], title: o.ok ? '✅ 班表已核准' : '↩️ 班表退回,請修改後重送',
      lines: [S(r.month).replace('-', '/') + ' 月班表', '審核:' + by], tab: 's' });
    return { ok: true };
  }
  if (a === 'hr_set') {
    const uid = S(o.uid || w.uid);
    if (uid !== w.uid && !w.isSup) return { ok: false, error: '只能修改自己的資料' };
    if (uid !== w.uid && !w.staff.some(s => s.uid === uid)) return { ok: false, error: '不是本店人員' };
    const f = o.f || {}, rec = {};
    ['nick', 'name', 'phone', 'birth', 'emName', 'emPhone'].forEach(k => {
      if (f[k] !== undefined) rec[k] = S(f[k]).trim().slice(0, k === 'nick' ? 12 : 40); });
    if (f.hire !== undefined) {
      const h = S(f.hire);
      if (h && !/^\d{4}-\d{2}-\d{2}$/.test(h)) return { ok: false, error: '到職日格式不正確' };
      if (w.isSup) { rec.hire = h; rec.hirePend = ''; } else rec.hirePend = h;
    }
    if (f.salary !== undefined) {
      if (!fdSalaryOk(w, w.store)) return { ok: false, error: '月薪只有經理以上可以修改' };
      rec.salary = Math.max(0, parseInt(f.salary, 10) || 0);
    }
    rec.updatedAt = now; rec.updatedBy = w.name;
    let r = D.hr.find(x => S(x.uid) === uid);
    if (r) { await upd(env, 'fd2_hr', r._row, rec); Object.assign(r, rec); }
    else {
      r = { uid, store: w.store, name: '', phone: '', birth: '', emName: '', emPhone: '',
        hire: '', hirePend: '', salary: '', nick: '', ...rec };
      await ins(env, 'fd2_hr', r); D.hr.push({ ...r, _row: 0 });
    }
    if (rec.hirePend) P.push({ to: fdSups(w, w.store, w.uid), title: '🗂 到職日變更 待確認',
      lines: [w.store + ' ' + w.name, '到職日改為 ' + rec.hirePend], btn: '前往審核', tab: 'x' });
    return { ok: true };
  }
  if (a === 'hr_hire_decide') {
    const r = D.hr.find(x => S(x.uid) === S(o.uid));
    if (!r || !S(r.hirePend)) return { ok: true, dup: true };
    const ap = fdApprove(w, S(r.store) || w.store);
    if (!ap) return { ok: false, error: '審核需經理或代理人核准' };
    const nh = S(r.hirePend), by = actorLabel(w, ap === 'deleg');
    const rec = o.ok ? { hire: nh, hirePend: '' } : { hirePend: '' };
    rec.updatedAt = now; rec.updatedBy = by;
    await upd(env, 'fd2_hr', r._row, rec); Object.assign(r, rec);
    P.push({ to: [S(r.uid)], title: o.ok ? '✅ 到職日變更已確認' : '↩️ 到職日變更未通過',
      lines: ['到職日 ' + nh, '審核:' + by], tab: 'h' });
    return { ok: true };
  }
  if (a === 'cfg_set') {
    if (!w.isSup) return { ok: false, error: '只有主管可以修改設定' };
    const all = jparse(D.set.FD2_CFG, {}), c = fdCfg(D, w.store);
    ['lat', 'lng', 'radius'].forEach(k => { if (o[k] !== undefined) c[k] = +o[k] || 0; });
    if (Array.isArray(o.ips)) c.ips = o.ips.map(String).filter(Boolean).slice(0, 10);
    ['gps', 'ip'].forEach(k => { if (o[k] !== undefined) c[k] = !!o[k]; });
    if (o.unit && typeof o.unit === 'object')
      ['al', 'pl', 'sl'].forEach(k => { if (o.unit[k]) c.unit[k] = o.unit[k] === 'h' ? 'h' : 'd'; });
    if (o.fullAtt !== undefined) c.fullAtt = Math.max(0, parseInt(o.fullAtt, 10) || 0);
    if (o.grace !== undefined) c.grace = Math.max(0, Math.min(60, parseInt(o.grace, 10) || 0));
    if (o.attMode !== undefined) c.attMode = o.attMode === 'keep' ? 'keep' : 'cut';
    if (Array.isArray(o.mgrLv))
      c.mgrLv = o.mgrLv.map(String).filter(x => S2_LEVELS.indexOf(x) >= 0 && S2_LEVELS.indexOf(x) < ALL_IDX);
    all[w.store] = c;
    await setSetting(env, D, 'FD2_CFG', JSON.stringify(all));
    return { ok: true };
  }
  return { ok: false, error: '不認得的操作:' + a };
}
function fdState(w, now) {
  const D = w.D, m0 = tpStr(new Date(now)).slice(0, 7);
  const mFrom = addMonth(m0, -2), mTo = addMonth(m0, 2);
  const dFrom = addMonth(m0, -2) + '-01', lvFrom = addMonth(m0, -13) + '-01';
  const last = {};
  D.sched.filter(r => S(r.store) === w.store && S(r.month) >= mFrom && S(r.month) <= mTo)
    .forEach(r => { last[S(r.uid) + '|' + S(r.month)] = r; });
  const sched = Object.keys(last).map(k => last[k]).map(r => {
    let d = {}; try { d = JSON.parse(S(r.days) || '{}'); } catch (_e) {}
    return { uid: S(r.uid), month: S(r.month), base: S(r.base), days: d,
      status: S(r.status), viol: +r.viol || 0, decidedBy: S(r.decidedBy) }; });
  const punches = D.punch.filter(r => S(r.store) === w.store && S(r.date) >= dFrom &&
      (w.isSup || S(r.uid) === w.uid) && S(r.edit) !== 'del')
    .map(r => ({ id: S(r.id), uid: S(r.uid), date: S(r.date), type: S(r.type), ts: +r.ts,
      loc: S(r.loc), dist: S(r.dist), lat: S(r.lat), lng: S(r.lng), acc: S(r.acc),
      edit: S(r.edit), orig: +r.orig || 0, reason: S(r.reason), editBy: S(r.editBy),
      early: +r.early || 0, apply: S(r.apply) === '1', payStart: +r.payStart || 0, late: S(r.late) === '1' }));
  const reqs = D.req.filter(r => S(r.store) === w.store &&
      (S(r.type) === 'ot' ? (S(r.date) >= dFrom && (w.isSup || S(r.uid) === w.uid))
                          : (S(r.date2 || r.date) >= lvFrom)))
    .map(r => { const mine = w.isSup || S(r.uid) === w.uid;
      return { id: S(r.id), uid: S(r.uid), type: S(r.type), date: S(r.date),
        date2: S(r.date2) || S(r.date), start: S(r.start), end: S(r.end), min: +r.min || 0,
        reason: mine ? S(r.reason) : '', note: mine ? S(r.note) : '',
        status: S(r.status), decidedBy: mine ? S(r.decidedBy) : '' }; })
    .filter(r => r.type === 'ot' || r.status === 'pending' || r.status === 'approved' || r.uid === w.uid);
  const hr = D.hr.filter(r => S(r.store) === w.store && (w.isSup || S(r.uid) === w.uid))
    .map(r => ({ uid: S(r.uid), nick: S(r.nick), name: S(r.name), phone: S(r.phone), birth: S(r.birth),
      emName: S(r.emName), emPhone: S(r.emPhone), hire: S(r.hire), hirePend: S(r.hirePend),
      salary: +r.salary || 0 }));
  return { gasVer: '1.0-008', cf: true,
    me: { uid: w.uid, name: w.name, store: w.store, isSup: w.isSup, isCounter: w.isCounter,
      isStaff: w.isStaff, level: w.perm.level || '',
      stores: (w.perm.admin || w.perm.all) ? S2_STORES : [] },
    staff: w.staff, cfg: fdCfg(D, w.store), sched, punches, reqs, hr };
}
async function fd2Sync(env, p) {
  const w = await fdWho(env, p); if (w.err) return { ok: false, error: w.err };
  let ops = []; try { ops = typeof p.ops === 'string' ? JSON.parse(p.ops || '[]') : (p.ops || []); } catch (_e) { ops = []; }
  if (!Array.isArray(ops)) ops = [];
  const now = Date.now(), results = {}, P = [];
  for (const o of ops.slice(0, 200)) {
    try { results[o.opId] = await fdApply(env, w, o, now, P); }
    catch (e) { results[o.opId] = { ok: false, error: S(e && e.message || e) }; }
  }
  if (P.length) {
    const G = {}, L = [];
    P.forEach(x => { const k = x.title + '|' + (x.to || []).join(',');
      if (G[k] && x.merge) G[k].lines = G[k].lines.concat(x.lines);
      else { G[k] = x; L.push(x); } });
    await fdSend(env, L);
  }
  // ops 後狀態需重讀（新列 rowid/他人異動）；沿用 w 的身分、換新 D
  const D2 = await load(env); D2.users = w.D.users; D2.mgrs = w.D.mgrs;
  w.D = D2; w.staff = fdStaff(D2, w.store);
  return Object.assign({ ok: true, now, results }, fdState(w, now));
}
async function fd2Notify(env, p) {
  const w = await fdWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.isSup) return { ok: false, error: '只有主管可以推播提醒' };
  let al = []; try { al = JSON.parse(p.alerts || '[]') || []; } catch (_e) { al = []; }
  if (!Array.isArray(al)) al = [];
  const staff = {}; w.staff.forEach(s => { staff[s.uid] = s; });
  const now = Date.now(); let sent = 0, skip = 0; const P = [];
  const m = jparse(w.D.set.FD2_SENT, {});
  Object.keys(m).forEach(k => { if (now - (+m[k] || 0) > 3 * 86400000) delete m[k]; });
  al.slice(0, 60).forEach(x => {
    const uid = S(x.uid); if (!staff[uid]) return;
    const key = w.store + '|' + uid + '|' + S(x.date) + '|' + S(x.kind);
    if (m[key]) { skip++; return; }
    m[key] = now; sent++;
    P.push({ to: [uid], title: '⏰ 打卡提醒', lines: [S(x.text).slice(0, 120)], tab: 'p' });
    if (x.sup) P.push({ to: fdSups(w, w.store, ''), title: '⏰ 打卡提醒(主管)',
      lines: [staff[uid].name + ':' + S(x.text).slice(0, 120)], tab: 'w' });
  });
  await setSetting(env, w.D, 'FD2_SENT', JSON.stringify(m));
  if (P.length) await fdSend(env, P);
  return { ok: true, sent, skipped: skip };
}
async function fd2SharePush(env, p) {
  const w = await fdWho(env, p); if (w.err) return { ok: false, error: w.err };
  if (!w.isSup) return { ok: false, error: '只有主管可以推播' };
  let fx = null; try { fx = JSON.parse(p.flex || 'null'); } catch (_e) { fx = null; }
  if (!fx || fx.type !== 'bubble') return { ok: false, error: '卡片內容不正確' };
  const alt = S(p.alt || '🕒 櫃台人員頁').slice(0, 300);
  const to = w.staff.filter(s => !s.mgr && s.uid !== w.uid);
  let sent = 0; const fail = []; let firstErr = '';
  for (const s of to) {
    const r = await pushFlex(env, s.uid, alt, fx);
    if (r.ok) sent++; else { fail.push(s.name); if (!firstErr) firstErr = 'HTTP ' + (r.status || ''); }
  }
  return { ok: true, total: to.length, sent, fail, error: firstErr.slice(0, 200) };
}

export const leaveFdActions = {
  lv2Month, lv2Save, lv2Cancel, lv2Decide, lv2DecideBatch, lv2LongSave, lv2LongDecide,
  lv2LongCancel, lv2LongOccupy, lv2LongEnd, lv2Settings, lv2SettingsSet, lv2DelegSet,
  lv2DelegDel, lv2SeqSet, lv2Sign, lv2Notify, lv2PaperNotify, lv2RevNotifySet, lv2Track,
  lv2Stats, lv2Claim, fd2Sync, fd2Notify, fd2SharePush,
};
export async function handleLeaveFd(env, action, p) {
  const fn = leaveFdActions[action];
  if (!fn) return null;
  return fn(env, p || {});
}
