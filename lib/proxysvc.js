'use strict';
/**
 * 真·采集引擎托管：葫芦娃自带的 proxy-service.exe（Go + SunnyNet 中间人代理）
 *
 * ── 2026-10-22 根因确认 ──────────────────────────────────────────────
 * 之前 lib/proxy18801.js 在 18801 上起了一个「最小兼容服务」，理由是
 * 「引擎会读 PROXY_BASE，端口没监听它就不 attach」。
 * 实测这个判断是错的，而且造成了致命后果：
 *
 *   proxy-service.exe 自己就是 18801（stdout 打印 GO_SERVICE_READY:18801）
 *   → 我们的假服务先占了 → 真引擎启动即 bind 失败退出
 *     "listen tcp 127.0.0.1:18801: bind: Only one usage of each socket address"
 *
 * 而 proxy-service.exe 才是真正「连得上微信小程序」的那一环：
 *   Sunny.dll 进程级拦截 WeChatAppEx.exe 的 HTTPS 流量，
 *   解析微信小店接口（/api/products、saleAttrs、minPrice_yuan、totalSold…）
 * 它对外暴露的 HTTP API（从 exe 字符串表实测）：
 *   POST /api/start  /api/stop
 *   GET  /api/products  /api/items  /api/capture/status  /api/source
 *   POST /api/items/clear  GET /api/export/txt  /api/product/txt  /api/keyword/history
 * 环境变量：COLLECTOR_HTTP_PORT / COLLECTOR_OUTPUT / COLLECTOR_ALLOW_SYSPROXY
 *           COLLECTOR_RELAY / COLLECTOR_RELAY_TOKEN / COLLECTOR_DISCOVER*
 *
 * 注意：driver（node index.js）是 frida 侧，负责页面动作（滚动/跳转/点卡）；
 *       数据是 Sunny 这侧抓的。两条腿都要有，缺一条就是「挂着不动」或「动而无数据」。
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const DATA_ROOT = path.join(__dirname, '..', 'data');
const DEFAULT_EXE = process.env.WSW_PROXY_EXE ||
  'D:\\huluwa\\resources\\proxy\\proxy-service.exe';
const PORT = Number(process.env.WSW_PROXY_PORT || 18801);
const HOST = '127.0.0.1';
const OUT_DIR = path.join(DATA_ROOT, 'proxy');

let proc = null;
let logs = [];
let lastError = '';
let adopted = false;      // true = 18801 上本来就有别人的 proxy-service（如原软件在跑）
let startedAt = 0;

function log(line) {
  const s = String(line || '').trimEnd();
  if (!s) return;
  logs.push(s);
  if (logs.length > 400) logs = logs.slice(-300);
  console.log('[proxy] ' + s);
}

function ensureOutDir() {
  try { fs.mkdirSync(OUT_DIR, { recursive: true }); } catch (_) {}
}

/** 极简 HTTP 客户端（只连回环） */
function call(method, p, body, timeout) {
  return new Promise((resolve) => {
    const payload = body == null ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const opts = {
      host: HOST, port: PORT, path: p, method,
      timeout: timeout || 4000,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    };
    if (payload) opts.headers['Content-Length'] = payload.length;
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let r;
    try {
      r = http.request(opts, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch (_) {}
          finish({ ok: res.statusCode >= 200 && res.statusCode < 400, status: res.statusCode, json, text });
        });
      });
    } catch (e) {
      return finish({ ok: false, error: String((e && e.message) || e) });
    }
    r.on('timeout', () => { try { r.destroy(); } catch (_) {} finish({ ok: false, error: 'timeout' }); });
    r.on('error', (e) => finish({ ok: false, error: String((e && e.code) || (e && e.message) || e) }));
    if (payload) r.write(payload);
    r.end();
  });
}

/** 18801 上是不是真的 proxy-service（不是我们以前那个假的） */
async function probe(timeout) {
  const r = await call('GET', '/api/capture/status', null, timeout || 1500);
  if (r.ok) return { ok: true, real: true, data: r.json || r.text };
  // 假服务在我方旧实现里对任意路径都回 {ok:true,success:true,data:[]}；
  // 这里用 /api/source 交叉确认（真服务会回系统代理/进程状态）
  const s = await call('GET', '/api/source', null, timeout || 1500);
  if (s.ok && s.json) return { ok: true, real: true, data: s.json };
  return { ok: false, error: r.error || 'no-answer' };
}

