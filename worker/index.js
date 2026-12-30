// 雲心閣 Worker（第一版，API only）
// 前置階段：主程式本機資料以編號上傳 D1、搬家窗口編號下載、首次綁定 LINE/信箱、
// TG 事件通知（完成綁定/完成上傳即時通知，見 tgnotify.js）、手套橫幅與資料檔 fetch-through。
// Secrets（CF 後台填，不進 repo）：TG_BOT_TOKEN、TG_CHAT_ID、ADMIN_TOKEN、LINE_CHANNEL_ACCESS_TOKEN、GEMINI_API_KEY、S2_ADMIN_IDS、
// LINE_CHANNEL_SECRET（webhook 簽章，第3批待填）、RM_MENUS/RM_DEFAULT/RM_TEACHER（Rich Menu 對照，第3批待填）
import { handleAction, glovesBanner } from './gb2n2.js';
import { handleBatch2 } from './batch2.js';
import { handleSafety2, handleLineWebhook, verifyLineSignature, syncMenus, syncS2FromIndex } from './safety2.js';
import { handleLeaveFd, lv2AutoAdjustCron } from './leavefd.js';
import { handleCounter2 } from './counter2.js';
import { handleBooking, handleBookingLineEvent, handleTeacherOaWebhook } from './booking.js';
import { notifyAdminEvent, bindEnvLabel, envExtra } from './tgnotify.js';
// D1 binding：DB（database_name: yunxinge）

const ALLOWED_ORIGINS = [
  'https://john7t.github.io',
  'https://app.massage122-tw.workers.dev',
];
const PAGES_BASE = 'https://john7t.github.io/massage-pay';
const DATA_WHITELIST = new Set([
  'staff.json', 'notices.json', 'cardstores.json', 'backup-index.json', 'actions.json',
]);
const VERSION_KEEP = 10;
const DOWNLOAD_LIMIT_PER_CODE_HOUR = 10;
const DOWNLOAD_LIMIT_PER_IP_HOUR = 30;
const MAX_PAYLOAD_BYTES = 1_500_000; // D1 單列上限保守值，超過回 413（待量測實際備份大小）

function corsHeaders(req) {
  const origin = req.headers.get('Origin') || '';
  const allow = ALLOWED_ORIGINS.includes(origin) || /\.workers\.dev$/.test(new URL(origin || 'https://x.invalid').hostname)
    ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Vary': 'Origin',
  };
}
function json(req, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(req) },
  });
}
async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const normEmail = s => String(s || '').trim().toLowerCase();
const emailHash = async s => sha256Hex('email:' + normEmail(s));
const now = () => Date.now();

async function getSetting(env, key, dflt) {
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(key).first();
  return row ? row.value : dflt;
}
async function staffOk(env, code) {
  const row = await env.DB.prepare('SELECT code FROM staff_codes WHERE code=? AND active=1').bind(code).first();
  return !!row;
}
async function verifyLine(accessToken) {
  if (!accessToken) return null;
  const r = await fetch('https://api.line.me/v2/profile', {
    headers: { Authorization: 'Bearer ' + accessToken },
  });
  if (!r.ok) return null;
  const p = await r.json().catch(() => null);
  return p && p.userId ? p.userId : null;
}
async function issueSyncToken(env, code, lineUserId, bindId) {
  const raw = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
  // token 輪換：每次綁定發新 token 並廢舊 token，暫存舊 token 無效
  try { await env.DB.prepare('DELETE FROM sync_tokens WHERE code=?').bind(code).run(); } catch (_e) {}
  await env.DB.prepare(
    'INSERT INTO sync_tokens (token_hash,code,line_user_id,bind_id,created_at,last_used_at) VALUES (?,?,?,?,?,?)'
  ).bind(await sha256Hex(raw), code, lineUserId || null, bindId || null, now(), now()).run();
  return raw;
}
async function checkSyncToken(env, code, token) {
  if (!token) return false;
  const row = await env.DB.prepare('SELECT code FROM sync_tokens WHERE token_hash=?')
    .bind(await sha256Hex(token)).first();
  if (!row || row.code !== code) return false;
  await env.DB.prepare('UPDATE sync_tokens SET last_used_at=? WHERE token_hash=?')
    .bind(now(), await sha256Hex(token)).run();
  return true;
}

