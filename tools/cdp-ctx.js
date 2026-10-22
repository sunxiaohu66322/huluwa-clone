'use strict';
/**
 * tools/cdp-ctx.js —— 枚举小程序所有 execution context，并在每个里读页面
 *
 * 为什么需要它：小程序主 frame 只是空壳（page-frame.html），
 * 真正的页面内容在 iframe（context.html / page-frame.html）的独立 execution context 里。
 * 只有在正确的 contextId 上 Runtime.evaluate，才能拿到商品数据。
 *
 * 用法：
 *   node tools/cdp-ctx.js                 列出所有 context 及其内容摘要
 *   node tools/cdp-ctx.js --eval "<expr>" 在每个 context 里执行表达式并打印结果
 *   node tools/cdp-ctx.js --best          只在"内容最多"的那个 context 里执行 --eval
 */

const net = require('net');

function argVal(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

const PORT = Number(argVal('port', 62000));
const URL = `ws://127.0.0.1:${PORT}`;
const EXPR = argVal('eval', null);
const BEST_ONLY = process.argv.includes('--best');

function portOpen(host, port, ms = 1500) {
  return new Promise((res) => {
    const s = net.connect({ host, port });
    const done = (v) => { try { s.destroy(); } catch (_) {} res(v); };
    s.setTimeout(ms);
    s.once('connect', () => done(true));
    s.once('timeout', () => done(false));
    s.once('error', () => done(false));
  });
}

(async () => {
  if (!(await portOpen('127.0.0.1', PORT))) {
    console.log(JSON.stringify({ ok: false, error: `port ${PORT} 未监听` }));
    process.exit(1);
  }

  const WS = globalThis.WebSocket || require('ws');
  const ws = new WS(URL);
  let id = 0;
  const waits = new Map();
  const contexts = [];

  const send = (method, params = {}, timeout = 12000) => new Promise((resolve) => {
    const i = ++id;
    const t = setTimeout(() => { waits.delete(i); resolve({ __timeout: true, id: i, method }); }, timeout);
    waits.set(i, (m) => { clearTimeout(t); resolve(m); });
    try { ws.send(JSON.stringify({ id: i, method, params })); }
    catch (e) { clearTimeout(t); waits.delete(i); resolve({ __send_error: String(e) }); }
  });

  const onMsg = (raw) => {
    let m;
    try { m = JSON.parse(typeof raw === 'string' ? raw : (raw.data || raw)); } catch (_) { return; }
    if (m.method === 'Runtime.executionContextCreated' && m.params && m.params.context) {
      contexts.push(m.params.context);
      return;
    }
    if (m.id && waits.has(m.id)) { const f = waits.get(m.id); waits.delete(m.id); f(m); }
  };

  const open = await new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), 5000);
    if (ws.addEventListener) {
      ws.addEventListener('open', () => { clearTimeout(t); resolve(true); });
      ws.addEventListener('error', () => { clearTimeout(t); resolve(false); });
      ws.addEventListener('message', (e) => onMsg(e.data));
    } else {
      ws.on('open', () => { clearTimeout(t); resolve(true); });
      ws.on('error', () => { clearTimeout(t); resolve(false); });
      ws.on('message', onMsg);
    }
  });
  if (!open) { console.log(JSON.stringify({ ok: false, error: 'ws 连接失败' })); process.exit(2); }

  // 注意：62000 这座桥只转发 CDP 的「命令/响应」，不转发「事件」，
  // 所以拿不到 Runtime.executionContextCreated。改为直接按 id 探测（id 通常是小整数）。
  const MAXID = Number(argVal('maxid', 12));
  for (let i = 1; i <= MAXID; i++) {
    const href = await (async () => {
      const r = await send('Runtime.evaluate', {
        expression: 'typeof location !== "undefined" ? location.href : ""',
        returnByValue: true, contextId: i,
      }, 4000);
      if (r.__timeout) return { __timeout: true };
      if (r.exceptionDetails) return { __exception: r.exceptionDetails.text };
      const res = r.result && r.result.result;
      return res ? res.value : null;
    })();
    // 有效 context 会返回字符串（可能是 ""）；无效会报异常/超时
    if (typeof href === 'string' && !(href === '' && i > 1)) {
      contexts.push({ id: i, origin: '', name: '', frameId: '', _href: href });
    }
  }

  const evIn = async (contextId, expr, timeout = 12000) => {
    const r = await send('Runtime.evaluate', {
      expression: expr, returnByValue: true, awaitPromise: true, contextId,
    }, timeout);
    if (r.__timeout) return { __timeout: true };
    if (r.exceptionDetails) return { __exception: (r.exceptionDetails.text || 'exception') };
    const res = r.result && r.result.result;
    return res ? res.value : null;
  };

  const summary = [];
  for (const c of contexts) {
    const s = { id: c.id, origin: c.origin, name: c.name || '', frameId: (c.auxData && c.auxData.frameId) || '' };
    s.href = await evIn(c.id, 'typeof location !== "undefined" ? location.href : ""', 6000);
    s.text_len = await evIn(c.id, 'typeof document !== "undefined" && document.body ? document.body.innerText.length : -1', 6000);
    s.text_head = await evIn(c.id, 'typeof document !== "undefined" && document.body ? document.body.innerText.slice(0,160).replace(/\\s+/g," ") : ""', 6000);
    s.prices = await evIn(c.id, '(typeof document!=="undefined"&&document.body)?((document.body.innerText.match(/[¥￥]\\s?\\d+(\\.\\d+)?/g)||[]).length):-1', 8000);
    s.imgs = await evIn(c.id, 'typeof document !== "undefined" ? document.querySelectorAll("img").length : -1', 6000);
    s.nodes = await evIn(c.id, 'typeof document !== "undefined" ? document.querySelectorAll("*").length : -1', 6000);
    summary.push(s);
  }

  const out = { ok: true, port: PORT, not_initialized: '可能还有未初始化的 context（需要页面加载时才有事件）', contexts: summary };

  if (EXPR && EXPR !== true) {
    const targets = BEST_ONLY
      ? [summary.slice().sort((a, b) => (b.text_len || 0) - (a.text_len || 0))[0]].filter(Boolean)
      : summary;
    out.eval_results = [];
    for (const t of targets) {
      const v = await evIn(t.id, EXPR, 20000);
      out.eval_results.push({ contextId: t.id, origin: t.origin, value: v });
    }
  }

  console.log(JSON.stringify(out, null, 2));
  try { ws.close(); } catch (_) {}
})();