async function start(opt) {
  const o = opt || {};
  if (proc && !proc.killed) return { ok: true, already: true, pid: proc.pid };

  // ① 18801 已有真服务（例如原软件正好在跑）→ 直接复用，不另起
  const pr = await probe(1200);
  if (pr.ok && pr.real) {
    adopted = true;
    return { ok: true, adopted: true, note: '18801 上已有 proxy-service，直接复用' };
  }

  // ② 起自己的
  ensureOutDir();
  if (!fs.existsSync(DEFAULT_EXE)) {
    lastError = '找不到 proxy-service.exe: ' + DEFAULT_EXE;
    return { ok: false, error: lastError };
  }
  const env = Object.assign({}, process.env, {
    COLLECTOR_HTTP_PORT: String(PORT),
    COLLECTOR_OUTPUT: OUT_DIR,
    // 主人系统代理是 127.0.0.1:7890（clash 类），绝不能让人接管；
    // Sunny 是进程级拦截（SunnyNetProcessAddName WeChatAppEx.exe），不需要系统代理。
    COLLECTOR_ALLOW_SYSPROXY: '0',
  });
  let p;
  try {
    p = spawn(DEFAULT_EXE, [], {
      cwd: path.dirname(DEFAULT_EXE),
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    lastError = String((e && e.message) || e);
    return { ok: false, error: lastError };
  }
  proc = p;
  startedAt = Date.now();
  adopted = false;
  p.stdout.on('data', (b) => String(b).split(/\r?\n/).forEach(log));
  p.stderr.on('data', (b) => String(b).split(/\r?\n/).forEach(log));
  p.on('exit', (code, sig) => {
    log(`进程退出 code=${code} sig=${sig}`);
    lastError = 'proxy-service 退出 code=' + code;
    proc = null;
  });

  // 等它自己打印 GO_SERVICE_READY 并把 HTTP 拉起来
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 400));
    const t = await probe(800);
    if (t.ok) {
      log('就绪 http://' + HOST + ':' + PORT + ' pid=' + p.pid);
      return { ok: true, pid: p.pid, note: '已启动' };
    }
    if (!proc) break;
  }
  return { ok: false, error: lastError || '15 秒内未就绪', logs: logs.slice(-20) };
}

function stop() {
  if (adopted || !proc) return { ok: true, note: '非本次启动，不处理' };
  try { proc.kill(); } catch (_) {}
  proc = null;
  return { ok: true };
}

/** 开始抓取（幂等：重复调用会让它重建引擎并报「代理启动失败」，所以只调一次） */
let _capturing = false;
async function beginCapture() {
  if (_capturing) return { ok: true, skipped: 'already' };
  const r = await call('POST', '/api/start', {}, 15000);
  if (r.ok) _capturing = true;
  return r;
}
async function endCapture() {
  _capturing = false;
  return call('POST', '/api/stop', {}, 5000);
}

/** 切采集源：真服务用 GET /api/source?name=link|shop（实测：body 无效、query 有效） */
async function setSource(name) {
  return call('GET', '/api/source?name=' + encodeURIComponent(name || 'link'), null, 5000);
}

/**
 * 取抓到的商品。
 * ★ 实测纠正：真服务的取数口是 /api/items?source=link|shop，
 *   不是 /api/products（那个只管「链接解析」页的临时结果，长期为空）。
 */
async function products(source, timeout) {
  const s = source || 'link';
  const r = await call('GET', '/api/items?source=' + encodeURIComponent(s), null, timeout || 8000);
  if (!r.ok) return { ok: false, error: r.error || 'HTTP ' + r.status, text: r.text };
  let list = Array.isArray(r.json) ? r.json
    : (r.json && (r.json.items || r.json.products || r.json.data)) || [];
  if (!Array.isArray(list)) list = [];
  return { ok: true, source: s, total: list.length, list, raw: r.json };
}

/** 两路一起取（link + shop），去重合并 —— 整店/关键词/链接都可能落在任一路 */
async function productsAll(timeout) {
  const [a, b] = await Promise.all([products('link', timeout), products('shop', timeout)]);
  const seen = new Set();
  const merged = [];
  for (const it of [].concat(a.list || [], b.list || [])) {
    const k = String(it.productId || it.itemId || it.id || it.title || Math.random());
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push(it);
  }
  return { ok: a.ok || b.ok, total: merged.length, list: merged, link: a.total || 0, shop: b.total || 0 };
}

async function clear() { return call('POST', '/api/items/clear', {}, 4000); }

async function status() {
  const t = await probe(1200);
  return {
    exe: DEFAULT_EXE,
    port: PORT,
    running: !!proc,
    adopted,
    pid: proc ? proc.pid : null,
    uptimeMs: startedAt ? Date.now() - startedAt : 0,
    reachable: t.ok,
    capture: t.ok ? t.data : null,
    lastError,
    logs: logs.slice(-25),
  };
}

module.exports = { start, stop, status, probe, products, productsAll, beginCapture, endCapture, setSource, clear, PORT, OUT_DIR, EXE: DEFAULT_EXE, getLogs: () => logs.slice(-100) };
