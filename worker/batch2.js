// point2（勞點）+ blacklist2（拒接名單）+ sb2（計分板）CF 版
// 移植自 GAS point2.gs / blacklist2.gs / sb2.gs（+ BlackList.gs 的 _blNormText 語意）
// 身分/權限共用 gb2n2.js 的 who/ctx（讀 s2_users/s2_mgrs 唯讀副本，perm.all/本店語意同 GAS _s2Perm）
// D1 表：s2_points、blacklist、b2_requests、b2_settings（directUntil）、sb2_rooms、sb2_rounds
// Secrets 沿用：LINE_CHANNEL_ACCESS_TOKEN、S2_ADMIN_IDS（無新增）
import { S, tpStr, rows, ins, upd, who, ctx, label, multicast, S2_LEVELS, S2_STORES } from './gb2n2.js';

const shiftNorm = v => {
  const x = S(v).trim().toLowerCase();
  if (x === 'early' || x.indexOf('早') === 0) return 'early';
  if (x === 'late' || x.indexOf('晚') === 0) return 'late';
  return '';
};
const normText = v => S(v); // D1 全 TEXT，GAS _blNormText 的 Date 轉換在匯入時已處理

// ═══════════ point2 勞點 ═══════════
const PT_STD = { early: 15, late: 8 };
const ptMi = m => parseInt(m.slice(0, 4), 10) * 12 + parseInt(m.slice(5, 7), 10);
async function ptRead(env) {
  return (await rows(env, 's2_points'))
    .filter(r => /^\d{4}-\d{2}$/.test(S(r.month)))
    .map(r => ({ store: S(r.store), code: S(r.code).trim(), month: S(r.month), points: parseInt(r.points, 10) || 0 }));
}

async function s2PtsImport(env, p) {
  const uid = await who(env, p); if (!uid) return { ok: false, error: '登入驗證失敗,請重新開啟' };
  const c = await ctx(env, uid); const perm = c.perm;
  if (!(perm.admin || perm.isMgr)) return { ok: false, error: '只有主管可以匯入' };
  let obj; try { obj = JSON.parse(S(p.json)); } catch (e) { return { ok: false, error: 'JSON 格式錯誤:' + e.message }; }
  const rowsIn = Array.isArray(obj) ? obj : (obj && Array.isArray(obj.rows) ? obj.rows : null);
  if (!rowsIn || !rowsIn.length) return { ok: false, error: '找不到 rows 陣列' };
  if (rowsIn.length > 400) return { ok: false, error: '一次最多 400 列' };
  const top = S((obj && !Array.isArray(obj) && obj.store) || '');
  const errs = []; const items = [];
  rowsIn.forEach((r, i) => {
    const store = S(r.store || top || ''); const code = S(r.code == null ? '' : r.code).trim();
    if (S2_STORES.indexOf(store) < 0) { errs.push('第 ' + (i + 1) + ' 列:店別「' + store + '」不正確'); return; }
    if (!perm.admin && !perm.all && perm.store !== store) { errs.push('第 ' + (i + 1) + ' 列:只能匯入自己店(' + perm.store + ')'); return; }
    if (!/^\d{1,4}$/.test(code)) { errs.push('第 ' + (i + 1) + ' 列:編號「' + code + '」格式不正確'); return; }
    const ms = r.months || {}; Object.keys(ms).forEach(m => {
      const raw = ms[m]; if (raw === null || raw === '' || raw === undefined) return;
      const n = parseInt(raw, 10);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) { errs.push('編號 ' + code + ':月份「' + m + '」格式要 yyyy-MM'); return; }
      if (isNaN(n) || n < 0 || n > 999) { errs.push('編號 ' + code + ' ' + m + ':點數「' + raw + '」不正確'); return; }
      items.push({ store, code, month: m, points: n });
    });
  });
  if (errs.length) return { ok: false, error: '有錯誤,未匯入任何資料:\n' + errs.slice(0, 12).join('\n') + (errs.length > 12 ? '\n…共 ' + errs.length + ' 項' : '') };
  if (!items.length) return { ok: false, error: '沒有可匯入的數字' };
  const cur = await ptRead(env); const idx = {};
  cur.forEach(r => { idx[r.store + '|' + r.code + '|' + r.month] = 1; });
  const now = tpStr(); const by = S((c.u && c.u.code) || perm.level || uid).slice(0, 20);
  let add = 0, updN = 0;
  const stmts = items.map(it => {
    if (idx[it.store + '|' + it.code + '|' + it.month]) updN++; else add++;
    return env.DB.prepare(`INSERT INTO s2_points (store,code,month,points,importedAt,importedBy) VALUES (?,?,?,?,?,?)
      ON CONFLICT(store,code,month) DO UPDATE SET points=excluded.points, importedAt=excluded.importedAt, importedBy=excluded.importedBy`)
      .bind(it.store, it.code, it.month, S(it.points), now, by);
  });
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  return { ok: true, added: add, updated: updN, people: Object.keys(items.reduce((a, x) => { a[x.store + x.code] = 1; return a; }, {})).length };
}

