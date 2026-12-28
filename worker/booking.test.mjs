// 老點預約後端假 D1 測試（node:sqlite 記憶體 DB + fetch mock）
// 跑法：node worker/booking.test.mjs（在 massage-pay 目錄下）
import { readFileSync } from 'node:fs';
import { createHash as sha256CreateHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { handleBooking, handleBookingLineEvent, handleTgUpdate,
  normPairCode, effectiveStatus, verifyTgInitData, parseLineCodeText, slotTimesFor, absMin, teacherBookingReady, handleTeacherOaWebhook, oaWelcomeMessages } from './booking.js';
import { notifyAdminEvent, notifyPendingReview, migrationProgressLines } from './tgnotify.js';
import { syncS2FromIndex, handleSafety2 } from './safety2.js';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name, extra); }
};

// ---------- 假 D1 ----------
const db = new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../../d1-schema-booking-v1.md', import.meta.url), 'utf8'));
db.exec(`
CREATE TABLE s2_users (lineUserId TEXT, role TEXT, store TEXT, code TEXT, left TEXT);
CREATE TABLE staff_codes (code TEXT PRIMARY KEY, store TEXT, active INTEGER, updated_at INTEGER NOT NULL);
CREATE TABLE lv2_leaves (code TEXT, date TEXT, status TEXT, store TEXT);
CREATE TABLE lv2_long (code TEXT, kind TEXT, start TEXT, end TEXT, days TEXT, status TEXT, store TEXT);
CREATE TABLE sync_tokens (token_hash TEXT, code TEXT, line_user_id TEXT, bind_id TEXT, created_at INTEGER, last_used_at INTEGER);
INSERT INTO s2_users VALUES ('Uteacher122','teacher','龍山寺店','122','');
INSERT INTO staff_codes VALUES ('122','龍山寺店',1,0);
CREATE TABLE download_log (code TEXT, method TEXT, ip_hash TEXT, success INTEGER, created_at INTEGER);
INSERT INTO staff_codes VALUES ('124','龍山寺店',1,0);
INSERT INTO staff_codes VALUES ('125','龍山寺店',0,0);
CREATE TABLE personal_backups (code TEXT, year INTEGER, profile_json TEXT, updated_at INTEGER, bound_line_user_id TEXT);
INSERT INTO personal_backups VALUES ('122',2026,'{"store":"龍山寺店","workStart":"17:00","workEnd":"05:00"}',1,NULL);
INSERT INTO staff_codes VALUES ('238','東門店',1,0);
INSERT INTO personal_backups VALUES ('238',2026,NULL,1,'Uteacher238');
INSERT INTO s2_users VALUES ('Uteacher196','teacher','古亭店','196','');
INSERT INTO staff_codes VALUES ('196','古亭店',1,0);
INSERT INTO personal_backups VALUES ('196',2026,NULL,1,NULL);
`);
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const restDay = addDays(today, 2), bookDay = addDays(today, 1);
db.prepare("INSERT INTO lv2_leaves VALUES ('122',?,'approved','龍山寺店')").run(restDay);

function fakeDB() {
  return { prepare(sql) {
    let binds = [];
    const stmt = {
      bind(...a) { binds = a.map(x => x === undefined ? null : x); return stmt; },
      async first() { return db.prepare(sql).get(...binds) || null; },
      async all() { return { results: db.prepare(sql).all(...binds) }; },
      async run() { const r = db.prepare(sql).run(...binds); return { meta: { changes: Number(r.changes) } }; },
    };
    return stmt;
  } };
}
const env = { DB: fakeDB(), DISCORD_APPLICATION_ID: 'app123', DISCORD_PUBLIC_KEY: 'ab'.repeat(32), DISCORD_CLIENT_SECRET: 'dc-secret', DISCORD_BOT_TOKEN: 'dc-bot', DISCORD_GUILD_ID: 'guild123', TG_BOT_TOKEN: 'test-bot-token', TG_CHAT_ID: '999', TG_BOT_USERNAME: 'yunxinge_bot',
  LINE_CHANNEL_ACCESS_TOKEN: 'line-token', TG_MINIAPP_URL: 'https://app.massage122-tw.workers.dev/tg-booking' };

// ---------- fetch mock（LINE profile/reply/richmenu、TG sendMessage） ----------
const sent = { line: [], tg: [], menu: [], order: [], dc: [], dcChannels: [], dcChannelPatch: [], dcRoles: [], dcRoleAssign: [], dcNick: [], oa: [], dcEdit: [], oaPush: [] };
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u === 'https://api.line.me/v2/profile') {
    const tok = (opts.headers.Authorization || '').replace('Bearer ', '');
    const map = { 'tok-teacher': 'Uteacher122', 'tok-196': 'Uteacher196', 'tok-guest': 'Uguest1', 'tok-guest2': 'Uguest2' };
    return map[tok] ? Response.json({ userId: map[tok] }) : new Response('{}', { status: 401 });
  }
  if (u.includes('/bot/profile/UoaGuest')) return Response.json({ userId: 'UoaGuest', displayName: '老點小王' });
  if (u.includes('/bot/profile/')) return Response.json({ userId: u.split('/').at(-1), displayName: '申請人小明' });
  if (u.includes('/bot/message/push')) { const b = JSON.parse(opts.body); sent.oaPush.push({ url: u, body: b, auth: opts.headers.Authorization }); return Response.json({}); }
  if (u.includes('/bot/message/reply')) { const b = JSON.parse(opts.body); sent.line.push(b); sent.oa.push({ url: u, body: b, auth: opts.headers.Authorization }); sent.order.push('line'); return Response.json({}); }
  if (u.endsWith('/v2/bot/info')) return (opts.headers.Authorization || '').includes('oa-token-122')
    ? Response.json({ userId: 'Ubot122', basicId: '@122teacher', displayName: '122 老師' })
    : new Response('{}', { status: 401 });
  if (u.includes('/v2/bot/channel/webhook/')) { sent.oa.push({ url: u, body: JSON.parse(opts.body) }); return Response.json({ success: true }); }
  if (u.endsWith('/v2/bot/richmenu') && opts.method === 'POST') { sent.oa.push({ url: u, body: JSON.parse(opts.body) }); return Response.json({ richMenuId: 'richmenu-oa122' }); }
  if (u.includes('api-data.line.me') && u.includes('/richmenu/')) { sent.oa.push({ url: u, imgBytes: opts.body.length }); return Response.json({}); }
  if (u.includes('/v2/bot/user/all/richmenu')) { sent.oa.push({ url: u, method: opts.method }); return Response.json({}); }
  if (u.includes('/v2/bot/richmenu/') && opts.method === 'DELETE') return Response.json({});
  if (u.includes('/v2/bot/profile/UoaGuest')) return Response.json({ userId: 'UoaGuest', displayName: '老點小王' });
  if (u.includes('/richmenu/')) { sent.menu.push(u); return Response.json({}); }
  if (u.includes('api.telegram.org')) { sent.tg.push(JSON.parse(opts.body)); sent.order.push('tg'); return Response.json({ ok: true }); }
  if (u.includes('discord.com/api/v10/oauth2/token')) return Response.json({ access_token: String(opts.body).includes('mgrcode') ? 'dc-access-196' : String(opts.body).includes('code124') ? 'dc-access-124' : 'dc-access' });
  if (u.endsWith('/users/@me') && (opts.headers.Authorization || '').includes('Bearer'))
    return (opts.headers.Authorization || '').includes('dc-access-196')
      ? Response.json({ id: 'dcuser196', username: 'teacher196', global_name: '老師196' })
      : (opts.headers.Authorization || '').includes('dc-access-124')
      ? Response.json({ id: 'dcuser124', username: 'teacher124', global_name: '老師124' })
      : Response.json({ id: 'dcuser122', username: 'teacher122', global_name: '老師122' });
  if (u.endsWith('/users/@me')) return Response.json({ id: 'app123', username: 'laodian-bot' });
  if (u.match(/\/guilds\/guild123\/members\/[^/]+$/) && opts.method === 'PATCH') {
    sent.dcNick.push(JSON.parse(opts.body)); return Response.json({}); }
  if (u.match(/\/members\/[^/]+\/roles\/[^/]+$/) && (opts.method === 'PUT' || opts.method === 'DELETE')) {
    sent.dcRoleAssign.push(opts.method + ' ' + u); return new Response(null, { status: 204 }); }
  if (u.includes('/members/') && opts.method === 'PUT') return new Response(null, { status: 201 });
  if (u.match(/\/guilds\/guild123\/roles$/) && opts.method === 'POST') {
    const b = JSON.parse(opts.body); const role = { id: 'role-' + b.name, name: b.name };
    sent.dcRoles.push(role); return Response.json(role); }
  if (u.match(/\/guilds\/guild123\/roles$/) && (!opts.method || opts.method === 'GET'))
    return Response.json(sent.dcRoles);
  if (u.match(/\/guilds\/guild123\/channels$/) && opts.method === 'POST') {
    const b = JSON.parse(opts.body); sent.dcChannels.push(b);
    return Response.json({ id: 'ch-' + b.name, name: b.name }); }
  if (u.match(/\/guilds\/guild123\/channels$/) && (!opts.method || opts.method === 'GET'))
    return Response.json(sent.dcChannels.map(c => ({ id: 'ch-' + c.name, name: c.name,
      type: c.type || 0, parent_id: c.parent_id || null })));
  if (u.match(/\/channels\/[^/]+$/) && opts.method === 'PATCH') {
    const b = JSON.parse(opts.body); sent.dcChannelPatch.push({ url: u, body: b });
    const ch = sent.dcChannels.find(c => 'ch-' + c.name === u.split('/').at(-1));
    if (ch) Object.assign(ch, b);
    return Response.json({ id: u.split('/').at(-1) }); }
  if (u.match(/\/channels\/[^/]+\/messages\/[^/]+$/) && opts.method === 'PATCH') {
    sent.dcEdit.push({ url: u, body: JSON.parse(opts.body) }); return Response.json({ id: u.split('/').at(-1) }); }
  if (u.match(/\/channels\/[^/]+\/messages$/) && opts.method === 'POST') {
    sent.dc.push({ url: u, body: JSON.parse(opts.body) }); return Response.json({ id: 'm1' }); }
  if (u.match(/\/channels\/[^/]+$/) && (!opts.method || opts.method === 'GET'))
    return Response.json({ id: u.split('/').at(-1) });
  if (u.endsWith('/guilds/guild123')) return Response.json({ id: 'guild123', name: '老點預約討論區' });
  return new Response('{}', { status: 404 });
};

const call = async (path, body, method = 'POST') => {
  const req = new Request('https://app.massage122-tw.workers.dev' + path,
    method === 'GET' ? { method } : { method, headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
      body: JSON.stringify(body || {}) });
  const r = await handleBooking(req, env, { waitUntil: p => p }, new URL(req.url));
  return { status: r.status, data: await r.json() };
};
const lineEv = (uid, text) => ({ type: 'message', replyToken: 'rt-' + text,
  source: { userId: uid }, message: { type: 'text', text } });

console.log('== 配對碼正規化 ==');
ok('空白/全形/連字號', normPairCode('0122 4839') === '01224839'
  && normPairCode('０１２２-４８３９') === '01224839');

console.log('== 老師身分與狀態 ==');
let r = await call('/api/booking/teacher/status', { accessToken: 'tok-guest' });
ok('客人 token 不能當老師', r.data.ok === false, JSON.stringify(r.data));
r = await call('/api/booking/teacher/status/set', { code: '122', busy: false });
ok('未綁定以編號切狀態', r.data.ok && r.data.status.busy === false);
r = await call('/api/booking/teacher/status/set', { accessToken: 'tok-teacher', busy: true });
ok('切做事中', r.data.ok && r.data.status.busy === true && !!r.data.status.sinceText);
r = await call('/api/booking/guest?code=122&days=4', null, 'GET');
ok('客人頁看狀態/排休灰/不露個資', r.data.ok && r.data.status.busy
  && r.data.days.find(d => d.date === restDay).rest === true
  && !JSON.stringify(r.data).includes('phone'), JSON.stringify(r.data).slice(0, 200));

console.log('== 狀態 3 小時逾時 ==');
ok('effectiveStatus 逾時回灰', effectiveStatus({ busy: 1, started_at: Date.now() - 3 * 3600e3 - 1 }).busy === false
  && effectiveStatus({ busy: 1, started_at: Date.now() - 3600e3 }).busy === true);
