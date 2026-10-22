'use strict';
/**
 * tools/cdp-drive.js —— 通用 CDP 客户端（62000），不经过葫芦娃 HTTP 接口、不需要令牌
 *
 * 用法：
 *   node tools/cdp-drive.js "1+1"                执行任意 JS，返回 value
 *   node tools/cdp-drive.js --targets            列出 CDP targets
 *   node tools/cdp-drive.js --click "打开"        点击文本包含该串的可点元素
 *   node tools/cdp-drive.js --probe              页面概览（url/title/文本/元素/价格数）
 *   node tools/cdp-drive.js --file expr.js        从文件读表达式
 *   node tools/cdp-drive.js --json               以 JSON 输出（默认就是）
 *   附加：--port 62000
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

async function main() {
  if (!(await portOpen('127.0.0.1', PORT))) {
    console.log(JSON.stringify({ ok: false, error: `port ${PORT} 未监听` }));
    process.exit(1);
  }

  const WS = globalThis.WebSocket || require('ws');
  const ws = new WS(URL);
  let id = 0;
  const waits = new Map();

  const send = (method, params = {}, timeout = 15000) => new Promise((resolve) => {
    const i = ++id;
    const t = setTimeout(() => { waits.delete(i); resolve({ __timeout: true, id: i, method }); }, timeout);
    waits.set(i, (m) => { clearTimeout(t); resolve(m); });
    try { ws.send(JSON.stringify({ id: i, method, params })); }
    catch (e) { clearTimeout(t); waits.delete(i); resolve({ __send_error: String(e) }); }
  });

  const open = await new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), 5000);
    if (ws.addEventListener) {
      ws.addEventListener('open', () => { clearTimeout(t); resolve(true); });
      ws.addEventListener('error', () => { clearTimeout(t); resolve(false); });
    } else {
      ws.on('open', () => { clearTimeout(t); resolve(true); });
      ws.on('error', () => { clearTimeout(t); resolve(false); });
    }
  });
  if (!open) { console.log(JSON.stringify({ ok: false, error: 'ws 连接失败' })); process.exit(2); }

  const onMsg = (raw) => {
    let m;
    try { m = JSON.parse(typeof raw === 'string' ? raw : (raw.data || raw)); } catch (_) { return; }
    if (m && m.id && waits.has(m.id)) { const f = waits.get(m.id); waits.delete(m.id); f(m); }
  };
  if (ws.addEventListener) ws.addEventListener('message', (e) => onMsg(e.data));
  else ws.on('message', onMsg);

  const ev = async (expr, timeout = 15000) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, timeout);
    if (r.__timeout) return { __timeout: true };
    if (r.exceptionDetails) return { __exception: r.exceptionDetails.text || 'exception' };
    const res = r.result && r.result.result;
    return res ? res.value : null;
  };

  const out = { ok: false, port: PORT };

  if (argVal('targets', false) !== false) {
    const r = await send('Target.getTargets', {}, 6000);
    out.targets = r.result || r;
    out.ok = !!r.result;
    console.log(JSON.stringify(out, null, 2));
    try { ws.close(); } catch (_) {}
    return;
  }

  if (argVal('probe', false) !== false) {
    out.page = {
      url: await ev('location.href'),
      title: await ev('document.title'),
      nodes: await ev('document.querySelectorAll("*").length'),
      text_len: await ev('document.body ? document.body.innerText.length : 0'),
      text_head: await ev('document.body ? document.body.innerText.slice(0,400) : ""'),
      prices: await ev('(document.body ? document.body.innerText.match(/[¥￥]\\s?\\d+(\\.\\d+)?/g) || []).length'),
      imgs: await ev('document.querySelectorAll("img").length'),
      iframes: await ev('document.querySelectorAll("iframe").length'),
    };
    out.ok = !!out.page.url;
    console.log(JSON.stringify(out, null, 2));
    try { ws.close(); } catch (_) {}
    return;
  }

  const clickText = argVal('click', null);
  if (clickText && clickText !== true) {
    const expr = `(() => {
      const t = ${JSON.stringify(clickText)};
      const els = [...document.querySelectorAll('button,a,div,span,view,text')];
      const hits = els.filter(e => ((e.innerText || e.textContent || '') + '').trim().includes(t));
      if (!hits.length) return { clicked: false, reason: 'no match', count: els.length };
      // 取最深的那个（最可能是真按钮）
      const target = hits.sort((a,b) => (b.innerText||'').length - (a.innerText||'').length)[0];
      const r = target.getBoundingClientRect();
      target.scrollIntoView({ block: 'center' });
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const evOpts = { bubbles: true, cancelable: true, clientX: cx, clientY: cy };
      target.dispatchEvent(new PointerEvent('pointerdown', evOpts));
      target.dispatchEvent(new MouseEvent('mousedown', evOpts));
      target.dispatchEvent(new PointerEvent('pointerup', evOpts));
      target.dispatchEvent(new MouseEvent('mouseup', evOpts));
      target.dispatchEvent(new MouseEvent('click', evOpts));
      return { clicked: true, tag: target.tagName, cls: (target.className || '').toString().slice(0,60),
               text: (target.innerText || '').trim().slice(0,60), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
    })()`;
    out.click = await ev(expr);
    await new Promise((r) => setTimeout(r, 2500));
    out.after = { url: await ev('location.href'), text_head: await ev('document.body ? document.body.innerText.slice(0,300) : ""') };
    out.ok = !!(out.click && out.click.clicked);
    console.log(JSON.stringify(out, null, 2));
    try { ws.close(); } catch (_) {}
    return;
  }

  // 普通表达式
  let expr = null;
  const fromFile = argVal('file', null);
  if (fromFile && fromFile !== true) expr = fs.readFileSync(fromFile, 'utf8');
  else {
    const raw = process.argv.slice(2).filter((a, i, arr) => !a.startsWith('--') && !(i > 0 && arr[i - 1].startsWith('--')));
    expr = raw.length ? raw[raw.length - 1] : null;
  }
  if (!expr) { console.log(JSON.stringify({ ok: false, error: '缺表达式' })); process.exit(1); }

  out.value = await ev(expr);
  out.ok = !out.value || !out.value.__exception;
  console.log(JSON.stringify(out, null, 2));
  try { ws.close(); } catch (_) {}
}

main().catch((e) => { console.log(JSON.stringify({ ok: false, error: String(e && e.message || e) })); process.exit(9); });