async function s2PtsMine(env, p) {
  const uid = await who(env, p); if (!uid) return { ok: false, error: '登入驗證失敗,請重新開啟' };
  const c = await ctx(env, uid); const u = c.u;
  if (!u || S(u.role) !== 'teacher' || !S(u.code).trim()) return { ok: true, has: false };
  const store = S(u.store), code = S(u.code).trim(); const shift = shiftNorm(u.shift);
  const all = (await ptRead(env)).filter(r => r.store === store);
  if (!all.length) return { ok: true, has: false };
  const mine = all.filter(r => r.code === code).sort((a, b) => a.month < b.month ? -1 : 1);
  if (!mine.length) return { ok: true, has: false };
  let earliest = '9999-99', latest = '0000-00';
  all.forEach(r => { if (r.month < earliest) earliest = r.month; if (r.month > latest) latest = r.month; });
  const reqM = /^\d{4}-\d{2}$/.test(S(p.month)) ? S(p.month) : '';
  const month = reqM || latest;
  const first = {}; all.forEach(r => { if (!first[r.code] || r.month < first[r.code]) first[r.code] = r.month; });
  const isNew = cd => first[cd] > earliest && first[cd] <= month && ptMi(month) - ptMi(first[cd]) <= 2;
  const std = shift ? PT_STD[shift] : 0;
  const myNow = mine.filter(r => r.month === month)[0];
  const newbie = !!myNow && isNew(code);
  const tm = {};
  c.users.forEach(x => { if (S(x.role) === 'teacher' && S(x.left) !== '1' && S(x.store) === store) { const sh = shiftNorm(x.shift); if (sh) tm[S(x.code).trim()] = sh; } });
  tm[code] = shift || tm[code];
  let rank = 0, total = 0;
  if (myNow && !newbie && shift) {
    const vals = all.filter(r => r.month === month && tm[r.code] === shift && !isNew(r.code)).map(r => r.points);
    total = vals.length; rank = 1 + vals.filter(v => v > myNow.points).length;
  }
  const top = { early: [], late: [] };
  ['early', 'late'].forEach(sh => {
    const arr = all.filter(r => r.month === month && tm[r.code] === sh && !isNew(r.code))
      .sort((a, b) => b.points - a.points || (parseInt(a.code, 10) - parseInt(b.code, 10)));
    arr.forEach(r => { const rk = 1 + arr.filter(y => y.points > r.points).length; if (rk <= 3 && top[sh].length < 5) top[sh].push({ r: rk, c: r.code, p: r.points, me: r.code === code }); });
  });
  return { ok: true, has: true, code, store, shift, std, month, latest, earliest,
    points: myNow ? myNow.points : null, newbie, met: (myNow && !newbie && std) ? myNow.points >= std : null,
    rank, total, top, mgr: !!c.perm.isMgr, series: mine.map(r => ({ m: r.month, p: r.points })) };
}

async function s2PtsMonthAll(env, p) {
  const uid = await who(env, p); if (!uid) return { ok: false, error: '登入驗證失敗,請重新開啟' };
  const c = await ctx(env, uid); const perm = c.perm; const u0 = c.u;
  const isTeacher = !!u0 && S(u0.role) === 'teacher' && !!S(u0.code).trim() && S(u0.left) !== '1';
  if (!(perm.admin || perm.isMgr || isTeacher)) return { ok: false, error: '沒有權限查看勞點' };
  let store = S(perm.store || (u0 && u0.store) || '');
  if ((perm.admin || perm.all) && p.store) store = S(p.store);
  if (!perm.admin && !perm.isMgr) store = S(u0.store);
  const meCode = u0 ? S(u0.code).trim() : '';
  if (!store) return { ok: false, error: '找不到店別' };
  const all = (await ptRead(env)).filter(r => r.store === store);
  if (!all.length) return { ok: true, has: false, store };
  let earliest = '9999-99', latest = '0000-00'; const months = {};
  all.forEach(r => { if (r.month < earliest) earliest = r.month; if (r.month > latest) latest = r.month; months[r.month] = 1; });
  const month = /^\d{4}-\d{2}$/.test(S(p.month)) ? S(p.month) : latest;
  const first = {}; all.forEach(r => { if (!first[r.code] || r.month < first[r.code]) first[r.code] = r.month; });
  const isNew = cd => first[cd] > earliest && first[cd] <= month && ptMi(month) - ptMi(first[cd]) <= 2;
  const pt = {}; all.filter(r => r.month === month).forEach(r => { pt[r.code] = r.points; });
  const out = { early: [], late: [] }; const seen = {};
  c.users.forEach(x => {
    if (S(x.role) !== 'teacher' || S(x.left) === '1' || S(x.store) !== store) return;
    const cd = S(x.code).trim(); const sh = shiftNorm(x.shift); if (!cd || !sh || seen[cd]) return; seen[cd] = 1;
    const has = pt[cd] !== undefined;
    out[sh].push({ c: cd, p: has ? pt[cd] : null, nb: !!(first[cd] && isNew(cd)), met: (has && !(first[cd] && isNew(cd))) ? pt[cd] >= PT_STD[sh] : null });
  });
  ['early', 'late'].forEach(sh => {
    const vals = out[sh].filter(x => x.p !== null && !x.nb).map(x => x.p);
    out[sh].forEach(x => { x.rk = (x.p !== null && !x.nb) ? 1 + vals.filter(v => v > x.p).length : 0; });
  });
  return { ok: true, has: true, me: meCode, store, month, latest, earliest,
    months: Object.keys(months).sort(), std: PT_STD, early: out.early, late: out.late };
}

