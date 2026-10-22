'use strict';
/** 通过 CDP(19333) 在葫芦娃登录页点【登录/激活】。只点按钮。 */
const path = require('path');
const http = require('http');
const RT = path.join(process.env.APPDATA || '', 'huluwa', 'driver-runtime');
const WebSocket = require(path.join(RT, 'node_modules', 'ws'));
const PORT = Number(process.argv[2] || 19333);

const get = (p) => new Promise((res, rej) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p, timeout: 3000 }, (r) => {
    let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => res(b));
  }).on('error', rej);
});

(async () => {
  const list = JSON.parse(await get('/json/list'));
  const page = list.find((t) => t.type === 'page' && /login/.test(t.url)) || list.find((t) => t.type === 'page');
  if (!page) { console.log('no page'); return; }
  console.log('page:', page.title, page.url);
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  let id = 0; const pend = new Map();
  const call = (method, params) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await new Promise((r) => ws.on('open', r));
  ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });

  const q = async (expr) => (await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result;

  const list1 = await q(`JSON.stringify([...document.querySelectorAll('button,[role=button],a,div,span')]
    .filter(e => /登录|激活|进入|开始/.test((e.innerText||'').trim()) && (e.innerText||'').trim().length < 12)
    .map(e => ({ tag: e.tagName, txt: (e.innerText||'').trim(), id: e.id, cls: String(e.className).slice(0,60) })))`);
  console.log('candidates:', list1.result && list1.result.value);

  const click = await q(`(() => {
    const els = [...document.querySelectorAll('button,[role=button],a,div,span')];
    const hit = els.find(e => /^登\\s*录$/.test((e.innerText||'').trim()))
      || els.find(e => /登录|激活/.test((e.innerText||'').trim()) && (e.innerText||'').trim().length < 12);
    if (!hit) return 'no-button';
    const r = hit.getBoundingClientRect();
    hit.click();
    return 'clicked:' + (hit.innerText||'').trim() + '@' + Math.round(r.x) + ',' + Math.round(r.y);
  })()`);
  console.log('click:', click.result && click.result.value);
  await new Promise((r) => setTimeout(r, 4000));
  const after = await q(`document.body.innerText.slice(0,300)`);
  console.log('after:', JSON.stringify(after.result && after.result.value));
  try { ws.close(); } catch {}
  process.exit(0);
})().catch((e) => { console.log('ERR', e.message); process.exit(1); });
