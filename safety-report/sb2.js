/* sb2.js v1.0-002 計分板（員工專區 ?sb2）— 原 repo 缺檔，CF 化第2批補齊
   後端 action：sb2Home/sb2List/sb2Create/sb2Join/sb2Room/sb2Round/sb2Undo/sb2Close
   規則（同 GAS sb2.gs）：每一輪沒輸入分數（也不是未參加）的人＝贏家，只能 1 位；贏家分數＝所有輸家分數總和。 */
(function () {
  const { useState, useEffect } = React;
  const C = window.S2Core;
  if (!C) {
    window.Sb2Routes = () => React.createElement('div', { className: 'p-6 text-center text-red-400' }, '載入失敗:缺少 safety2.js');
    return;
  }
  const { api, useLoad, Box, Card, Btn, Loading, Msg, NeedUser, go, barOf } = C;
  const h = React.createElement;

  function roomCard(r, key) {
    return h('button', {
      key: key, onClick: () => go('sb2=room&code=' + encodeURIComponent(r.code)),
      className: 'w-full text-left rounded-2xl bg-gray-900 border border-gray-800 p-4 active:bg-gray-800'
    },
      h('div', { className: 'flex items-center justify-between gap-2' },
        h('span', { className: 'font-bold text-white' }, '🎲 ' + (r.name || '計分板') + ' CF'),
        h('span', { className: 'text-xs text-gray-400' }, '代碼 ' + r.code)),
      h('p', { className: 'text-sm text-gray-400 mt-1' },
        (r.pub ? '公開・' : '私人・') + r.players.length + ' 人・' + r.rounds + ' 輪' +
        (r.status === 'closed' ? '・已結束' : '') + (r.owner ? '・我建立的' : '')),
      h('p', { className: 'text-xs text-gray-500 mt-1' },
        r.players.map(x => x.no + (x.me ? '(我)' : '')).join('、')));
  }

  function HomePage() {
    const [hs, hr] = useLoad('sb2Home', {});
    const [ls, lr] = useLoad('sb2List', {});
    const [name, setName] = useState('');
    const [pub, setPub] = useState(true);
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const reload = () => { hr(); lr(); };
    if (hs.loading && !hs.data) return h(Loading, { text: '載入計分板中…' });
    if (!hs.data || !hs.data.ok) return h(Msg, { text: (hs.data && hs.data.error) || '載入失敗' });
    const mine = hs.data.rooms || [];
    const pubRooms = (ls.data && ls.data.ok ? ls.data.rooms : []).filter(r => !r.joined);
    const create = async () => {
      setBusy(true); setErr('');
      const r = await api('sb2Create', { name: name.trim(), pub: pub ? '1' : '' });
      setBusy(false);
      if (r && r.ok) go('sb2=room&code=' + encodeURIComponent(r.room.code));
      else setErr((r && r.error) || '建立失敗');
    };
    const join = async () => {
      const cd = code.trim(); if (!cd) { setErr('請輸入房間代碼'); return; }
      setBusy(true); setErr('');
      const r = await api('sb2Join', { code: cd });
      setBusy(false);
      if (r && r.ok) go('sb2=room&code=' + encodeURIComponent(r.room.code));
      else setErr((r && r.error) || '加入失敗');
    };
    return h(Box, barOf(hs, reload),
      h('h1', { className: 'text-2xl font-bold text-white text-center' }, '🎲 計分板 CF'),
      err && h('p', { className: 'text-sm text-red-400 text-center' }, err),
      h(Card, { className: 'space-y-3' },
        h('p', { className: 'font-bold text-white' }, '建立新房間'),
        h('input', {
          value: name, onChange: e => setName(e.target.value), maxLength: 20,
          placeholder: '房間名稱(可留空)', className: 'w-full rounded-xl bg-gray-800 border border-gray-700 px-3 py-2.5 text-white'
        }),
        h('label', { className: 'flex items-center gap-2 text-sm text-gray-300' },
          h('input', { type: 'checkbox', checked: pub, onChange: e => setPub(e.target.checked) }),
          '公開房間（其他人可在列表看到並加入）'),
        h(Btn, { onClick: create, disabled: busy, loading: busy }, '建立房間')),
      h(Card, { className: 'space-y-3' },
        h('p', { className: 'font-bold text-white' }, '用代碼加入'),
        h('input', {
          value: code, onChange: e => setCode(e.target.value.replace(/\D/g, '').slice(0, 5)),
          inputMode: 'numeric', placeholder: '房間代碼(4~5 位數)',
          className: 'w-full rounded-xl bg-gray-800 border border-gray-700 px-3 py-2.5 text-white'
        }),
        h(Btn, { onClick: join, disabled: busy, loading: busy, color: 'bg-gray-700 text-white' }, '加入房間')),
      h('p', { className: 'text-sm font-bold text-violet-300 px-1 pt-2' }, '我參加的房間'),
      mine.length ? mine.map(r => roomCard(r, 'm' + r.code))
        : h(Card, null, h('p', { className: 'text-center text-gray-400 text-sm' }, '還沒有參加的房間')),
      h('p', { className: 'text-sm font-bold text-violet-300 px-1 pt-2' }, '公開進行中（3 天內）'),
      pubRooms.length ? pubRooms.map(r => roomCard(r, 'p' + r.code))
        : h(Card, null, h('p', { className: 'text-center text-gray-400 text-sm' }, '目前沒有公開房間')));
  }

  function RoomPage({ code }) {
    const [st, reload] = useLoad('sb2Room', { code });
    const [inp, setInp] = useState({});
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    useEffect(() => {
      const t = setInterval(() => reload(), 20000);
      return () => clearInterval(t);
    }, [code]);
    if (st.loading && !st.data) return h(Loading, { text: '載入房間中…' });
    if (!st.data || !st.data.ok) return h(Box, null,
      h(Msg, { text: (st.data && st.data.error) || '載入失敗' }),
      h(Btn, { onClick: () => go('sb2=l'), color: 'bg-gray-700 text-white' }, '回計分板列表'));
    const room = st.data.room, rounds = st.data.rounds || [];
    const totals = {};
    room.players.forEach(x => { totals[x.uid] = 0; });
    rounds.forEach(rd => Object.keys(rd.scores || {}).forEach(uid => {
      if (typeof rd.scores[uid] === 'number') totals[uid] = (totals[uid] || 0) + rd.scores[uid];
    }));
    const open = room.status === 'open';
    const setOne = (uid, patch) => setInp(s => Object.assign({}, s, { [uid]: Object.assign({}, s[uid] || { v: '', x: false }, patch) }));
    const submit = async () => {
      const scores = {};
      room.players.forEach(x => {
        const o = inp[x.uid] || { v: '', x: false };
        scores[x.uid] = o.x ? 'x' : (String(o.v).trim() === '' ? '' : String(parseInt(o.v, 10)));
      });
      setBusy(true); setErr('');
      const rid = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const r = await api('sb2Round', { code, rid, scores: JSON.stringify(scores) });
      setBusy(false);
      if (r && r.ok) { setInp({}); reload(); }
      else setErr((r && r.error) || '記錄失敗');
    };
    const undo = async () => {
      if (!window.confirm('刪除最後一輪（第 ' + room.rounds + ' 輪）？')) return;
      setBusy(true); setErr('');
      const r = await api('sb2Undo', { code, n: String(room.rounds) });
      setBusy(false);
      if (r && r.ok) reload(); else setErr((r && r.error) || '刪除失敗');
    };
    const close = async () => {
      if (!window.confirm('結束這一局？結束後不能再記分。')) return;
      setBusy(true); setErr('');
      const r = await api('sb2Close', { code });
      setBusy(false);
      if (r && r.ok) reload(); else setErr((r && r.error) || '結束失敗');
    };
    const join = async () => {
      setBusy(true); setErr('');
      const r = await api('sb2Join', { code });
      setBusy(false);
      if (r && r.ok) reload(); else setErr((r && r.error) || '加入失敗');
    };
    const fmt = v => v === 'x' ? '未參加' : (v > 0 ? '+' + v : String(v));
    return h(Box, barOf(st, reload),
      h('div', { className: 'text-center space-y-1' },
        h('h1', { className: 'text-2xl font-bold text-white' }, '🎲 ' + (room.name || '計分板') + ' CF'),
        h('p', { className: 'text-sm text-gray-400' },
          '代碼 ' + room.code + '・' + (room.pub ? '公開' : '私人') + '・' + room.rounds + ' 輪' + (open ? '' : '・已結束'))),
      err && h('p', { className: 'text-sm text-red-400 text-center' }, err),
      h(Card, { className: 'space-y-2' },
        h('p', { className: 'font-bold text-white' }, '總分'),
        room.players.map(x => h('div', { key: x.uid, className: 'flex items-center justify-between' },
          h('span', { className: 'text-gray-200' }, x.no + (x.me ? '（我）' : '') + (room.owner && x.me ? '・建立者' : '')),
          h('span', { className: 'font-bold ' + ((totals[x.uid] || 0) >= 0 ? 'text-emerald-400' : 'text-red-400') },
            fmt(totals[x.uid] || 0))))),
      !room.joined && open && h(Btn, { onClick: join, disabled: busy, loading: busy }, '加入這一局'),
      room.joined && open && h(Card, { className: 'space-y-3' },
        h('p', { className: 'font-bold text-white' }, '記一輪'),
        h('p', { className: 'text-xs text-gray-400' }, '輸家填輸的分數；贏家留空（只能 1 位，贏家得分＝輸家總和）；沒參加勾「未參加」。'),
        room.players.map(x => {
          const o = inp[x.uid] || { v: '', x: false };
          return h('div', { key: x.uid, className: 'flex items-center gap-2' },
            h('span', { className: 'w-20 shrink-0 text-gray-200 text-sm' }, x.no + (x.me ? '(我)' : '')),
            h('input', {
              value: o.v, disabled: o.x, inputMode: 'numeric', placeholder: '贏家留空',
              onChange: e => setOne(x.uid, { v: e.target.value.replace(/\D/g, '').slice(0, 5) }),
              className: 'flex-1 min-w-0 rounded-xl bg-gray-800 border border-gray-700 px-3 py-2 text-white disabled:opacity-40'
            }),
            h('label', { className: 'flex items-center gap-1 text-sm text-gray-300 shrink-0' },
              h('input', { type: 'checkbox', checked: o.x, onChange: e => setOne(x.uid, { x: e.target.checked }) }),
              '未參加'));
        }),
        h(Btn, { onClick: submit, disabled: busy, loading: busy }, '記錄這一輪')),
      h('p', { className: 'text-sm font-bold text-violet-300 px-1 pt-2' }, '每一輪'),
      rounds.length ? h(Card, { className: 'space-y-2 overflow-x-auto' },
        rounds.slice().reverse().map(rd => h('div', { key: rd.n, className: 'flex items-center justify-between gap-2 text-sm border-b border-gray-800 pb-2 last:border-0 last:pb-0' },
          h('span', { className: 'text-gray-400 shrink-0' }, '第 ' + rd.n + ' 輪'),
          h('span', { className: 'text-gray-200 text-right' },
            room.players.map(x => x.no + ' ' + fmt((rd.scores || {})[x.uid] === undefined ? 'x' : rd.scores[x.uid])).join('・')))))
        : h(Card, null, h('p', { className: 'text-center text-gray-400 text-sm' }, '還沒有紀錄')),
      room.joined && open && room.rounds > 0 && h(Btn, { onClick: undo, disabled: busy, color: 'bg-gray-700 text-white' }, '刪除最後一輪'),
      room.owner && open && h(Btn, { onClick: close, disabled: busy, color: 'bg-red-600 text-white' }, '結束這一局'),
      h(Btn, { onClick: () => go('sb2=l'), color: 'bg-gray-800 text-gray-200 border border-gray-600' }, '回計分板列表'));
  }

  function Sb2Routes() {
    const q = new URLSearchParams(location.search);
    const p = q.get('sb2') || 'l';
    const code = q.get('code') || '';
    return h(NeedUser, {
      render: () => (p === 'room' && code) ? h(RoomPage, { code }) : h(HomePage, null)
    });
  }
  window.Sb2Routes = Sb2Routes;
})();