db.prepare('UPDATE teacher_status SET started_at=? WHERE code=?').run(Date.now() - 4 * 3600e3, '122');
r = await call('/api/booking/teacher/status', { accessToken: 'tok-teacher' });
ok('讀取時逾時回灰', r.data.status.busy === false);

console.log('== 綁定碼（LINE）產生/驗證/重用擋/過期 ==');
r = await call('/api/booking/bind/line-code', { accessToken: 'tok-teacher' });
const bindCode = r.data.bindCode;
ok('產生 6 位綁定碼含前綴貼上文字', /^\d{6}$/.test(bindCode)
  && r.data.codeKind === 'bind' && r.data.codeLabel === '綁定碼'
  && r.data.pasteText === '綁定碼 ' + bindCode, JSON.stringify(r.data));
ok('LINE 貼「綁定碼 XXXXXX」驗證成功', await handleBookingLineEvent(env, lineEv('Uteacher122', r.data.pasteText)) === true
  && !!db.prepare('SELECT * FROM teacher_line WHERE teacher_code=?').get('122'));
ok('成功回覆含 TG 邀請', JSON.stringify(sent.line.at(-1)).includes('t.me/yunxinge_bot?start=bind_122_'));
ok('重用被擋', await handleBookingLineEvent(env, lineEv('Uteacher122', bindCode)) === true
  && JSON.stringify(sent.line.at(-1)).includes('已使用過'));
r = await call('/api/booking/bind/line-code', { accessToken: 'tok-teacher' });
db.prepare('UPDATE bind_codes SET expires_at=? WHERE value=?').run(Date.now() - 1000, r.data.bindCode);
ok('過期被擋', await handleBookingLineEvent(env, lineEv('Uteacher122', r.data.bindCode)) === true
  && JSON.stringify(sent.line.at(-1)).includes('已過期'));
ok('查無的 6 位碼不接手（走 safety2）',
  await handleBookingLineEvent(env, lineEv('Uguest1', '999999')) === false);
ok('122 不接手', await handleBookingLineEvent(env, lineEv('Uteacher122', '122')) === false);

console.log('== TG 邀請 /start bind_ 綁定 ==');
r = await call('/api/booking/bind/tg-invite', { accessToken: 'tok-teacher' });
ok('邀請連結格式', r.data.url === `https://t.me/yunxinge_bot?start=${r.data.param}`
  && /^bind_122_/.test(r.data.param) && /^TG-/.test(r.data.manualCode));
let t = await handleTgUpdate(env, { message: { chat: { id: 555 }, from: { id: 555 }, text: '/start ' + r.data.param } });
ok('/start 綁定成功', t.handled === 'tg-bind-ok'
  && db.prepare('SELECT tg_chat_id FROM teacher_tg WHERE teacher_code=?').get('122').tg_chat_id === '555');
t = await handleTgUpdate(env, { message: { chat: { id: 777 }, from: { id: 777 }, text: '/start ' + r.data.param } });
ok('邀請重用被擋', t.handled === 'tg-bind-used');

console.log('== 客人配對碼 ==');
r = await call('/api/booking/pair-code', { accessToken: 'tok-teacher' });
const pair = r.data.pairCode;
ok('配對碼前4補零編號', /^0122\d{4}$/.test(pair) && r.data.formatted === pair.slice(0, 4) + ' ' + pair.slice(4));
ok('LINE 輸入配對碼（帶空白）配對', await handleBookingLineEvent(env, lineEv('Uguest1', r.data.formatted)) === true
  && !!db.prepare('SELECT * FROM guest_pairs WHERE guest_line_uid=?').get('Uguest1'));
r = await call('/api/booking/guest/pair', { accessToken: 'tok-guest2', pairCode: '0122 0000' });
ok('錯配對碼擋下', r.status === 400 && r.data.error === 'pair_code_not_found');

console.log('== 綁定前置編號驗證（無 LIFF token，只打編號）==');
r = await call('/api/booking/bind/line-code', { code: '124' });
ok('無 token 只打編號可產生綁定碼', r.data.ok && /^\d{6}$/.test(r.data.bindCode), JSON.stringify(r.data));
r = await call('/api/booking/bind/status', { code: '124' });
ok('無 token 可查綁定狀態', r.data.ok && r.data.lineBound === false && r.data.tgBound === false);
r = await call('/api/booking/pair-code', { code: '124' });
ok('無 token 可取配對碼', r.data.ok && /^0124\d{4}$/.test(r.data.pairCode));
r = await call('/api/booking/bind/tg-invite', { code: '124' });
ok('TG-only：未綁 LINE 可產生 TG 邀請', r.data.ok && !!r.data.url);
r = await call('/api/booking/bind/line-code', { code: '999' });
ok('查無編號分清楚', r.status === 404 && r.data.error === 'code_not_found');
r = await call('/api/booking/bind/line-code', { code: '125' });
ok('停用編號分清楚', r.status === 403 && r.data.error === 'code_disabled');
r = await call('/api/booking/bind/line-code', {});
ok('未填編號分清楚', r.status === 400 && r.data.error === 'code_required');
console.log('== 設備綁定狀態 / 認領 ==');
r = await call('/api/booking/bind/status', { code: '122' });
ok('無 token 顯示未綁定設備', r.data.ok && r.data.lineBound === true
  && r.data.deviceBound === false && r.data.deviceLabel === '未綁定設備', JSON.stringify(r.data));
ok('從未綁設備 everDeviceBound=false（LINE 來自 s2 登記不算）',
  r.data.everDeviceBound === false, JSON.stringify(r.data));
r = await call('/api/booking/bind/status', { code: '124' });
ok('未綁 LINE 也 everDeviceBound=false', r.data.everDeviceBound === false);
r = await call('/api/booking/bind/status', { code: '238' });
ok('僅備份綁定也 lineBound=true（彈窗不再重複認證）', r.data.ok && r.data.lineBound === true && r.data.backupBound === true, JSON.stringify(r.data));
r = await call('/api/booking/bind/status', { code: '196' });
ok('僅 s2 有 userId：lineBound=true 但 backupBound=false（彈窗仍引導）',
  r.data.ok && r.data.lineBound === true && r.data.backupBound === false && r.data.s2LineKnown === true,
  JSON.stringify(r.data));
r = await call('/api/booking/bind/status', { code: '122', syncToken: 'bogus-token' });
ok('token 無效顯示未綁定設備', r.data.deviceBound === false);
r = await call('/api/booking/bind/line-code', { code: '122' });
ok('已綁 LINE 從未綁設備產生綁定碼 6 碼', r.data.ok && r.data.codeKind === 'bind'
  && /^\d{6}$/.test(r.data.bindCode) && r.data.reclaim === false && !!r.data.claimToken,
  JSON.stringify(r.data));
const claimCode = r.data.bindCode, claimTok = r.data.claimToken;
ok('不同 userId 貼碼被擋不覆寫',
  await handleBookingLineEvent(env, lineEv('Uguest1', claimCode)) === true
  && JSON.stringify(sent.line.at(-1)).includes('聯絡主管')
  && db.prepare('SELECT line_uid FROM teacher_line WHERE teacher_code=?').get('122').line_uid === 'Uteacher122');
r = await call('/api/booking/bind/line-code', { code: '122' });
const claimCode2 = r.data.bindCode, claimTok2 = r.data.claimToken;
ok('同 userId 貼碼認領成功',
  await handleBookingLineEvent(env, lineEv('Uteacher122', claimCode2)) === true
  && JSON.stringify(sent.line.at(-1)).includes('設備已認領'));
r = await call('/api/booking/bind/status', { code: '122', claimToken: claimTok2 });
ok('憑 claimToken 領 syncToken', r.data.ok && !!r.data.syncToken && r.data.deviceBound === true,
  JSON.stringify(r.data));
const devTok = r.data.syncToken;
r = await call('/api/booking/bind/status', { code: '122', claimToken: claimTok2 });
ok('claimToken 一次性（重領不發）', !r.data.syncToken && r.data.deviceBound === false);
r = await call('/api/booking/bind/status', { code: '122', syncToken: devTok });
ok('token 有效顯示已綁定設備', r.data.deviceBound === true && r.data.deviceLabel === '已綁定設備'
  && r.data.everDeviceBound === true);
r = await call('/api/booking/bind/status', { code: '122' });
ok('曾綁設備後無 token everDeviceBound=true（才顯示五點說明）',
  r.data.deviceBound === false && r.data.everDeviceBound === true);
r = await call('/api/booking/bind/status', { code: '124', syncToken: devTok });
ok('token 不符編號顯示未綁定設備', r.data.code === '124' && r.data.deviceBound === false);
r = await call('/api/booking/pair-code', { code: '124', regenerate: true });
ok('無身分重產配對碼被擋', r.status === 401);
for (let i = 0; i < 10; i++)
  db.prepare("INSERT INTO download_log VALUES ('124','bk-bind','x',1,?)").run(Date.now());
r = await call('/api/booking/bind/line-code', { code: '124' });
ok('同編號產生限流 429', r.status === 429 && r.data.error === 'rate_limited');

console.log('== 客人送預約 / 撞期 / 鎖定 / 排休 / 限流 ==');
const submit = (over = {}) => call('/api/booking/guest/submit',
  { code: '122', date: bookDay, time: '19:00', item: '腳底+身體按摩 120分鐘',
    name: '王小姐', phone: '0912345678', accessToken: 'tok-guest', ...over });
r = await submit();
ok('送預約成功', r.data.ok && !!r.data.id, JSON.stringify(r.data));
ok('TG 通知老師', sent.tg.some(m => String(m.chat_id) === '555' && m.text.includes('新預約需求')));
r = await submit({ name: '陳先生', phone: '0922333444' });
ok('撞期回衝突', r.status === 409 && r.data.error === 'conflict' && r.data.conflicts.length >= 1);
r = await submit({ date: restDay, time: '19:00' });
ok('排休日擋下', r.status === 409 && r.data.error === 'rest_day');
r = await call('/api/booking/teacher/lock', { accessToken: 'tok-teacher', date: bookDay, time: '22:00', locked: true });
ok('老師鎖定時段', r.data.ok && r.data.locked === true);
r = await call('/api/booking/guest?code=122&days=4', null, 'GET');
const day = r.data.days.find(d => d.date === bookDay);
ok('鎖定+已預約時段客人不可選', day.slots.find(s => s.time === '22:00').available === false
  && day.slots.find(s => s.time === '19:00').available === false
  && day.slots.find(s => s.time === '17:00').available === true);
ok('晚班跨午夜每30分24格 17:00..04:30', day.slots.length === 24
  && day.slots[0].label === '17:00' && day.slots.at(-1).label === '04:30'
  && day.slots.some(s => s.label === '16:30') === false
  && day.slots.find(s => s.label === '24:00').time === '00:00'
  && day.slots.find(s => s.time === '01:00').dayOffset === 1, JSON.stringify(day.slots));
ok('名片項目清單', r.data.items.length === 8
  && r.data.items.some(i => i.name === '腳底+身體按摩 120分鐘' && i.durationMin === 120)
  && r.data.items.some(i => i.name === '身體按摩 35分鐘' && i.durationMin === 35)
  && r.data.workHours.source === 'profile');
r = await submit({ time: '22:00', phone: '0933555666' });
ok('鎖定時段送出被擋', r.status === 409 && r.data.error === 'conflict');
for (let i = 0; i < 5; i++) await submit({ date: addDays(today, 3 + i), time: '17:00', phone: '0944000111' });
r = await submit({ date: addDays(today, 10), time: '17:00', phone: '0944000111' });
ok('同電話限流', r.status === 429, JSON.stringify(r.data));

console.log('== 老師清單/自己輸入/未處理/標記 ==');
r = await call('/api/booking/teacher/list', { accessToken: 'tok-teacher' });
ok('清單+未處理數+鎖定', r.data.ok && r.data.unhandledCount >= 1 && r.data.locks.length === 1
  && r.data.bookings.some(b => b.source === 'guest' && b.phone === '0912345678'));
db.prepare(`INSERT INTO bookings (id,teacher_code,date,time,duration_min,item,guest_name,phone,source,status,created_at)
  VALUES ('bk-old-far','122',?,'19:00',90,'全身指壓 90 分','舊客人','0900000000','guest','pending',?)`)
  .run(addDays(today, 30), Date.now());
