'use strict';
// 只读探针：连 9333 的登录页，把输入框/按钮/本地存储导出来。不改任何东西。
const http = require('http');

function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => {
      const c = [];
      r.on('data', (d) => c.push(d));
      r.on('end', () => { try { res(JSON.parse(Buffer.concat(c).toString('utf8'))); } catch (e) { rej(e); } });
    }).on('error', rej);
  });
}

(async () => {
  const list = await getJson('http://127.0.0.1:9333/json/list');
  const page = list.find((t) => t.type === 'page' && /login|登录/.test(t.url + t.title));
  if (!page) { console.log(JSON.stringify({ ok: false, error: 'no login page', list: list.map(t => t.title) })); return; }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const send = (method, params) => new Promise((res) => {
    const mid = ++id;
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  await new Promise((r) => ws.addEventListener('open', r));

  const expr = `(() => {
    const out = { url: location.href, title: document.title };
    out.inputs = [...document.querySelectorAll('input')].map(i => ({ id: i.id, name: i.name, type: i.type, ph: i.placeholder, val: i.value, vis: !!(i.offsetWidth||i.offsetHeight) }));
    out.buttons = [...document.querySelectorAll('button,[role=button],a.btn,.btn,div[onclick]')].map(b => ({ tag: b.tagName, id: b.id, cls: b.className && String(b.className).slice(0,60), txt: (b.innerText||'').trim().slice(0,40), vis: !!(b.offsetWidth||b.offsetHeight) })).filter(b => b.vis);
    try { out.ls = Object.fromEntries(Object.entries(localStorage).map(([k,v]) => [k, String(v).slice(0,120)])); } catch (e) { out.ls = String(e.message); }
    out.bodyText = (document.body.innerText || '').slice(0, 800);
    return JSON.stringify(out);
  })()`;
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: false });
  const val = r.result && r.result.result && r.result.result.value;
  console.log(val || JSON.stringify(r).slice(0, 1500));
  ws.close();
})();