// ═══════════ blacklist2 拒接名單 ═══════════
// 分店共享/遮蔽規則照 GAS 原樣：非建檔店只看到手機、姓、稱謂、建檔店面、級距
const b2Codes = v => S(v).split(/[\s,，、;；]+/).map(x => x.trim()).filter(Boolean);
function b2MergeCodes(own, extra) { const a = []; b2Codes(own).concat(b2Codes(extra)).forEach(cd => { if (a.indexOf(cd) < 0) a.push(cd); }); return a.join(',').slice(0, 100); }
const b2HasCode = (d, code) => !!code && b2Codes(d.teacherCode).indexOf(S(code)) >= 0;
function b2LevelOf(d) { const v = S(d.level); if (v === 'p' || v === 'store' || v === 'all') return v; return d.storeBlockAt ? 'all' : ''; }
const b2Digits = v => S(v).replace(/\D/g, '');
function b2TeacherStoreMap(users) {
  const m = {};
  users.forEach(u => { if (S(u.role) === 'teacher' && !m[S(u.code)]) m[S(u.code)] = S(u.store); });
  return m;
}
function b2Owner(d, tmap) {
  const s = S(d.store).trim(); if (s) return s;
  const t = S(d.teacherCode).trim(); return (t && tmap[t]) || '';
}
const b2CanManage = (w, owner) => !!(w.canAct && (w.seeAll || !owner || owner === w.store));
function b2Visible(d, owner, w) {
  if (w.seeAll) return true;
  if (w.isTeacher) return b2HasCode(d, w.code) && (!owner || owner === w.store);
  const lv = b2LevelOf(d);
  if (lv === 'all' || lv === '') return true;
  return !owner || owner === w.store;
}
function b2Out(d, owner, w, granted, reqStatus) {
  const full = w.seeAll || !owner || owner === w.store || !!granted;
  const name = S(d.custName);
  const o = { reqId: S(d.reqId), custPhone: normText(d.custPhone), custTitle: S(d.custTitle), status: S(d.status), ownerStore: owner, detail: full, reqStatus: reqStatus || '' };
  if (full) {
    Object.assign(o, { custName: name, teacherCode: S(d.teacherCode), reason: S(d.reason), svc: S(d.svc), startAt: normText(d.startAt), createdAt: normText(d.createdAt),
      approvedBy: S(d.approvedBy), approvedAt: normText(d.approvedAt), storeBlockAt: normText(d.storeBlockAt), storeBlockBy: S(d.storeBlockBy), addedBy: S(d.addedBy) });
  } else {
    Object.assign(o, { custName: name.charAt(0), teacherCode: '', reason: '', svc: '', startAt: '', createdAt: '', approvedBy: '', approvedAt: '', storeBlockAt: '', storeBlockBy: '', addedBy: '' });
  }
  o.level = b2LevelOf(d);
  o.manage = b2CanManage(w, owner);
  o.levelAll = !!(w.canAct && w.seeAll);
  return o;
}
async function b2DirectUntil(env) {
  const r = (await rows(env, 'b2_settings')).find(x => S(x.key) === 'directUntil');
  return parseInt(r && r.value, 10) || 0;
}
async function b2Who(env, p, allowTeacher) {
  const uid = await who(env, p); if (!uid) return { err: { ok: false, error: '登入驗證失敗,請重新開啟' } };
  const c = await ctx(env, uid); const perm = c.perm; const u = c.u;
  if (u && S(u.left) === '1' && !perm.admin) return { err: { ok: false, left: true, error: '此帳號已離職,無法查看' } };
  const canView = perm.admin || perm.idx >= 0 || (!!u && S(u.role) === 'counter');
  const isTeacher = !!u && S(u.role) === 'teacher' && S(u.status || 'approved') !== 'pending' && !canView;
  if (allowTeacher && isTeacher) return { uid, perm, u, users: c.users, mgrs: c.mgrs, m: c.m, canAct: false, store: S(u.store), seeAll: false, directOn: false, directUntil: 0, canAdd: true, isTeacher: true, code: S(u.code).trim() };
  if (!canView) return { err: { ok: false, error: '沒有權限查看拒接名單(僅限櫃台與主管)', noPerm: true } };
  const canAct = perm.admin || perm.idx >= 0;
  const until = await b2DirectUntil(env); const directOn = until > Date.now();
  const isCounter = !!u && S(u.role) === 'counter';
  return { uid, perm, u, users: c.users, mgrs: c.mgrs, m: c.m, canAct, store: S(perm.store || (u && u.store) || ''), seeAll: !!(perm.admin || perm.all),
    directOn, directUntil: directOn ? until : 0, canAdd: canAct || (isCounter && directOn) };
}
const b2OpLabel = w => S((w.m && w.m.label) || (w.u && label(w.u)) || w.perm.level || '管理者');
async function b2NotifyMgrs(env, w, store, text) {
  try {
    const ids = {};
    w.mgrs.forEach(m => { if (S2_LEVELS.indexOf(S(m.level)) >= 0 && S(m.store) === store && S(m.notify) !== '0') ids[S(m.lineUserId)] = 1; });
    await multicast(env, Object.keys(ids), text);
  } catch (_e) {}
}
function nextKId(existing, prefix) {
  const used = new Set(existing);
  let n = 1000000 + existing.length + 1;
  while (used.has(prefix + n)) n++;
  return prefix + n;
}