r = await call('/api/booking/teacher/list', { accessToken: 'tok-teacher' });
ok('舊格式+14天外未處理也在清單且紅點一致', r.data.bookings.some(b => b.id === 'bk-old-far' && b.item === '全身指壓 90 分')
  && r.data.unhandledCount === r.data.bookings.filter(b => b.status === 'pending').length,
  JSON.stringify({ n: r.data.unhandledCount, ids: r.data.bookings.map(b => b.id) }));
const pendingId = r.data.bookings.find(b => b.status === 'pending').id;
r = await call('/api/booking/teacher/add', { accessToken: 'tok-teacher', date: bookDay,
  time: '20:30', item: '身體按摩 70分鐘', name: '櫃台預約' });
ok('自己輸入（接近既有預約給警告）', r.data.ok && r.data.conflicts.length >= 1 && !!r.data.warning,
  JSON.stringify(r.data));
r = await call('/api/booking/teacher/handle', { accessToken: 'tok-teacher', id: pendingId });
ok('標記已處理', r.data.ok && r.data.status === 'handled');
r = await call('/api/booking/guest/my', { accessToken: 'tok-guest' });
ok('客人查詢自己預約（含本人電話供詳情頁）', r.data.ok && r.data.bookings.length >= 1
  && r.data.bookings[0].phone === '0912345678');
ok('LINE 查詢指令接手', await handleBookingLineEvent(env, lineEv('Uguest1', '我的預約')) === true
  && JSON.stringify(sent.line.at(-1)).includes('122'));

console.log('== TG Mini App initData HMAC ==');
async function makeInitData(botToken, userId, authDate) {
  const pairs = ['auth_date=' + authDate, 'query_id=AAtest',
    'user=' + JSON.stringify({ id: userId, first_name: 'T' })].sort();
  const hmac = async (key, msg) => {
    const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)));
  };
  const secret = await hmac(new TextEncoder().encode('WebAppData'), botToken);
  const hash = [...await hmac(secret, pairs.join('\n'))].map(b => b.toString(16).padStart(2, '0')).join('');
  const p = new URLSearchParams();
  p.set('query_id', 'AAtest'); p.set('user', JSON.stringify({ id: userId, first_name: 'T' }));
  p.set('auth_date', String(authDate)); p.set('hash', hash);
  return p.toString();
}
const initData = await makeInitData(env.TG_BOT_TOKEN, 555, Math.floor(Date.now() / 1000));
ok('initData 驗證通過', (await verifyTgInitData(env, initData)).ok === true);
ok('initData 竄改擋下', (await verifyTgInitData(env, initData.replace('555', '556'))).ok === false);
ok('initData 過期擋下', (await verifyTgInitData(env,
  await makeInitData(env.TG_BOT_TOKEN, 555, Math.floor(Date.now() / 1000) - 90000))).ok === false);
r = await call('/api/booking/teacher/list', { tgInitData: initData });
ok('Mini App initData 認老師', r.data.ok && r.data.code === '122', JSON.stringify(r.data).slice(0, 160));

console.log('== Rich Menu 客人切換（RM_GUEST 未填略過/有填切換）==');
ok('未填不切', sent.menu.length === 0);
env.RM_GUEST = 'richmenu-guest-test';
r = await call('/api/booking/guest/pair', { accessToken: 'tok-guest2', pairCode: pair });
ok('有填配對後切選單', r.data.ok && sent.menu.some(u => u.includes('Uguest2') && u.includes('richmenu-guest-test')));

console.log('== 確認碼 5 碼/前綴解析/舊碼相容/錯前綴 ==');
ok('parseLineCodeText 前綴與純數字',
  parseLineCodeText('確認碼 67996').kind === 'confirm' && parseLineCodeText('確認碼 67996').digits === '67996'
  && parseLineCodeText('綁定碼 678543').kind === 'bind' && parseLineCodeText('678543').kind === null
  && parseLineCodeText('確認碼６７９９６').digits === '67996');
r = await call('/api/booking/bind/line-code', { code: '122' });
ok('已綁其他設備產生確認碼 5 碼含前綴', r.data.ok && r.data.codeKind === 'confirm'
  && /^\d{5}$/.test(r.data.bindCode) && r.data.codeLabel === '確認碼'
  && r.data.pasteText === '確認碼 ' + r.data.bindCode && r.data.reclaim === true,
  JSON.stringify(r.data));
const confirmCode = r.data.bindCode;
ok('打錯前綴給人話提示且不消耗',
  await handleBookingLineEvent(env, lineEv('Uteacher122', '綁定碼 ' + confirmCode)) === true
  && JSON.stringify(sent.line.at(-1)).includes('這組是確認碼')
  && !db.prepare('SELECT used_at FROM bind_codes WHERE value=?').get(confirmCode).used_at);
ok('貼「確認碼 XXXXX」本人確認成功',
  await handleBookingLineEvent(env, lineEv('Uteacher122', '確認碼 ' + confirmCode)) === true
  && JSON.stringify(sent.line.at(-1)).includes('確認碼正確'));
ok('帶前綴查無回提示（不走 safety2）',
  await handleBookingLineEvent(env, lineEv('Uteacher122', '確認碼 00000')) === true
  && JSON.stringify(sent.line.at(-1)).includes('查無這組確認碼'));
db.prepare(`INSERT INTO bind_codes (value,alt_value,teacher_code,purpose,expires_at,used_at,created_at)
  VALUES ('654321',NULL,'124','line',?,NULL,?)`).run(Date.now() + 600000, Date.now());
ok('舊純數字 6 碼相容', await handleBookingLineEvent(env, lineEv('Uteacher124', '654321')) === true
  && db.prepare('SELECT line_uid FROM teacher_line WHERE teacher_code=?').get('124').line_uid === 'Uteacher124');

console.log('== TG-only：邀請不需 LINE 前置 / 新瀏覽器 TG 確認碼認領 ==');
r = await call('/api/booking/bind/tg-invite', { code: '124' });
ok('未綁 LINE 也可產生 TG 邀請', r.data.ok && !!r.data.url, JSON.stringify(r.data));
r = await call('/api/booking/bind/tg-device-code', { code: '124' });
ok('未綁 TG 不能傳設備確認碼', r.status === 409 && r.data.error === 'tg_not_bound', JSON.stringify(r.data));
const tgBefore = sent.tg.length;
r = await call('/api/booking/bind/tg-device-code', { code: '122' });
ok('已綁 TG 傳確認碼到老師 TG', r.data.ok && r.data.sent === true
  && sent.tg.length === tgBefore + 1 && /設備確認碼：\d{5}/.test(sent.tg.at(-1).text),
  JSON.stringify(r.data));
const devCode = sent.tg.at(-1).text.match(/設備確認碼：(\d{5})/)[1];
r = await call('/api/booking/bind/tg-device-verify', { code: '122', confirmCode: devCode === '00000' ? '11111' : '00000' });
ok('錯碼擋下', r.status === 400 && r.data.error === 'confirm_code_wrong', JSON.stringify(r.data));
r = await call('/api/booking/bind/tg-device-verify', { code: '122', confirmCode: '確認碼 ' + devCode });
ok('輸入正確認領設備發 syncToken', r.data.ok && r.data.deviceBound === true && !!r.data.syncToken,
  JSON.stringify(r.data));
const devToken = r.data.syncToken;
r = await call('/api/booking/bind/status', { code: '122', syncToken: devToken });
ok('認領後 bind/status deviceBound', r.data.ok && r.data.deviceBound === true && r.data.tgBound === true);
r = await call('/api/booking/bind/tg-device-verify', { code: '122', confirmCode: devCode });
ok('確認碼一次性不可重用', r.status === 409 && r.data.error === 'confirm_code_used', JSON.stringify(r.data));
db.prepare(`INSERT INTO bind_codes (value,alt_value,teacher_code,purpose,expires_at,used_at,created_at)
  VALUES ('tgdev:13579',NULL,'122','tg-device',?,NULL,?)`).run(Date.now() - 1000, Date.now() - 601000);
r = await call('/api/booking/bind/tg-device-verify', { code: '122', confirmCode: '13579' });
ok('過期確認碼擋下', r.status === 409 && r.data.error === 'confirm_code_expired', JSON.stringify(r.data));
r = await call('/api/booking/bind/line-code', { code: '122' });
ok('LINE 主動式認證入口保留（備份）', r.data.ok && !!r.data.pasteText, JSON.stringify(r.data));

console.log('== 上下工時段/已過灰/fallback/跨午夜撞期 ==');
ok('slotTimesFor 白天班每30分24格', slotTimesFor('09:00', '21:00').length === 24
  && slotTimesFor('09:00', '21:00')[0].label === '09:00'
  && slotTimesFor('09:00', '21:00').at(-1).label === '20:30');
ok('slotTimesFor 10-22 為 10:00..21:30', slotTimesFor('10:00', '22:00').length === 24
  && slotTimesFor('10:00', '22:00').at(-1).time === '21:30');
ok('slotTimesFor 跨午夜含24:00', slotTimesFor('17:00', '05:00').length === 24
  && slotTimesFor('17:00', '05:00').some(x => x.label === '24:00' && x.time === '00:00' && x.dayOffset === 1)
  && slotTimesFor('17:00', '05:00').at(-1).time === '04:30');
ok('absMin 跨午夜歸屬班別日', absMin(bookDay, '01:00', { workStart: '17:00', workEnd: '05:00' })
  === absMin(addDays(bookDay, 1), '01:00', { workStart: '09:00', workEnd: '21:00' }));
r = await call('/api/booking/guest?code=124&days=2', null, 'GET');
ok('無在店資訊 fallback 09~21', r.data.ok && r.data.workHours.source === 'fallback'
  && r.data.days[0].slots[0].label === '09:00' && r.data.days[0].slots.at(-1).label === '20:30' && r.data.days[0].slots.length === 24,
  JSON.stringify(r.data.workHours));
await env.DB.prepare("INSERT INTO personal_backups VALUES ('124',2026,'{\"workStart\":\"\",\"workEnd\":\"\"}',2,NULL)").run();
await env.DB.prepare("INSERT INTO personal_backups VALUES ('124',2025,'{\"workStart\":\"17:00\",\"workEnd\":\"05:00\"}',1,NULL)").run();
r = await call('/api/booking/guest?code=124&days=2', null, 'GET');
ok('最新 profile 空上下工時往舊筆找有效值', r.data.workHours.source === 'profile'
  && r.data.workHours.workStart === '17:00', JSON.stringify(r.data.workHours));
r = await call('/api/booking/guest?code=122&days=2', null, 'GET');
const todaySlots = r.data.days[0].slots;
ok('已過時間灰（past 且不可選）', todaySlots.filter(x => x.past).every(x => x.available === false)
  && todaySlots.some(x => x.dayOffset === 1 && x.past === false), JSON.stringify(todaySlots));
r = await submit({ date: addDays(today, 5), time: '01:00', item: '腳底按摩 40分鐘', phone: '0955000111' });
ok('跨午夜 01:00 可送（歸屬班別日）', r.data.ok, JSON.stringify(r.data));
r = await submit({ date: addDays(today, 5), time: '01:00', item: '身體按摩 35分鐘', phone: '0955000222' });
ok('跨午夜同格撞期', r.status === 409 && r.data.error === 'conflict');
r = await submit({ date: addDays(today, 6), time: '13:00', phone: '0955000333' });
ok('上下工外時間擋下', r.status === 400 && r.data.error === 'bad_time');
r = await submit({ date: addDays(today, 6), time: '18:00', item: '全身指壓 60 分', phone: '0955000444' });
ok('舊暫定項目擋下', r.status === 400 && r.data.error === 'bad_item');
r = await call('/api/booking/teacher/list', { accessToken: 'tok-teacher' });
ok('老師清單帶 slots/workHours/items', r.data.ok && r.data.slots.length === 24
  && r.data.workHours.workStart === '17:00' && r.data.items.length === 8);

console.log('== 名片預約按鈕門檻（設備+TG 都綁才附）/ 客人綁定檢查 ==');
ok('124 未綁設備未綁 TG bookingReady=false', (await teacherBookingReady(env, '124')).bookingReady === false);
r = await call('/api/booking/bind/status', { code: '124' });
ok('bind/status 124 bookingReady=false', r.data.bookingReady === false && r.data.tgBound === false);
r = await call('/api/booking/bind/status', { code: '122' });
ok('122 設備+TG 都綁 bookingReady=true', r.data.bookingReady === true
  && r.data.everDeviceBound === true && r.data.tgBound === true, JSON.stringify(r.data));
