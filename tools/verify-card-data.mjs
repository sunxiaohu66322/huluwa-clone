// 直接在页面里读 DATA，确认 vids/video 字段与渲染函数行为
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const WANT = process.argv[2] || '10000232840068';
const HTML = 'file:///D:/huluwa_clone/download-check.html';
const CAND = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const exe = CAND.find((p) => fs.existsSync(p));
if (!exe) { console.log('无浏览器'); process.exit(1); }

const userDir = path.join(os.tmpdir(), 'cdp-d-' + Date.now());
const port = 9900 + Math.floor(Math.random() * 80);
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`, '--no-first-run', '--allow-file-access-from-files', HTML], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 40 && !wsUrl; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    wsUrl = (list.find((t) => t.type === 'page') || {}).webSocketDebuggerUrl;
  } catch { /* wait */ }
  if (!wsUrl) await sleep(300);
}
if (!wsUrl) { console.log('调试口未就绪'); proc.kill(); process.exit(1); }

const ws = new WebSocket(wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 1;
const pend = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (method, params = {}) => new Promise((res) => { const mid = id++; pend.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });

await send('Runtime.enable');
await sleep(2000);

const r = await send('Runtime.evaluate', {
  expression: `(function(){
    const d = (typeof DATA !== 'undefined') ? DATA : null;
    if(!d) return JSON.stringify({err:'DATA 未定义'});
    const t = d.find(x=>x.id==='${WANT}');
    if(!t) return JSON.stringify({err:'DATA 里没有该商品', total:d.length, firstId: d[0] && d[0].id});
    return JSON.stringify({
      id: t.id,
      videoFiles: (t.video||[]).length,
      vids: (t.vids||[]).length,
      vidsFirst: (t.vids||[])[0] ? String(t.vids[0]).slice(0,60) : '',
      detail: (t.detail||[]).length,
      main: (t.main||[]).length
    });
  })()`, returnByValue: true
});
console.log('=== DATA 中的视频字段 ===');
try { console.log(JSON.stringify(JSON.parse(r.result.result.value), null, 1)); } catch { console.log(JSON.stringify(r.result).slice(0, 300)); }

// 直接调 panelHtml 看输出里有没有视频块
const r2 = await send('Runtime.evaluate', {
  expression: `(function(){
    const d = DATA.find(x=>x.id==='${WANT}');
    if(!d) return JSON.stringify({err:'DATA 里没有该商品'});
    if(typeof panelHtml!=='function') return JSON.stringify({err:'panelHtml 未定义'});
    let html='';
    try { html = panelHtml(d); } catch(e){ return JSON.stringify({err:'panelHtml 抛错: '+e.message}); }
    const idx = html.indexOf('采到');
    return JSON.stringify({
      len: html.length,
      hasMiss: html.indexOf('采到') >= 0,
      hasVurl: html.indexOf('vurl') >= 0,
      hasVideoTag: html.indexOf('<video') >= 0,
      snippet: idx>=0 ? html.slice(Math.max(0,idx-80), idx+160) : html.slice(0,300)
    });
  })()`, returnByValue: true
});
console.log('\n=== 直接调 panelHtml 的输出 ===');
try { console.log(JSON.stringify(JSON.parse(r2.result.result.value), null, 1)); } catch { console.log(JSON.stringify(r2.result).slice(0, 400)); }

ws.close();
try { proc.kill(); } catch { /* ignore */ }
