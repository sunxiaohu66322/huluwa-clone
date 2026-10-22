'use strict';
/**
 * tools/id-hunt.js —— 在全部 execution context 里搜"商品ID"候选
 *
 * 上一轮已知：页面 DOM 无 data-*、无内联 productId 字段。
 * 本轮换搜法：直接搜 10–16 位纯数字（小店 productId 形如 10001314901341），
 *            并给出每个数字的前后文，判断它是商品ID、还是 hash/时间戳。
 *            同时抓 performance resource URL —— 图片/接口地址里常带 id。
 *
 * 用法：node tools/id-hunt.js [port]
 * 只读：只 evaluate 读值。
 */

const PORT = Number((process.argv[2] || '62000').replace(/\D/g, '')) || 62000;
const WS = globalThis.WebSocket || require('ws');
const out = { port: PORT, contexts: [], results: [], errors: [] };

const HUNT = `(function(){
  var o = { href:'', numCount:0, nums:[], resCount:0, resNums:[], attrCount:0, attrs:[] };
  try { o.href = location.href; } catch(e){}
  var html = '';
  try { html = document.documentElement.outerHTML || ''; } catch(e){}
  var seen = {}, list = [];
  var re = /\\d{10,16}/g, m;
  while ((m = re.exec(html)) && list.length < 400) {
    var v = m[0];
    if (seen[v]) continue;
    seen[v] = 1;
    var a = Math.max(0, m.index - 45), b = Math.min(html.length, m.index + v.length + 45);
    list.push({ v: v, ctx: html.slice(a, b).replace(/\\s+/g, ' ').slice(0, 110) });
  }
  o.numCount = list.length;
  o.nums = list.slice(0, 25);

  // 资源 URL 里的数字（图片 CDN / 预取接口）
  try {
    var rs = performance.getEntriesByType('resource') || [];
    o.resCount = rs.length;
    var rsSeen = {}, rn = [];
    for (var i = 0; i < rs.length && rn.length < 20; i++) {
      var u = rs[i].name || '';
      var mm = u.match(/\\d{10,16}/g);
      if (mm) {
        for (var j = 0; j < mm.length; j++) {
          if (!rsSeen[mm[j]]) { rsSeen[mm[j]] = 1; rn.push({ v: mm[j], u: u.slice(0, 120) }); break; }
        }
      }
    }
    o.resNums = rn;
  } catch(e){}

  // 元素上的自定义属性名（排除标准属性）
  try {
    var STD = {id:1,class:1,style:1,src:1,href:1,title:1,alt:1,role:1,'aria-label':1,'aria-hidden':1,width:1,height:1};
    var as = {}, cnt = 0, els = document.querySelectorAll('*');
    for (var k = 0; k < els.length && cnt < 40; k++) {
      var at = els[k].attributes || [];
      for (var q = 0; q < at.length; q++) {
        var nm = at[q].name;
        if (STD[nm] || nm.indexOf('data-') === 0 || nm.indexOf('on') === 0) continue;
        if (!as[nm]) { as[nm] = 1; cnt++; o.attrs.push({ n: nm, sample: String(at[q].value).slice(0, 50) }); }
      }
    }
    o.attrCount = cnt;
  } catch(e){}

  return JSON.stringify(o).slice(0, 6000);
})()`;

function run() {
  return new Promise((resolve) => {
    const ws = new WS(`ws://127.0.0.1:${PORT}`);
    let id = 0; const waits = new Map(); let done = false;
    const ctxIds = [];

    const send = (method, params = {}, sessionId = null, timeout = 8000) =>
      new Promise((res) => {
        const i = ++id;
        const t = setTimeout(() => { waits.delete(i); res({ __timeout: true }); }, timeout);
        waits.set(i, (m) => { clearTimeout(t); res(m); });
        const msg = { id: i, method, params };
        if (sessionId) msg.sessionId = sessionId;
        try { ws.send(JSON.stringify(msg)); } catch (e) { clearTimeout(t); waits.delete(i); res({ __err: String(e) }); }
      });

    const finish = () => { if (done) return; done = true; try { ws.close(); } catch (_) {} resolve(); };

    ws.addEventListener('open', async () => {
      ws.addEventListener('message', (e) => {
        let m; try { m = JSON.parse(e.data); } catch (_) { return; }
        if (m.method === 'Runtime.executionContextCreated' && m.params && m.params.context) {
          const c = m.params.context;
          if (c.id && c.auxData && c.auxData.isDefault) ctxIds.push({ id: c.id, frame: c.auxData.frameId || '', origin: c.origin || '' });
          else if (c.id) ctxIds.push({ id: c.id, frame: (c.auxData && c.auxData.frameId) || '', origin: c.origin || '' });
        }
        if (m.id && waits.has(m.id)) { const f = waits.get(m.id); waits.delete(m.id); f(m); }
      });

      // 62000 桥只转发命令/响应、不转发事件 —— 所以 contextId 按 id 探测（1..14）
      const uniq = [];
      for (let c = 1; c <= 14; c++) uniq.push({ id: c, origin: '' });
      out.contexts = uniq.map(c => ({ id: c.id, origin: 'probe' }));

      for (const c of uniq) {
        const r = await send('Runtime.evaluate', { expression: HUNT, returnByValue: true, contextId: c.id }, null, 9000);
        const rec = { ctx: c.id, origin: c.origin };
        const v = r && r.result && r.result.result ? r.result.result.value : null;
        if (typeof v === 'string') {
          try { Object.assign(rec, JSON.parse(v)); } catch (_) { rec.raw = v.slice(0, 150); }
        } else {
          rec.raw = JSON.stringify(r).slice(0, 150);
        }
        out.results.push(rec);
      }
      finish();
    });

    ws.addEventListener('error', () => { out.errors.push('ws error'); finish(); });
    setTimeout(finish, 60000);
  });
}

run().then(() => {
  console.log(JSON.stringify(out, null, 2));
  const any = out.results.some(r => (r.numCount || 0) > 0 || (r.resNums || []).length > 0);
  process.exit(any ? 0 : 4);
});