r = await call('/api/booking/guest/pair-check', { code: '122' });
ok('客人無身分 pair-check 未綁定', r.data.ok && r.data.paired === false);
r = await call('/api/booking/guest/pair-check', { code: '122', accessToken: 'tok-guest' });
ok('客人已配對（LINE）pair-check 已綁定', r.data.ok && r.data.paired === true);
r = await call('/api/booking/guest/submit', { code: '122', date: addDays(today, 7), time: '18:00',
  item: '腳底按摩 40分鐘', name: '未綁客人', phone: '0966000111' });
ok('未配對送預約被擋 need_pair', r.status === 403 && r.data.error === 'need_pair', JSON.stringify(r.data));
r = await call('/api/booking/guest/pair', { code: '124', pairCode: pair });
ok('配對碼不是這位老師擋下', r.status === 400 && r.data.error === 'pair_code_mismatch', JSON.stringify(r.data));
r = await call('/api/booking/guest/pair', { code: '122', pairCode: pair });
ok('綁定畫面輸入配對碼發裝置 token', r.data.ok && !!r.data.guestToken, JSON.stringify(r.data));
const guestToken = r.data.guestToken;
r = await call('/api/booking/guest/pair-check', { code: '122', guestToken });
ok('裝置 token pair-check 已綁定', r.data.ok && r.data.paired === true && r.data.via === 'device');
r = await call('/api/booking/guest/submit', { code: '122', date: addDays(today, 12), time: '18:00',
  item: '腳底按摩 40分鐘', name: '裝置客人', phone: '0966000222', guestToken });
ok('配對後裝置 token 可送預約', r.data.ok && !!r.data.id, JSON.stringify(r.data));


console.log('== 歡迎頁主動式認證：不先輸入編號/分流/衝突通知 ==');
db.prepare("INSERT INTO staff_codes VALUES ('126','龍山寺店',1,0)").run();
r = await call('/api/booking/onboard/line-code', {});
ok('不輸入編號直接產生綁定碼 6 碼帶前綴', r.data.ok && /^\d{6}$/.test(r.data.bindCode)
  && r.data.pasteText === '綁定碼 ' + r.data.bindCode && !!r.data.claimToken, JSON.stringify(r.data));
const obClaimBound = r.data.claimToken, obCodeBound = r.data.pasteText;
r = await call('/api/booking/onboard/claim', { claimToken: obClaimBound });
ok('貼碼前 claim pending', r.data.ok && r.data.state === 'pending');
ok('已綁 userId 貼碼', await handleBookingLineEvent(env, lineEv('Uteacher122', obCodeBound)) === true
  && JSON.stringify(sent.line.at(-1)).includes('已綁定 龍山寺店 122 號老師'));
r = await call('/api/booking/onboard/claim', { claimToken: obClaimBound });
ok('綁過照 LINE 登入流程帶編號+syncToken', r.data.ok && r.data.state === 'bound'
  && r.data.code === '122' && !!r.data.syncToken, JSON.stringify(r.data));
r = await call('/api/booking/onboard/claim', { claimToken: obClaimBound });
ok('claim 一次性：領取後暫存舊 token 失效', !r.data.ok && r.data.error === 'claim_not_found', JSON.stringify(r.data));
// 13 競態：webhook 已 consume 但 teacher_code 未寫入時 claim 回 pending，不回 bound 空編號
db.prepare("INSERT INTO s2_users VALUES ('Uteacher13','teacher','龍山寺店','13','')").run();
r = await call('/api/booking/onboard/line-code', {});
const obClaim13 = r.data.claimToken, obCode13 = r.data.bindCode;
db.prepare('UPDATE bind_codes SET used_at=? WHERE value=?').run(Date.now(), obCode13);
r = await call('/api/booking/onboard/claim', { claimToken: obClaim13 });
ok('webhook 處理中 claim pending（不回 bound 空編號）', r.data.ok && r.data.state === 'pending', JSON.stringify(r.data));
db.prepare("UPDATE bind_codes SET used_at=NULL WHERE value=?").run(obCode13);
const orderBefore13 = sent.order.length;
ok('13 已綁 userId 貼碼回覆', await handleBookingLineEvent(env, lineEv('Uteacher13', '綁定碼 ' + obCode13)) === true
  && JSON.stringify(sent.line.at(-1)).includes('已綁定 龍山寺店 13 號老師'));
ok('LINE 回覆先於 TG 通知（replyToken 不被 TG 拖慢）',
  sent.order.slice(orderBefore13).join(',') === 'line,tg', sent.order.slice(orderBefore13).join(','));
r = await call('/api/booking/onboard/claim', { claimToken: obClaim13 });
ok('13 claim 帶編號 bound', r.data.ok && r.data.state === 'bound' && r.data.code === '13', JSON.stringify(r.data));
r = await call('/api/booking/onboard/line-code', { code: '126' });
const obClaimNew = r.data.claimToken;
ok('未綁 userId 貼碼回覆含分店+編號認人', await handleBookingLineEvent(env, lineEv('UnewTeacher', r.data.pasteText)) === true
  && JSON.stringify(sent.line.at(-1)).includes('驗證完成（龍山寺店 126 號老師）')
  && JSON.stringify(sent.line.at(-1)).includes('填寫老師編號'));
r = await call('/api/booking/onboard/claim', { claimToken: obClaimNew });
ok('沒綁過進填表（發 onboardToken）', r.data.ok && r.data.state === 'unbound' && !!r.data.onboardToken,
  JSON.stringify(r.data));
const obTok = r.data.onboardToken;
r = await call('/api/booking/onboard/claim', { claimToken: obClaimNew });
ok('未綁 claim 一次性：領取後舊 token 失效', !r.data.ok && r.data.error === 'claim_not_found',
  JSON.stringify(r.data));
r = await call('/api/booking/onboard/bind', { onboardToken: obTok, code: '999', store: '' });
ok('新編號未選分店擋下且不建檔', r.status === 400 && r.data.error === 'store_required'
  && !db.prepare("SELECT code FROM staff_codes WHERE code='999'").get(), JSON.stringify(r.data));
r = await call('/api/booking/onboard/bind', { onboardToken: obTok, code: '125', store: '龍山寺店' });
ok('停用編號擋下', r.status === 403 && r.data.error === 'code_disabled');
r = await call('/api/booking/onboard/bind', { onboardToken: obTok, code: '122', store: '龍山寺店' });
ok('已啟用已綁 LINE 衝突擋下不放行', r.status === 409 && r.data.error === 'code_conflict'
  && r.data.message === '這個編號已經啟用，且已綁定 LINE 帳號。如果是你本人，請按此聯絡主管處理。'
  && db.prepare('SELECT line_uid FROM teacher_line WHERE teacher_code=?').get('122').line_uid === 'Uteacher122',
  JSON.stringify(r.data));
const tgConflictBefore = sent.tg.length;
r = await call('/api/booking/onboard/conflict-notify', { onboardToken: obTok, code: '122' });
ok('衝突 TG 通知 122 附編號/名稱/時間', r.data.ok && r.data.notified === true && r.data.notifyCode === '122'
  && sent.tg.length === tgConflictBefore + 1 && String(sent.tg.at(-1).chat_id) === '555'
  && sent.tg.at(-1).text.includes('申請編號：122') && sent.tg.at(-1).text.includes('申請人小明')
  && /時間：\d{4}-\d{2}-\d{2}/.test(sent.tg.at(-1).text), JSON.stringify(r.data));
r = await call('/api/booking/onboard/conflict-notify', { onboardToken: obTok, code: '122' });
ok('衝突通知限流防重複', r.status === 429 && sent.tg.length === tgConflictBefore + 1);
r = await call('/api/booking/onboard/bind', { onboardToken: obTok, code: '126', store: '龍山寺店' });
ok('填表送出編號與 userId 綁一起', r.data.ok && r.data.code === '126' && !!r.data.syncToken
  && db.prepare('SELECT line_uid FROM teacher_line WHERE teacher_code=?').get('126').line_uid === 'UnewTeacher',
  JSON.stringify(r.data));
r = await call('/api/booking/onboard/bind', { onboardToken: obTok, code: '126', store: '龍山寺店' });
ok('onboardToken 一次性不可重用', r.status === 404 && r.data.error === 'onboard_not_found');


console.log('== 歡迎頁 LINE 登入 lookup：已綁帶編號/未綁填表/假 token 擋 ==');
r = await call('/api/booking/onboard/line-lookup', { accessToken: 'tok-teacher' });
ok('LINE 已登入且已綁 122 帶編號+syncToken', r.data.ok && r.data.state === 'bound'
  && r.data.code === '122' && !!r.data.syncToken && !!r.data.onboardToken, JSON.stringify(r.data));
const lkTok = r.data.onboardToken;
ok('帶出編號一併帶存檔資料（備份 profile 上下工/店別）', r.data.profile
  && r.data.profile.store === '龍山寺店' && r.data.profile.workStart === '17:00'
  && r.data.profile.workEnd === '05:00', JSON.stringify(r.data.profile));
r = await call('/api/booking/onboard/profile', { accessToken: 'tok-teacher', code: '122' });
ok('暫存恢復取存檔資料（已驗證身分）', r.data.ok && r.data.code === '122'
  && r.data.profile && r.data.profile.workStart === '17:00', JSON.stringify(r.data));
r = await call('/api/booking/onboard/profile', { accessToken: 'tok-teacher', code: '196' });
ok('指定編號與綁定不符不外洩他人存檔', r.data.ok && r.data.profile === null, JSON.stringify(r.data));
r = await call('/api/booking/onboard/profile', { code: '122' });
ok('只打編號無身分查不到存檔資料', r.data.ok && r.data.profile === null, JSON.stringify(r.data));
db.prepare("INSERT INTO staff_codes VALUES ('127','龍山寺店',1,0)").run();
r = await call('/api/booking/onboard/bind', { onboardToken: lkTok, code: '127', store: '龍山寺店' });
ok('已綁 userId 改填別編號被擋', r.status === 409 && r.data.error === 'uid_already_bound', JSON.stringify(r.data));
r = await call('/api/booking/onboard/line-lookup', { accessToken: 'tok-guest' });
ok('LINE 已登入未綁進填表（發 onboardToken）', r.data.ok && r.data.state === 'unbound' && !!r.data.onboardToken,
  JSON.stringify(r.data));
r = await call('/api/booking/onboard/bind', { onboardToken: r.data.onboardToken, code: '999', store: '古亭店' });
ok('新老師編號自動加入 staff_codes 並綁定', r.data.ok && r.data.code === '999' && r.data.store === '古亭店'
  && db.prepare("SELECT store,active FROM staff_codes WHERE code='999'").get().store === '古亭店'
  && db.prepare("SELECT store,active FROM staff_codes WHERE code='999'").get().active === 1
  && db.prepare('SELECT line_uid FROM teacher_line WHERE teacher_code=?').get('999').line_uid === 'Uguest1',
  JSON.stringify(r.data));
r = await call('/api/booking/onboard/line-lookup', { accessToken: 'tok-fake' });
ok('假/過期 token 不假登入擋下', r.status === 401 && r.data.error === 'line_verify_failed', JSON.stringify(r.data));
r = await call('/api/booking/onboard/line-lookup', {});
ok('無 token 擋下', r.status === 401, JSON.stringify(r.data));


