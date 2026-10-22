'use strict';
/**
 * 等注入一接通就立刻采一次「落地灯」，然后导出 CSV。
 * 为什么这么写：打开商品卡到注入成功只有几秒，人工回一句话的往返就错过了，
 * 所以这里常驻轮询，接通瞬间自动采集，采完退出。
 * 上限 WAIT_MIN 分钟，采一次就停，不循环。
 */
const http = require('http');
const fs = require('fs');

const API = 'http://127.0.0.1:18802';
const LOG = 'D:\\huluwa_clone\\logs\\auto-collect.log';
const KW = '落地灯';
const MAX_MS = (Number(process.env.WAIT_MIN) || 5) * 60 * 1000;

function log(s) {
  const line = `[${new Date().toISOString()}] ${s}`;
  fs.appendFileSync(LOG, line + '\n', 'utf8');
  console.log(line);
}

function req(method, p, body, timeout) {
  return new Promise((resolve) => {
    const u = new URL(API + p);
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search, method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}
    }, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (_) { resolve({ raw: b }); } });
    });
    r.on('error', (e) => resolve({ ok: false, error: e.message }));
    if (timeout) r.setTimeout(timeout, () => r.destroy(new Error('timeout')));
    if (data) r.write(data);
    r.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const t0 = Date.now();
  log('开始等注入（上限 WAIT_MIN 分钟）');
  let lastHint = '';
  while (Date.now() - t0 < MAX_MS) {
    const s = await req('GET', '/api/status', null, 4000);
    const a = (s.engine && s.engine.attach) || {};
    const attached = Number(a.attached || 0);
    const connected = !!a.connected;
    const hint = `attached=${attached} connected=${connected} ctx=${a.contexts || 0} err=${a.lastError || ''}`;
    if (hint !== lastHint) { log(hint); lastHint = hint; }
    if (attached > 0 || connected) {
      log('检测到接通，立刻采集');
      const r = await req('POST', '/api/collect/keyword', { kw: KW, limit: 20 }, 180000);
      const saved = (r && r.saved) || [];
      log(`采集返回 ok=${r.ok} saved=${saved.length}`);
      if (saved.length) {
        const withShop = saved.filter((x) => x.shop).length;
        log(`样本: ${JSON.stringify(saved.slice(0, 3))}`);
      }
      const e = await req('POST', '/api/export/csv', {}, 30000);
      log('导出: ' + JSON.stringify(e));
      process.exit(0);
    }
    await sleep(1500);
  }
  log('5 分钟内未接通，退出（未做任何采集）');
  process.exit(2);
})();