// ---------- 備份上傳（無差別信任，編號為 key） ----------
async function backupUpload(req, env, body, ctx) {
  if ((await getSetting(env, 'backup_upload_open', '1')) !== '1')
    return json(req, { ok: false, error: 'upload_closed' }, 403);
  const code = String(body.code || '').trim();
  const year = parseInt(body.year, 10);
  if (!code || !year) return json(req, { ok: false, error: 'bad_params' }, 400);
  if (!(await staffOk(env, code))) return json(req, { ok: false, error: 'unknown_code' }, 403);

  let backup = body.backup;
  if (typeof backup === 'string') { try { backup = JSON.parse(backup); } catch { backup = null; } }
  if (!backup || backup._type !== 'personal-backup' || !backup.payload)
    return json(req, { ok: false, error: 'bad_backup' }, 400);
  if (String(backup._code || '') !== code || parseInt(backup._year, 10) !== year)
    return json(req, { ok: false, error: 'backup_mismatch' }, 400);

  const payload = JSON.stringify(backup);
  const size = new TextEncoder().encode(payload).length;
  if (size > MAX_PAYLOAD_BYTES) return json(req, { ok: false, error: 'too_large', size }, 413);
  const slipCount = Math.max(0, parseInt(body.slipCount, 10) || 0);
  const monthsCount = Math.max(0, parseInt(body.monthsCount, 10) || 0);
  if (slipCount === 0 && monthsCount === 0)
    return json(req, { ok: false, error: 'empty_backup' }, 400);

  const existing = await env.DB.prepare(
    'SELECT slip_count, months_count, profile_json FROM personal_backups WHERE code=? AND year=?'
  ).bind(code, year).first();
  if (existing && !body.force) {
    const slipRegress = existing.slip_count > 0 && slipCount < existing.slip_count * 0.5;
    const monthRegress = existing.months_count > 0 && monthsCount < existing.months_count;
    if (slipRegress || monthRegress)
      return json(req, { ok: false, error: 'regression_rejected',
        existing: { slipCount: existing.slip_count, monthsCount: existing.months_count } }, 409);
  }

  // profile 合併：新值非空才覆蓋舊值，空 profile 不洗掉已存上下工
  let mergedProfile = null;
  try { mergedProfile = existing && existing.profile_json ? JSON.parse(existing.profile_json) : null; } catch (_e) {}
  if (body.profile && typeof body.profile === 'object') {
    mergedProfile = mergedProfile || {};
    for (const k of Object.keys(body.profile))
      if (body.profile[k] !== '' && body.profile[k] != null) mergedProfile[k] = body.profile[k];
  }
  const t = now();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO personal_backups
      (code,year,profile_json,payload,checksum,size,slip_count,months_count,bind_id,env,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(code,year) DO UPDATE SET profile_json=excluded.profile_json,
        payload=excluded.payload, checksum=excluded.checksum, size=excluded.size,
        slip_count=excluded.slip_count, months_count=excluded.months_count,
        bind_id=excluded.bind_id, env=excluded.env, updated_at=excluded.updated_at`)
      .bind(code, year, mergedProfile ? JSON.stringify(mergedProfile) : null, payload,
        backup._checksum || null, size, slipCount, monthsCount,
        body.bindId || null, body.env || null, t),
    env.DB.prepare(`INSERT INTO personal_backup_versions
      (code,year,payload,checksum,size,slip_count,months_count,bind_id,env,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .bind(code, year, payload, backup._checksum || null, size, slipCount, monthsCount,
        body.bindId || null, body.env || null, t),
    env.DB.prepare(`DELETE FROM personal_backup_versions WHERE code=? AND year=? AND id NOT IN
      (SELECT id FROM personal_backup_versions WHERE code=? AND year=? ORDER BY created_at DESC LIMIT ?)`)
      .bind(code, year, code, year, VERSION_KEEP),
  ]);
  const prior = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM personal_backup_versions WHERE code=?').bind(code).first().catch(() => null);
  const notify = notifyAdminEvent(env, code, 'upload',
    (prior && prior.n > 1 ? '備份上傳完成（今日首次通知' : '備份上傳完成（首次上傳') +
      '・日常自動上傳，不代表 LINE 綁定完成）');
  if (ctx && ctx.waitUntil) ctx.waitUntil(notify); else await notify;
  // index 欄位接通 me2（Chuan 2026-12-29）：LINE 登入路徑沒有 onboard/bind，
  // 靠備份 profile 在首次上傳時建 s2 待審核；已綁 uid 才接，失敗不擋上傳。
  try {
    if (mergedProfile) {
      const tl = await env.DB.prepare('SELECT line_uid FROM teacher_line WHERE teacher_code=? LIMIT 1')
        .bind(code).first().catch(() => null);
      let uid = tl ? String(tl.line_uid || '') : '';
      if (!uid) {
        const b = await env.DB.prepare(
          'SELECT bound_line_user_id FROM personal_backups WHERE code=? AND bound_line_user_id IS NOT NULL LIMIT 1')
          .bind(code).first().catch(() => null);
        uid = b ? String(b.bound_line_user_id || '') : '';
      }
      if (uid) await syncS2FromIndex(env, uid, { ...mergedProfile, code });
    }
  } catch (_e) {}
  const yearRows = await env.DB.prepare(
    'SELECT year FROM personal_backups WHERE code=? ORDER BY year').bind(code).all().catch(() => null);
  return json(req, { ok: true, size, slipCount, monthsCount, updatedAt: t,
    years: yearRows ? (yearRows.results || []).map(r => r.year) : [year] });
}