console.log('== 綁定進度 log：記錄/去重/彙總/權限 ==');
db.exec(`CREATE TABLE s2_mgrs (lineUserId TEXT, level TEXT, store TEXT);
INSERT INTO s2_mgrs VALUES ('Uteacher122','經理','龍山寺店');
INSERT INTO s2_mgrs VALUES ('Uteacher196','副理','古亭店');`);
r = await call('/api/booking/bind-progress/log', { code: '124', flow: 'popup', step: 'shown', event: 'enter', env: 'ios-chrome' });
ok('進度 log 寫入（lazy 建表）', r.data.ok && !r.data.deduped, JSON.stringify(r.data));
r = await call('/api/booking/bind-progress/log', { code: '124', flow: 'popup', step: 'shown', event: 'enter', env: 'ios-chrome' });
ok('同一步 60 秒去重', r.data.ok && r.data.deduped === true);
db.prepare('UPDATE bind_progress_log SET created_at=created_at-120000').run();
for (let i = 0; i < 3; i++) {
  await call('/api/booking/bind-progress/log', { code: '124', flow: 'popup', step: 'shown', event: 'enter', env: 'ios-chrome' });
  db.prepare('UPDATE bind_progress_log SET created_at=created_at-120000 WHERE code=?').run('124');
}
await call('/api/booking/bind-progress/log', { code: '238', flow: 'tg', step: 'joined', event: 'enter', env: 'ios-safari' });
r = await call('/api/booking/bind-progress/log', { code: '124', flow: 'popup;DROP', step: 'x' });
ok('非法 flow 擋下', r.status === 400);
r = await call('/api/booking/bind-progress/summary', { accessToken: 'tok-guest' });
ok('非主管看不到彙總', r.status === 403, JSON.stringify(r.data));
r = await call('/api/booking/bind-progress/summary', { accessToken: 'tok-teacher' });
const t124 = (r.data.teachers || []).find(x => x.code === '124');
ok('主管彙總本店目前步+循環', r.data.ok && t124 && t124.flow === 'popup' && t124.step === 'shown'
  && t124.loops.some(l => l.step === 'popup/shown' && l.count >= 4)
  && !(r.data.teachers || []).some(x => x.code === '238'), JSON.stringify(r.data.teachers));
ok('彙總不含綁定碼/claim', !JSON.stringify(r.data).includes('claim'));
db.prepare('INSERT INTO personal_backups VALUES (?,?,?,?,?)').run('124',2026,null,Date.now(),null);
r = await call('/api/booking/bind-progress/summary', { accessToken: 'tok-teacher' });
const t124b = (r.data.teachers || []).find(x => x.code === '124');
ok('彙總分開備份上傳與綁定步（已上傳未綁）', t124b && t124b.stepNo === 1
  && t124b.backup && t124b.backup.exists === true && t124b.backup.bound === false
  && !JSON.stringify(t124b.backup).includes('Uteacher'), JSON.stringify(t124b));
ok('彙總軌跡舊→新排序', t124.recent.length >= 2
  && t124.recent.every((e, i, a) => i === 0 || a[i - 1].at <= e.at), JSON.stringify(t124.recent));
ok('彙總帶第幾步與循環步號', t124.stepNo === 1 && t124.loops.some(l => l.stepNo === 1) && r.data.currentSteps.some(x => x.stepNo === 1), JSON.stringify(t124));
// index 在 Safari/PWA 無 LIFF accessToken：已認領設備靠編號+syncToken 也要能載入
db.prepare('INSERT INTO sync_tokens VALUES (?,?,?,?,?,?)')
  .run(sha256CreateHash('sha256').update('sync-122').digest('hex'), '122', 'Uteacher122', 'test', Date.now(), Date.now());
r = await call('/api/booking/bind-progress/summary', { code: '122', syncToken: 'sync-122' });
ok('無 accessToken 已認領設備 syncToken 可載入彙總', r.data.ok
  && (r.data.teachers || []).some(x => x.code === '124'), JSON.stringify(r.data));
r = await call('/api/booking/bind-progress/summary', { code: '122' });
ok('未認領設備明確提示先認領', r.status === 401 && r.data.error === 'login_required'
  && r.data.message.includes('認領此設備'), JSON.stringify(r.data));
r = await call('/api/booking/bind-progress/summary', { code: '124', syncToken: 'sync-122' });
ok('syncToken 與編號不符擋下', r.status === 401, JSON.stringify(r.data));

console.log('== TG 事件通知：綁定一次/上傳每日去重 ==');
const adminTg = () => sent.tg.filter(m => String(m.chat_id) === '999');
ok('122 LINE+通知APP綁定各通知管理者一次', adminTg().filter(m => m.text.includes('老師編號：122')).length === 2
  && adminTg().some(m => m.text.includes('事件：LINE 綁定完成'))
  && adminTg().some(m => m.text.includes('事件：通知APP綁定完成'))
  && adminTg().every(m => /時間：\d{4}-\d{2}-\d{2}/.test(m.text)), JSON.stringify(adminTg()));
ok('126 填表綁定通知管理者', adminTg().some(m => m.text.includes('老師編號：126')
  && m.text.includes('完成綁定')));
ok('LINE 綁定通知附搬家進度與未綁清單', adminTg().some(m => m.text.includes('老師編號：126')
  && m.text.includes('搬家綁定進度（龍山寺店）：100%（3/3人）') && m.text.includes('未綁定（龍山寺店）：無')
  && !m.text.includes('196')),
  JSON.stringify(adminTg().filter(m => m.text.includes('老師編號：126'))));
ok('通知APP綁定通知不附搬家進度', adminTg().filter(m => m.text.includes('事件：通知APP綁定完成'))
  .every(m => !m.text.includes('搬家綁定進度')));
ok('完成綁定通知附分店名稱', adminTg().some(m => m.text.includes('老師編號：126')
  && m.text.includes('分店：龍山寺店')), JSON.stringify(adminTg().filter(m => m.text.includes('老師編號：126'))));
db.prepare("INSERT INTO staff_codes VALUES ('028','龍山寺店',1,0)").run();
const progLines = await migrationProgressLines(env);
ok('查不到店別才全店並註明、分母去重正規化未綁排序', progLines[0] === '搬家綁定進度（全店，查不到分店）：63%（5/8人）'
  && progLines[1] === '未綁定（全店，查不到分店）：28、127、196', JSON.stringify(progLines));
const gutingLines = await migrationProgressLines(env, '古亭店');
ok('古亭進度只算古亭編號不附全店清單', gutingLines[0] === '搬家綁定進度（古亭店）：50%（1/2人）'
  && gutingLines[1] === '未綁定（古亭店）：196', JSON.stringify(gutingLines));
db.prepare("DELETE FROM staff_codes WHERE code='028'").run();
const beforeBind = adminTg().length;
ok('同老師同綁定重複不通知', await notifyAdminEvent(env, '122', 'bind-line', 'LINE 綁定完成') === false
  && adminTg().length === beforeBind);
const beforeUpOther = adminTg().length;
ok('其他老師存檔上傳不通知（只發搬家綁定）', await notifyAdminEvent(env, '124', 'upload', '備份上傳完成（首次上傳）') === false
  && adminTg().length === beforeUpOther
  && !db.prepare("SELECT key FROM tg_event_notify WHERE key LIKE 'upload:124:%'").get());
ok('122 存檔上傳通知管理者', await notifyAdminEvent(env, '122', 'upload', '備份上傳完成（首次上傳）') === true
  && adminTg().at(-1).text.includes('完成上傳') && adminTg().at(-1).text.includes('老師編號：122')
  && !adminTg().at(-1).text.includes('搬家綁定進度'));
const beforeUp = adminTg().length;
ok('122 同日上傳去重不洗版', await notifyAdminEvent(env, '122', 'upload', '備份上傳完成') === false
  && adminTg().length === beforeUp);
db.prepare("UPDATE tg_event_notify SET key='upload:122:2000-01-01' WHERE key LIKE 'upload:122:%'").run();
ok('122 隔日上傳再通知', await notifyAdminEvent(env, '122', 'upload', '備份上傳完成（今日首次通知）') === true);

console.log('== 待審核 TG 通知主管/管理者 ==');
db.exec("INSERT OR IGNORE INTO teacher_tg (teacher_code,tg_chat_id,tg_user_id,bound_at) VALUES ('195','556','tg195',1)");
const pendOpts = { uid: 'UnewGuting', kind: 'account', code: '777', store: '古亭店', roleLabel: '老師',
  extra: '所填主管編號：196', mgrCodes: ['195', '9999'], url: 'https://liff.line.me/x?s2=staff' };
const beforePend = sent.tg.length;
ok('待審核通知管理者+已綁TG主管', await notifyPendingReview(env, pendOpts) === true
  && sent.tg.slice(beforePend).some(m => String(m.chat_id) === '999' && m.text.includes('帳號待審核') && m.text.includes('古亭店 777') && m.text.includes('s2=staff'))
  && sent.tg.slice(beforePend).some(m => String(m.chat_id) === '556'));
const beforePend2 = sent.tg.length;
ok('同申請人同日重複送出去重', await notifyPendingReview(env, pendOpts) === false && sent.tg.length === beforePend2);
ok('主管申請待審核另通知', await notifyPendingReview(env, { ...pendOpts, kind: 'mgr', extra: '申請職級：副理' }) === true
  && sent.tg.at(-1).text.includes('主管設定申請待審核'));

console.log('== 196 型漏發：s2 已知 uid 回填綁定通知/補發 ==');
// 已回填完成但未通知（196 現況）：teacher_line 近期 bound_at、無去重 key
db.prepare("INSERT INTO teacher_line (teacher_code,line_uid,bound_at) VALUES ('196','Uteacher196',?)")
  .run(Date.now());
db.prepare("INSERT INTO bind_progress_log (code,flow,step,event,env,created_at) VALUES ('196','popup','done','done','ios-safari-pwa',?)").run(Date.now());
const before196 = adminTg().length;
r = await call('/api/booking/bind/status', { code: '196', env: 'other-other' });
ok('196 已綁未通知 status 補發一次（附古亭店、進度、環境 ios/pwa）', r.data.backupBound === true
  && adminTg().length === before196 + 1
  && adminTg().at(-1).text.includes('老師編號：196')
  && adminTg().at(-1).text.includes('分店：古亭店')
  && adminTg().at(-1).text.includes('搬家綁定進度（古亭店）：100%（2/2人）')
  && adminTg().at(-1).text.includes('未綁定（古亭店）：無')
  && !adminTg().at(-1).text.includes('122')
  && adminTg().at(-1).text.includes('環境：ios/pwa'), JSON.stringify(adminTg().slice(before196)));
r = await call('/api/booking/bind/status', { code: '196' });
ok('196 補發後去重不重發', adminTg().length === before196 + 1);
// 未來 s2 已知 uid 者：主動式認證貼碼回填 transition 即通知
db.exec(`INSERT INTO s2_users VALUES ('Uteacher197','teacher','古亭店','197','');
INSERT INTO staff_codes VALUES ('197','古亭店',1,0);`);
db.prepare("INSERT INTO bind_progress_log (code,flow,step,event,env,created_at) VALUES ('197','popup','active-auth','enter','ios-chrome',?)").run(Date.now());
r = await call('/api/booking/onboard/line-code', {});
const before197 = adminTg().length;
await handleBookingLineEvent(env, lineEv('Uteacher197', r.data.pasteText));
ok('s2 已知 uid 貼碼回填即通知完成綁定（環境取進度 log ios/chrome）', adminTg().length === before197 + 1
  && adminTg().at(-1).text.includes('老師編號：197')
  && adminTg().at(-1).text.includes('事件：LINE 綁定完成')
  && adminTg().at(-1).text.includes('環境：ios/chrome'), JSON.stringify(adminTg().slice(before197)));
r = await call('/api/booking/bind/status', { code: '197' });
ok('197 之後 status 不重複通知', r.data.backupBound === true && adminTg().length === before197 + 1);

// 122 型：s2 已知 uid、備份未綁，LINE 內帶 accessToken 查 status 自動回填
r = await call('/api/booking/bind/status', { code: '122', accessToken: 'tok-teacher', env: 'ios-line' });
ok('122 s2 uid 相符 status 自動回填 backupBound=true', r.data.backupBound === true, JSON.stringify(r.data));
db.exec("INSERT INTO staff_codes VALUES ('198','古亭店',1,0)");
r = await call('/api/booking/bind/status', { code: '198', accessToken: 'tok-teacher' });
ok('uid 與編號 s2 登記不符不自動綁', r.data.backupBound === false, JSON.stringify(r.data));

db.prepare('INSERT INTO sync_tokens VALUES (?,?,?,?,?,?)')
  .run(sha256CreateHash('sha256').update('tok-sync-198').digest('hex'), '198', 'Uteacher198', '', Date.now(), Date.now());
db.exec("INSERT INTO personal_backups VALUES ('198',2026,NULL,1,NULL)");
r = await call('/api/booking/bind/status', { code: '198', syncToken: 'tok-sync-198' });
ok('設備 syncToken 已綁+已上傳 status 自動回填 backupBound=true', r.data.backupBound === true, JSON.stringify(r.data));

