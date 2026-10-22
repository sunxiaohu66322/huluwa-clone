'use strict';
// 点登录并抓全过程：console / 异常 / 网络失败 / 页面变化
const http = require('http');
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => { try { res(JSON.parse(Buffer.concat(c).toString('utf8'))); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const list = await getJson('http://127.0.0.1:9333/json/list');
  const page = list.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map(); const events = [];
  const send = (method, params) => new Promise(res => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled') events.push('console:' + m.params.type + ':' + (m.params.args || []).map(a => a.value || a.description || '').join(' ').slice(0, 200));
    if (m.method === 'Runtime.exceptionThrown') events.push('EXC:' + (m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description || m.params.exceptionDetails.text).slice(0, 300));
    if (m.method === 'Log.entryAdded') events.push('log:' + m.params.entry.level + ':' + String(m.params.entry.text).slice(0, 200));
    if (m.method === 'Network.loadingFailed') events.push('netfail:' + m.params.errorText + ' ' + (m.params.requestId || ''));
    if (m.method === 'Network.responseReceived') events.push('resp:' + m.params.response.status + ' ' + String(m.params.response.url).slice(0, 140));
  });
  await new Promise(r => ws.addEventListener('open', r));
  await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable');
  const r = await send('Runtime.evaluate', { expression: `document.getElementById('go').click(); 'clicked'`, returnByValue: true });
  console.log('click:', JSON.stringify(r.result && r.result.result));
  await sleep(6000);
  const st = await send('Runtime.evaluate', { expression: `JSON.stringify({url:location.href,txt:(document.body.innerText||'').slice(0,400)})`, returnByValue: true });
  console.log('after:', st.result && st.result.result && st.result.result.value);
  console.log('events:', JSON.stringify(events.slice(-25), null, 1));
  ws.close();
})();