async function b2List(env, p) {
  const w = await b2Who(env, p, true); if (w.err) return w.err;
  const data = await rows(env, 'blacklist'); const tmap = b2TeacherStoreMap(w.users);
  const reqs = await rows(env, 'b2_requests');
  const grant = {}, st = {};
  reqs.forEach(r => {
    if (S(r.requesterStore) !== w.store) return;
    if (S(r.status) === 'approved') grant[S(r.entryId)] = true;
    const prev = st[S(r.entryId)]; const rank = { rejected: 1, pending: 2, approved: 3 };
    if (!prev || rank[S(r.status)] >= rank[prev]) st[S(r.entryId)] = S(r.status);
  });
  const approved = [], pending = [];
  for (const d of data) {
    const status = S(d.status); const owner = b2Owner(d, tmap);
    if (w.isTeacher) {
      if (!b2Visible(d, owner, w)) continue;
      if (status === 'approved') approved.push(b2Out(d, owner, w, true, ''));
      else if (status === 'pending') pending.push(b2Out(d, owner, w, true, ''));
      continue;
    }
    if (status === 'approved') { if (b2Visible(d, owner, w)) approved.push(b2Out(d, owner, w, grant[S(d.reqId)], st[S(d.reqId)])); }
    else if (status === 'pending' && b2CanManage(w, owner)) pending.push(b2Out(d, owner, w, true, ''));
  }
  approved.sort((a, b) => S(b.approvedAt).localeCompare(S(a.approvedAt)));
  pending.sort((a, b) => S(b.createdAt).localeCompare(S(a.createdAt)));
  const entryMap = {}; data.forEach(d => { entryMap[S(d.reqId)] = d; });
  const inbox = [];
  if (w.canAct) {
    reqs.forEach(r => {
      if (S(r.status) !== 'pending') return;
      if (!(w.seeAll || S(r.ownerStore) === w.store)) return;
      const e = entryMap[S(r.entryId)]; if (!e) return;
      inbox.push({ id: S(r.id), entryId: S(r.entryId), ownerStore: S(r.ownerStore), requesterLabel: S(r.requesterLabel), requesterStore: S(r.requesterStore), createdAt: S(r.createdAt), custPhone: normText(e.custPhone), custTitle: S(e.custTitle), custName: S(e.custName).charAt(0) });
    });
    inbox.sort((a, b) => S(b.createdAt).localeCompare(S(a.createdAt)));
  }
  return { ok: true, approved, pending, inbox, canAct: w.canAct, canAdd: w.canAdd, isTeacher: !!w.isTeacher, myCode: S(w.code || ''), directOn: w.directOn, directUntil: w.directUntil, myStore: w.store, seeAll: w.seeAll,
    at: tpStr().slice(0, 16).replace(/-/g, '/') };
}