// ---------- 備份下載（編號/信箱/LINE/token） ----------
async function backupDownload(req, env, body) {
  const code = String(body.code || '').trim();
  const method = String(body.method || 'code');
  const ipHash = await sha256Hex(req.headers.get('CF-Connecting-IP') || '');
  const log = async success => {
    try {
      await env.DB.prepare('INSERT INTO download_log (code,method,ip_hash,success,created_at) VALUES (?,?,?,?,?)')
        .bind(code || '?', method, ipHash, success ? 1 : 0, now()).run();
    } catch { /* log 失敗不擋下載 */ }
  };
  if (!code) { await log(false); return json(req, { ok: false, error: 'bad_params' }, 400); }

  const hourAgo = now() - 3600_000;
  const cnt = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM download_log WHERE code=? AND created_at>?) AS by_code,
            (SELECT COUNT(*) FROM download_log WHERE ip_hash=? AND created_at>?) AS by_ip`
  ).bind(code, hourAgo, ipHash, hourAgo).first();
  if (cnt.by_code >= DOWNLOAD_LIMIT_PER_CODE_HOUR || cnt.by_ip >= DOWNLOAD_LIMIT_PER_IP_HOUR) {
    await log(false); return json(req, { ok: false, error: 'rate_limited' }, 429);
  }
  if (!(await staffOk(env, code))) { await log(false); return json(req, { ok: false, error: 'unknown_code' }, 403); }

  // 年度備份(Chuan 2026-12-30):下載連同所有有資料的年度一起回,
  // 跨年後預設查新年度也不會找不到前一年;primary 仍回指定年度(無則最新年度)相容舊版前端。
  const year = parseInt(body.year, 10) || new Date().getFullYear();
  const all = await env.DB.prepare(
    'SELECT * FROM personal_backups WHERE code=? ORDER BY year').bind(code).all();
  const rows = (all && all.results) || [];
  if (!rows.length) { await log(false); return json(req, { ok: false, error: 'not_found' }, 404); }
  const row = rows.find(r => r.year === year) || rows[rows.length - 1];

  const boundUid = (rows.find(r => r.bound_line_user_id) || {}).bound_line_user_id || null;
  const boundEmailHash = (rows.find(r => r.bound_email_hash) || {}).bound_email_hash || null;
  const claimed = !!(boundUid || boundEmailHash);
  let allowed = false;
  if (method === 'code') {
    allowed = !claimed && (await getSetting(env, 'code_download_open', '1')) === '1';
  } else if (method === 'email') {
    allowed = !!boundEmailHash && boundEmailHash === (await emailHash(body.email));
  } else if (method === 'line') {
    const uid = await verifyLine(body.accessToken);
    if (uid && boundUid === uid) allowed = true;
    else if (uid && !claimed) {
      const known = await env.DB.prepare('SELECT code FROM known_line_users WHERE line_user_id=?')
        .bind(uid).first();
      allowed = !!known && known.code === code;
    }
  } else if (method === 'token') {
    allowed = await checkSyncToken(env, code, body.syncToken);
  }
  if (!allowed) {
    await log(false);
    return json(req, { ok: false, error: claimed ? 'already_bound' : 'forbidden' }, 403);
  }
  await log(true);
  const profileRow = [...rows].reverse().find(r => r.profile_json) || row;
  return json(req, { ok: true, code, year: row.year,
    years: rows.map(r => r.year),
    backup: JSON.parse(row.payload),
    backups: rows.map(r => ({ year: r.year, backup: JSON.parse(r.payload),
      slipCount: r.slip_count, monthsCount: r.months_count, updatedAt: r.updated_at })),
    profile: profileRow.profile_json ? JSON.parse(profileRow.profile_json) : null,
    updatedAt: row.updated_at });
}

// ---------- 綁定 ----------
async function bindLine(req, env, body, ctx) {
  const code = String(body.code || '').trim();
  const uid = await verifyLine(body.accessToken);
  if (!code || !uid) return json(req, { ok: false, error: 'line_verify_failed' }, 401);
  if (!(await staffOk(env, code))) return json(req, { ok: false, error: 'unknown_code' }, 403);

  const known = await env.DB.prepare('SELECT code, verified FROM known_line_users WHERE line_user_id=?')
    .bind(uid).first();
  if (known && known.code && known.code !== code) {
    await env.DB.prepare('UPDATE known_line_users SET conflict=1, last_seen_at=? WHERE line_user_id=?')
      .bind(now(), uid).run();
    return json(req, { ok: false, error: 'known_conflict' }, 409);
  }
  const other = await env.DB.prepare(
    'SELECT code FROM personal_backups WHERE bound_line_user_id=? AND code<>? LIMIT 1'
  ).bind(uid, code).first();
  if (other) return json(req, { ok: false, error: 'line_bound_other_code' }, 409);
  const mine = await env.DB.prepare(
    'SELECT bound_line_user_id FROM personal_backups WHERE code=? AND bound_line_user_id IS NOT NULL LIMIT 1'
  ).bind(code).first();
  if (mine && mine.bound_line_user_id !== uid)
    return json(req, { ok: false, error: 'code_bound_other_line' }, 409);
  const hasBackup = await env.DB.prepare(
    'SELECT code FROM personal_backups WHERE code=? LIMIT 1'
  ).bind(code).first();
  if (!hasBackup) return json(req, { ok: false, error: 'no_backup' }, 404);

  const t = now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE personal_backups SET bound_line_user_id=?, claimed_at=COALESCE(claimed_at,?)
      WHERE code=?`).bind(uid, t, code),
    env.DB.prepare(`INSERT INTO known_line_users
      (line_user_id,code,source,verified,conflict,first_seen_at,last_seen_at) VALUES (?,?,?,?,0,?,?)
      ON CONFLICT(line_user_id) DO UPDATE SET code=excluded.code, verified=1, conflict=0,
        last_seen_at=excluded.last_seen_at`)
      .bind(uid, code, 'bind-line', known && known.code === code ? 1 : 0, t, t),
  ]);
  const syncToken = await issueSyncToken(env, code, uid, body.bindId);
  if (!mine) {
    const notify = notifyAdminEvent(env, code, 'bind-line', 'LINE 綁定完成', envExtra(bindEnvLabel(req, body)));
    if (ctx && ctx.waitUntil) ctx.waitUntil(notify); else await notify;
  }
  return json(req, { ok: true, syncToken });
}

