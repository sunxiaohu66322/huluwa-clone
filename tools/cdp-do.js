'use strict';
// 在 9333 的页面上执行一次点击（默认 #go 登录按钮）。用法：node cdp-do.js "<selector>" ["<js expr>"]
const http = require('http');
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => { try { res(JSON.parse(Buffer.concat(c).toString('utf8'))); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
(async () => {
  const sel = process.argv[2] || '#go';
  const list = await getJson('http://127.0.0.1:9333/json/list');
  const page = list.find(t => t.type === 'page');
  if (!page) { console.log(JSON.stringify({ ok: false, error: 'no page' })); return; }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  const send = (method, params) => new Promise(res => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  await new Promise(r => ws.addEventListener('open', r));
  const expr = `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if(!el) return 'NOT_FOUND'; el.click(); return 'CLICKED:' + (el.innerText||el.id); })()`;
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  console.log(JSON.stringify({ url: page.url, result: r.result && r.result.result && r.result.result.value }));
  ws.close();
})();