async function b2AskDetail(env, p) {
  const w = await b2Who(env, p); if (w.err) return w.err;
  const entryId = S(p.reqId).trim(); if (!entryId) return { ok: false, error: '缺代碼' };
  const data = await rows(env, 'blacklist');
  const d = data.find(x => S(x.reqId) === entryId);
  if (!d || S(d.status) !== 'approved') return { ok: false, error: '查無這筆資料' };
  const owner = b2Owner(d, b2TeacherStoreMap(w.users));
  if (!owner) return { ok: false, error: '這筆沒有建檔店面資料,無法查詢' };
  if (w.seeAll || owner === w.store) return { ok: false, error: '這是本店(或你有權限)的資料,不需查詢' };
  if (!w.store) return { ok: false, error: '找不到你的店別' };
  const reqs = await rows(env, 'b2_requests');
  for (const r of reqs) {
    if (S(r.entryId) === entryId && S(r.requesterStore) === w.store && (S(r.status) === 'pending' || S(r.status) === 'approved'))
      return { ok: true, status: S(r.status), existing: true };
  }
  const id = nextKId(reqs.map(r => S(r.id)), 'Q');
  await ins(env, 'b2_requests', { id, entryId, ownerStore: owner, requesterId: w.uid, requesterLabel: b2OpLabel(w), requesterStore: w.store, status: 'pending', createdAt: tpStr(), decidedBy: '', decidedAt: '' });
  await b2NotifyMgrs(env, w, owner, '📩 拒接名單:' + w.store + ' ' + b2OpLabel(w) + ' 想查詢手機 ' + normText(d.custPhone) + ' 的詳細資料,請到「拒接名單」頁的「詳情查詢」處理。');
  return { ok: true, status: 'pending' };
}

async function b2AnswerDetail(env, p) {
  const w = await b2Who(env, p); if (w.err) return w.err;
  if (!w.canAct) return { ok: false, error: '只有主管可以處理' };
  const id = S(p.id).trim(); if (!id) return { ok: false, error: '缺代碼' };
  const r = (await rows(env, 'b2_requests')).find(x => S(x.id) === id);
  if (!r) return { ok: false, error: '查無這筆查詢' };
  if (!(w.seeAll || S(r.ownerStore) === w.store)) return { ok: false, error: '只有建檔店面的主管可以處理' };
  if (S(r.status) !== 'pending') return { ok: false, error: '這筆已經處理過了' };
  const ok = p.approve !== false;
  await upd(env, 'b2_requests', r._row, { status: ok ? 'approved' : 'rejected', decidedBy: b2OpLabel(w), decidedAt: tpStr() });
  return { ok: true };
}

async function b2Edit(env, p) {
  const w = await b2Who(env, p); if (w.err) return w.err;
  if (!w.canAct) return { ok: false, error: '只有主管可以編輯' };
  const reqId = S(p.reqId).trim(); if (!reqId) return { ok: false, error: '缺代碼' };
  const data = await rows(env, 'blacklist');
  const d = data.find(x => S(x.reqId) === reqId);
  if (!d) return { ok: false, error: '查無此代碼' };
  const stt = S(d.status); if (stt !== 'approved' && stt !== 'pending') return { ok: false, error: '這筆已不在名單中,無法編輯' };
  const owner = b2Owner(d, b2TeacherStoreMap(w.users));
  if (!b2CanManage(w, owner)) return { ok: false, error: '只有建檔店面(' + (owner || '本店') + ')的主管可以編輯' };
  const phone = b2Digits(p.phone); if (!/^\d{8,12}$/.test(phone)) return { ok: false, error: '手機號碼格式不正確' };
  for (const x of data) {
    if (S(x.reqId) === reqId) continue; const s2 = S(x.status);
    if ((s2 === 'approved' || s2 === 'pending') && b2Digits(x.custPhone) === phone) return { ok: false, dup: true, error: '這支手機已經在名單中' };
  }
  await upd(env, 'blacklist', d._row, {
    custName: S(p.custName).trim().slice(0, 30), custTitle: S(p.custTitle).trim().slice(0, 20), custPhone: phone,
    reason: S(p.reason).trim().slice(0, 200), svc: S(p.svc).trim().slice(0, 40), startAt: S(p.startAt).trim().slice(0, 40),
    teacherCode: b2MergeCodes('', p.teacherCodes),
  });
  return { ok: true };
}

async function b2Decide(env, p) {
  const w = await b2Who(env, p); if (w.err) return w.err;
  if (!w.canAct) return { ok: false, error: '只有主管可以核准' };
  const reqId = S(p.reqId).trim(); if (!reqId) return { ok: false, error: '缺代碼' };
  const d = (await rows(env, 'blacklist')).find(x => S(x.reqId) === reqId);
  if (!d) return { ok: false, error: '查無此代碼' };
  if (S(d.status) !== 'pending') return { ok: false, error: '這筆已經處理過了' };
  const owner = b2Owner(d, b2TeacherStoreMap(w.users));
  if (!b2CanManage(w, owner)) return { ok: false, error: '只有建檔店面(' + owner + ')的主管可以核准' };
  const ok = p.approve !== false;
  const fields = { status: ok ? 'approved' : 'rejected', approvedBy: b2OpLabel(w), approvedAt: tpStr() };
  if (owner && !S(d.store).trim()) fields.store = owner;
  await upd(env, 'blacklist', d._row, fields);
  return { ok: true };
}

