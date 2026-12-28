// 手套通知 Flex＋越南語分流測試（Chuan 2026-12-27）：node worker/gb2n2.test.mjs
import { gbFlex, gbPush, who } from './gb2n2.js';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log((cond ? '  ✓ ' : '  ✗ ') + name, cond ? '' : extra); };

const zh = gbFlex('龍山寺店', 'paying', '請把手套費用交給認領人(122號)。', false);
ok('中文 Flex 結構', zh.type === 'flex' && zh.contents.type === 'bubble' && zh.contents.size === 'kilo'
  && zh.altText.includes('手套團購') && zh.altText.includes('進入收錢階段'));
ok('中文 Flex 按鈕開手套頁', zh.contents.footer.contents[0].action.label === '查看手套團購'
  && zh.contents.footer.contents[0].action.uri.includes('?gb2=l'));
const vi = gbFlex('龍山寺店', 'arrived', 'Găng tay đã về.', true);
ok('越南文 Flex', vi.altText.includes('Mua chung găng tay') && vi.altText.includes('Găng tay đã về')
  && vi.contents.footer.contents[0].action.label === 'Xem mua chung găng tay');

const sent = [], inserts = [];
globalThis.fetch = async (url, opts = {}) => {
  if (String(url).includes('/quota')) return Response.json(String(url).includes('consumption') ? { totalUsage: 0 } : { type: 'unlimited' });
  sent.push(JSON.parse(opts.body)); return Response.json({ ok: true });
};
const tables = { s2_users: [{ lineUserId: 'Uzh', lang: 'zh' }, { lineUserId: 'Uvi', lang: 'vi' }, { lineUserId: 'Unone', lang: '' }],
  n2_settings: [] };
const env = { LINE_CHANNEL_ACCESS_TOKEN: 'test-token', DB: { prepare(sql) {
  const tbl = (sql.match(/FROM (\w+)/) || [])[1];
  return { all: async () => ({ results: tables[tbl] || [] }),
    bind: (...a) => ({ run: async () => { inserts.push({ sql, a }); }, all: async () => ({ results: [] }) }) };
} } };
const r = await gbPush(env, '龍山寺店', 'paying', 'G1', ['Uzh', 'Uvi', 'Unone', 'Uvi'],
  '請把手套費用交給認領人(122號)。', 'Vui lòng nộp tiền cho người phụ trách (số 122).');
ok('分流送出 3 人（去重）', r.sent === 3 && sent.length === 2, JSON.stringify({ r, sent }));
const zhCall = sent.find(x => x.to.includes('Uzh')), viCall = sent.find(x => x.to.includes('Uvi'));
ok('中文者收中文 Flex', zhCall && zhCall.to.join() === 'Uzh,Unone'
  && zhCall.messages[0].type === 'flex'
  && JSON.stringify(zhCall.messages[0]).includes('請把手套費用交給認領人'));
ok('越南語者收越南文 Flex', viCall && viCall.to.join() === 'Uvi'
  && JSON.stringify(viCall.messages[0]).includes('Vui lòng nộp tiền')
  && !JSON.stringify(viCall.messages[0]).includes('請把手套費用'));
ok('推播紀錄一筆', inserts.length === 1 && inserts[0].sql.includes('gb2_push'));


// who() syncToken 路徑（302 手套頁紅字回歸）：s2Register 表單帶 code 不可拒絕設備憑證
const sha = async v => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)))]
  .map(x => x.toString(16).padStart(2, '0')).join('');
const tokHash = await sha('tok302');
const env2 = { DB: { prepare: sql => ({ bind: (...a) => ({ first: async () =>
  sql.includes('sync_tokens') ? (a[0] === tokHash ? { code: '302', line_user_id: 'U302' } : null)
  : sql.includes('teacher_line') ? { line_uid: 'U302' } : null }) }) } };
globalThis.fetch = async () => new Response('unauthorized', { status: 401 });
ok('s2Register 帶編號+syncToken 通過（302 紅字）',
  await who(env2, { action: 's2Register', code: '302', syncToken: 'tok302' }) === 'U302');
ok('s2Register 櫃台自訂名稱+syncToken 通過',
  await who(env2, { action: 's2Register', code: '小美', syncToken: 'tok302' }) === 'U302');
ok('booking 帶相符編號+syncToken 通過',
  await who(env2, { code: '0302', syncToken: 'tok302' }) === 'U302');
ok('booking 帶不符編號+syncToken 仍擋',
  await who(env2, { code: '122', syncToken: 'tok302' }) === '');
ok('LINE token 失效 fallback syncToken',
  await who(env2, { action: 's2Register', code: '302', accessToken: 'expired', syncToken: 'tok302' }) === 'U302');
ok('無憑證仍擋', await who(env2, { action: 's2Register', code: '302' }) === '');

console.log(`\n結果：${pass} 通過 / ${fail} 失敗`);
process.exit(fail ? 1 : 0);
