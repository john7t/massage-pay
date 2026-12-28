// gloves2 + notice2 CF 版（移植自 GAS gloves2.gs / notice2.gs / safety2.gs 身分權限）
// 人員正本仍在 Sheets，s2_users/s2_mgrs 為 D1 唯讀副本（手動匯入，有同步延遲）
// Secrets：LINE_CHANNEL_ACCESS_TOKEN、GEMINI_API_KEY、S2_ADMIN_IDS（逗號分隔）
const S2_LEVELS = ['實習副理','櫃台組長','副理','經理','區經理','執行長','網頁管理者'];
const S2_TITLE_ONLY = ['櫃台組長'];
const S2_STORES = ['龍山寺店','東門店','古亭店','公館店'];
const S2_LIFF = '2010673151-kemVP4Pi';
const GB2_COLORS = ['白色','藍色','均可'];
const GB2_SIZES = ['XS','S','M','L','XL'];
const GB2_STATUS = {collecting:'收單中',closed:'提前截止',paying:'收錢中',shipping:'貨運寄送中',arrived:'已到貨',ended:'已結束',cancelled:'未達叫貨數量取消'};
const N2_CATS = ['緊急','排班','活動','規定','一般'];

const S = v => String(v == null ? '' : v);
function tpStr(d = new Date()) { // 台北時間 yyyy-MM-dd HH:mm:ss
  const p = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).formatToParts(d);
  const g = t => p.find(x => x.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}:${g('second')}`;
}
const tpToday = () => tpStr().slice(0,10);
const tpMonth = () => tpStr().slice(0,7);
function rid(pre, n=7) { const c='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s=''; for(let i=0;i<n;i++) s+=c[Math.floor(Math.random()*c.length)]; return pre+s; }

async function rows(env, tbl) { const r = await env.DB.prepare(`SELECT rowid AS _row, * FROM ${tbl}`).all(); return r.results || []; }
async function ins(env, tbl, obj) {
  const ks = Object.keys(obj);
  await env.DB.prepare(`INSERT INTO ${tbl} (${ks.join(',')}) VALUES (${ks.map(()=>'?').join(',')})`).bind(...ks.map(k=>S(obj[k]))).run();
}
async function upd(env, tbl, rowid, obj) {
  const ks = Object.keys(obj); if (!ks.length) return;
  await env.DB.prepare(`UPDATE ${tbl} SET ${ks.map(k=>k+'=?').join(',')} WHERE rowid=?`).bind(...ks.map(k=>S(obj[k])), rowid).run();
}

// ── 身分/權限 ──
async function sha256Hex(s){ const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(S(s))); return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join(''); }
async function who(env, p) {
  const tok = S(p && p.accessToken).trim();
  if (tok) {
    const r = await fetch('https://api.line.me/v2/profile', {headers:{Authorization:'Bearer '+tok}});
    if (r.ok) { const j = await r.json().catch(()=>null); if (j && j.userId) return S(j.userId); }
  }
  /* 非 LIFF（index 彈窗開 2 系列）讀主動式認證憑證：syncToken 是綁定/認領設備時
     後端發的設備憑證，以雜湊查 sync_tokens 取 LINE userId；查無 uid 再以編號查 teacher_line。 */
  const st = S(p && p.syncToken).trim(); if (!st) return '';
  try {
    const row = await env.DB.prepare('SELECT code,line_user_id FROM sync_tokens WHERE token_hash=?').bind(await sha256Hex(st)).first();
    if (!row) return '';
    /* 帶編號的請求（booking 彙總等）維持編號+token 相符驗證；但 s2Register 的
       code 是表單欄位（老師編號/櫃台自訂名稱），身分以 token 本人 uid 為準，
       同 LINE 登入路徑，不因表單帶 code 就拒絕（302 手套頁紅字真因）。 */
    const reqCode = S(p && p.code).trim();
    if (reqCode && S(p && p.action) !== 's2Register') {
      const norm = v => S(v).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
      if (!norm(reqCode) || norm(reqCode) !== norm(row.code)) return '';
    }
    if (S(row.line_user_id)) return S(row.line_user_id);
    const t = await env.DB.prepare('SELECT line_uid FROM teacher_line WHERE teacher_code=?').bind(S(row.code)).first();
    return t ? S(t.line_uid) : '';
  } catch (_e) { return ''; }
}
const label = u => u ? (S(u.role)==='teacher' ? S(u.code)+'號' : S(u.code)) : '';
function seg(u) { if (S(u.role)!=='teacher') return 'c'; const sh=S(u.shift).trim().toLowerCase(); return (sh==='early'||sh.indexOf('早')===0)?'te':(sh==='late'||sh.indexOf('晚')===0)?'tl':'tn'; }
async function ctx(env, uid) {
  const users = await rows(env,'s2_users'), mgrs = await rows(env,'s2_mgrs');
  const u = users.find(x=>S(x.lineUserId)===uid) || null;
  const m = mgrs.find(x=>S(x.lineUserId)===uid) || null;
  const idx = m ? S2_LEVELS.indexOf(S(m.level)) : -1;
  const realAdmin = S(env.S2_ADMIN_IDS).split(',').map(s=>s.trim()).filter(Boolean).includes(uid);
  const admin = realAdmin || idx === 6;
  const perm = {uid, admin, realAdmin, idx, level: idx>=0?S2_LEVELS[idx]:'', all: admin||idx>=4,
    store: S((m&&m.store)||(u&&u.store)||''), isMgr: idx>=0};
  return {users, mgrs, u, m, perm};
}
const canPost = perm => !!perm.admin || (perm.idx>=0 && !S2_TITLE_ONLY.includes(perm.level));

// ── LINE 推播/額度 ──
async function lineGet(env, path) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN) return null;
  const r = await fetch('https://api.line.me/v2/bot/message/'+path, {headers:{Authorization:'Bearer '+env.LINE_CHANNEL_ACCESS_TOKEN}});
  return r.ok ? r.json().catch(()=>null) : null;
}
async function quota(env) {
  const [q,c] = await Promise.all([lineGet(env,'quota'), lineGet(env,'quota/consumption')]);
  const set = await rows(env,'n2_settings');
  const ov = parseInt((set.find(x=>S(x.key)==='quotaLimit')||{}).value,10)||0;
  const autoLimit = (q && q.type==='limited' && typeof q.value==='number') ? q.value : null;
  return {used: c&&typeof c.totalUsage==='number'?c.totalUsage:null, autoLimit, type:q?S(q.type):'', override:ov||null, limit:ov||autoLimit, apiOk:!!(q&&c)};
}
async function quotaCheck(env,n){ const q=await quota(env); if(q.limit==null||q.used==null) return {ok:true,q}; return {ok:q.used+n<=q.limit,q}; }
async function multicast(env, ids, msg) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN || !ids.length) return 0;
  const m = typeof msg==='string' ? {type:'text',text:msg} : msg;
  let sent=0;
  for (let i=0;i<ids.length;i+=500) {
    const chunk=ids.slice(i,i+500);
    const r=await fetch('https://api.line.me/v2/bot/message/multicast',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.LINE_CHANNEL_ACCESS_TOKEN},body:JSON.stringify({to:chunk,messages:[m]})});
    if (r.ok) sent+=chunk.length;
  }
  return sent;
}

// ── gloves2 ──
async function gbCfg(env){ const s=await rows(env,'gb2_settings'); const g=(k,d)=>(s.find(x=>S(x.key)===k)||{}).value||d;
  const th=parseInt(g('threshold','4'),10), hr=parseFloat(g('hours','0')); return {threshold:th>0?th:4, hours:hr>0?hr:0}; }
async function gbWho(env,p){ const uid=await who(env,p); if(!uid) return {err:'登入驗證失敗'};
  const c=await ctx(env,uid);
  if (c.u && S(c.u.left)==='1') return {err:'此帳號已離職,無法使用'};
  if (!c.u && !c.perm.admin && !c.perm.isMgr) return {err:'請先完成人員登記'};
  return {uid, u:c.u, perm:c.perm, store:S((c.u&&c.u.store)||c.perm.store||''), label:c.u?label(c.u):(c.perm.level||'管理者')}; }
const gbMgrOf=(w,store)=>!!w.perm.admin||(w.perm.isMgr&&canPost(w.perm)&&(w.perm.all||w.perm.store===store));
const gbCanAdmin=(w,o)=>S(o.claimerId)===w.uid||gbMgrOf(w,S(o.store));
const gbTime=s=>{const m=/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})/.exec(S(s));return m?new Date(m[1]+'T'+m[2]+'+08:00').getTime():0;};
const gbBoxes=items=>items.reduce((n,i)=>n+(parseInt(i.boxes,10)||0),0);
function gbOrderOut(o,items,w,cfg){
  const boxes=gbBoxes(items), st=S(o.status), people={}, order=[], canA=gbCanAdmin(w,o);
  for (const i of items){ const k=S(i.userId)||('P:'+S(i.userLabel)), px=S(i.proxy)==='1';
    if(!people[k]){people[k]={label:S(i.userLabel),proxy:px,mine:!px&&k===w.uid,paid:true,paidAt:'',firstItem:S(i.id),boxes:0,lines:[]};order.push(k);}
    const pp=people[k]; pp.boxes+=parseInt(i.boxes,10)||0;
    if(S(i.paid)!=='1')pp.paid=false; else {const pa=S(i.paidAt).slice(5,16); if(pa>pp.paidAt)pp.paidAt=pa;}
    pp.lines.push({id:S(i.id),color:S(i.color||'均可'),size:S(i.size),boxes:parseInt(i.boxes,10)||0,mine:!px&&k===w.uid,proxy:px,editable:(!px&&k===w.uid)||(px&&canA)});
  }
  const out={id:S(o.id),store:S(o.store),status:st,statusLabel:GB2_STATUS[st]||st,boxes,threshold:cfg.threshold,
    qualified:boxes>=cfg.threshold,noClaimer:!S(o.claimerId),claimer:S(o.claimerLabel),iAmClaimer:S(o.claimerId)===w.uid,
    canAdmin:canA,createdAt:S(o.createdAt).slice(0,16),createdByLabel:S(o.createdByLabel),
    expired:cfg.hours>0&&st==='collecting'&&Date.now()-gbTime(o.createdAt)>cfg.hours*3600e3,
    people:order.map(k=>people[k]),peopleCount:order.length};
  out.attention=st==='collecting'&&out.qualified&&out.noClaimer;
  return out;
}
// 手套通知 Flex（Chuan 2026-12-27）：比照公告 nBubble kilo 卡，
// me2 語系（s2_users.lang='vi'）收越南文，其餘收中文，分開 multicast。
const gbClaimerVi = label => { const m=/^(\d+)號$/.exec(S(label).trim()); return m ? 'số '+m[1] : S(label); };
export function gbFlex(store,kind,msg,vi){
  const titles={paying:['進入收錢階段','Bắt đầu thu tiền'],cancelled:['團購已取消','Đã hủy mua chung'],
    arrived:['手套已到貨','Găng tay đã về'],paid:['已收到手套費用','Đã nhận tiền găng tay']};
  const t=(titles[kind]||['手套團購通知','Thông báo mua chung găng tay'])[vi?1:0];
  const head='🧤 '+(vi?'Mua chung găng tay':'手套團購')+(store?'・'+store:'');
  return {type:'flex',altText:(head+'：'+t).slice(0,60),contents:{type:'bubble',size:'kilo',
    body:{type:'box',layout:'vertical',spacing:'xs',contents:[
      {type:'text',text:head,size:'xs',color:'#6B7280',wrap:true},
      {type:'text',text:t,size:'xl',weight:'bold',wrap:true,margin:'sm'},
      {type:'text',text:msg,size:'sm',color:'#374151',wrap:true,margin:'md'}]},
    footer:{type:'box',layout:'vertical',contents:[{type:'button',style:'primary',color:'#0B84C6',height:'sm',
      action:{type:'uri',label:vi?'Xem mua chung găng tay':'查看手套團購',
        uri:'https://liff.line.me/'+S2_LIFF+'?gb2=l'}}]}}};
}
export async function gbPush(env,store,kind,orderId,ids,msgZh,msgVi){
  ids=[...new Set(ids.filter(Boolean))]; if(!ids.length) return {sent:0};
  const qc=await quotaCheck(env,ids.length); if(!qc.ok) return {sent:0,blocked:true};
  const lang={}; (await rows(env,'s2_users')).forEach(u=>lang[S(u.lineUserId)]=S(u.lang||'zh'));
  const vi=ids.filter(i=>lang[i]==='vi'), zh=ids.filter(i=>lang[i]!=='vi');
  let sent=0;
  if(zh.length) sent+=await multicast(env,zh,gbFlex(store,kind,msgZh,false));
  if(vi.length) sent+=await multicast(env,vi,gbFlex(store,kind,msgVi||msgZh,true));
  if(sent) await ins(env,'gb2_push',{time:tpStr(),month:tpMonth(),store,kind,count:sent,orderId:orderId||''});
  return {sent};
}
function gbCheckItem(p){ const color=GB2_COLORS.includes(S(p.color))?S(p.color):'均可';
  const size=S(p.size).toUpperCase(), boxes=parseInt(p.boxes,10);
  if(!GB2_SIZES.includes(size)) return {err:'請選尺寸'};
  if(!(boxes>=1&&boxes<=50)) return {err:'箱數請填 1~50'};
  return {color,size,boxes}; }

const gb = {
  async gb2View(env,p){ const w=await gbWho(env,p); if(w.err) return {ok:false,error:w.err};
    const vs=S(p.store||w.store||'');
    const views=await rows(env,'gb2_views');
    const dup=views.some(v=>S(v.userId)===w.uid&&S(v.viewStore)===vs&&Date.now()-gbTime(v.time)<600e3);
    if(dup) return {ok:true,dup:true};
    await ins(env,'gb2_views',{time:tpStr(),userId:w.uid,code:w.u?S(w.u.code):S(w.label),store:w.store,viewStore:vs});
    return {ok:true}; },
  async gb2List(env,p){ const w=await gbWho(env,p); if(w.err) return {ok:false,error:w.err};
    let store=w.store;
    if(p.store&&S(p.store)!==store){ if(!(w.perm.admin||w.perm.all)) return {ok:false,error:'只能看本店'}; store=S(p.store); }
    const cfg=await gbCfg(env);
    const items=(await rows(env,'gb2_items')).filter(i=>S(i.del)!=='1');
    const by={}; items.forEach(i=>{(by[S(i.orderId)]=by[S(i.orderId)]||[]).push(i);});
    const orders=(await rows(env,'gb2_orders')).filter(o=>S(o.store)===store).sort((a,b)=>gbTime(b.createdAt)-gbTime(a.createdAt));
    const active=[],history=[];
    for(const o of orders){ const st=S(o.status), done=st==='ended'||st==='cancelled';
      const out=gbOrderOut(o,by[S(o.id)]||[],w,cfg);
      if(done){ if(history.length<30)history.push(out); } else active.push(out); }
    const orderById={}; (await rows(env,'gb2_orders')).forEach(o=>orderById[S(o.id)]=o);
    const myItems=items.filter(i=>S(i.userId)===w.uid).sort((a,b)=>gbTime(b.createdAt)-gbTime(a.createdAt));
    const mine=myItems.slice(0,30).map(i=>{const o=orderById[S(i.orderId)];
      return {color:S(i.color||'均可'),size:S(i.size),boxes:parseInt(i.boxes,10)||0,paid:S(i.paid)==='1',at:S(i.createdAt).slice(0,10),status:o?GB2_STATUS[S(o.status)]||S(o.status):''};});
    const last=myItems[0];
    let views=null;
    if(gbMgrOf(w,store)){ const vs=(await rows(env,'gb2_views')).filter(v=>S(v.viewStore||v.store)===store);
      views={list:vs.slice(-50).reverse().map(v=>({at:S(v.time).slice(0,16),code:S(v.code),store:S(v.store)})),
             today:vs.filter(v=>S(v.time).slice(0,10)===tpToday()).length}; }
    return {ok:true,store,stores:(w.perm.admin||w.perm.all)?S2_STORES:[store],myStore:w.store,isMgr:gbMgrOf(w,store),
      canSettings:canPost(w.perm),cfg,active,history,mine,views,
      last:last?{color:S(last.color||'均可'),size:S(last.size)}:null,hasCollecting:active.some(o=>o.status==='collecting')}; },
  async gb2Join(env,p){ const w=await gbWho(env,p); if(w.err) return {ok:false,error:w.err};
    if(!w.store) return {ok:false,error:'找不到你的店別'};
    const it=gbCheckItem(p); if(it.err) return {ok:false,error:it.err};
    const forCode=S(p.forCode).trim().slice(0,12);
    const cfg=await gbCfg(env);
    let o=(await rows(env,'gb2_orders')).find(x=>S(x.store)===w.store&&S(x.status)==='collecting')||null;
    if(o&&cfg.hours>0&&Date.now()-gbTime(o.createdAt)>cfg.hours*3600e3) return {ok:false,error:'這筆訂單已超過收單時間,請洽認領人'};
    if(forCode){ if(!o) return {ok:false,error:'目前沒有收單中的訂單'};
      if(S(o.id)!==S(p.orderId||o.id)||!gbCanAdmin(w,o)) return {ok:false,error:'只有認領人或主管可以代老師記錄'};
      await ins(env,'gb2_items',{id:rid('I'),orderId:S(o.id),userId:'',userLabel:/^\d+$/.test(forCode)?forCode+'號':forCode,...it,paid:'',paidAt:'',del:'',createdAt:tpStr(),proxy:'1'});
      return {ok:true,orderId:S(o.id),created:false,proxy:true}; }
    let created=false;
    if(!o){ const id=rid('G'),now=tpStr();
      await ins(env,'gb2_orders',{id,store:w.store,status:'collecting',claimerId:'',claimerLabel:'',createdAt:now,createdBy:w.uid,createdByLabel:w.label,updatedAt:now});
      o={id,store:w.store}; created=true; }
    await ins(env,'gb2_items',{id:rid('I'),orderId:S(o.id),userId:w.uid,userLabel:w.label,...it,paid:'',paidAt:'',del:'',createdAt:tpStr(),proxy:''});
    return {ok:true,orderId:S(o.id),created}; },
  async gb2Start(env,p){ const w=await gbWho(env,p); if(w.err) return {ok:false,error:w.err};
    if(!canPost(w.perm)) return {ok:false,error:'只有主管可以用這個功能發起'};
    let store=w.store;
    if(p.store&&S(p.store)!==store){ if(!(w.perm.admin||w.perm.all)) return {ok:false,error:'只能在本店發起'}; store=S(p.store); }
    if(!S2_STORES.includes(store)) return {ok:false,error:'找不到店別'};
    if((await rows(env,'gb2_orders')).some(x=>S(x.store)===store&&S(x.status)==='collecting')) return {ok:false,error:store+'已經有收單中的訂單了'};
    const id=rid('G'),now=tpStr();
    await ins(env,'gb2_orders',{id,store,status:'collecting',claimerId:w.uid,claimerLabel:w.label,createdAt:now,createdBy:w.uid,createdByLabel:w.label,updatedAt:now});
    return {ok:true,orderId:id,created:true}; },
  async gb2ItemSet(env,p){ return gbItemEdit(env,p,false); },
  async gb2ItemDel(env,p){ return gbItemEdit(env,p,true); },
  async gb2Claim(env,p){ const w=await gbWho(env,p); if(w.err) return {ok:false,error:w.err};
    const o=(await rows(env,'gb2_orders')).find(x=>S(x.id)===S(p.orderId)); if(!o) return {ok:false,error:'找不到訂單'};
    if(S(o.store)!==w.store&&!gbMgrOf(w,S(o.store))) return {ok:false,error:'不是本店的訂單'};
    const st=S(o.status); if(st==='ended'||st==='cancelled') return {ok:false,error:'這筆訂單已結束'};
    if(p.release){ if(!gbCanAdmin(w,o)) return {ok:false,error:'只有認領人或主管可以放棄認領'};
      await upd(env,'gb2_orders',o._row,{claimerId:'',claimerLabel:'',updatedAt:tpStr()}); return {ok:true}; }
    if(S(o.claimerId)&&S(o.claimerId)!==w.uid) return {ok:false,error:'已經有人認領了('+S(o.claimerLabel)+')'};
    await upd(env,'gb2_orders',o._row,{claimerId:w.uid,claimerLabel:w.label,updatedAt:tpStr()});
    return {ok:true}; },
  async gb2Status(env,p){ const w=await gbWho(env,p); if(w.err) return {ok:false,error:w.err};
    const orders=await rows(env,'gb2_orders');
    const o=orders.find(x=>S(x.id)===S(p.orderId)); if(!o) return {ok:false,error:'找不到訂單'};
    if(!gbCanAdmin(w,o)) return {ok:false,error:'只有認領人或主管可以變更狀態'};
    const to=S(p.status); if(!GB2_STATUS[to]) return {ok:false,error:'未知的狀態'};
    const from=S(o.status); if(from===to) return {ok:true,same:true};
    const cfg=await gbCfg(env);
    const items=(await rows(env,'gb2_items')).filter(i=>S(i.orderId)===S(o.id)&&S(i.del)!=='1');
    const boxes=gbBoxes(items);
    if(to!=='cancelled'){ if(boxes<cfg.threshold) return {ok:false,error:'還沒達到 '+cfg.threshold+' 箱(目前 '+boxes+' 箱),只能取消'};
      if(to!=='collecting'&&!S(o.claimerId)) return {ok:false,error:'請先有人認領'}; }
    if(from==='ended'||from==='cancelled') return {ok:false,error:'這筆訂單已結束,不能再變更'};
    if(to==='collecting'&&orders.some(x=>S(x.store)===S(o.store)&&S(x.status)==='collecting'&&S(x.id)!==S(o.id)))
      return {ok:false,error:'本店已有另一筆收單中的訂單'};
    await upd(env,'gb2_orders',o._row,{status:to,updatedAt:tpStr()});
    const ids=[...new Set(items.filter(i=>S(i.userId)&&S(i.proxy)!=='1').map(i=>S(i.userId)))];
    let push=null;
    const cl=S(o.claimerLabel)?'('+S(o.claimerLabel)+')':'';
    const clVi=S(o.claimerLabel)?' ('+gbClaimerVi(o.claimerLabel)+')':'';
    if(to==='paying') push=await gbPush(env,S(o.store),'paying',S(o.id),ids,
      '手套團購進入收錢階段,請把手套費用交給認領人'+cl+'。',
      'Mua chung găng tay đã vào giai đoạn thu tiền, vui lòng nộp tiền găng tay cho người phụ trách'+clVi+'.');
    else if(to==='cancelled') push=await gbPush(env,S(o.store),'cancelled',S(o.id),ids,
      '手套團購因未達叫貨數量已取消。',
      'Mua chung găng tay đã bị hủy do chưa đạt số lượng đặt hàng.');
    else if(to==='arrived') push=await gbPush(env,S(o.store),'arrived',S(o.id),ids,
      '手套已到貨,請訂購人向認領人'+cl+'取貨。',
      'Găng tay đã về, người đã đặt vui lòng đến nhận hàng từ người phụ trách'+clVi+'.');
    return {ok:true,pushed:push?push.sent:0,pushBlocked:!!(push&&push.blocked)}; },
  async gb2Paid(env,p){ const w=await gbWho(env,p); if(w.err) return {ok:false,error:w.err};
    const items=await rows(env,'gb2_items');
    const row=items.find(i=>S(i.id)===S(p.itemId)&&S(i.del)!=='1'); if(!row) return {ok:false,error:'找不到這筆'};
    const o=(await rows(env,'gb2_orders')).find(x=>S(x.id)===S(row.orderId)); if(!o) return {ok:false,error:'找不到訂單'};
    if(!gbCanAdmin(w,o)) return {ok:false,error:'只有認領人或主管可以勾選'};
    const paid=p.paid?'1':'', now=tpStr(), kk=S(row.userId)||('P:'+S(row.userLabel));
    const same=items.filter(i=>S(i.orderId)===S(o.id)&&S(i.del)!=='1'&&(S(i.userId)||('P:'+S(i.userLabel)))===kk);
    const already=same.every(i=>S(i.paid)==='1');
    for(const i of same) await upd(env,'gb2_items',i._row,{paid,paidAt:paid?now:''});
    let push=null;
    if(paid&&!already&&S(row.userId)&&S(row.proxy)!=='1')
      push=await gbPush(env,S(o.store),'paid',S(o.id),[S(row.userId)],
        '認領人'+(S(o.claimerLabel)?'('+S(o.claimerLabel)+')':'')+'已收到你的手套費用,謝謝!',
        'Người phụ trách'+(S(o.claimerLabel)?' ('+gbClaimerVi(o.claimerLabel)+')':'')+' đã nhận được tiền găng tay của bạn, cảm ơn bạn!');
    return {ok:true,pushed:push?push.sent:0,pushBlocked:!!(push&&push.blocked)}; },
  async gb2Vendor(env,p){ const w=await gbWho(env,p); if(w.err) return {ok:false,error:w.err};
    let items=[];
    const allItems=(await rows(env,'gb2_items')).filter(i=>S(i.del)!=='1');
    if(S(p.scope)==='pending'){ if(!(w.perm.admin||w.perm.all)) return {ok:false,error:'沒有權限'};
      const ids=new Set((await rows(env,'gb2_orders')).filter(o=>['closed','paying'].includes(S(o.status))).map(o=>S(o.id)));
      items=allItems.filter(i=>ids.has(S(i.orderId)));
    } else { const o=(await rows(env,'gb2_orders')).find(x=>S(x.id)===S(p.orderId)); if(!o) return {ok:false,error:'找不到訂單'};
      if(S(o.store)!==w.store&&!(w.perm.admin||w.perm.all)) return {ok:false,error:'不是本店的訂單'};
      items=allItems.filter(i=>S(i.orderId)===S(o.id)); }
    if(!items.length) return {ok:false,error:'沒有可彙整的訂單'};
    const by={}; let total=0;
    for(const i of items){ const c=GB2_COLORS.includes(S(i.color))?S(i.color):'均可', n=parseInt(i.boxes,10)||0; if(n<=0)continue;
      total+=n; by[c]=by[c]||{}; by[c][S(i.size)]=(by[c][S(i.size)]||0)+n; }
    const lines=['手套'+total+'箱:'];
    for(const c of GB2_COLORS){ if(!by[c])continue;
      lines.push(c+Object.keys(by[c]).sort((a,b)=>GB2_SIZES.indexOf(a)-GB2_SIZES.indexOf(b)).map(s=>s+'x'+by[c][s]).join(' ')); }
    return {ok:true,text:lines.join('\n')}; },
  async gb2Settings(env,p){ const w=await gbWho(env,p); if(w.err) return {ok:false,error:w.err};
    if(!canPost(w.perm)) return {ok:false,error:'沒有權限'};
    const mo=tpMonth(), by={}; S2_STORES.forEach(s=>by[s]={store:s,times:0,msgs:0}); let tot=0;
    for(const r of await rows(env,'gb2_push')){ if(S(r.month)!==mo)continue;
      const o=by[S(r.store)]=by[S(r.store)]||{store:S(r.store),times:0,msgs:0};
      o.times++; o.msgs+=parseInt(r.count,10)||0; tot+=parseInt(r.count,10)||0; }
    const stores=(w.perm.admin||w.perm.all)?S2_STORES:[w.store];
    const orders=await rows(env,'gb2_orders'), collecting={};
    stores.forEach(s=>collecting[s]=orders.some(o=>S(o.store)===s&&S(o.status)==='collecting'));
    return {ok:true,stores,myStore:w.store,collecting,cfg:await gbCfg(env),usage:Object.values(by),total:tot,month:mo}; },
  async gb2SettingsSet(env,p){ const w=await gbWho(env,p); if(w.err) return {ok:false,error:w.err};
    if(!canPost(w.perm)) return {ok:false,error:'沒有權限'};
    const th=parseInt(p.threshold,10), hr=parseFloat(p.hours);
    if(!(th>=1&&th<=100)) return {ok:false,error:'達標箱數請填 1~100'};
    if(!(hr>=0&&hr<=720)) return {ok:false,error:'收單時限請填 0~720 小時(0=不限)'};
    for(const [k,v] of [['threshold',th],['hours',hr]]){
      const r=(await rows(env,'gb2_settings')).find(x=>S(x.key)===k);
      if(r) await upd(env,'gb2_settings',r._row,{value:v}); else await ins(env,'gb2_settings',{key:k,value:v}); }
    return {ok:true,cfg:await gbCfg(env)}; },
};
async function gbItemEdit(env,p,del){
  const w=await gbWho(env,p); if(w.err) return {ok:false,error:w.err};
  const it=del?null:gbCheckItem(p); if(it&&it.err) return {ok:false,error:it.err};
  const row=(await rows(env,'gb2_items')).find(i=>S(i.id)===S(p.itemId)&&S(i.del)!=='1');
  if(!row) return {ok:false,error:'找不到這筆'};
  const o=(await rows(env,'gb2_orders')).find(x=>S(x.id)===S(row.orderId));
  if(!o||S(o.status)!=='collecting') return {ok:false,error:'收單已結束,不能'+(del?'取消':'修改')};
  if(!(S(row.proxy)!=='1'&&S(row.userId)===w.uid)&&!(S(row.proxy)==='1'&&gbCanAdmin(w,o))) return {ok:false,error:'找不到這筆'};
  await upd(env,'gb2_items',row._row, del?{del:'1'}:it);
  return {ok:true};
}
export async function glovesBanner(env){
  const cfg=await gbCfg(env);
  const items=(await rows(env,'gb2_items')).filter(i=>S(i.del)!=='1');
  const by={}; items.forEach(i=>by[S(i.orderId)]=(by[S(i.orderId)]||0)+(parseInt(i.boxes,10)||0));
  const orders=(await rows(env,'gb2_orders')).filter(o=>!['ended','cancelled'].includes(S(o.status)))
    .sort((a,b)=>gbTime(a.createdAt)-gbTime(b.createdAt)).map(o=>{
      const who=S(o.claimerLabel||o.createdByLabel).replace(/號$/,'');
      const m=/^\d{4}-(\d{2})-(\d{2})/.exec(S(o.createdAt));
      return {id:S(o.id),store:S(o.store),who,md:m?(parseInt(m[1],10)+'/'+parseInt(m[2],10)):'',status:S(o.status),
        statusLabel:GB2_STATUS[S(o.status)]||'',boxes:by[S(o.id)]||0,threshold:cfg.threshold,claimed:!!S(o.claimerId)}; });
  return {updatedAt:tpStr(),orders};
}

// ── notice2 ──
const nList=s=>S(s).split(',').map(x=>x.trim()).filter(Boolean);
async function nCfg(env){ const s=await rows(env,'n2_settings'); const g=k=>S((s.find(x=>S(x.key)===k)||{}).value);
  return {push:g('push')==='1',readersOpen:g('readersOpen')==='1',testMode:g('testMode')==='1'}; }
function nCanManage(n,perm,mgrs){
  if(perm.admin||perm.all) return true;
  if(S(n.creatorId)===perm.uid) return true;
  if(!(canPost(perm)&&perm.store&&S(n.creatorStore)===perm.store)) return false;
  const cm=mgrs.find(m=>S(m.lineUserId)===S(n.creatorId));
  return (cm?S2_LEVELS.indexOf(S(cm.level)):-1)<=perm.idx;
}
const nMatch=(n,u)=>{ if(!u)return false; const st=nList(n.stores),ro=nList(n.roles);
  return !(st.length&&!st.includes(S(u.store)))&&!(ro.length&&!ro.includes(S(u.role))); };
const nExpired=n=>{const e=S(n.endDate).slice(0,10);return !!e&&tpToday()>e;};
function nVisible(n,perm,u,mgrs){ const stt=S(n.status||'published');
  if(stt==='draft') return S(n.creatorId)===perm.uid||perm.admin;
  if(S(n.test)==='1'){ if(S(n.creatorId)===perm.uid||perm.admin) return true;
    return S(n.testTo)==='mgr'&&perm.idx>=0&&!!perm.store&&perm.store===S(n.creatorStore); }
  if(stt==='hidden'||stt==='deleted') return nCanManage(n,perm,mgrs);
  if(perm.admin||perm.idx>=0) return true;
  return nMatch(n,u)&&!nExpired(n); }
function nOut(n,perm,readMap,full,mgrs){
  const body=S(n.body),bodyVi=S(n.bodyVi);
  const o={id:S(n.id),title:S(n.title),titleVi:S(n.titleVi),
    summary:body.replace(/\s+/g,' ').slice(0,60),summaryVi:bodyVi.replace(/\s+/g,' ').slice(0,60),
    tags:nList(n.tags),tagsVi:nList(n.tagsVi),cat:S(n.cat),pinned:S(n.pinned)==='1',
    createdAt:S(n.createdAt),dateLabel:(()=>{const m=/^\d{4}-(\d{2})-(\d{2})/.exec(S(n.createdAt));return m?parseInt(m[1],10)+'/'+parseInt(m[2],10):'';})(),
    endDate:S(n.endDate).slice(0,10),status:S(n.status||'published'),expired:nExpired(n),
    read:!!(readMap&&readMap[S(n.id)]),canManage:nCanManage(n,perm,mgrs),
    stores:nList(n.stores),roles:nList(n.roles),test:S(n.test)==='1',testTo:S(n.testTo)==='mgr'?'mgr':'self'};
  if(perm.admin||perm.idx>=0){o.creatorLabel=S(n.creatorLabel);o.creatorStore=S(n.creatorStore);}
  if(perm.admin)o.creatorId=S(n.creatorId);
  if(full){o.body=body;o.bodyVi=bodyVi;}
  return o;
}
async function nAuth(env,p){ const uid=await who(env,p); if(!uid) return {err:'登入驗證失敗,請重新開啟'};
  const c=await ctx(env,uid);
  const reg=c.u&&S(c.u.left)!=='1'?c.u:null;
  if(c.u&&S(c.u.left)==='1'&&!c.perm.admin) return {err:'此帳號已離職,無法查看公告',left:true};
  return {uid,...c,reg}; }
const nCleanTags=arr=>{ const out=[];
  (Array.isArray(arr)?arr:S(arr).split(/[,，\s]+/)).forEach(t=>{ t=S(t).replace(/^#+/,'').trim().slice(0,20);
    if(t&&!out.includes(t))out.push(t); });
  return out.slice(0,8); };
async function nUpsertTags(env,tags,tagsVi){
  const all=await rows(env,'n2_tags'), now=tpStr();
  for(let i=0;i<tags.length;i++){ const t=tags[i]; if(t==='測試')continue;
    const vi=S(tagsVi&&tagsVi[i]), row=all.find(x=>S(x.tag)===t);
    if(row&&(parseInt(row.uses,10)||0)<0)continue;
    if(row) await upd(env,'n2_tags',row._row,{uses:(parseInt(row.uses,10)||0)+1,lastAt:now,tagVi:vi||S(row.tagVi)});
    else await ins(env,'n2_tags',{tag:t,tagVi:vi,uses:1,lastAt:now}); }
}
function nAudience(users,stores,roles){ return users.filter(u=>S(u.left)!=='1'&&
  !(stores.length&&!stores.includes(S(u.store)))&&!(roles.length&&!roles.includes(S(u.role)))).map(u=>S(u.lineUserId)); }
function nHead(n,vi,isTest){ const st=nList(n.stores),store=st.length===1?st[0]:'',md=S(n.md);
  const h=vi?('Thông báo '+(store||'công ty')+(md?' - '+md:'')):((store?store+'公告':'公司公告')+(md?'-'+md:''));
  return (isTest?'🧪 ':'')+h; }
function nBubble(n,url,isTest,vi){ const col=isTest?'#0284C7':'#7C3AED';
  return {type:'bubble',size:'kilo',
    body:{type:'box',layout:'vertical',spacing:'xs',contents:[
      {type:'text',text:nHead(n,vi,isTest),size:'xs',color:'#6B7280',wrap:true},
      {type:'text',text:vi?S(n.titleVi||n.title):S(n.title),size:'xl',weight:'bold',wrap:true,margin:'sm'}]},
    footer:{type:'box',layout:'vertical',contents:[{type:'button',style:'primary',color:col,height:'sm',
      action:{type:'uri',label:vi?'Xem thông báo':'查看公告',uri:url}}]}}; }
const nFlex=(n,url,isTest,lang)=>{const vi=lang==='vi';
  return {type:'flex',altText:nHead(n,vi,isTest)+':'+(vi?S(n.titleVi||n.title):S(n.title)).slice(0,50),contents:nBubble(n,url,isTest,vi)};};
async function nLogPush(env,c,kind,count,noticeId){
  await ins(env,'n2_pushlog',{time:tpStr(),month:tpMonth(),senderId:c.uid,
    senderLabel:(c.u?label(c.u):'')||c.uid.slice(-4),kind,count,noticeId:noticeId||''}); }
function nPublishers(c){ return c.mgrs.filter(m=>S2_LEVELS.indexOf(S(m.level))>=0&&S(m.lineUserId))
  .map(m=>{const u=c.users.find(x=>S(x.lineUserId)===S(m.lineUserId));
    return {uid:S(m.lineUserId),label:(u&&label(u))||S(m.label)||S(m.level),store:S(m.store||(u&&u.store)||''),level:S(m.level)};})
  .sort((a,b)=>a.store<b.store?-1:a.store>b.store?1:(a.label<b.label?-1:1)); }

const n2 = {
  async n2List(env,p){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:c.err,left:!!c.left};
    if(!c.reg&&!c.perm.admin) return {ok:false,error:'請先完成基本資料',needReg:true};
    const rm={}; (await rows(env,'n2_reads')).forEach(r=>{if(S(r.userId)===c.uid)rm[S(r.noticeId)]=S(r.readAt);});
    const cfg=await nCfg(env), poster=canPost(c.perm), out=[], tagN={};
    const q=S(p.q).trim().toLowerCase().slice(0,40);
    for(const n of await rows(env,'n2_notices')){
      if(!nVisible(n,c.perm,c.reg,c.mgrs)) continue;
      if(q&&!(S(n.title)+' '+S(n.body)+' '+S(n.tags)+' '+S(n.titleVi)+' '+S(n.bodyVi)+' '+S(n.tagsVi)).toLowerCase().includes(q)) continue;
      const o=nOut(n,c.perm,rm,true,c.mgrs);
      o.canReaders=(poster&&nCanManage(n,c.perm,c.mgrs))||(cfg.readersOpen&&!!c.reg);
      out.push(o);
      if(o.status==='published'&&!o.expired) o.tags.forEach((t,i)=>{(tagN[t]=tagN[t]||{n:0,vi:o.tagsVi[i]||''}).n++;});
    }
    out.sort((a,b)=>a.pinned!==b.pinned?(a.pinned?-1:1):S(b.createdAt).localeCompare(S(a.createdAt)));
    return {ok:true,notices:out,tags:Object.keys(tagN).map(k=>({tag:k,tagVi:tagN[k].vi,n:tagN[k].n})).sort((a,b)=>b.n-a.n).slice(0,16),
      cats:N2_CATS,canPost:poster,isAdmin:!!c.perm.admin,publishers:c.perm.admin?nPublishers(c):[],
      stores:S2_STORES,myStore:S(c.perm.store||(c.reg&&c.reg.store)||''),all:!!(c.perm.all||c.perm.admin),cfg,
      unread:out.filter(x=>x.status==='published'&&!x.read&&!x.expired).length}; },
  async n2Get(env,p){ return nGetDone(env,p,false); },
  async n2Done(env,p){ return nGetDone(env,p,true); },
  async n2AudienceCount(env,p){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:'登入驗證失敗'};
    if(!canPost(c.perm)) return {ok:false,error:'沒有權限'};
    const stores=nList(Array.isArray(p.stores)?p.stores.join(','):p.stores), roles=nList(Array.isArray(p.roles)?p.roles.join(','):p.roles);
    return {ok:true,count:nAudience(c.users,stores,roles).length}; },
  async n2Save(env,p){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:'登入驗證失敗'};
    if(!canPost(c.perm)) return {ok:false,error:'只有主管可以發布公告'};
    const title=S(p.title).trim(), body=S(p.body).trim();
    if(!title||title.length>60) return {ok:false,error:'標題必填(最多60字)'};
    if(!body||body.length>3000) return {ok:false,error:'內容必填(最多3000字)'};
    const status=S(p.status||'published')==='draft'?'draft':'published';
    let stores=nList(Array.isArray(p.stores)?p.stores.join(','):p.stores).filter(s=>S2_STORES.includes(s));
    if(!(c.perm.all||c.perm.admin)){ const my=S(c.perm.store); if(!my) return {ok:false,error:'找不到你的店別'}; stores=[my]; }
    const roles=nList(Array.isArray(p.roles)?p.roles.join(','):p.roles).filter(r=>r==='teacher'||r==='counter');
    const endDate=S(p.endDate).trim();
    if(endDate&&!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return {ok:false,error:'到期日格式不正確'};
    const tags=nCleanTags(p.tags), tagsVi=nCleanTags(p.tagsVi);
    const cat=N2_CATS.includes(S(p.cat))?S(p.cat):'', now=tpStr();
    let asU=null, pubAt='';
    if(c.perm.admin){ const as=S(p.asUid).trim();
      if(as){ const mr=c.mgrs.find(m=>S(m.lineUserId)===as&&S2_LEVELS.indexOf(S(m.level))>=0);
        if(!mr) return {ok:false,error:'發布人不在主管清單內'};
        asU=nPublishers(c).find(x=>x.uid===as); }
      const pa=S(p.pubAt).trim();
      if(pa){ if(!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/.test(pa)) return {ok:false,error:'發布日期時間格式不正確'};
        pubAt=pa.replace('T',' ')+':00'; } }
    const cfgNow=await nCfg(env);
    const notices=await rows(env,'n2_notices');
    const old=S(p.id).trim()?notices.find(n=>S(n.id)===S(p.id).trim()):null;
    const wasTest=!!old&&S(old.test)==='1';
    const isTest=!!p.test&&(cfgNow.testMode||wasTest)&&status!=='draft';
    if(isTest&&!tags.includes('測試')){tags.unshift('測試');tagsVi.unshift('測試');}
    if(!isTest&&wasTest){const i=tags.indexOf('測試');if(i>=0){tags.splice(i,1);tagsVi.splice(i,1);}}
    const fields={title,body,titleVi:S(p.titleVi).trim().slice(0,120),bodyVi:S(p.bodyVi).trim().slice(0,6000),
      tags:tags.join(','),tagsVi:tagsVi.join(','),cat,stores:stores.join(','),roles:roles.join(','),
      pinned:p.pinned?1:0,endDate,status,updatedAt:now,test:isTest?1:0,testTo:isTest&&S(p.testTo)==='mgr'?'mgr':'self'};
    const id=S(p.id).trim();
    if(id){ const n=old; if(!n) return {ok:false,error:'找不到這則公告'};
      if(!nCanManage(n,c.perm,c.mgrs)) return {ok:false,error:'沒有權限編輯這則公告'};
      if(S(n.status)==='deleted') return {ok:false,error:'這則公告已刪除,請先還原'};
      if(S(n.status)==='hidden') fields.status='hidden';
      if(asU){fields.creatorId=asU.uid;fields.creatorLabel=asU.label;fields.creatorStore=asU.store;}
      if(pubAt) fields.createdAt=pubAt;
      await upd(env,'n2_notices',n._row,fields);
      const oldT=nList(n.tags),nt=[],nv=[];
      tags.forEach((t,i)=>{if(!oldT.includes(t)){nt.push(t);nv.push(tagsVi[i]||'');}});
      if(fields.status==='published'&&nt.length) await nUpsertTags(env,nt,nv);
      return {ok:true,id,pushed:0}; }
    const nid=rid('N');
    await ins(env,'n2_notices',{id:nid,creatorId:asU?asU.uid:c.uid,
      creatorLabel:asU?asU.label:((c.u&&label(c.u))||S(c.perm.level)||'管理者'),
      creatorStore:asU?asU.store:S((c.u&&c.u.store)||c.perm.store||''),
      createdAt:pubAt||now,hiddenAt:'',hiddenBy:'',prevStatus:'',...fields});
    if(status==='published') await nUpsertTags(env,tags,tagsVi);
    let pushed=0,pushOn=false;
    const md=(()=>{const m=/^\d{4}-(\d{2})-(\d{2})/.exec(pubAt||now);return m?parseInt(m[1],10)+'/'+parseInt(m[2],10):'';})();
    const url='https://liff.line.me/'+S2_LIFF+'?n2=v&nid='+nid;
    if(status==='published'&&isTest){ pushOn=true;
      let tids=[c.uid];
      if(fields.testTo==='mgr'){ const st=S((c.u&&c.u.store)||c.perm.store||'');
        tids=[...new Set([c.uid,...c.mgrs.filter(m=>S2_LEVELS.indexOf(S(m.level))>=0&&S(m.store)===st).map(m=>S(m.lineUserId))])]; }
      const qt=await quotaCheck(env,tids.length);
      if(!qt.ok) return {ok:true,id:nid,pushed:0,pushRequested:true,quotaBlocked:true,quota:qt.q,need:tids.length};
      const pages=[nBubble({...fields,md},url,true,false)];
      if(fields.titleVi||fields.bodyVi) pages.push(nBubble({...fields,md},url,true,true));
      pushed=await multicast(env,tids,{type:'flex',altText:nHead({...fields,md},false,true)+':'+title.slice(0,50),
        contents:pages.length>1?{type:'carousel',contents:pages}:pages[0]});
      if(pushed) await nLogPush(env,c,'test',pushed,nid);
    } else if(status==='published'&&p.push&&cfgNow.push){ pushOn=true;
      const ids=nAudience(c.users,stores,roles);
      const qc=await quotaCheck(env,ids.length);
      if(!qc.ok) return {ok:true,id:nid,pushed:0,pushRequested:true,quotaBlocked:true,quota:qc.q,need:ids.length};
      const lang={}; c.users.forEach(u=>lang[S(u.lineUserId)]=S(u.lang||'zh'));
      const vi=ids.filter(i=>lang[i]==='vi'), zh=ids.filter(i=>lang[i]!=='vi');
      if(zh.length) pushed+=await multicast(env,zh,nFlex({...fields,md},url,false,'zh'));
      if(vi.length) pushed+=await multicast(env,vi,nFlex({...fields,md},url,false,'vi'));
      if(pushed) await nLogPush(env,c,'notice',pushed,nid);
    }
    return {ok:true,id:nid,pushed,pushRequested:pushOn}; },
  async n2Quota(env,p){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:'登入驗證失敗'};
    if(!(c.perm.admin||canPost(c.perm))) return {ok:false,error:'沒有權限'};
    const q=await quota(env), mo=tpMonth(), by={}; let sum=0;
    for(const r of await rows(env,'n2_pushlog')){ if(S(r.month)!==mo)continue;
      const o=by[S(r.senderId)]=by[S(r.senderId)]||{label:S(r.senderLabel),times:0,msgs:0};
      o.times++; o.msgs+=parseInt(r.count,10)||0; sum+=parseInt(r.count,10)||0; }
    return {ok:true,used:q.used,limit:q.limit,autoLimit:q.autoLimit,override:q.override,type:q.type,apiOk:q.apiOk,
      month:mo,byUser:Object.values(by).sort((a,b)=>b.msgs-a.msgs),logged:sum,canSet:!!c.perm.admin}; },
  async n2QuotaSet(env,p){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:'登入驗證失敗'};
    if(!c.perm.admin) return {ok:false,error:'只有網頁管理者可以設定'};
    const v=S(p.limit==null?'':p.limit).trim();
    if(v&&!/^\d{1,7}$/.test(v)) return {ok:false,error:'請輸入整數(留空=使用 LINE 回報的額度)'};
    const r=(await rows(env,'n2_settings')).find(x=>S(x.key)==='quotaLimit');
    if(r) await upd(env,'n2_settings',r._row,{value:v}); else await ins(env,'n2_settings',{key:'quotaLimit',value:v});
    return {ok:true}; },
  async n2Hide(env,p){ return nManage(env,p,async(n)=>upd(env,'n2_notices',n._row,
    p.hidden?{status:'hidden',hiddenAt:tpStr(),hiddenBy:'',updatedAt:tpStr()}
            :{status:'published',hiddenAt:'',hiddenBy:'',updatedAt:tpStr()})); },
  async n2Delete(env,p){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:'登入驗證失敗'};
    const n=(await rows(env,'n2_notices')).find(x=>S(x.id)===S(p.id)); if(!n) return {ok:false,error:'找不到這則公告'};
    if(!nCanManage(n,c.perm,c.mgrs)) return {ok:false,error:'沒有權限'};
    if(p.deleted){ if(S(n.status)==='deleted') return {ok:true};
      await upd(env,'n2_notices',n._row,{status:'deleted',prevStatus:S(n.status||'published'),hiddenAt:tpStr(),hiddenBy:c.uid,pinned:0,updatedAt:tpStr()});
    } else { if(S(n.status)!=='deleted') return {ok:true};
      const prev=S(n.prevStatus||'published');
      await upd(env,'n2_notices',n._row,{status:(prev==='deleted'||!prev)?'published':prev,prevStatus:'',hiddenAt:'',hiddenBy:'',updatedAt:tpStr()}); }
    return {ok:true}; },
  async n2Pin(env,p){ return nManage(env,p,async(n)=>upd(env,'n2_notices',n._row,{pinned:p.pinned?1:0,updatedAt:tpStr()})); },
  async n2Readers(env,p){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:c.err,left:!!c.left};
    if(!c.reg&&!c.perm.admin) return {ok:false,error:'請先完成基本資料',needReg:true};
    const id=S(p.id).trim();
    const n=(await rows(env,'n2_notices')).find(x=>S(x.id)===id);
    if(!n||!nVisible(n,c.perm,c.reg,c.mgrs)) return {ok:false,error:'找不到這則公告'};
    const cfg=await nCfg(env);
    const staff=canPost(c.perm)&&nCanManage(n,c.perm,c.mgrs);
    if(!staff&&!(cfg.readersOpen&&c.reg)) return {ok:false,error:'沒有權限查看'};
    const readAt={}; (await rows(env,'n2_reads')).forEach(r=>{if(S(r.noticeId)===id)readAt[S(r.userId)]=S(r.readAt);});
    const newG=st=>({store:st,total:0,read:[],unread:[],segTotals:{te:0,tl:0,tn:0,c:0}});
    const groups={}; S2_STORES.forEach(s=>groups[s]=newG(s));
    for(const x of c.users){ if(S(x.left)==='1'||!nMatch(n,x))continue;
      const g=groups[S(x.store)]=groups[S(x.store)]||newG(S(x.store));
      g.total++; const sg=seg(x); g.segTotals[sg]++;
      const t=readAt[S(x.lineUserId)];
      if(t)g.read.push({label:S(x.code),time:t,seg:sg}); else g.unread.push({label:S(x.code),seg:sg}); }
    const cmp=(a,b)=>{const x=parseFloat(a),y=parseFloat(b);return(isNaN(x)||isNaN(y))?S(a).localeCompare(S(b)):x-y;};
    let arr=S2_STORES.map(s=>groups[s]).concat(Object.keys(groups).filter(k=>!S2_STORES.includes(k)).map(k=>groups[k]));
    const restricted=!(c.perm.all||c.perm.admin), myStore=S(c.perm.store||(c.reg&&c.reg.store)||'');
    if(restricted) arr=arr.filter(g=>g.store===myStore);
    arr=arr.filter(g=>g.total>0);
    arr.forEach(g=>{g.read.sort((a,b)=>cmp(a.label,b.label));g.unread.sort((a,b)=>cmp(a.label,b.label));});
    return {ok:true,notice:nOut(n,c.perm,{},false,c.mgrs),stores:arr,restricted,myStore,
      at:tpStr().slice(0,16).replace(/-/g,'/')}; },
  async n2Settings(env,p){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:'登入驗證失敗'};
    return {ok:true,cfg:await nCfg(env),canSet:!!c.perm.admin,isMgr:!!(c.perm.admin||canPost(c.perm))}; },
  async n2SettingsSet(env,p){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:'登入驗證失敗'};
    if(!c.perm.admin) return {ok:false,error:'只有管理者可以修改設定'};
    const key=S(p.key); if(!['push','readersOpen','testMode'].includes(key)) return {ok:false,error:'未知的設定'};
    const r=(await rows(env,'n2_settings')).find(x=>S(x.key)===key);
    if(r) await upd(env,'n2_settings',r._row,{value:p.value?'1':'0'});
    else await ins(env,'n2_settings',{key,value:p.value?'1':'0'});
    return {ok:true,cfg:await nCfg(env)}; },
  async n2AiUsage(env,p){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:'登入驗證失敗'};
    if(!canPost(c.perm)) return {ok:false,error:'沒有權限'};
    const mo=tpMonth();
    return {ok:true,count:(await rows(env,'n2_ailog')).filter(r=>S(r.month)===mo).length}; },
  async n2Analyze(env,p){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:'登入驗證失敗'};
    if(!canPost(c.perm)) return {ok:false,error:'沒有權限'};
    const title=S(p.title).trim(), body=S(p.body).trim();
    if(!body) return {ok:false,error:'請先輸入公告內容'};
    const allTags=await rows(env,'n2_tags');
    const banned=allTags.filter(t=>(parseInt(t.uses,10)||0)<0).map(t=>S(t.tag).replace(/^#+/,'').trim()).filter(Boolean);
    const known=allTags.filter(t=>(parseInt(t.uses,10)||0)>=0).sort((a,b)=>(parseInt(b.uses,10)||0)-(parseInt(a.uses,10)||0))
      .slice(0,40).map(t=>S(t.tag)+(t.tagVi?'('+S(t.tagVi)+')':''));
    let glossary=''; try{ glossary=(await rows(env,'glossary')).filter(r=>S(r.zh)&&S(r.vi)).map(r=>S(r.zh)+'='+S(r.vi)).join('、'); }catch(_e){}
    const prompt='你是台越按摩企業的公告整理助手。以下是主管撰寫的公司公告(中文),請產生標籤、建議分類,並翻譯成越南文。\n\n'+
      '【標籤規則】給 3~5 個中文 hashtag(不含#號,每個 2~8 字),代表這則公告的主題,之後用來搜尋。'+
      (known.length?('\n下面是「已經用過的標籤」,同一件事務必優先沿用,不要另創近義詞(例如已有「颱風」就不要再寫「颱風假」):\n'+known.join('、')+'\n'):'\n')+
      (banned.length?('絕對不要使用這些標籤(已由分類或其他欄位涵蓋):'+banned.join('、')+'。\n'):'')+
      '每個標籤都要附越南文翻譯(tagsVi,順序一致)。\n\n'+
      '【分類】只能從這個封閉清單選一個:'+N2_CATS.join('、')+'。\n\n'+
      '【翻譯】把標題與內文翻成自然的越南文,語氣適合對同事公告,保留數字、日期、時間、店名與編號原樣。'+
      (glossary?('固定行話對照,翻譯時務必採用:'+glossary+'\n'):'')+
      '\n【公告標題】'+title+'\n【公告內容】\n'+body+'\n\n'+
      '請嚴格只輸出 JSON(不要 markdown、不要 ```、不要多餘文字):{"tags":["標籤1","標籤2"],"tagsVi":["Vi1","Vi2"],"cat":"分類","titleVi":"越南文標題","bodyVi":"越南文內容"}'+(title?'':'。另外補一個欄位 "title" 為不超過 20 字的中文標題');
    await ins(env,'n2_ailog',{time:tpStr(),month:tpMonth(),userId:c.uid});
    if(!env.GEMINI_API_KEY) return {ok:false,error:'Gemini 失敗:no GEMINI_API_KEY'};
    const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key='+env.GEMINI_API_KEY,
      {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({contents:[{parts:[{text:prompt}]}]})});
    if(!r.ok) return {ok:false,error:'Gemini 失敗:HTTP '+r.status+':'+(await r.text()).slice(0,300)};
    const data=await r.json().catch(()=>null);
    const text=data&&data.candidates&&data.candidates[0]&&data.candidates[0].content&&data.candidates[0].content.parts&&data.candidates[0].content.parts[0]&&data.candidates[0].content.parts[0].text;
    if(!text) return {ok:false,error:'Gemini 失敗:no text in response'};
    const txt=S(text).trim().replace(/^```json\s*/i,'').replace(/^```\s*/,'').replace(/```\s*$/,'').trim();
    try{ const o=JSON.parse(txt);
      const rawT=nCleanTags(o.tags), rawV=Array.isArray(o.tagsVi)?o.tagsVi.map(x=>S(x).replace(/^#+/,'').trim()):[];
      const tags=[],tagsVi=[];
      rawT.forEach((t,i)=>{if(!banned.includes(t)){tags.push(t);tagsVi.push(rawV[i]||'');}});
      const mo=tpMonth();
      return {ok:true,usage:(await rows(env,'n2_ailog')).filter(x=>S(x.month)===mo).length,
        result:{tags,tagsVi,cat:N2_CATS.includes(S(o.cat))?S(o.cat):'',titleVi:S(o.titleVi),bodyVi:S(o.bodyVi),title:S(o.title)}};
    }catch(_e){ return {ok:false,error:'AI 回傳格式無法解析:'+txt.replace(/\s+/g,' ').slice(0,120)}; } },
};
async function nManage(env,p,fn){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:'登入驗證失敗'};
  const n=(await rows(env,'n2_notices')).find(x=>S(x.id)===S(p.id)); if(!n) return {ok:false,error:'找不到這則公告'};
  if(!nCanManage(n,c.perm,c.mgrs)) return {ok:false,error:'沒有權限'};
  await fn(n); return {ok:true}; }
async function nGetDone(env,p,done){ const c=await nAuth(env,p); if(c.err) return {ok:false,error:c.err,left:!!c.left};
  if(!c.reg&&!c.perm.admin) return {ok:false,error:'請先完成基本資料',needReg:true};
  const id=S(p.id).trim();
  const n=(await rows(env,'n2_notices')).find(x=>S(x.id)===id);
  if(!n||!nVisible(n,c.perm,c.reg,c.mgrs)) return {ok:false,error:'找不到這則公告'};
  const rm={}; (await rows(env,'n2_reads')).forEach(r=>{if(S(r.userId)===c.uid)rm[S(r.noticeId)]=S(r.readAt);});
  let firstRead=false;
  if(S(n.status||'published')==='published'&&c.reg&&!rm[id]&&(done||!p.noMark)){
    const now=tpStr(); await ins(env,'n2_reads',{noticeId:id,userId:c.uid,readAt:now}); rm[id]=now; firstRead=true; }
  if(done) return {ok:true,firstRead,readAt:rm[id]||tpStr(),recorded:!!rm[id],title:S(n.title),titleVi:S(n.titleVi)};
  const cfg=await nCfg(env), poster=canPost(c.perm);
  return {ok:true,firstRead,notice:nOut(n,c.perm,rm,true,c.mgrs),readAt:rm[id]||'',
    canReaders:(poster&&nCanManage(n,c.perm,c.mgrs))||(cfg.readersOpen&&!!c.reg),canPost:poster,cfg}; }

const ACTIONS = {...gb, ...n2};
// 共用給 batch2.js（point2/blacklist2/sb2）：身分/權限與 D1 小工具同一套，不重複實作
export { S, tpStr, rows, ins, upd, who, ctx, label, multicast, S2_LEVELS, S2_STORES };
export async function handleAction(env, action, p) {
  const fn = ACTIONS[action];
  if (!fn) return {ok:false,error:'unknown_action'};
  return fn(env, p || {});
}
