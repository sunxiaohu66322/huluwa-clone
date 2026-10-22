// 观察葫芦娃注入全过程：时间线 + 新进程 + 端口状态 + 文件落地（用于抓它的载荷文件）
// 用法：node tools\observe-inject.js [分钟=20]
// 只在"有变化"时落盘；每行带毫秒时间戳，便于把文件落地与新进程对齐。
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');

const MIN = Number(process.argv[2] || 20);
const OUT = path.join(__dirname, '..', 'logs', 'inject-observe.log');
const T0 = Date.now();
const ts = () => {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
};
const log = (tag, msg) => {
  const line = `${ts()} [+${((Date.now() - T0) / 1000).toFixed(1)}s] ${tag} ${msg}`;
  try { fs.appendFileSync(OUT, line + '\r\n', 'utf8'); } catch {}
};

const WATCH_DIRS = [
  process.env.TEMP,
  path.join(process.env.APPDATA, 'huluwa'),
  path.join(process.env.APPDATA, 'huluwa', 'driver-runtime'),
  'C:\\huluwa',
  'C:\\huluwa\\resources',
  'D:\\huluwa\\resources',
].filter(Boolean);

function getJSON(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 2000 }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (b += c));
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve(null); } });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

function procs(name) {
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH'], (err, out) => {
      if (err || !out) return resolve([]);
      const ids = [];
      out.split(/\r?\n/).forEach((l) => {
        const m = l.match(/^\s*"[^"]+","(\d+)"/);
        if (m) ids.push(Number(m[1]));
      });
      resolve(ids);
    });
  });
}

let last = { att: null, tl: 0, appex: [], launcher: [], drivers: [] };

(async () => {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, `== observe start ${ts()} (${MIN}min) ==\r\n`, 'utf8');

  // 文件落地监听
  for (const d of WATCH_DIRS) {
    try {
      if (!fs.existsSync(d)) continue;
      fs.watch(d, { recursive: true }, (evt, fn) => {
        if (!fn) return;
        if (!/\.(dll|bin|so|tmp|dat|js|json|log)$/i.test(fn)) return;
        if (/\.log$/i.test(fn)) return; // 自己与引擎日志不算
        log('FILE', `${evt} ${path.join(d, fn)}`);
      });
      log('INIT', `watching ${d}`);
    } catch (e) {
      log('INIT', `watch-fail ${d}: ${e.message}`);
    }
  }

  const endAt = Date.now() + MIN * 60 * 1000;
  while (Date.now() < endAt) {
    const st = await getJSON('http://127.0.0.1:9422/drive/status');
    const appex = await procs('WeChatAppEx.exe');
    const launcher = await procs('葫芦娃-微店截流.exe');
    const drivers = await procs('node.exe');

    const att = st && st.inject ? st.inject.attached : null;
    const ref = st && st.inject ? st.inject.refused : null;
    const tl = st && Array.isArray(st.execContexts) ? st.execContexts.length : 0;

    const newAppex = appex.filter((p) => last.appex.indexOf(p) < 0);
    const goneAppex = last.appex.filter((p) => appex.indexOf(p) < 0);
    const newLaunch = launcher.filter((p) => last.launcher.indexOf(p) < 0);

    if (att !== last.att) log('ATTACH', `attached ${last.att} -> ${att} refused=${ref} ctx=${tl}`);
    if (tl !== last.tl) log('CTX', `contexts ${last.tl} -> ${tl}`);
    if (newAppex.length) log('PROC+', `WeChatAppEx new=[${newAppex.join(',')}] total=${appex.length}`);
    if (goneAppex.length) log('PROC-', `WeChatAppEx gone=[${goneAppex.join(',')}] total=${appex.length}`);
    if (newLaunch.length) log('HULU', `葫芦娃 new=[${newLaunch.join(',')}]`);

    last = { att, tl, appex, launcher, drivers };
    await new Promise((r) => setTimeout(r, 300));
  }
  fs.appendFileSync(OUT, `== observe end ${ts()} ==\r\n`, 'utf8');
})();
