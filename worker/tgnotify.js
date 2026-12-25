// 管理者 TG 事件通知（Chuan 2026-12-25）：取代每 3 小時定時報告。
// 老師完成綁定 / 完成上傳時即時通知 TG_CHAT_ID，附編號、事件、台北時間。
// 節流去重（tg_event_notify 表，lazy 建，不用先貼 SQL）：
//   綁定：同一老師同一種綁定只通知一次（key=bind:<type>:<code>，永久去重，
//         換設備認領/重複驗證不重複通知；主管重置後重新綁定也不再通知，避免洗版）
//   上傳：先只通知 122 本人的存檔（Chuan 2026-12-26），其他老師/店的 index
//         只發搬家綁定通知；122 每日（台北日期）最多一則
//         （key=upload:<code>:<date>），首次上傳在訊息中標明。
// 通知失敗不影響主流程；送出失敗會刪去重 key，之後同事件可再試。
// LINE 綁定完成通知另附搬家綁定進度（Chuan 2026-12-26）：
//   只附該老師分店的進度與未綁清單（古亭老師只看古亭，不附全店）；
//   分母＝staff_codes active=1 且同店的註冊老師編號（去重、正規化去前導零；
//         含未註冊 2 系列的老師如 306）；查不到店別/該店無編號才全店並註明；
//   已完成＝分母中 backupBound 者（teacher_line 或 personal_backups 已綁 LINE，
//         與搬家彈窗判定一致，s2_users 有 userId 不算）；
//   未綁定清單即時算、數字小到大。完成上傳/通知APP/信箱綁定不附，
//   避免把日常上傳誤讀成綁定完成、也避免每日洗版。
let ready = false;
async function ensureTable(env) {
  if (ready) return true;
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS tg_event_notify (
      key TEXT PRIMARY KEY, code TEXT, event TEXT, created_at INTEGER)`).run();
    ready = true;
    return true;
  } catch (_e) { return false; }
}
export const tpNowStr = () =>
  new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
export const tpDateStr = () => tpNowStr().slice(0, 10);

async function sendTgTo(env, chatId, text) {
  if (!env.TG_BOT_TOKEN || !chatId) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    return r.ok;
  } catch (_e) { return false; }
}

const normNumCode = v => String(v == null ? '' : v).replace(/\D/g, '').replace(/^0+(?=\d)/, '');

// 綁定環境標籤（Chuan 2026-12-26）：每次新綁定 TG 通知註明環境，
// 例 ios/pwa、ios/chrome、ios/line。前端送 env（ios-safari-pwa 格式，
// bpEnvStr 同口徑，PWA 只有前端判得出）；沒送就用 User-Agent 推（無 pwa）。
export function bindEnvLabel(req, body) {
  const raw = String((body && body.env) || '').trim().toLowerCase();
  const m = raw.match(/^(ios|android|other)-(line|chrome|safari|other)(-pwa)?$/);
  let os, br, pwa;
  if (m) { os = m[1]; br = m[2]; pwa = !!m[3]; }
  else {
    const ua = (req && req.headers && req.headers.get('user-agent')) || '';
    if (!ua) return '';
    os = /iPhone|iPad|iPod/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : 'other';
    br = /Line\//.test(ua) ? 'line' : /CriOS|Chrome/.test(ua) ? 'chrome'
      : /Safari/.test(ua) ? 'safari' : 'other';
    pwa = false;
  }
  const label = os + '/' + (pwa ? 'pwa' : br);
  // other/other 多半是後端補發/驗證查詢的 UA，不是老師裝置：回空讓呼叫端
  // 改取綁定進度 log 的真環境（196 補發曾顯示 other/other）。
  return label === 'other/other' ? '' : label;
}
export const envExtra = label => label ? `環境：${label}` : '';

// 老師分店（Chuan 2026-12-26 通知加分店名稱）：s2_users 優先、staff_codes 次之，
// 與 booking teacherInfo 同口徑；查不到回空字串，通知照發不擋。
async function storeOf(env, code) {
  const vs = [...new Set([normNumCode(code), String(code).trim(),
    normNumCode(code).padStart(4, '0')].filter(Boolean))];
  const ph = vs.map(() => '?').join(',');
  for (const sql of [
    `SELECT store FROM s2_users WHERE code IN (${ph}) AND role='teacher' AND COALESCE(left,'')<>'1' LIMIT 1`,
    `SELECT store FROM staff_codes WHERE code IN (${ph}) AND active=1 LIMIT 1`,
  ]) {
    try {
      const row = await env.DB.prepare(sql).bind(...vs).first();
      if (row && String(row.store || '').trim()) return String(row.store).trim();
    } catch (_e) { /* 表未建就試下一來源 */ }
  }
  return '';
}

// 搬家綁定進度兩行（分店別）；查不到（表未建等）回空陣列，不擋通知主流程。
export async function migrationProgressLines(env, store) {
  try {
    const all = async (sql, ...a) => ((await env.DB.prepare(sql).bind(...a).all()).results || []);
    store = String(store || '').trim();
    let denom = new Set();
    if (store) denom = new Set((await all(
      'SELECT code FROM staff_codes WHERE active=1 AND store=?', store))
      .map(r => normNumCode(r.code)).filter(Boolean));
    const scoped = denom.size > 0;
    if (!scoped) denom = new Set((await all('SELECT code FROM staff_codes WHERE active=1'))
      .map(r => normNumCode(r.code)).filter(Boolean));
    if (!denom.size) return [];
    const scope = scoped ? store : '全店，查不到分店';
    const bound = new Set();
    for (const r of await all('SELECT teacher_code AS code FROM teacher_line'))
      bound.add(normNumCode(r.code));
    for (const r of await all(
      'SELECT code FROM personal_backups WHERE bound_line_user_id IS NOT NULL'))
      bound.add(normNumCode(r.code));
    const codes = [...denom].sort((a, b) => Number(a) - Number(b));
    const unbound = codes.filter(c => !bound.has(c));
    const done = codes.length - unbound.length;
    const pct = Math.round(done / codes.length * 100);
    return [
      `搬家綁定進度（${scope}）：${pct}%（${done}/${codes.length}人）`,
      `未綁定（${scope}）：${unbound.length ? unbound.join('、') : '無'}`,
    ];
  } catch (_e) { return []; }
}

// event: 'bind-line' | 'bind-email' | 'bind-tg' | 'upload'
// label: 顯示用事件文字；extra: 附加行（可空）
export async function notifyAdminEvent(env, code, event, label, extra) {
  try {
    code = String(code || '').trim();
    if (!code || !env.TG_BOT_TOKEN || !env.TG_CHAT_ID) return false;
    // 存檔（完成上傳）先只發 122 本人；其他老師只發搬家綁定通知（不寫去重 key）
    if (event === 'upload' && normNumCode(code) !== '122') return false;
    if (!(await ensureTable(env))) return false;
    const key = event === 'upload'
      ? `upload:${code}:${tpDateStr()}`
      : `bind:${event}:${code}`;
    const ins = await env.DB.prepare(
      'INSERT OR IGNORE INTO tg_event_notify (key,code,event,created_at) VALUES (?,?,?,?)')
      .bind(key, code, event, Date.now()).run();
    if (!ins.meta || ins.meta.changes !== 1) return false; // 已通知過，節流
    const icon = event === 'upload' ? '☁️' : '✅';
    const head = event === 'upload' ? '完成上傳' : '完成綁定';
    const store = await storeOf(env, code);
    const progress = event === 'bind-line' ? await migrationProgressLines(env, store) : [];
    const text = [`${icon} ${head}`, `老師編號：${code}`,
      ...(store ? [`分店：${store}`] : []), `事件：${label}`,
      ...(extra ? [extra] : []), `時間：${tpNowStr()}（台北）`,
      ...(progress.length ? ['', ...progress] : [])].join('\n');
    const sent = await sendTgTo(env, env.TG_CHAT_ID, text);
    if (!sent) {
      // 送出失敗刪 key，之後同事件（上傳隔日/綁定重試）可再通知
      await env.DB.prepare('DELETE FROM tg_event_notify WHERE key=?').bind(key).run().catch(() => {});
    }
    return sent;
  } catch (_e) { return false; }
}

// 2 系列待審核通知（Chuan 2026-12-26）：有人註冊/申請主管待審核時，
// TG 通知管理者（TG_CHAT_ID）＋有 TG 綁定的主管（mgrCodes 編號查 teacher_tg）。
// 去重：同一申請人同種申請每日最多一則（key=pending:<kind>:<uid>:<date>），
// 重複送出註冊不洗版；隔日仍待審再送出會再提醒。通知失敗刪 key 可再試。
export async function notifyPendingReview(env, o) {
  try {
    const uid = String((o && o.uid) || '').trim();
    if (!uid || !env.TG_BOT_TOKEN) return false;
    if (!(await ensureTable(env))) return false;
    const kind = String(o.kind || 'account');
    const key = `pending:${kind}:${uid}:${tpDateStr()}`;
    const ins = await env.DB.prepare(
      'INSERT OR IGNORE INTO tg_event_notify (key,code,event,created_at) VALUES (?,?,?,?)')
      .bind(key, String(o.code || ''), 'pending-' + kind, Date.now()).run();
    if (!ins.meta || ins.meta.changes !== 1) return false;
    const chats = new Set();
    if (env.TG_CHAT_ID) chats.add(String(env.TG_CHAT_ID));
    for (const c of (o.mgrCodes || [])) {
      const code = String(c || '').trim(); if (!code) continue;
      try {
        const row = await env.DB.prepare('SELECT tg_chat_id FROM teacher_tg WHERE teacher_code=?')
          .bind(code).first();
        if (row && row.tg_chat_id) chats.add(String(row.tg_chat_id));
      } catch (_e) { /* teacher_tg 未建表就只通知管理者 */ }
    }
    const head = kind === 'mgr' ? '🛡️ 主管設定申請待審核' : '🆕 帳號待審核';
    const text = [head,
      `申請人：${o.store || ''} ${o.code || ''}${o.roleLabel ? '（' + o.roleLabel + '）' : ''}`.trim(),
      ...(o.extra ? [o.extra] : []),
      `時間：${tpNowStr()}（台北）`,
      ...(o.url ? ['審核入口：' + o.url] : [])].join('\n');
    let sent = 0;
    for (const chat of chats) if (await sendTgTo(env, chat, text)) sent++;
    if (!sent) await env.DB.prepare('DELETE FROM tg_event_notify WHERE key=?').bind(key).run().catch(() => {});
    return sent > 0;
  } catch (_e) { return false; }
}