async function b2ManageEntry(env, p, needStatus, fn) {
  const w = await b2Who(env, p); if (w.err) return w.err;
  if (!w.canAct) return { ok: false, error: '只有主管可以操作' };
  const reqId = S(p.reqId).trim(); if (!reqId) return { ok: false, error: '缺代碼' };
  const d = (await rows(env, 'blacklist')).find(x => S(x.reqId) === reqId);
  if (!d) return { ok: false, error: '查無此代碼' };
  if (S(d.status) !== needStatus) return { ok: false, error: needStatus === 'approved' ? '這筆不是生效中的拒接' : '這筆狀態不符' };
  const owner = b2Owner(d, b2TeacherStoreMap(w.users));
  if (!b2CanManage(w, owner)) return { ok: false, error: '只有建檔店面(' + owner + ')的主管可以操作' };
  return fn(d, w);
}
const b2Revoke = (env, p) => b2ManageEntry(env, p, 'approved', async d => {
  await upd(env, 'blacklist', d._row, { status: 'revoked' }); return { ok: true };
});
const b2Level = (env, p) => b2ManageEntry(env, p, 'approved', async (d, w) => {
  const lv = S(p.level); if (lv !== 'p' && lv !== 'store' && lv !== 'all') return { ok: false, error: '級距不正確' };
  const cur = b2LevelOf(d);
  if ((lv === 'all' || cur === 'all') && !w.seeAll) return { ok: false, error: '全店拒接只有區經理以上可以設定或取消' };
  await upd(env, 'blacklist', d._row, { level: lv, storeBlockAt: lv === 'all' ? tpStr() : '', storeBlockBy: lv === 'all' ? b2OpLabel(w) : '' });
  return { ok: true, level: lv };
});
const b2StoreBlock = (env, p) => b2Level(env, Object.assign({}, p, { level: p.on === false ? 'p' : 'store' }));

async function b2Add(env, p) {
  const w = await b2Who(env, p, true); if (w.err) return w.err;
  if (!w.canAdd) return { ok: false, error: '目前沒有新增權限(直接錄入模式未開啟)' };
  const phone = b2Digits(p.phone);
  if (!/^\d{8,12}$/.test(phone)) return { ok: false, error: '手機號碼格式不正確' };
  const name = S(p.custName).trim().slice(0, 30), title = S(p.custTitle).trim().slice(0, 20);
  let reason = S(p.reason).trim().slice(0, 200);
  const svc = S(p.svc).trim().slice(0, 40), startAt = S(p.startAt).trim().slice(0, 40);
  if (w.directOn && !w.isTeacher && !reason) reason = '---';
  if (!reason) return { ok: false, error: '請填拒接原因' };
  const data = await rows(env, 'blacklist'); const tmap = b2TeacherStoreMap(w.users);
  for (const d of data) {
    const stt = S(d.status);
    if ((stt === 'approved' || stt === 'pending') && b2Digits(d.custPhone) === phone) {
      const ow = b2Owner(d, tmap);
      return { ok: false, dup: true, error: w.isTeacher ? '這支手機已在名單中或已有人申請過' : '這支手機已經在名單中(' + (stt === 'pending' ? '待核准' : '生效中') + (ow ? ',建檔店面:' + ow : '') + ')' };
    }
  }
  const reqId = nextKId(data.map(d => S(d.reqId)), 'K');
  const now = tpStr();
  if (w.isTeacher) {
    await ins(env, 'blacklist', { reqId, teacherCode: b2MergeCodes(w.code, p.teacherCodes), custName: name, custTitle: title, custPhone: phone,
      reason, svc, startAt, status: 'pending', createdAt: now, approvedBy: '', approvedAt: '', storeBlockAt: '', storeBlockBy: '', addedBy: '', store: w.store, level: 'p' });
    await b2NotifyMgrs(env, w, w.store, '📩 拒接名單:' + w.store + ' ' + w.code + '號老師申請拒接手機 ' + phone + ',請到「拒接名單」頁核准。');
    return { ok: true, reqId, pending: true };
  }
  const op = b2OpLabel(w);
  let lvl = S(p.level || 'store'); if (lvl !== 'p' && lvl !== 'store' && lvl !== 'all') lvl = 'store';
  if (lvl === 'all' && !w.seeAll) return { ok: false, error: '全店拒接只有區經理以上可以設定' };
  await ins(env, 'blacklist', { reqId, teacherCode: b2MergeCodes('', p.teacherCodes), custName: name, custTitle: title, custPhone: phone,
    reason, svc, startAt, status: 'approved', createdAt: now, approvedBy: op, approvedAt: now,
    storeBlockAt: lvl === 'all' ? now : '', storeBlockBy: lvl === 'all' ? op : '', addedBy: op, store: w.store, level: lvl });
  return { ok: true, reqId };
}

