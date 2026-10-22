'use strict';
/**
 * tools/_cdp-eval.js —— 连 62000 的 CDP 桥，在指定/自动选中的 context 里执行一段 JS。
 *
 * 为什么需要它：Sunny 抓包引擎（18801）是「进程级拦截 WeChatAppEx.exe 的流量」，
 * 只有小程序真的发出 HTTPS 请求时才会抓到东西。页面静止时一条都没有。
 * 要验证链路又不想让主人手动翻页，就在小程序 context 里执行 location.reload()，
 * 强制它重新请求一次接口。
 *
 * 用法：
 *   node tools/_cdp-eval.js --list                    列出各 context 的标题/URL/文本长度
 *   node tools/_cdp-eval.js --eval "location.reload()"
 *   node tools/_cdp-eval.js --ctx 6 --eval "document.title"
 *   node tools/_cdp-eval.js --eval-file some.js
 */

const fs = require('fs');
const net = require('net');

function argVal(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

const PORT = Number(argVal('port', 62000));
const URL = `ws://127.0.0.1:${PORT}`;
const WANT_CTX = argVal('ctx', null);
const LIST = process.argv.includes('--list');
const EXPR = argVal('eval', null);
const EXPR_FILE = argVal('eval-file', null);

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
  const send = (method, params = {}, timeout = 20000) => new Promise((resolve) => {
    const i = ++id;
    const t = setTimeout(() => { waits.delete(i); resolve({ __timeout: true }); }, timeout);
    waits.set(i, (m) => { clearTimeout(t); resolve(m); });
    try { ws.send(JSON.stringify({ id: i, method, params })); }
    catch (e) { clearTimeout(t); waits.delete(i); resolve({ __send_error: String(e) }); }
  });
  const onMsg = (raw) => {
    let m; try { m = JSON.parse(typeof raw === 'string' ? raw : (raw.data || raw)); } catch (_) { return; }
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
  if (!open) { console.log(JSON.stringify({ ok: false, error: 'ws 失败' })); process.exit(2); }

  const evIn = async (ctx, expr, timeout = 20000) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, contextId: ctx }, timeout);
    if (r.__timeout) return { __timeout: true };
    if (r.exceptionDetails) return { __exception: (r.exceptionDetails.text || 'exception') + ' :: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || '') };
    const res = r.result && r.result.result;
    return res ? res.value : null;
  };

  const INFO = 'JSON.stringify({url:location.href,title:document.title,bodyLen:document.body?document.body.innerHTML.length:-1,textLen:document.body?document.body.innerText.length:-1,¥:(document.body?document.body.innerText:"").split("¥").length-1})';

  const probe = [];
  for (let i = 1; i <= 14; i++) {
    const v = await evIn(i, 'typeof document!=="undefined"&&document.body?' + INFO + ':"-1"', 4000);
    if (typeof v === 'string' && v !== '-1') {
      let o = null; try { o = JSON.parse(v); } catch (_) {}
      if (o) probe.push(Object.assign({ ctx: i }, o));
    }
  }

  if (LIST || (!EXPR && !EXPR_FILE)) {
    probe.sort((a, b) => (b.textLen || 0) - (a.textLen || 0));
    console.log(JSON.stringify({ ok: true, port: PORT, contexts: probe }, null, 2));
    try { ws.close(); } catch (_) {}
    return;
  }

  let ctx = WANT_CTX && WANT_CTX !== true ? Number(WANT_CTX) : null;
  if (!ctx) {
    const sorted = probe.slice().sort((a, b) => (b.textLen || 0) - (a.textLen || 0));
    ctx = sorted.length ? sorted[0].ctx : 1;
  }
  const expr = EXPR_FILE && EXPR_FILE !== true ? fs.readFileSync(String(EXPR_FILE), 'utf8') : String(EXPR);
  const t0 = Date.now();
  const val = await evIn(ctx, expr, 30000);
  console.log(JSON.stringify({ ok: true, port: PORT, ctx, ms: Date.now() - t0, result: val, contexts: probe }, null, 2));
  try { ws.close(); } catch (_) {}
})();