async function bindEmail(req, env, body, ctx) {
  const code = String(body.code || '').trim();
  const email = normEmail(body.email);
  if (!code || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    return json(req, { ok: false, error: 'bad_email' }, 400);
  if (!(await staffOk(env, code))) return json(req, { ok: false, error: 'unknown_code' }, 403);
  const hash = await emailHash(email);
  const other = await env.DB.prepare(
    'SELECT code FROM personal_backups WHERE bound_email_hash=? AND code<>? LIMIT 1'
  ).bind(hash, code).first();
  if (other) return json(req, { ok: false, error: 'email_bound_other_code' }, 409);
  const mine = await env.DB.prepare(
    'SELECT bound_email_hash FROM personal_backups WHERE code=? AND bound_email_hash IS NOT NULL LIMIT 1'
  ).bind(code).first();
  if (mine && mine.bound_email_hash !== hash)
    return json(req, { ok: false, error: 'code_bound_other_email' }, 409);
  // v1.14-076:Email 備份選項移除,新綁定不再受理;已綁同一信箱者維持(還原/重新領 token)
  if (!mine) return json(req, { ok: false, error: 'email_bind_closed' }, 403);
  const hasBackup = await env.DB.prepare(
    'SELECT code FROM personal_backups WHERE code=? LIMIT 1'
  ).bind(code).first();
  if (!hasBackup) return json(req, { ok: false, error: 'no_backup' }, 404);
  const t = now();
  await env.DB.prepare(`UPDATE personal_backups SET bound_email_hash=?, claimed_at=COALESCE(claimed_at,?)
    WHERE code=?`).bind(hash, t, code).run();
  const syncToken = await issueSyncToken(env, code, null, body.bindId);
  if (!mine) {
    const notify = notifyAdminEvent(env, code, 'bind-email', '信箱綁定完成', envExtra(bindEnvLabel(req, body)));
    if (ctx && ctx.waitUntil) ctx.waitUntil(notify); else await notify;
  }
  return json(req, { ok: true, syncToken });
}

// index 開手套頁帶編號：只累積對照，不當正式綁定
async function knownLineHint(req, env, body) {
  const code = String(body.code || '').trim();
  const uid = await verifyLine(body.accessToken);
  if (!code || !uid) return json(req, { ok: false, error: 'line_verify_failed' }, 401);
  if (!(await staffOk(env, code))) return json(req, { ok: false, error: 'unknown_code' }, 403);
  const known = await env.DB.prepare('SELECT code FROM known_line_users WHERE line_user_id=?')
    .bind(uid).first();
  const t = now();
  if (known && known.code && known.code !== code) {
    await env.DB.prepare('UPDATE known_line_users SET conflict=1, last_seen_at=? WHERE line_user_id=?')
      .bind(t, uid).run();
    return json(req, { ok: true, conflict: true });
  }
  await env.DB.prepare(`INSERT INTO known_line_users
    (line_user_id,code,source,verified,conflict,first_seen_at,last_seen_at) VALUES (?,?,?,0,0,?,?)
    ON CONFLICT(line_user_id) DO UPDATE SET code=COALESCE(known_line_users.code, excluded.code),
      last_seen_at=excluded.last_seen_at`)
    .bind(uid, code, String(body.source || 'index-gloves'), t, t).run();
  return json(req, { ok: true, conflict: false });
}


// ---------- 上傳覆蓋檢視（CF index 用；老師看彙總、主管看本店名單、管理者看全部） ----------
const S2_LEVELS_COV = ['實習副理','櫃台組長','副理','經理','區經理','執行長','網頁管理者'];
async function coverageData(env) {
  const t = now(), h3 = t - 3 * 3600_000, dayAgo = t - 86400_000;
  const q = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).first()) || {};
  const all = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results || [];
  const total = await q('SELECT COUNT(*) AS n FROM staff_codes WHERE active=1');
  const uploaded = await q('SELECT COUNT(DISTINCT code) AS n FROM personal_backups');
  const boundLine = await q('SELECT COUNT(DISTINCT code) AS n FROM personal_backups WHERE bound_line_user_id IS NOT NULL');
  const boundEmail = await q('SELECT COUNT(DISTINCT code) AS n FROM personal_backups WHERE bound_email_hash IS NOT NULL');
  const conflicts = await q('SELECT COUNT(*) AS n FROM known_line_users WHERE conflict=1');
  const active24 = await q('SELECT COUNT(DISTINCT code) AS n FROM personal_backup_versions WHERE created_at>?', dayAgo);
  const dl3 = await q("SELECT COUNT(*) AS n FROM download_log WHERE created_at>? AND method='code' AND success=1", h3);
  const dlDay = await q("SELECT COUNT(*) AS n FROM download_log WHERE created_at>? AND method='code' AND success=1", dayAgo);
  const fresh3 = await all('SELECT code FROM personal_backup_versions GROUP BY code HAVING MIN(created_at)>? ORDER BY code', h3);
  const fresh24 = await all('SELECT code FROM personal_backup_versions GROUP BY code HAVING MIN(created_at)>? ORDER BY code', dayAgo);
  const notUploaded = await all(
    `SELECT s.code, s.store FROM staff_codes s WHERE s.active=1 AND NOT EXISTS
     (SELECT 1 FROM personal_backups b WHERE b.code=s.code) ORDER BY s.store, s.code`);
  const byStoreRows = await all(
    `SELECT s.store AS store, COUNT(*) AS total,
       SUM(CASE WHEN EXISTS (SELECT 1 FROM personal_backups b WHERE b.code=s.code) THEN 1 ELSE 0 END) AS uploaded
     FROM staff_codes s WHERE s.active=1 GROUP BY s.store ORDER BY s.store`);
  // 近 7 日每日上傳人數（台北日期；版本表時間戳換算）
  const dailyRows = await all(
    `SELECT date(created_at/1000, 'unixepoch', '+8 hours') AS d, COUNT(DISTINCT code) AS n
     FROM personal_backup_versions WHERE created_at>? GROUP BY d ORDER BY d`, t - 7 * 86400_000);
  const daily = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(t - i * 86400_000 + 8 * 3600_000).toISOString().slice(0, 10);
    const hit = dailyRows.find(r => r.d === d);
    daily.push({ date: d, uploaders: hit ? hit.n : 0 });
  }
  return {
    updatedAt: t, total: total.n || 0, uploaded: uploaded.n || 0,
    fresh3h: fresh3.length, fresh24h: fresh24.length, active24h: active24.n || 0,
    boundLine: boundLine.n || 0, boundEmail: boundEmail.n || 0, conflicts: conflicts.n || 0,
    codeDownloads3h: dl3.n || 0, codeDownloads24h: dlDay.n || 0,
    byStore: byStoreRows.map(r => ({ store: r.store || '店別不明', total: r.total, uploaded: r.uploaded || 0 })),
    daily,
    _fresh3Codes: fresh3.map(r => r.code), _fresh24Codes: fresh24.map(r => r.code),
    _notUploaded: notUploaded,
  };
}
async function coverageView(req, env, body) {
  let role = null, scopeStore = null; // role: admin|manager|teacher
  if (adminOk(req, env) || (env.ADMIN_TOKEN && body.adminToken === env.ADMIN_TOKEN)) {
    role = 'admin';
  } else {
    let uid = await verifyLine(body.accessToken);
    if (!uid && body.syncToken) {
      // CF 網址無 LIFF：主動式認證發的 syncToken 以雜湊查身分（同 booking 憑證）
      const row = await env.DB.prepare('SELECT code, line_user_id FROM sync_tokens WHERE token_hash=?')
        .bind(await sha256Hex(String(body.syncToken))).first().catch(() => null);
      if (row && (!body.code || String(row.code) === String(body.code))) {
        uid = row.line_user_id || null;
        if (!uid && row.code) {
          const tl = await env.DB.prepare('SELECT line_uid AS line_user_id FROM teacher_line WHERE teacher_code=?')
            .bind(String(row.code)).first().catch(() => null);
          uid = (tl && tl.line_user_id) || null;
        }
      }
    }
    if (!uid) return json(req, { ok: false, error: 'login_required' }, 401);
    const mgr = await env.DB.prepare('SELECT level, store FROM s2_mgrs WHERE lineUserId=?').bind(uid).first().catch(() => null);
    const usr = await env.DB.prepare('SELECT store, code FROM s2_users WHERE lineUserId=?').bind(uid).first().catch(() => null);
    const known = await env.DB.prepare('SELECT code FROM known_line_users WHERE line_user_id=?').bind(uid).first().catch(() => null);
    const bound = await env.DB.prepare('SELECT code FROM personal_backups WHERE bound_line_user_id=? LIMIT 1').bind(uid).first().catch(() => null);
    const admins = String(env.S2_ADMIN_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
    const idx = mgr ? S2_LEVELS_COV.indexOf(mgr.level) : -1;
    if (admins.includes(uid) || idx === 6) role = 'admin';
    else if (idx >= 0) { role = 'manager'; scopeStore = idx >= 4 ? null : (mgr.store || (usr && usr.store) || null); }
    else if (usr || known || bound) role = 'teacher';
    else return json(req, { ok: false, error: 'not_registered' }, 403);
  }
  const d = await coverageData(env);
  const { _fresh3Codes, _fresh24Codes, _notUploaded, ...summary } = d;
  const out = { ok: true, role, scopeStore, ...summary };
  if (role === 'admin' || role === 'manager') {
    const inScope = r => !scopeStore || r.store === scopeStore;
    out.notUploaded = _notUploaded.filter(inScope).map(r => ({ code: r.code, store: r.store || '店別不明' }));
    // 新增編號只給看得到全部店的管理者/本店主管（以 staff_codes 店別過濾）
    if (scopeStore) {
      const codes = await env.DB.prepare('SELECT code FROM staff_codes WHERE active=1 AND store=?').bind(scopeStore).all();
      const mine = new Set((codes.results || []).map(r => r.code));
      out.fresh3Codes = _fresh3Codes.filter(c => mine.has(c));
      out.fresh24Codes = _fresh24Codes.filter(c => mine.has(c));
    } else {
      out.fresh3Codes = _fresh3Codes;
      out.fresh24Codes = _fresh24Codes;
    }
  }
  return json(req, out);
}

// ---------- 管理（主管重置綁定 / staff_codes 維護） ----------
function adminOk(req, env) {
  return !!env.ADMIN_TOKEN && req.headers.get('Authorization') === 'Bearer ' + env.ADMIN_TOKEN;
}
async function adminResetBinding(req, env, body) {
  if (!adminOk(req, env)) return json(req, { ok: false, error: 'unauthorized' }, 401);
  const code = String(body.code || '').trim();
  if (!code) return json(req, { ok: false, error: 'bad_params' }, 400);
  await env.DB.batch([
    env.DB.prepare('UPDATE personal_backups SET bound_line_user_id=NULL, bound_email_hash=NULL, claimed_at=NULL WHERE code=?').bind(code),
    env.DB.prepare('DELETE FROM sync_tokens WHERE code=?').bind(code),
  ]);
  return json(req, { ok: true });
}
async function adminStaffCodes(req, env, body) {
  if (!adminOk(req, env)) return json(req, { ok: false, error: 'unauthorized' }, 401);
  const list = Array.isArray(body.codes) ? body.codes : [];
  const t = now();
  const stmts = list.filter(x => x && x.code).map(x =>
    env.DB.prepare(`INSERT INTO staff_codes (code,store,active,updated_at) VALUES (?,?,1,?)
      ON CONFLICT(code) DO UPDATE SET store=excluded.store, active=1, updated_at=excluded.updated_at`)
      .bind(String(x.code), x.store || null, t));
  if (stmts.length) await env.DB.batch(stmts);
  return json(req, { ok: true, count: stmts.length });
}

// ---------- fetch-through（手套橫幅 / 資料檔） ----------
async function fetchThrough(req, env, ctx, path, ttl) {
  const cache = caches.default;
  const cacheKey = new Request(new URL(req.url).origin + '/__ft/' + path);
  const hit = await cache.match(cacheKey);
  if (hit) return new Response(hit.body, { headers: { ...Object.fromEntries(hit.headers), ...corsHeaders(req) } });
  const upstream = await fetch(PAGES_BASE + '/' + path, { cf: { cacheTtl: ttl } });
  if (!upstream.ok) return json(req, { ok: false, error: 'upstream_' + upstream.status }, 502);
  const body = await upstream.text();
  const resp = new Response(body, {
    headers: { 'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=' + ttl, ...corsHeaders(req) },
  });
  ctx.waitUntil(cache.put(cacheKey, resp.clone()));
  return resp;
}

// ---------- 上傳覆蓋報告（手動查詢用；定時 TG 已停用，改事件通知） ----------
async function dailyReport(env) {
  const t = now(), h3 = t - 3 * 3600_000, dayAgo = t - 86400_000;
  const q = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).first()) || {};
  const total = await q('SELECT COUNT(*) AS n FROM staff_codes WHERE active=1');
  const uploaded = await q('SELECT COUNT(DISTINCT code) AS n FROM personal_backups');
  const boundLine = await q('SELECT COUNT(DISTINCT code) AS n FROM personal_backups WHERE bound_line_user_id IS NOT NULL');
  const boundEmail = await q('SELECT COUNT(DISTINCT code) AS n FROM personal_backups WHERE bound_email_hash IS NOT NULL');
  const conflicts = await q('SELECT COUNT(*) AS n FROM known_line_users WHERE conflict=1');
  const dl3 = await q("SELECT COUNT(*) AS n FROM download_log WHERE created_at>? AND method='code' AND success=1", h3);
  const dlDay = await q("SELECT COUNT(*) AS n FROM download_log WHERE created_at>? AND method='code' AND success=1", dayAgo);
  // 近 3 小時首次上傳：該編號最早一版備份在 3 小時內
  const fresh = await env.DB.prepare(
    `SELECT code FROM personal_backup_versions GROUP BY code HAVING MIN(created_at)>? ORDER BY code`
  ).bind(h3).all();
  const notUploaded = await env.DB.prepare(
    `SELECT s.code, s.store FROM staff_codes s WHERE s.active=1 AND NOT EXISTS
     (SELECT 1 FROM personal_backups b WHERE b.code=s.code) ORDER BY s.store, s.code`
  ).all();
  const byStore = {};
  for (const r of notUploaded.results) (byStore[r.store || '店別不明'] ||= []).push(r.code);
  const notLines = Object.entries(byStore).map(([st, cs]) => `${st}（${cs.length}）：${cs.join('、')}`);
  const freshList = fresh.results.map(r => r.code).join('、') || '無';
  let text = [
    '【雲心閣 D1 上傳報告】',
    `已上傳：${uploaded.n}／${total.n} 人`,
    `近 3 小時新增上傳：${fresh.results.length} 人（${freshList}）`,
    `已綁 LINE：${boundLine.n} 人／已綁信箱：${boundEmail.n} 人`,
    `編號下載成功：近 3 小時 ${dl3.n} 次／近 24 小時 ${dlDay.n} 次`,
    `LINE 對照衝突：${conflicts.n} 筆`,
    `尚未上傳（${notUploaded.results.length} 人，未讀到新版或上傳失敗）：`,
    ...(notLines.length ? notLines : ['無']),
  ].join('\n');
  if (text.length > 3900) text = text.slice(0, 3900) + `\n…（清單過長截斷，未上傳共 ${notUploaded.results.length} 人）`;
  return text;
}
async function sendTelegram(env, text) {
  if (!env.TG_BOT_TOKEN || !env.TG_CHAT_ID) return false;
  const r = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TG_CHAT_ID, text }),
  });
  return r.ok;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders(req) });
    try {
      if (path.startsWith('/api/booking/') || path.startsWith('/api/discord/') || path === '/api/health/discord' || path === '/api/tg/webhook') {
        const br = await handleBooking(req, env, ctx, url);
        if (br) return br;
      }
      const oaHook = path.match(/^\/api\/line\/hook\/(\d+)$/);
      if (oaHook && req.method === 'POST') return handleTeacherOaWebhook(req, env, oaHook[1]);
      if (path === '/api/health') return json(req, { ok: true, service: 'yunxinge-app', ts: now() });
      if (path === '/api/health/tg') {
        const out = { hasToken: !!env.TG_BOT_TOKEN, hasChat: !!env.TG_CHAT_ID, botOk: false };
        if (env.TG_BOT_TOKEN) {
          try { const r = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/getMe`); const j = await r.json().catch(() => ({})); out.botOk = !!j.ok; out.bot = j.result && j.result.username || null; out.err = j.description || null;
            const wr = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/getWebhookInfo`); const wj = await wr.json().catch(() => ({}));
            const wi = wj.result || {}; out.webhookUrl = wi.url || ''; out.webhookPending = wi.pending_update_count ?? null;
            out.webhookLastError = wi.last_error_message || null; } catch (e) { out.err = String(e); }
        }
        return json(req, out);
      }
      if (path === '/api/gloves/banner' && req.method === 'GET') {
        try { return json(req, await glovesBanner(env)); }
        catch (_e) { return fetchThrough(req, env, ctx, 'data/gloves.json', 60); }
      }
      const dataMatch = path.match(/^\/api\/data\/([a-z0-9._-]+)$/i);
      if (dataMatch && req.method === 'GET') {
        if (!DATA_WHITELIST.has(dataMatch[1])) return json(req, { ok: false, error: 'not_whitelisted' }, 404);
        return fetchThrough(req, env, ctx, dataMatch[1], 300);
      }
      if (req.method === 'POST' && path === '/api/line/webhook') {
        // LINE webhook（第3批）：先驗簽章再處理；LINE_CHANNEL_SECRET 未填或簽章不符一律擋下。
        // 未切換前 LINE 後台 webhook URL 仍指 GAS，這裡不接流量；切換/退回見 TODO。
        const raw = await req.text();
        if (!(await verifyLineSignature(env, raw, req.headers.get('x-line-signature') || '')))
          return json(req, { ok: false, error: 'bad_signature' }, 401);
        let body = {}; try { body = JSON.parse(raw); } catch { return json(req, { ok: false, error: 'bad_json' }, 400); }
        // 老點預約先接綁定碼/配對碼/查詢指令，未命中事件再走原 safety2 邏輯
        const rest = [];
        for (const ev of body.events || []) {
          let handled = false;
          try { handled = await handleBookingLineEvent(env, ev); } catch (_e) { handled = false; }
          if (!handled) rest.push(ev);
        }
        return json(req, rest.length ? await handleLineWebhook(env, { ...body, events: rest }) : { ok: true });
      }
      if (req.method === 'POST') {
        const body = await req.json().catch(() => ({}));
        if (path === '/api/action') {
          const cnr = await handleCounter2(env, body.action, body);
          if (cnr !== null) return json(req, cnr);
          const lfr = await handleLeaveFd(env, body.action, body);
          if (lfr !== null) return json(req, lfr);
          const s2r = await handleSafety2(env, body.action, body);
          if (s2r !== null) return json(req, s2r);
          const b2 = await handleBatch2(env, body.action, body);
          return json(req, b2 !== null ? b2 : await handleAction(env, body.action, body));
        }
        if (path === '/api/backup/upload') return backupUpload(req, env, body, ctx);
        if (path === '/api/backup/download') return backupDownload(req, env, body);
        if (path === '/api/bind/line') return bindLine(req, env, body, ctx);
        if (path === '/api/bind/email') return bindEmail(req, env, body, ctx);
        if (path === '/api/known/line-hint') return knownLineHint(req, env, body);
        if (path === '/api/coverage') return coverageView(req, env, body);
        if (path === '/api/admin/reset-binding') return adminResetBinding(req, env, body);
        if (path === '/api/admin/staff-codes') return adminStaffCodes(req, env, body);
        if (path === '/api/admin/report') {
          if (!adminOk(req, env)) return json(req, { ok: false, error: 'unauthorized' }, 401);
          const text = await dailyReport(env);
          const sent = body.send ? await sendTelegram(env, text) : false;
          return json(req, { ok: true, report: text, sent });
        }
      }
      return json(req, { ok: false, error: 'not_found' }, 404);
    } catch (e) {
      const msg = String(e && e.message || e);
      if (/no such table/i.test(msg))
        return json(req, { ok: false, error: 'system_not_ready', message: '系統尚未啟用，請聯絡管理者' }, 500);
      return json(req, { ok: false, error: 'internal', message: '系統忙碌，請稍後再試' }, 500);
    }
  },
  async scheduled(event, env, ctx) {
    // UTC 20:00 = 台北 04:00 Rich Menu 同步（s2_settings menuSyncEnabled=1 才跑，預設關）；
    // TG 定時 3 小時報告已停用（2026-12-25 改完成綁定/上傳事件通知，見 tgnotify.js），
    // 報告保留手動查詢 POST /api/admin/report（Bearer ADMIN_TOKEN，body.send=true 才傳 TG）。
    if (event.cron === '0 20 * * *') { ctx.waitUntil(syncMenus(env)); return; }
    if (event.cron === '10 16 * * *') { ctx.waitUntil(lv2AutoAdjustCron(env)); return; }
  },
};
