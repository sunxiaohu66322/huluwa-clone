// 持续采样引擎的注入状态与小程序进程增减，只在"有变化"时落盘。
// 用 Start-Process 脱离会话启动，可跨对话回合存活。
// 用法：node tools\watch-attach.js [分钟数，默认 60]
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');

const MINUTES = Number(process.argv[2] || 60);
const OUT = path.join(__dirname, '..', 'logs', 'attach-watch.log');
const CTRL = 'http://127.0.0.1:9422/drive/status';

const ts = () => new Date().toTimeString().slice(0, 8);
const log = (line) => {
  try { fs.appendFileSync(OUT, line + '\r\n', 'utf8'); } catch (e) { /* 忽略 */ }
};

let prevPids = [];

function statusOnce() {
  return new Promise((resolve) => {
    const req = http.get(CTRL, { timeout: 3000 }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (b += c));
      res.on('end', () => {
        try { resolve(JSON.parse(b)); } catch (e) { resolve(null); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

function pidsOnce() {
  return new Promise((resolve) => {
    // 用 wmic 兼容旧系统；失败则用 tasklist 兜底
    execFile('tasklist', ['/FI', 'IMAGENAME eq WeChatAppEx.exe', '/FO', 'CSV', '/NH'], (err, stdout) => {
      if (err || !stdout) return resolve([]);
      const ids = [];
      stdout.split(/\r?\n/).forEach((ln) => {
        const m = ln.match(/^"WeChatAppEx\.exe","(\d+)"/i);
        if (m) ids.push(Number(m[1]));
      });
      resolve(ids);
    });
  });
}

(async () => {
  fs.writeFileSync(OUT, `== watch start ${ts()} (${MINUTES}min) ==\r\n`, 'utf8');
  prevPids = await pidsOnce();
  log(`baseline procs=${prevPids.length} ids=${prevPids.join(',')}`);

  let last = { att: null, ever: null, ctx: null, procs: null };
  const endAt = Date.now() + MINUTES * 60 * 1000;

  while (Date.now() < endAt) {
    const st = await statusOnce();
    const pids = await pidsOnce();
    const added = pids.filter((p) => prevPids.indexOf(p) < 0);
    const removed = prevPids.filter((p) => pids.indexOf(p) < 0);

    const att = st && st.inject ? st.inject.attached : -1;
    const ref = st && st.inject ? st.inject.refused : -1;
    const ever = st ? !!st.everConnected : null;
    const ctx = st && Array.isArray(st.execContexts) ? st.execContexts.length : -1;
    const err = st && st.inject ? String(st.inject.lastError || '') : 'status-down';

    // 只在"状态数值变了 / 进程增减 / 有错误"时记录
    const changed = att !== last.att || ever !== last.ever || ctx !== last.ctx ||
                    pids.length !== last.procs || added.length || removed.length || err;
    if (changed) {
      const adds = added.length ? `NEW=[${added.join(',')}]` : '';
      const rms = removed.length ? `GONE=[${removed.join(',')}]` : '';
      log(`${ts()} attached=${att} refused=${ref} ever=${ever} ctx=${ctx} procs=${pids.length} ${adds} ${rms} err='${err}'`.replace(/\s+/g, ' '));
      last = { att, ever, ctx, procs: pids.length };
    }
    if (added.length || removed.length) prevPids = pids;
    await new Promise((r) => setTimeout(r, 2000));
  }
  log(`== watch end ${ts()} ==`);
})();
