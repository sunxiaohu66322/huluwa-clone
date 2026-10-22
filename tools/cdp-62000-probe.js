'use strict';
/**
 * tools/cdp-62000-probe.js —— 直连 62000 量 CDP 通道可用性（只读，不改页面状态）
 *
 * 目的：验证"不经过葫芦娃 HTTP 接口、直接用 CDP 拿页面数据"这条路通不通。
 * 用法：node tools/cdp-62000-probe.js [port]
 * 输出：JSON 摘要（success/stdout）
 */

const PORT = Number(process.argv[2] || 62000);
const URL = `ws://127.0.0.1:${PORT}`;

const net = require('net');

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
  const out = { url: URL, port_open: false, ws_connected: false, cdp_ok: false, evals: {}, errors: [] };

  out.port_open = await portOpen('127.0.0.1', PORT);
  if (!out.port_open) {
    console.log(JSON.stringify(out, null, 2));
    process.exit(1);
  }

  const WS = globalThis.WebSocket || require('ws');
  const ws = new WS(URL);
  let id = 0;
  const waits = new Map();

  const send = (method, params = {}, timeout = 8000) => new Promise((resolve) => {
    const i = ++id;
    const t = setTimeout(() => { waits.delete(i); resolve({ __timeout: true, id: i, method }); }, timeout);
    waits.set(i, (m) => { clearTimeout(t); resolve(m); });
    try { ws.send(JSON.stringify({ id: i, method, params })); }
    catch (e) { clearTimeout(t); waits.delete(i); resolve({ __send_error: String(e) }); }
  });

  const connected = await new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), 5000);
    ws.addEventListener ? ws.addEventListener('open', () => { clearTimeout(t); resolve(true); })
                       : ws.on('open', () => { clearTimeout(t); resolve(true); });
    const onErr = () => { clearTimeout(t); resolve(false); };
    ws.addEventListener ? ws.addEventListener('error', onErr) : ws.on('error', onErr);
  });

  out.ws_connected = connected;
  if (!connected) {
    console.log(JSON.stringify(out, null, 2));
    try { ws.close(); } catch (_) {}
    process.exit(2);
  }

  const onMsg = (raw) => {
    let m;
    try { m = JSON.parse(typeof raw === 'string' ? raw : (raw.data || raw)); } catch (_) { return; }
    if (m && m.id && waits.has(m.id)) { const f = waits.get(m.id); waits.delete(m.id); f(m); }
  };
  ws.addEventListener ? ws.addEventListener('message', (e) => onMsg(e.data)) : ws.on('message', onMsg);

  // 1) 最小验证：能不能执行 JS
  const r1 = await send('Runtime.evaluate', { expression: '1+1', returnByValue: true });
  out.evals.ping = r1;

  if (r1 && r1.result && r1.result.result && r1.result.result.value === 2) {
    out.cdp_ok = true;

    const ev = async (key, expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, 12000);
      const v = r && r.result && r.result.result ? r.result.result.value : null;
      out.evals[key] = v === undefined ? null : v;
      return v;
    };

    await ev('url', 'location.href');
    await ev('title', 'document.title');
    await ev('dom_nodes', 'document.querySelectorAll("*").length');
    await ev('text_len', 'document.body ? document.body.innerText.length : 0');
    await ev('text_head', 'document.body ? document.body.innerText.slice(0,300) : ""');
    await ev('price_count', '(document.body ? document.body.innerText.match(/[¥￥]\\s?\\d+(\\.\\d+)?/g) || []).length');
    await ev('has_product_class', 'document.querySelectorAll("[class*=product],[class*=goods],[class*=item]").length');
    await ev('img_count', 'document.querySelectorAll("img").length');
  } else {
    out.errors.push('CDP evaluate 无响应（可能是包装协议，需上游 codex 转换）');
  }

  console.log(JSON.stringify(out, null, 2));
  try { ws.close(); } catch (_) {}
  process.exit(out.cdp_ok ? 0 : 3);
})();
