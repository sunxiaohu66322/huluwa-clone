'use strict';
/**
 * tools/webview-probe.js —— 到 page / webview 类型的 target 里找商品数据层
 *
 * 上一轮结论：11 个 worker target 全部 attach 成功但 Runtime.evaluate 超时
 *            → worker 不向 CDP 暴露 JS 环境，此路不通。
 * 本轮换靶：targets 里有 webview（小店页面）与 AppIndex（servicewechat page-frame），
 *          小程序逻辑层通常挂在后者。
 *
 * 用法：node tools/webview-probe.js [port] [filterSubstr]
 * 只读：只 evaluate 读值，不点击、不导航、不写。
 */

const PORT = Number((process.argv[2] || '62000').replace(/\D/g, '')) || 62000;
const FILTER = process.argv[3] || '';
const URL = `ws://127.0.0.1:${PORT}`;
const WS = globalThis.WebSocket || require('ws');

const out = { port: PORT, ts: new Date().toISOString(), picked: [], results: [], errors: [] };

const PROBE = `(function(){
  var o = { href:'', title:'', keys:[], wx:{}, hit:0, samples:[], nodeCount:0, textLen:0 };
  try { o.href = location.href; o.title = document.title; } catch(e){}
  try { o.nodeCount = document.querySelectorAll('*').length; } catch(e){}
  try { o.textLen = document.body ? document.body.innerText.length : 0; } catch(e){}
  try { o.keys = Object.keys(globalThis).slice(0, 120); } catch(e){}
  try {
    o.wx = {
      __wxAppData:   typeof __wxAppData  !== 'undefined' ? Object.keys(__wxAppData||{}).length  : -1,
      __wxAppCode__: typeof __wxAppCode__!== 'undefined' ? Object.keys(__wxAppCode__||{}).length: -1,
      __wxConfig:    typeof __wxConfig   !== 'undefined' ? 1 : -1,
      __wxAppDataKeys: typeof __wxAppData!== 'undefined' ? Object.keys(__wxAppData||{}).slice(0,12) : [],
      wx:            typeof wx !== 'undefined' ? 1 : -1,
    };
  } catch(e){ o.wx = { err: String(e).slice(0,80) }; }
  var seen = new WeakSet(), budget = 1500;
  function walk(x, d){
    if (!x || typeof x !== 'object' || d > 3 || budget-- <= 0 || o.hit >= 6) return;
    try { if (seen.has(x)) return; seen.add(x); } catch(e){ return; }
    var ks; try { ks = Object.keys(x); } catch(e){ return; }
    for (var i=0;i<ks.length;i++){
      var k = ks[i], v;
      try { v = x[k]; } catch(e){ continue; }
      if (/^(productId|goodsId|spuId|product_id|goods_id)$/i.test(k)) {
        o.hit++;
        var s = String(v);
        if (/^\\d{8,}$/.test(s) && o.samples.length < 4) o.samples.push({ key:k, val:s });
      }
      if (v && typeof v === 'object') walk(v, d+1);
    }
  }
  try { walk(globalThis, 0); } catch(e){}
  if (o.hit === 0) {
    try {
      var m = (document.documentElement.outerHTML || '').match(/"productId"\\s*:\\s*"?\\d+/g);
      if (m) { o.hit = m.length; o.samples.push({ key:'html', val:m[0].slice(0,60) }); }
    } catch(e){}
  }
  return JSON.stringify(o).slice(0, 2500);
})()`;

function run() {
  return new Promise((resolve) => {
    const ws = new WS(URL);
    let id = 0;
    const waits = new Map();
    let done = false;

    const send = (method, params = {}, sessionId = null, timeout = 5000) =>
      new Promise((res) => {
        const i = ++id;
        const t = setTimeout(() => { waits.delete(i); res({ __timeout: true }); }, timeout);
        waits.set(i, (m) => { clearTimeout(t); res(m); });
        const msg = { id: i, method, params };
        if (sessionId) msg.sessionId = sessionId;
        try { ws.send(JSON.stringify(msg)); } catch (e) { clearTimeout(t); waits.delete(i); res({ __err: String(e) }); }
      });

    const finish = () => { if (done) return; done = true; try { ws.close(); } catch(_){} resolve(); };

    ws.addEventListener('open', async () => {
      ws.addEventListener('message', (e) => {
        let m; try { m = JSON.parse(e.data); } catch(_) { return; }
        if (m && m.id && waits.has(m.id)) { const f = waits.get(m.id); waits.delete(m.id); f(m); }
      });

      const ping = await send('Runtime.evaluate', { expression: '1+1', returnByValue: true }, null, 5000);
      if (!(ping && ping.result && ping.result.result && ping.result.result.value === 2)) {
        out.errors.push('默认 session CDP 不通'); finish(); return;
      }

      const tl = await send('Target.getTargets', {});
      const all = (tl && tl.result && tl.result.targetInfos) || [];
      const want = all.filter(t =>
        (t.type === 'page' || t.type === 'webview' || t.type === 'iframe') &&
        (FILTER === '' || (t.url || '').includes(FILTER) || (t.title || '').includes(FILTER))
      );
      out.picked = want.map(t => ({ type: t.type, id: (t.targetId||'').slice(0,12), title: (t.title||'').slice(0,30), url: (t.url||'').slice(0,80) }));

      for (const t of want) {
        const rec = { type: t.type, title: (t.title||'').slice(0,30), url: (t.url||'').slice(0,80) };
        const at = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
        const sid = at && at.result && at.result.sessionId;
        if (!sid) { rec.attach = 'fail'; out.results.push(rec); continue; }
        rec.attach = 'ok';

        const r = await send('Runtime.evaluate', { expression: PROBE, returnByValue: true }, sid, 6000);
        const v = r && r.result && r.result.result ? r.result.result.value : null;
        if (typeof v === 'string') {
          try { Object.assign(rec, JSON.parse(v)); } catch(_) { rec.raw = v.slice(0,200); }
        } else {
          rec.raw = JSON.stringify(r).slice(0,150);
        }
        out.results.push(rec);
        try { await send('Target.detachFromTarget', { sessionId: sid }); } catch(_){}
      }
      finish();
    });

    ws.addEventListener('error', () => { out.errors.push('ws error'); finish(); });
    setTimeout(finish, 90000);
  });
}

run().then(() => {
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.results.some(r => (r.hit||0) > 0) ? 0 : 4);
});
