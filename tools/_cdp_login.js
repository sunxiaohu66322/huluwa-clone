'use strict';
/** 通过 CDP(19222) 在葫芦娃登录页点一次【登录】。只点按钮，不改任何数据。 */
const path = require('path');
const http = require('http');
const RT = path.join(process.env.APPDATA || '', 'huluwa', 'driver-runtime');
const WebSocket = require(path.join(RT, 'node_modules', 'ws'));

const PORT = Number(process.argv[2] || 19222);
const get = (p) => new Promise((res, rej) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p, timeout: 3000 }, (r) => {
    let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => res(b));
  }).on('error', rej);
});

(async () => {
  const raw = await get('/json/list');
  const list = JSON.parse(raw);
  console.log('targets:', list.map((t) => `${t.type} ${t.title} ${t.url}`.slice(0, 120)));
  const page = list.find((t) => t.type === 'page');
  if (!page) { console.log('没有 page target'); return; }
  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  let id = 0;
  const send = (method, params) => ws.send(JSON.stringify({ id: ++id, method, params }));
  await new Promise((r) => ws.on('open', r));
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.id === 1) console.log('bodyText:', JSON.stringify(String(m.result && m.result.result && m.result.result.value || '').slice(0, 400)));
    if (m.id === 2) console.log('click:', JSON.stringify(m.result && m.result.result));
  });
  send('Runtime.evaluate', { expression: 'document.body.innerText', returnByValue: true });
  await new Promise((r) => setTimeout(r, 600));
  const clickJs = `(() => {
    const els = [...document.querySelectorAll('button,div,span,a,input')];
    const hit = els.find(e => (e.innerText||e.value||'').trim() === '登录') ||
                els.find(e => /登录/.test((e.innerText||e.value||'')) && (e.innerText||'').length < 12);
    if (!hit) return 'no-button';
    hit.click();
    return 'clicked:' + (hit.innerText||hit.value||hit.tagName);
  })()`;
  send('Runtime.evaluate', { expression: clickJs, returnByValue: true });
  await new Promise((r) => setTimeout(r, 3000));
  try { ws.close(); } catch {}
  process.exit(0);
})().catch((e) => { console.log('ERR', e.message); process.exit(1); });