async function b2Mode(env, p) {
  const w = await b2Who(env, p, true); if (w.err) return w.err;
  return { ok: true, isTeacher: !!w.isTeacher, canAdd: w.canAdd, canAct: w.canAct, directOn: w.directOn, directUntil: w.directUntil };
}
async function b2ModeSet(env, p) {
  const w = await b2Who(env, p); if (w.err) return w.err;
  if (!w.canAct) return { ok: false, error: '只有主管可以設定' };
  const until = p.on ? (Date.now() + 24 * 3600 * 1000) : 0;
  const r = (await rows(env, 'b2_settings')).find(x => S(x.key) === 'directUntil');
  if (r) await upd(env, 'b2_settings', r._row, { value: until }); else await ins(env, 'b2_settings', { key: 'directUntil', value: until });
  return { ok: true, directOn: !!p.on, directUntil: until };
}

// ═══════════ sb2 計分板 ═══════════
const sbJ = (s, d) => { try { return JSON.parse(s) || d; } catch (_e) { return d; } };
async function sbWho(env, p) {
  const uid = await who(env, p); if (!uid) return { err: '登入驗證失敗,請重新開啟' };
  const c = await ctx(env, uid); const u = c.u; const perm = c.perm;
  const okU = !!u && S(u.left) !== '1' && S(u.status) !== 'pending';
  if (!okU && !(perm.admin || perm.isMgr)) return { err: '計分板只開放員工專區已審核的人員' };
  const no = okU ? (S(u.code) || label(u)) : (perm.level || '主管');
  return { uid, no };
}
function sbOut(r, me) {
  const pl = sbJ(r.players, []);
  return { code: S(r.code), name: S(r.name), pub: S(r.pub) === '1', owner: S(r.owner) === me, ownerNo: S(r.ownerNo),
    players: pl.map(x => ({ uid: x.uid, no: x.no, me: x.uid === me })),
    rounds: +r.rounds || 0, status: S(r.status), createdAt: +r.createdAt || 0, updatedAt: +r.updatedAt || 0,
    joined: pl.some(x => x.uid === me) };
}
const sbFind = async (env, code) => (await rows(env, 'sb2_rooms')).find(r => S(r.code) === S(code || ''));
async function sbRoomData(env, r, uid) {
  const room = sbOut(r, uid);
  const rounds = (await rows(env, 'sb2_rounds')).filter(x => S(x.room) === S(r.code) && S(x.n) !== '0')
    .map(x => ({ n: +x.n, by: S(x.byUid), scores: sbJ(x.scores, {}), ts: +x.ts || 0 })).sort((a, b) => a.n - b.n);
  return { ok: true, room, rounds, me: uid };
}