// index 使用統計（p63）：開啟記錄裝置、一般只看數字、主管展開本店明細
r = await call('/api/booking/usage/open', { code: '122', browser: 'Safari', screenW: 390, screenH: 844, dpr: 3, env: 'ios-safari', theme: 'classic', themeDefault: false });
ok('usage/open 記錄開啟', r.data.ok === true);
r = await call('/api/booking/usage/open', { code: '122', browser: 'Safari', screenW: 390, screenH: 844 });
ok('usage/open 60 秒內去重', r.data.deduped === true);
r = await call('/api/booking/usage/open', { code: '196', browser: 'Chrome', screenW: 360, screenH: 800, dpr: 3, env: 'android-chrome' });
ok('usage/open 196 記錄', r.data.ok === true);
r = await call('/api/booking/usage/stats', { code: '196' });
ok('一般老師只看今日/昨日數字無明細', r.data.mgr === false && r.data.today.pv === 2 && r.data.today.uv === 2 && !r.data.stores, JSON.stringify(r.data));
r = await call('/api/booking/usage/stats', { code: '122', accessToken: 'tok-teacher' });
ok('主管展開本店明細含裝置', r.data.mgr === true && r.data.scopeStore === '龍山寺店'
  && r.data.day.pv === 1 && r.data.stores.length === 1 && r.data.stores[0].people[0].code === '122'
  && r.data.stores[0].people[0].screenW === 390 && r.data.stores[0].people[0].theme === 'classic'
  && r.data.stores[0].people[0].themeDefault === false && r.data.hoursDay.length === 24
  && Array.isArray(r.data.days), JSON.stringify(r.data).slice(0, 400));

// 啟動漏斗：卡登入/填表/進主畫面人數（裝置匿名 ID）
r = await call('/api/booking/startup/log', { deviceId: 'dev-aaaa1111', stage: 'login', env: 'ios-safari' });
ok('startup/log 登入階段', r.data.ok === true);
r = await call('/api/booking/startup/log', { deviceId: 'dev-aaaa1111', stage: 'login' });
ok('startup/log 同階段去重', r.data.deduped === true);
await call('/api/booking/startup/log', { deviceId: 'dev-bbbb2222', stage: 'login' });
await call('/api/booking/startup/log', { deviceId: 'dev-bbbb2222', stage: 'form' });
await call('/api/booking/startup/log', { deviceId: 'dev-cccc3333', stage: 'login' });
await call('/api/booking/startup/log', { deviceId: 'dev-cccc3333', stage: 'form' });
await call('/api/booking/startup/log', { deviceId: 'dev-cccc3333', stage: 'main', code: '122' });
r = await call('/api/booking/startup/log', { deviceId: 'x', stage: 'bogus' });
ok('startup/log 擋壞參數', r.data.ok === false);
r = await call('/api/booking/usage/stats', { code: '122', accessToken: 'tok-teacher' });
ok('漏斗卡住人數 login1/form1/main1 到達 3/2/1', r.data.funnel
  && r.data.funnel.current.login === 1 && r.data.funnel.current.form === 1
  && r.data.funnel.current.main === 1 && r.data.funnel.reached.login === 3
  && r.data.funnel.reached.form === 2 && r.data.funnel.reached.main === 1
  && r.data.funnel.today.main === 1, JSON.stringify(r.data.funnel));
r = await call('/api/booking/usage/stats', { code: '196' });
ok('一般老師看不到漏斗明細', r.data.mgr === false && !r.data.funnel);


console.log('== 老點預約開關 ==');
r = await call('/api/booking/bind/status', { code: '122' });
ok('預設開放 bookingEnabled=true', r.data.bookingEnabled === true, JSON.stringify(r.data));
r = await call('/api/booking/teacher/booking-enabled', { code: '124', enabled: false });
ok('未完成綁定不能切開關', r.data.ok === false, JSON.stringify(r.data));
r = await call('/api/booking/teacher/booking-enabled', { accessToken: 'tok-teacher', enabled: false });
ok('完成綁定可關閉', r.data.ok && r.data.bookingEnabled === false, JSON.stringify(r.data));
r = await call('/api/booking/guest/pair-check', { code: '122', accessToken: 'tok-guest' });
ok('關閉後 pair-check 帶 bookingEnabled=false', r.data.bookingEnabled === false && r.data.message === '未開放預約', JSON.stringify(r.data));
r = await call('/api/booking/guest?code=122&days=4', null, 'GET');
ok('關閉後客人頁未開放且不露時段', r.data.bookingEnabled === false && r.data.days.length === 0 && r.data.message === '未開放預約', JSON.stringify(r.data));
r = await call('/api/booking/guest/submit', { code: '122', date: addDays(today, 9), time: '18:00',
  item: '腳底按摩 40分鐘', name: '已配對客人', phone: '0966000333', accessToken: 'tok-guest' });
ok('關閉後已配對也擋 booking_closed', r.status === 403 && r.data.error === 'booking_closed', JSON.stringify(r.data));
r = await call('/api/booking/teacher/booking-enabled', { accessToken: 'tok-teacher', enabled: true });
ok('可重新開放', r.data.ok && r.data.bookingEnabled === true, JSON.stringify(r.data));
r = await call('/api/booking/guest?code=122&days=2', null, 'GET');
ok('重新開放客人頁正常', r.data.bookingEnabled === true && r.data.days.length === 2, JSON.stringify(r.data).slice(0,200));


console.log('== Discord 通知（callback/私人頻道/預約通知） ==');
r = await call('/api/booking/bind/discord-invite', { code: '122' });
ok('綁定自己改 Discord：未綁者編號即可產生專屬連結', r.data.ok && r.data.url.includes('state=dc_122_'), JSON.stringify(r.data));
r = await call('/api/booking/bind/discord-invite', { code: '122', accessToken: 'tok-teacher' });
ok('專屬邀請連結附 state 參數與 guilds.join', r.data.ok
  && r.data.url.includes('client_id=app123') && r.data.url.includes('guilds.join')
  && r.data.url.includes('state=dc_122_'), JSON.stringify(r.data));
const dcState = decodeURIComponent(r.data.url.split('state=')[1]);
{
  const req = new Request('https://app.massage122-tw.workers.dev/api/discord/callback?code=authcode&state=' + encodeURIComponent(dcState));
  const resp = await handleBooking(req, env, { waitUntil: p => p }, new URL(req.url));
  const html = await resp.text();
  ok('callback 綁定完成頁', resp.status === 200 && html.includes('Discord 綁定完成') && html.includes('122-通知頻道'), html.slice(0, 200));
}
ok('私人頻道建立且 @everyone 不可見', sent.dcChannels.some(c => c.name === '122-通知頻道'
  && c.permission_overwrites.some(o => o.id === 'guild123' && o.deny === '1024')
  && c.permission_overwrites.some(o => o.id === 'dcuser122')), JSON.stringify(sent.dcChannels));
ok('共同頻道建立', ['公告', '問題回報', '我有問題', '綜合大廳']
  .every(n => sent.dcChannels.some(c => c.name === n)), JSON.stringify(sent.dcChannels.map(c => c.name)));
ok('更新記錄全員可見不可討論', sent.dcChannels.some(c => c.name === '更新記錄'
  && c.permission_overwrites.some(o => o.id === 'guild123'
    && o.allow === String(1024 | 65536) && o.deny === '2048')), JSON.stringify(sent.dcChannels));
ok('4 店討論區建立且只給該店身分組看', ['龍山寺討論區', '東門討論區', '古亭討論區', '公館討論區']
  .every(n => sent.dcChannels.some(c => c.name === n
    && c.permission_overwrites.some(o => o.id === 'guild123' && o.deny === '1024')
    && c.permission_overwrites.some(o => o.id.startsWith('role-') && o.type === 0))),
  JSON.stringify(sent.dcChannels));
ok('主管給本店＋主管身分組', sent.dcRoleAssign.some(x => x.startsWith('PUT') && x.includes('dcuser122') && x.includes('role-龍山寺店'))
  && sent.dcRoleAssign.some(x => x.startsWith('PUT') && x.includes('dcuser122') && x.includes('role-主管')), JSON.stringify(sent.dcRoleAssign));
ok('主管人員提供意見討論區建立且只給主管身分組看', sent.dcChannels.some(c => c.name === '主管人員提供意見討論區'
  && c.permission_overwrites.some(o => o.id === 'guild123' && o.deny === '1024')
  && c.permission_overwrites.some(o => o.id === 'role-主管' && o.type === 0)), JSON.stringify(sent.dcChannels));
ok('暱稱店家編號職稱', sent.dcNick.some(n => n.nick === '龍山寺 122 經理'), JSON.stringify(sent.dcNick));
ok('分店/主管類別建立', ['分店', '主管'].every(n =>
  sent.dcChannels.some(c => c.name === n && c.type === 4)), JSON.stringify(sent.dcChannels.map(c => c.name)));
ok('分店討論區在分店類別下', ['龍山寺討論區', '東門討論區', '古亭討論區', '公館討論區']
  .every(n => sent.dcChannels.some(c => c.name === n && c.parent_id === 'ch-分店')),
  JSON.stringify(sent.dcChannels));
ok('主管頻道在主管類別下', sent.dcChannels.some(c =>
  c.name === '主管人員提供意見討論區' && c.parent_id === 'ch-主管'), JSON.stringify(sent.dcChannels));
ok('各店主管討論區建立且只給該店主管身分組看',
  ['龍山寺主管討論區', '東門主管討論區', '古亭主管討論區', '公館主管討論區']
  .every(n => sent.dcChannels.some(c => c.name === n && c.parent_id === 'ch-主管'
    && c.permission_overwrites.some(o => o.id === 'guild123' && o.deny === '1024')
    && c.permission_overwrites.some(o => o.id === 'role-' + n.replace('討論區', '') && o.type === 0))),
  JSON.stringify(sent.dcChannels));
ok('122 給龍山寺主管身分組、不給古亭主管', sent.dcRoleAssign.some(x =>
  x.startsWith('PUT') && x.includes('dcuser122') && x.includes('role-龍山寺主管'))
  && sent.dcRoleAssign.some(x => x.startsWith('DELETE') && x.includes('dcuser122')
    && x.includes('role-古亭主管')), JSON.stringify(sent.dcRoleAssign));
ok('歡迎訊息發私人頻道', sent.dc.some(m => m.url.includes('ch-122-通知頻道')
  && m.body.content.includes('綁定完成')), JSON.stringify(sent.dc));
{
  const req = new Request('https://app.massage122-tw.workers.dev/api/discord/callback?code=authcode&state=' + encodeURIComponent(dcState));
  const resp = await handleBooking(req, env, { waitUntil: p => p }, new URL(req.url));
  ok('state 一次性重用被擋', (await resp.text()).includes('已使用過'));
}
r = await call('/api/booking/bind/status', { code: '122', accessToken: 'tok-teacher' });
ok('status 帶 discordBound', r.data.discordBound === true && r.data.discordChannel === '122-通知頻道', JSON.stringify(r.data));
const dcBefore = sent.dc.length;
r = await call('/api/booking/guest/submit', { code: '122', date: addDays(today, 13), time: '18:00',
  item: '腳底按摩 40分鐘', name: '已配對客人', phone: '0966000444', accessToken: 'tok-guest' });
ok('客人預約送出並通知 Discord 私人頻道', r.data.ok && sent.dc.length === dcBefore + 1
  && sent.dc.at(-1).body.content.includes('新預約需求')
  && sent.dc.at(-1).body.content.includes('<@dcuser122>'), JSON.stringify(sent.dc.at(-1)));
r = await call('/api/health/discord', null, 'GET');
ok('health/discord 設定齊全', r.data.configured === true && r.data.botOk === true && r.data.guildOk === true, JSON.stringify(r.data));
ok('首次 health 先建頻道並在更新記錄發伺服器建立通知', r.data.setup && r.data.setup.done === true
  && r.data.setup.postedTo === '更新記錄'
  && sent.dc.some(m => m.url.includes('ch-更新記錄') && m.body.content.includes('伺服器建立通知')),
  JSON.stringify(r.data.setup));
{
  const dcN = sent.dc.length;
  r = await call('/api/health/discord', null, 'GET');
  ok('第二次 health 不重複發通知', r.data.setup.done === true && sent.dc.length === dcN,
    JSON.stringify(r.data.setup));
}
r = await call('/api/discord/setup-channels', {});
ok('非管理者不能觸發建頻道', r.status === 403, JSON.stringify(r.data));
env.ADMIN_TOKEN = 'adm-test';
r = await call('/api/discord/setup-channels', { adminToken: 'adm-test', announce: '測試更新一筆' });
ok('管理者觸發建頻道並發更新記錄', r.data.ok === true && r.data.postedTo === '更新記錄'
  && r.data.channels.includes('更新記錄') && r.data.channels.includes('龍山寺討論區')
  && sent.dc.at(-1).body.content === '測試更新一筆', JSON.stringify(r.data));

