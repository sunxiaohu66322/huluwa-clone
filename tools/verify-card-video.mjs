// 在真浏览器里展开指定商品，检查视频区渲染
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PID_WANT = process.argv[2] || '10000232840068';
const HTML = 'file:///D:/huluwa_clone/download-check.html';

const CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

function findBrowser() {
  for (const p of CANDIDATES) if (fs.existsSync(p)) return p;
  return null;
}

const exe = findBrowser();
if (!exe) { console.log('找不到浏览器'); process.exit(1); }

const userDir = path.join(os.tmpdir(), 'cdp-card-' + Date.now());
const port = 9700 + Math.floor(Math.random() * 200);

const proc = spawn(exe, [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${userDir}`,
  '--no-first-run',
  '--allow-file-access-from-files',
  HTML,
], { stdio: 'ignore', detached: false });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWs() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* 还没起来 */ }
    await sleep(300);
  }
  throw new Error('浏览器没开调试口');
}

const ws = new WebSocket(await getWs());
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 1;
const pend = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (method, params = {}) => new Promise((res) => { const mid = id++; pend.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });

await send('Runtime.enable');
await sleep(2500);

const expr = `(function(){
  const rows = [...document.querySelectorAll('.row')];
  let target = rows.find(r => (r.textContent||'').includes('${PID_WANT}'));
  let matched = !!target;
  if(!target) target = rows[0];
  if(!target) return JSON.stringify({err:'没找到行', rowCount: rows.length});
  target.click();
  const panel = document.querySelector('.panel.show, .panel');
  const v = panel ? panel.querySelector('video') : null;
  const miss = panel ? [...panel.querySelectorAll('.miss')].map(x=>x.textContent) : [];
  const vurl = panel ? [...panel.querySelectorAll('.vurl')].map(x=>x.textContent.slice(0,80)) : [];
  return JSON.stringify({
    matched: matched,
    rowCount: rows.length,
    clicked: (target.textContent||'').slice(0,50),
    hasVideoTag: !!v,
    videoSrc: v ? v.getAttribute('src') : '',
    missTexts: miss,
    vurls: vurl
  });
})()`;

const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
try {
  const o = JSON.parse(r.result.result.value);
  console.log('=== 展开结果 ===');
  console.log(JSON.stringify(o, null, 1));
} catch {
  console.log(JSON.stringify(r.result).slice(0, 400));
}

ws.close();
try { proc.kill(); } catch { /* ignore */ }