async function sb2Home(env, p) {
  const w = await sbWho(env, p); if (w.err) return { ok: false, error: w.err };
  const rooms = (await rows(env, 'sb2_rooms')).filter(r => sbJ(r.players, []).some(x => x.uid === w.uid))
    .sort((a, b) => (+b.updatedAt || 0) - (+a.updatedAt || 0)).slice(0, 20).map(r => sbOut(r, w.uid));
  return { ok: true, me: { uid: w.uid, no: w.no }, rooms };
}
async function sb2List(env, p) {
  const w = await sbWho(env, p); if (w.err) return { ok: false, error: w.err };
  const now = Date.now();
  const rooms = (await rows(env, 'sb2_rooms')).filter(r => S(r.pub) === '1' && S(r.status) === 'open' && now - (+r.updatedAt || 0) < 3 * 86400000)
    .sort((a, b) => (+b.updatedAt || 0) - (+a.updatedAt || 0)).slice(0, 40).map(r => sbOut(r, w.uid));
  return { ok: true, rooms };
}
async function sb2Create(env, p) {
  const w = await sbWho(env, p); if (w.err) return { ok: false, error: w.err };
  const used = {}; (await rows(env, 'sb2_rooms')).forEach(r => { used[S(r.code)] = 1; });
  let code = '';
  for (let i = 0; i < 300 && !code; i++) { const cd = S(1000 + Math.floor(Math.random() * 9000)); if (!used[cd]) code = cd; }
  for (let i = 0; i < 300 && !code; i++) { const cd = S(10000 + Math.floor(Math.random() * 90000)); if (!used[cd]) code = cd; }
  if (!code) return { ok: false, error: '代碼用完了,請稍後再試' };
  const now = Date.now();
  const r = { code, name: S(p.name).trim().slice(0, 20), pub: (p.pub === '1' || p.pub === true || p.pub === 'true') ? '1' : '',
    owner: w.uid, ownerNo: w.no, players: JSON.stringify([{ uid: w.uid, no: w.no }]),
    rounds: 0, status: 'open', createdAt: now, updatedAt: now };
  await ins(env, 'sb2_rooms', r);
  return { ok: true, room: sbOut(r, w.uid) };
}
async function sb2Join(env, p) {
  const w = await sbWho(env, p); if (w.err) return { ok: false, error: w.err };
  const r = await sbFind(env, p.code); if (!r) return { ok: false, error: '找不到代碼 ' + S(p.code || '') + ' 的房間' };
  if (S(r.status) !== 'open') return { ok: false, error: '這一局已經結束' };
  const pl = sbJ(r.players, []);
  if (!pl.some(x => x.uid === w.uid)) {
    if (pl.length >= 12) return { ok: false, error: '房間人數已滿(12 人)' };
    pl.push({ uid: w.uid, no: w.no });
    await upd(env, 'sb2_rooms', r._row, { players: JSON.stringify(pl), updatedAt: Date.now() });
    r.players = JSON.stringify(pl);
  }
  return { ok: true, room: sbOut(r, w.uid) };
}
async function sb2Room(env, p) {
  const w = await sbWho(env, p); if (w.err) return { ok: false, error: w.err };
  const r = await sbFind(env, p.code); if (!r) return { ok: false, error: '找不到房間' };
  const room = sbOut(r, w.uid);
  if (!room.joined && S(r.pub) !== '1') return { ok: false, error: '請先用代碼加入' };
  return sbRoomData(env, r, w.uid);
}
async function sb2Round(env, p) {
  const w = await sbWho(env, p); if (w.err) return { ok: false, error: w.err };
  const r = await sbFind(env, p.code); if (!r) return { ok: false, error: '找不到房間' };
  if (S(r.status) !== 'open') return { ok: false, error: '這一局已經結束' };
  const pl = sbJ(r.players, []); if (!pl.some(x => x.uid === w.uid)) return { ok: false, error: '請先加入房間' };
  const rid = S(p.rid || '');
  if (rid && (await rows(env, 'sb2_rounds')).some(x => S(x.room) === S(r.code) && S(x.rid) === rid))
    return Object.assign(await sbRoomData(env, r, w.uid), { dup: true });
  const inp = sbJ(p.scores, {}); const sc = {}; let win = '', sum = 0, wins = 0;
  for (let i = 0; i < pl.length; i++) {
    const u = pl[i].uid; const v = inp[u];
    if (v === 'x') { sc[u] = 'x'; continue; }
    if (v === '' || v === undefined || v === null) { wins++; win = u; continue; }
    const n = parseInt(v, 10); if (!(n >= 0) || n > 99999) return { ok: false, error: pl[i].no + ' 的分數不正確' };
    sc[u] = -n; sum += n;
  }
  if (wins !== 1) return { ok: false, error: wins ? '贏家只能 1 位,請幫其他人輸入分數或設為未參加' : '要有 1 位贏家(不輸入分數)' };
  sc[win] = sum;
  const n = (+r.rounds || 0) + 1; const now = Date.now();
  await ins(env, 'sb2_rounds', { room: S(r.code), n, rid, byUid: w.uid, scores: JSON.stringify(sc), ts: now });
  await upd(env, 'sb2_rooms', r._row, { rounds: n, updatedAt: now });
  r.rounds = n;
  return sbRoomData(env, r, w.uid);
}
async function sb2Undo(env, p) {
  const w = await sbWho(env, p); if (w.err) return { ok: false, error: w.err };
  const r = await sbFind(env, p.code); if (!r) return { ok: false, error: '找不到房間' };
  if (!sbJ(r.players, []).some(x => x.uid === w.uid)) return { ok: false, error: '請先加入房間' };
  const n = +r.rounds || 0; if (!n) return { ok: false, error: '還沒有紀錄' };
  if (S(p.n || '') !== S(n)) return { ok: false, error: '有人剛記了新的一輪,請重新整理後再刪' };
  const x = (await rows(env, 'sb2_rounds')).filter(y => S(y.room) === S(r.code) && S(y.n) === S(n))[0];
  if (x) await upd(env, 'sb2_rounds', x._row, { n: '0' });
  await upd(env, 'sb2_rooms', r._row, { rounds: n - 1, updatedAt: Date.now() });
  r.rounds = n - 1;
  return sbRoomData(env, r, w.uid);
}
async function sb2Close(env, p) {
  const w = await sbWho(env, p); if (w.err) return { ok: false, error: w.err };
  const r = await sbFind(env, p.code); if (!r) return { ok: false, error: '找不到房間' };
  if (S(r.owner) !== w.uid) return { ok: false, error: '只有建立的人可以結束' };
  await upd(env, 'sb2_rooms', r._row, { status: 'closed', updatedAt: Date.now() });
  r.status = 'closed';
  return sbRoomData(env, r, w.uid);
}

export const batch2Actions = {
  s2PtsImport, s2PtsMine, s2PtsMonthAll,
  b2List, b2AskDetail, b2AnswerDetail, b2Edit, b2Decide, b2Revoke, b2Level, b2StoreBlock, b2Add, b2Mode, b2ModeSet,
  sb2Home, sb2List, sb2Create, sb2Join, sb2Room, sb2Round, sb2Undo, sb2Close,
};
export async function handleBatch2(env, action, p) {
  const fn = batch2Actions[action];
  if (!fn) return null;
  return fn(env, p || {});
}