// 主管 196（古亭副理）：暱稱加職稱＋主管身分組進主管人員提供意見討論區
r = await call('/api/booking/bind/discord-invite', { code: '196', accessToken: 'tok-196' });
ok('主管專屬邀請連結', r.data.ok && r.data.url.includes('state=dc_196_'), JSON.stringify(r.data));
{
  const st196 = decodeURIComponent(r.data.url.split('state=')[1]);
  const req = new Request('https://app.massage122-tw.workers.dev/api/discord/callback?code=mgrcode&state=' + encodeURIComponent(st196));
  const resp = await handleBooking(req, env, { waitUntil: p => p }, new URL(req.url));
  ok('主管 callback 完成', resp.status === 200 && (await resp.text()).includes('196-通知頻道'));
}
ok('主管暱稱店家編號職稱', sent.dcNick.some(n => n.nick === '古亭 196 副理'), JSON.stringify(sent.dcNick));
ok('主管給主管身分組＋本店身分組', sent.dcRoleAssign.some(x => x.startsWith('PUT') && x.includes('dcuser196') && x.includes('role-主管'))
  && sent.dcRoleAssign.some(x => x.startsWith('PUT') && x.includes('dcuser196') && x.includes('role-古亭店')), JSON.stringify(sent.dcRoleAssign));
ok('196 給古亭主管身分組、不給龍山寺主管', sent.dcRoleAssign.some(x =>
  x.startsWith('PUT') && x.includes('dcuser196') && x.includes('role-古亭主管'))
  && sent.dcRoleAssign.some(x => x.startsWith('DELETE') && x.includes('dcuser196')
    && x.includes('role-龍山寺主管')), JSON.stringify(sent.dcRoleAssign));

// 綁定自己改 Discord 全流程（124 未綁設備）：邀請→callback→私人頻道確認碼認領
r = await call('/api/booking/bind/discord-invite', { code: '124' });
ok('124 未綁設備可產生 Discord 專屬連結', r.data.ok && r.data.url.includes('state=dc_124_'), JSON.stringify(r.data));
{
  const st124 = decodeURIComponent(r.data.url.split('state=')[1]);
  const req = new Request('https://app.massage122-tw.workers.dev/api/discord/callback?code=code124&state=' + encodeURIComponent(st124));
  const resp = await handleBooking(req, env, { waitUntil: p => p }, new URL(req.url));
  ok('124 callback 綁定完成', resp.status === 200 && (await resp.text()).includes('124-通知頻道'));
}
r = await call('/api/booking/bind/discord-invite', { code: '124' });
ok('已綁 Discord 無身分不能換綁', r.status === 409 && r.data.error === 'already_bound', JSON.stringify(r.data));
r = await call('/api/booking/bind/discord-device-code', { code: '124' });
ok('確認碼傳到 Discord 私人頻道', r.data.ok && sent.dc.at(-1).url.includes('ch-124-通知頻道')
  && sent.dc.at(-1).body.content.includes('設備確認碼'), JSON.stringify(r.data));
const dcDevCode = (sent.dc.at(-1).body.content.match(/設備確認碼：(\d{5})/) || [])[1];
r = await call('/api/booking/bind/discord-device-verify', { code: '124', confirmCode: dcDevCode === '00000' ? '11111' : '00000' });
ok('Discord 確認碼錯誤被擋', r.data.ok === false, JSON.stringify(r.data));
r = await call('/api/booking/bind/discord-device-verify', { code: '124', confirmCode: dcDevCode });
ok('Discord 確認碼認領設備發 syncToken', r.data.ok && r.data.deviceBound === true && !!r.data.syncToken, JSON.stringify(r.data));
r = await call('/api/booking/bind/status', { code: '124' });
ok('124 Discord+設備 bookingReady=true', r.data.discordBound === true && r.data.bookingReady === true, JSON.stringify(r.data));

// 老師自建官方帳號（Rich Menu p66-v4 / 歡迎詞 p67-v5 / ack 記錄）
console.log('== 自建官方帳號介接 ==');
ok('歡迎詞 5 泡泡＋quick reply', oaWelcomeMessages('小王').length === 5
  && oaWelcomeMessages('小王')[0].text.includes('小王您好')
  && oaWelcomeMessages('小王')[4].quickReply.items[0].action.label === '我閱讀完了且我了解');
const png1 = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a, ...Array(200).fill(0)]).toString('base64');
r = await call('/api/booking/oa/connect', { code: '122', channelId: '1234567890',
  channelSecret: 'oa-secret-122-abcdef', botBasicId: '@122teacher',
  accessToken: 'oa-token-122-longenough', richMenuImage: 'data:image/png;base64,' + png1 });
ok('無身分不能介接', r.status === 401, JSON.stringify(r.data));
r = await call('/api/booking/oa/connect', { accessToken: 'tok-teacher', channelId: '1234567890',
  channelSecret: 'oa-secret-122-abcdef', botBasicId: '@122teacher',
  accessToken2: undefined, richMenuImage: 'data:image/png;base64,' + png1 });
ok('token 欄位缺失被擋', r.data.ok === false, JSON.stringify(r.data));
// teacherAuth 用 accessToken 認老師，OA token 另欄位同名衝突：前端送 accessToken 為 OA token 時
// 身分靠 syncToken；測試比照前端已認領設備情境補 syncToken
{
  const { createHash } = await import('node:crypto');
  const h = createHash('sha256').update('oa-sync-122').digest('hex');
  db.prepare('INSERT INTO sync_tokens VALUES (?,?,?,?,?,?)').run(h, '122', 'Uteacher122', null, Date.now(), Date.now());
}
r = await call('/api/booking/oa/connect', { code: '122', syncToken: 'oa-sync-122', channelId: '1234567890',
  channelSecret: 'oa-secret-122-abcdef', botBasicId: '@122teacher',
  accessToken: 'oa-token-122-longenough', richMenuImage: 'data:image/png;base64,' + png1 });
ok('介接成功套 Rich Menu', r.data.ok && r.data.richMenuId === 'richmenu-oa122' && r.data.webhookOk === true, JSON.stringify(r.data));
const menuBody = sent.oa.find(x => x.url.endsWith('/v2/bot/richmenu'))?.body;
ok('Rich Menu 2500x843 四區', menuBody?.size.width === 2500 && menuBody?.size.height === 843
  && menuBody.areas.length === 4 && menuBody.areas[0].action.data === 'oa=query'
  && menuBody.areas[2].action.uri.startsWith('tel:') && menuBody.areas[3].action.uri.includes('maps.app.goo.gl'));
ok('Rich Menu 圖已上傳＋設預設', sent.oa.some(x => x.imgBytes > 100)
  && sent.oa.some(x => x.url.includes('/user/all/richmenu/richmenu-oa122')));
const oaRowDb = db.prepare('SELECT secret_enc, token_enc FROM teacher_oa WHERE code=?').get('122');
ok('secret/token 加密保存不明文', oaRowDb && !oaRowDb.secret_enc.includes('oa-secret')
  && !oaRowDb.token_enc.includes('oa-token'));
r = await call('/api/booking/bind/status', { code: '122' });
ok('bind/status 顯示已介接', r.data.oaConnected === true && r.data.oaBotBasicId === '@122teacher', JSON.stringify(r.data).slice(0,300));
async function oaHook(events, secret = 'oa-secret-122-abcdef') {
  const raw = JSON.stringify({ events });
  const { createHmac } = await import('node:crypto');
  const sig = createHmac('sha256', secret).update(raw).digest('base64');
  const req = new Request('https://app.massage122-tw.workers.dev/api/line/hook/122',
    { method: 'POST', headers: { 'x-line-signature': sig, 'Content-Type': 'application/json' }, body: raw });
  const resp = await handleTeacherOaWebhook(req, env, '122');
  return { status: resp.status, data: await resp.json() };
}
let wh = await oaHook([{ type: 'follow', replyToken: 'rt-follow', source: { userId: 'UoaGuest' } }], 'wrong-secret-xxxxxx');
ok('webhook 簽章錯誤擋下', wh.status === 401);
wh = await oaHook([{ type: 'follow', replyToken: 'rt-follow', source: { userId: 'UoaGuest' } }]);
ok('follow 發 5 泡歡迎詞', wh.status === 200 && sent.line.at(-1).messages.length === 5
  && sent.line.at(-1).messages[0].text.includes('老點小王您好')
  && sent.line.at(-1).messages[4].quickReply.items[0].action.data === 'oa=ack');
wh = await oaHook([{ type: 'postback', replyToken: 'rt-q1', source: { userId: 'UoaGuest' }, postback: { data: 'oa=query' } }]);
ok('未 ack 查詢先要求閱讀了解', sent.line.at(-1).messages[0].text.includes('我閱讀完了且我了解'));
wh = await oaHook([{ type: 'postback', replyToken: 'rt-ack', source: { userId: 'UoaGuest' }, postback: { data: 'oa=ack' } }]);
ok('ack 記錄＋回感謝一次', sent.line.at(-1).messages[0].text.includes('謝謝您閱讀並了解此為非官方帳號')
  && !!db.prepare('SELECT ack_at FROM oa_guests WHERE teacher_code=? AND guest_uid=?').get('122','UoaGuest').ack_at);
const lineCountBefore = sent.line.length;
wh = await oaHook([{ type: 'postback', replyToken: 'rt-ack2', source: { userId: 'UoaGuest' }, postback: { data: 'oa=ack' } }]);
ok('重複 ack 不重發', sent.line.length === lineCountBefore);
wh = await oaHook([{ type: 'postback', replyToken: 'rt-q2', source: { userId: 'UoaGuest' }, postback: { data: 'oa=query' } }]);
const oaLink = sent.line.at(-1).messages[0].text;
const oaGuestTok = decodeURIComponent((oaLink.match(/oaGuest=([^\s]+)/) || [])[1] || '');
ok('ack 後查詢給登記連結', oaLink.includes('booking2.html?code=122') && !!oaGuestTok, oaLink);
r = await call('/api/booking/guest/pair-check', { code: '122', oaGuest: oaGuestTok });
ok('oaGuest 免配對碼已配對', r.data.paired === true && r.data.via === 'oa', JSON.stringify(r.data));
r = await call('/api/booking/guest/pair-check', { code: '122', oaGuest: oaGuestTok + 'x' });
ok('oaGuest 竄改擋下', r.data.paired === false);
r = await call('/api/booking/guest/submit', { code: '122', oaGuest: oaGuestTok,
  date: addDays(today, 9), time: '18:30', item: '腳底+身體按摩 70分鐘',
  name: '老點小王', phone: '0912333444', note: '肩頸比較痠' });
ok('oaGuest 每30分時段送出登記', r.data.ok && r.data.time === '18:30', JSON.stringify(r.data));
r = await call('/api/booking/guest/my', { code: '122', oaGuest: oaGuestTok });
ok('oaGuest 我的登記查得到', r.data.ok && r.data.bookings.some(b => b.time === '18:30'),
  JSON.stringify(r.data));
wh = await oaHook([{ type: 'postback', replyToken: 'rt-my', source: { userId: 'UoaGuest' }, postback: { data: 'oa=my' } }]);
ok('我的登記只回一則 Flex 進 LIFF', sent.line.at(-1).messages.length === 1
  && sent.line.at(-1).messages[0].type === 'flex'
  && JSON.stringify(sent.line.at(-1).messages[0]).includes('view=mine'),
  JSON.stringify(sent.line.at(-1)));
r = await call('/api/booking/oa/status', { code: '122', syncToken: 'oa-sync-122' });
ok('oa/status ack 人數', r.data.connected === true && r.data.ackCount === 1, JSON.stringify(r.data));


