// 管理者 TG 事件通知（Chuan 2026-12-25）：取代每 3 小時定時報告。
// 老師完成綁定 / 完成上傳時即時通知 TG_CHAT_ID，附編號、事件、台北時間。
// 節流去重（tg_event_notify 表，lazy 建，不用先貼 SQL）：
//   綁定：同一老師同一種綁定只通知一次（key=bind:<type>:<code>，永久去重，
//         換設備認領/重複驗證不重複通知；主管重置後重新綁定也不再通知，避免洗版）
//   上傳：同一老師每日（台北日期）最多一則（key=upload:<code>:<date>），
//         每日自動上傳不會洗版；首次上傳在訊息中標明。
// 通知失敗不影響主流程；送出失敗會刪去重 key，之後同事件可再試。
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

// event: 'bind-line' | 'bind-email' | 'bind-tg' | 'upload'
// label: 顯示用事件文字；extra: 附加行（可空）
export async function notifyAdminEvent(env, code, event, label, extra) {
  try {
    code = String(code || '').trim();
    if (!code || !env.TG_BOT_TOKEN || !env.TG_CHAT_ID) return false;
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
    const text = [`${icon} ${head}`, `老師編號：${code}`, `事件：${label}`,
      ...(extra ? [extra] : []), `時間：${tpNowStr()}（台北）`].join('\n');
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