console.log('== Discord 按鈕 p70 + 我的登記 p69 ==');
{
  const { parseSuggestedOptions } = await import('./booking.js');
  const opts = parseSuggestedOptions('今天 18:00 或 19:30，明天晚上 7:30', { date: today });
  ok('建議時間解析多個/明天/晚上', opts.length === 3 && opts[0].time === '18:00'
    && opts[2].date === addDays(today, 1) && opts[2].time === '19:30', JSON.stringify(opts));
}
const oaBooking = db.prepare("SELECT * FROM bookings WHERE guest_line_uid='UoaGuest' AND time='18:30'").get();
ok('客人登記 Discord embed 三按鈕', !!oaBooking.discord_message_id
  && sent.dc.some(m => m.body.embeds && JSON.stringify(m.body.components).includes('bk:ok:' + oaBooking.id)
    && JSON.stringify(m.body.components).includes('bk:no:' + oaBooking.id)
    && JSON.stringify(m.body.components).includes('bk:sug:' + oaBooking.id)),
  JSON.stringify(sent.dc.at(-1)));
const dcKeys = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
env.DISCORD_PUBLIC_KEY = Buffer.from(await crypto.subtle.exportKey('raw', dcKeys.publicKey)).toString('hex');
async function dcInteraction(obj) {
  const raw = JSON.stringify(obj), ts = String(Math.floor(Date.now() / 1000));
  const sig = Buffer.from(await crypto.subtle.sign('Ed25519', dcKeys.privateKey,
    new TextEncoder().encode(ts + raw))).toString('hex');
  const req = new Request('https://app.massage122-tw.workers.dev/api/discord/interactions',
    { method: 'POST', headers: { 'x-signature-ed25519': sig, 'x-signature-timestamp': ts,
      'Content-Type': 'application/json' }, body: raw });
  const resp = await handleBooking(req, env, { waitUntil: p => p }, new URL(req.url));
  return { status: resp.status, data: await resp.json() };
}
let di = await dcInteraction({ type: 1 });
ok('Discord PING 驗簽', di.data.type === 1, JSON.stringify(di));
di = await dcInteraction({ type: 3, channel_id: oaBooking.discord_channel_id,
  member: { user: { id: 'someone-else' } }, message: { id: oaBooking.discord_message_id },
  data: { custom_id: 'bk:ok:' + oaBooking.id } });
ok('非本人不能點按鈕', di.data.data.flags === 64
  && db.prepare('SELECT status FROM bookings WHERE id=?').get(oaBooking.id).status === 'pending',
  JSON.stringify(di));
const pushBefore = sent.oaPush.length;
di = await dcInteraction({ type: 3, channel_id: oaBooking.discord_channel_id,
  member: { user: { id: 'dcuser122' } }, message: { id: oaBooking.discord_message_id },
  data: { custom_id: 'bk:ok:' + oaBooking.id } });
ok('點可以成立＋訊息更新鎖定改回覆', di.data.type === 7
  && di.data.data.embeds[0].color === 0x06c755
  && JSON.stringify(di.data.data.components).includes('bk:change:')
  && db.prepare('SELECT status FROM bookings WHERE id=?').get(oaBooking.id).status === 'handled',
  JSON.stringify(di));
ok('客人只收一則 Flex 通知進我的登記', sent.oaPush.length === pushBefore + 1
  && sent.oaPush.at(-1).body.messages.length === 1
  && sent.oaPush.at(-1).body.messages[0].type === 'flex'
  && JSON.stringify(sent.oaPush.at(-1).body.messages[0]).includes('view=mine'),
  JSON.stringify(sent.oaPush.at(-1)));
di = await dcInteraction({ type: 3, channel_id: oaBooking.discord_channel_id,
  member: { user: { id: 'dcuser122' } }, message: { id: oaBooking.discord_message_id },
  data: { custom_id: 'bk:change:' + oaBooking.id } });
ok('改回覆回待確認三按鈕且不通知客人', di.data.type === 7
  && JSON.stringify(di.data.data.components).includes('bk:sug:')
  && sent.oaPush.length === pushBefore + 1
  && db.prepare('SELECT status FROM bookings WHERE id=?').get(oaBooking.id).status === 'pending');
di = await dcInteraction({ type: 3, channel_id: oaBooking.discord_channel_id,
  member: { user: { id: 'dcuser122' } }, message: { id: oaBooking.discord_message_id },
  data: { custom_id: 'bk:sug:' + oaBooking.id } });
ok('建議其他時間跳填寫框', di.data.type === 9
  && di.data.data.custom_id === 'bk:sugmodal:' + oaBooking.id, JSON.stringify(di));
const sugDate = addDays(today, 10);
di = await dcInteraction({ type: 5, channel_id: oaBooking.discord_channel_id,
  member: { user: { id: 'dcuser122' } }, message: { id: oaBooking.discord_message_id },
  data: { custom_id: 'bk:sugmodal:' + oaBooking.id, components: [
    { type: 1, components: [{ custom_id: 'suggested', value: sugDate.slice(5).replace('-', '/') + ' 18:00 或 19:30' }] },
    { type: 1, components: [{ custom_id: 'note', value: '原時段前面有客人' }] }] } });
ok('填建議時間更新紫色訊息', di.data.type === 7 && di.data.data.embeds[0].color === 0x7c3aed
  && db.prepare('SELECT status FROM bookings WHERE id=?').get(oaBooking.id).status === 'suggested',
  JSON.stringify(di));
r = await call('/api/booking/guest/my', { code: '122', oaGuest: oaGuestTok });
const sugRow = r.data.bookings.find(b => b.id === oaBooking.id);
ok('我的登記看得到建議時間與老師的話', sugRow && sugRow.status === 'suggested'
  && sugRow.suggestedOptions.length === 2 && sugRow.suggestedNote.includes('前面有客人')
  && sugRow.name === '老點小王', JSON.stringify(sugRow));
const dcEditBefore = sent.dcEdit.length;
r = await call('/api/booking/guest/accept-suggestion',
  { code: '122', oaGuest: oaGuestTok, id: oaBooking.id, date: sugDate, time: '19:30' });
ok('客人確認建議時間成立＋Discord 同步更新', r.data.ok && r.data.booking.status === 'handled'
  && r.data.booking.time === '19:30' && sent.dcEdit.length === dcEditBefore + 1,
  JSON.stringify(r.data));
// 不可以／建議都不行／客人取消（清 IP 限流紀錄避免測試互相干擾）
db.prepare("UPDATE bookings SET ip_hash='old'").run();
async function oaSubmit(dayOffset, time, phone) {
  const rr = await call('/api/booking/guest/submit', { code: '122', oaGuest: oaGuestTok,
    date: addDays(today, dayOffset), time, item: '腳底按摩 40分鐘',
    name: '老點小王', phone });
  if (!rr.data.ok) console.log('oaSubmit fail', rr.data); return rr.data.id;
}
let bid = await oaSubmit(11, '18:00', '0912000111');
let brow = db.prepare('SELECT * FROM bookings WHERE id=?').get(bid);
di = await dcInteraction({ type: 3, channel_id: brow.discord_channel_id,
  member: { user: { id: 'dcuser122' } }, message: { id: brow.discord_message_id },
  data: { custom_id: 'bk:no:' + bid } });
ok('點不可以變未成立', di.data.type === 7 && di.data.data.embeds[0].color === 0xe53935
  && db.prepare('SELECT status FROM bookings WHERE id=?').get(bid).status === 'rejected');
bid = await oaSubmit(11, '19:00', '0912000222');
brow = db.prepare('SELECT * FROM bookings WHERE id=?').get(bid);
di = await dcInteraction({ type: 5, channel_id: brow.discord_channel_id,
  member: { user: { id: 'dcuser122' } }, message: { id: brow.discord_message_id },
  data: { custom_id: 'bk:sugmodal:' + bid, components: [
    { type: 1, components: [{ custom_id: 'suggested', value: '明天 18:00' }] }] } });
r = await call('/api/booking/guest/decline-suggestion', { code: '122', oaGuest: oaGuestTok, id: bid });
ok('客人表示建議時間都不行', r.data.ok && r.data.booking.status === 'rejected'
  && r.data.booking.guestReply === 'declined_suggestions', JSON.stringify(r.data));
bid = await oaSubmit(14, '20:00', '0912000333');
r = await call('/api/booking/guest/cancel', { code: '122', oaGuest: oaGuestTok, id: bid });
ok('客人取消登記', r.data.ok && r.data.booking.status === 'cancelled', JSON.stringify(r.data));
r = await call('/api/booking/guest/my', { code: '122', oaGuest: oaGuestTok });
ok('我的登記含未成立與已取消過去紀錄', r.data.bookings.some(b => b.status === 'rejected')
  && r.data.bookings.some(b => b.status === 'cancelled'), JSON.stringify(r.data.bookings.map(b => b.status)));


console.log('== index 欄位接通 me2：綁定建 s2 待審核，進 me2 不重填 ==');
for (const col of ['lang','displayName','shift','onHour','offHour','gender','nation','status','mgrNo','apvBy','apvAt','bizPhone','registeredAt','updatedAt','leftAt','leftBy','leftDate','manual','city','dist'])
  db.exec(`ALTER TABLE s2_users ADD COLUMN ${col} TEXT`);
r = await call('/api/booking/onboard/line-lookup', { accessToken: 'tok-guest2' });
ok('新老師 LINE 登入未綁進填表', r.data.ok && r.data.state === 'unbound' && !!r.data.onboardToken, JSON.stringify(r.data));
r = await call('/api/booking/onboard/bind', { onboardToken: r.data.onboardToken, code: '888', store: '東門店',
  profile: { store: '東門店', lang: 'vi', gender: 'F', shift: 'night', nation: 'VN', workStart: '17:00', workEnd: '05:00' } });
const s2new = db.prepare("SELECT * FROM s2_users WHERE lineUserId='Uguest2'").get();
ok('index 填表綁定同時建 me2 待審核（欄位齊全不重填）', r.data.ok && r.data.s2Status === 'pending' && s2new
  && s2new.role === 'teacher' && s2new.code === '888' && s2new.store === '東門店' && s2new.lang === 'vi'
  && s2new.shift === 'late' && s2new.gender === 'F' && s2new.nation === 'VN'
  && s2new.onHour === '17' && s2new.offHour === '5' && s2new.status === 'pending', JSON.stringify(s2new));
r = await handleSafety2(env, 's2Me', { accessToken: 'tok-guest2' });
ok('進 me2 直接審核中不跳註冊表', r.ok && r.user && r.user.status === 'pending' && r.user.code === '888'
  && r.user.onHour === 17 && r.user.offHour === 5 && r.user.gender === 'F' && r.user.nation === 'VN',
  JSON.stringify(r.user));
let sr = await syncS2FromIndex(env, 'Uincomplete', { code: '887', store: '東門店', gender: 'M', shift: 'day', workStart: '09:00', workEnd: '21:00' });
ok('欄位不齊（缺國籍）不建 s2 帳號', !sr.ok && !db.prepare("SELECT * FROM s2_users WHERE lineUserId='Uincomplete'").get());
sr = await syncS2FromIndex(env, 'Udup888', { code: '888', store: '東門店', gender: 'M', shift: 'day', nation: 'TW', workStart: '09:00', workEnd: '21:00' });
ok('同編號已被其他 LINE 登記不建（防接管）', !sr.ok && sr.skipped === 'code_taken'
  && !db.prepare("SELECT * FROM s2_users WHERE lineUserId='Udup888'").get());
sr = await syncS2FromIndex(env, 'Uteacher196', { code: '196', store: '古亭店', gender: 'M', shift: 'day', nation: 'TW', workStart: '10:00', workEnd: '22:00' });
const s2196 = db.prepare("SELECT * FROM s2_users WHERE lineUserId='Uteacher196'").get();
ok('既有老師只補空欄位不改狀態', sr.ok && s2196.gender === 'M' && s2196.nation === 'TW'
  && s2196.onHour === '10' && (s2196.status || '') === '', JSON.stringify(s2196));
r = await call('/api/booking/onboard/profile', { accessToken: 'tok-guest2', code: '888' });
ok('存檔資料合併 me2 欄位（性別/國籍/班別/上下工/語系）', r.data.ok && r.data.profile
  && r.data.profile.store === '東門店' && r.data.profile.gender === 'F'
  && r.data.profile.nation === 'VN' && r.data.profile.shift === 'night'
  && r.data.profile.workStart === '17:00' && r.data.profile.workEnd === '05:00'
  && r.data.profile.lang === 'vi', JSON.stringify(r.data));

console.log(`\\n結果：${pass} 通過 / ${fail} 失敗`);
process.exit(fail ? 1 : 0);
