'use strict';
/**
 * tools/extract-cdp.js —— 自研采集器（只走 CDP，不用葫芦娃 HTTP 接口、不用令牌）
 *
 * 已验证前提（2026-10-22 实测）：
 *   62000 是标准 CDP WebSocket；主 frame 是空壳，数据在 5/6 号 execution context；
 *   62000 桥只转发命令/响应、不转发事件，所以 contextId 需按 id 探测。
 *
 * 用法：
 *   node tools/extract-cdp.js --dump            选内容最多的 context，dump 一个商品卡片 HTML 与属性线索
 *   node tools/extract-cdp.js --extract          提取商品并输出 JSON + 覆盖率
 *   node tools/extract-cdp.js --extract --out f.json
 *   node tools/extract-cdp.js --ctx 6            指定 context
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

// ---------- 在页面里跑的提取器（字符串形式，避免转义问题） ----------
const EXTRACT_SRC = `
(() => {
  const out = { cards: 0, products: [], diag: {}, coverage: {} };
  const txt = (e) => ((e && (e.innerText || e.textContent)) || '').replace(/\\s+/g, ' ').trim();
  const one = (root, sel) => { const e = root.querySelector(sel); return e ? txt(e) : null; };

  // 以 class 前缀定位卡片（实测：searchProductCard--product-item__bd）
  let cards = [...document.querySelectorAll('[class*="searchProductCard--product-item__bd"]')]
    .map(bd => bd.parentElement || bd);
  // 去重（父子同现）
  cards = cards.filter((e, i, arr) => arr.indexOf(e) === i && !arr.some(o => o !== e && o.contains(e)));

  out.cards = cards.length;
  out.diag.selector = '[class*="searchProductCard--product-item__bd"]';
  out.diag.fallbacks = {};

  // 兜底：没有该 class 时用"含 ¥ 的最深元素"反推卡片
  if (!cards.length) {
    const all = [...document.querySelectorAll('*')];
    const withPrice = all.filter(e => { const t = txt(e); return t && /[¥￥]/.test(t) && t.length < 800; });
    const deepest = withPrice.filter(e => ![...e.children].some(ch => /[¥￥]/.test(txt(ch))));
    cards = deepest.map(e => { let c = e; for (let i=0;i<8&&c.parentElement;i++){ const t=txt(c.parentElement); if(t.length>900) break; c=c.parentElement; if(/已售|销量/.test(t)&&t.length>=20) break; } return c; });
    cards = cards.filter((e, i, arr) => arr.indexOf(e) === i);
    out.diag.fallbacks.used_deepest = true;
  }

  // 尝试从运行时数据层挖 productId（小程序常见全局）
  const idSources = [];
  for (const k of ['__wxAppData','__wxAppCode__','__wxConfig','__wxAppDataChannel']) {
    try { if (window[k]) idSources.push(k + ':' + Object.keys(window[k]).slice(0,5).join(',')); } catch(_) {}
  }
  out.diag.globals = idSources;

  const seen = new Set();
  for (const c of cards) {
    const p = {};

    p.title = one(c, '[class*="product-item__title"]') || one(c, '[class*="title"]') || null;
    const priceTxt = one(c, '[class*="price-value_std"]') || one(c, '[class*="price"]');
    const pm = (priceTxt || '').match(/(\\d+(?:\\.\\d+)?)/);
    p.price_text = priceTxt || null;
    p.price_value = pm ? Number(pm[1]) : null;

    const saleTxt = one(c, '[class*="sale-text"]');
    const fullPre = txt(c);
    // .sale-text 常只含"已售"两字，数值在兄弟节点 —— 从整卡文本兜底
    const saleSrc = (saleTxt && /\\d/.test(saleTxt)) ? saleTxt : fullPre;
    p.sales_text = saleTxt || null;
    {
      const sm = saleSrc.match(/已售\\s?([\\d.]+)\\s*(万)?/) || saleSrc.match(/销量\\s?([\\d.]+)\\s*(万)?/);
      if (sm) {
        p.sales_text = ('已售' + sm[1] + (sm[2] || ''));
        p.sales_value = sm[2] ? Math.round(parseFloat(sm[1]) * 10000) : parseInt(sm[1].replace(/,/g, ''), 10);
      } else p.sales_value = null;
    }

    const full = txt(c);
    // 标题兜底：本小程序把标题放在原生层，DOM 里没有 product-item__title。
    // 从整卡文本里按「一段中文/字母 … ￥价格」反推（实测店铺推荐区就是这个格式）。
    if (!p.title) {
      const tm = full.match(/([\u4e00-\u9fa5A-Za-z][^\s\u00a5\uffe5]{5,60}?)\s*[\u00a5\uffe5]\s*(\d+(?:\.\d+)?)/);
      if (tm) {
        p.title = tm[1].trim();
        if (p.price_value == null) { p.price_value = Number(tm[2]); p.price_text = '¥' + tm[2]; }
        p.title_evidence = 'text-regex';
      }
    }
    // 店铺名：从"已售 N"之后取（实测格式：… 已售 508 京选创意灯具省钱超市）
    const mShop = full.match(/已售\\s?[\\d.]+\\s*万?\\s+([^\\s]{2,24})$/) || full.match(/([\\u4e00-\\u9fa5A-Za-z0-9·]{2,24}(?:店|超市|百货|旗舰店|甄选|专营店|商行|铺子|官方店))/);
    p.shop_name = mShop ? mShop[1] : null;

    // 标题/店铺兜底：本小程序把商品字段放在小程序组件实例的 data 上，
    // DOM 里没有 product-item__title。实测字段名：productTitle / title / shopName。
    if (!p.title || !p.shop_name) {
      // 实测：productTitle / shopName 就在 __wxElement.__templateInstance.data（或 __wxElement.data）
      // 这一层上，不需要深递归 —— 深递归会因组件实例互相引用成环而 30s 超时（已踩过）。
      const vals = {};
      const scan = [c, ...document.querySelectorAll('*')].slice(0, 600);
      for (const e of scan) {
        if (!e) continue;
        let el = null;
        try { el = e.__wxElement; } catch (_) {}
        if (!el) continue;
        let o = null;
        try { o = (el.__templateInstance && el.__templateInstance.data) || el.data; } catch (_) {}
        if (!o) continue;
        let n = 0;
        for (const k in o) {
          if (++n > 200) break;
          let v; try { v = o[k]; } catch (_) { continue; }
          if (typeof v !== 'string') continue;
          if (!vals.title && (k === 'productTitle' || k === 'goodsTitle' || k === 'spuTitle') && v.length > 3) vals.title = v;
          if (!vals.shop && (k === 'shopName' || k === 'shopTitle' || k === 'storeName') && v.length > 1) vals.shop = v;
        }
        if (vals.title && vals.shop) break;
      }
      // 实测：详情页的 productTitle 挂在页面级组件实例上，不在卡片子树里，
      // 所以扫描范围要覆盖整个文档（限 400 个元素，避免大页面拖慢）。
      const roots2 = [];
      const scan = [c, ...document.querySelectorAll('*')].slice(0, 500);
      for (const e of scan) {
        if (!e) continue;
        try { if (e.__wxElement) roots2.push(e.__wxElement); } catch (_) {}
      }
      for (const r of roots2) { visit(r, 0); if (vals.title && vals.shop) break; }
      if (!p.title && vals.title) { p.title = vals.title; p.title_evidence = 'js:productTitle'; }
      if (!p.shop_name && vals.shop) { p.shop_name = vals.shop; p.shop_evidence = 'js:shopName'; }
    }

    // 图片：wx-image 的 src
    const imgs = [...c.querySelectorAll('wx-image,img')].map(i => i.getAttribute('src') || i.src || '');
    p.image_url = imgs.find(Boolean) || null;

    // productId：属性 / 图片 URL / 内联 JSON
    p.product_id = null; p.id_evidence = null;
    for (const e of [c, ...c.querySelectorAll('*')]) {
      for (const a of (e.attributes || [])) {
        const v = a.value || '';
        const m = v.match(/\\b(\\d{12,20})\\b/);
        if (m) { p.product_id = m[1]; p.id_evidence = e.tagName + '[' + a.name + ']=' + v.slice(0,100); break; }
      }
      if (p.product_id) break;
    }
    if (!p.product_id) {
      const m2 = c.outerHTML.match(/["']?(?:productId|product_id|goodsId|spuId)["']?\\s*[:=]\\s*["']?(\\d{8,20})/);
      if (m2) { p.product_id = m2[1]; p.id_evidence = 'inline:' + m2[0].slice(0,80); }
    }
    // 深挖：小程序组件实例的 JS 属性（DOM attribute 里没有，数据在运行时对象上）
    if (!p.product_id) {
      const roots = [];
      for (const k of ['__wxElement','__wxComponent','__wxExparserNode','_exparserNode']) {
        try { if (c[k]) roots.push([k, c[k]]); } catch(_) {}
      }
      // 也试子元素（wx-view / wx-image 上的实例引用）
      for (const e of [...c.querySelectorAll('*')].slice(0, 12)) {
        for (const k of ['__wxElement','__wxComponent','__wxExparserNode']) {
          try { if (e[k]) roots.push([e.tagName + '.' + k, e[k]]); } catch(_) {}
        }
      }
      const seenObj = new WeakSet();
      const dig = (o, depth, path) => {
        if (!o || typeof o !== 'object' || depth > 4 || seenObj.has(o)) return null;
        seenObj.add(o);
        let keys = [];
        try { keys = Object.getOwnPropertyNames(o).slice(0, 60); } catch(_) { return null; }
        for (const k of keys) {
          let v;
          try { v = o[k]; } catch(_) { continue; }
          if (v && typeof v === 'object') {
            // 先看这个对象自身的浅层键值里有没有 id
            for (const k2 of ['productId','product_id','goodsId','spuId']) {
              try {
                const cand = v[k2];
                if (cand && String(cand).search(/^\\d{8,20}$/) === 0) return { id: String(cand), path: path + '.' + k + '.' + k2 };
              } catch(_) {}
            }
            const r = dig(v, depth + 1, path + '.' + k);
            if (r) return r;
          }
        }
        return null;
      };
      for (const [name, root] of roots) {
        const r = dig(root, 0, name);
        if (r) { p.product_id = r.id; p.id_evidence = 'js:' + r.path; break; }
      }
      if (roots.length && !p.product_id) out.diag.id_probe = out.diag.id_probe || ('roots=' + roots.map(x=>x[0]).join(','));
    }

    p.product_url = (c.querySelector('a[href]') || {}).href || null;
    p.appid = (location.href.match(/servicewechat\\.com\\/(wx[0-9a-f]{16})/) || [])[1] || null;
    p.raw_text = full.slice(0, 200);

    // 有效性闸门：标题与价格全空的条目没有入库价值（实测店铺页整段文本会被误当卡片）
    if (!p.title && p.price_value == null) continue;

    const key = p.product_id || (p.title + '|' + p.price_value);
    if (seen.has(key)) continue;
    seen.add(key);
    out.products.push(p);
  }

  out.count = out.products.length;
  const fields = ['product_id','title','price_value','image_url','product_url','shop_name','sales_value','appid'];
  for (const f of fields) {
    const n = out.products.filter(p => p[f] !== null && p[f] !== undefined && p[f] !== '').length;
    out.coverage[f] = out.count ? Math.round(n / out.count * 1000) / 10 : 0;
  }
  return out;
})()
`;

const DUMP_SRC = `
(() => {
  const txt = (e) => ((e && (e.innerText || e.textContent)) || '').replace(/\\s+/g, ' ').trim();
  const all = [...document.querySelectorAll('*')];
  // 放宽：任何含 ¥ 且文本 <800 的元素
  const withPrice = all.filter(e => { const t = txt(e); return t && /[¥￥]/.test(t) && t.length < 800; });
  // 取"最深"的（自身子女都不再含 ¥）
  const deepest = withPrice.filter(e => ![...e.children].some(ch => /[¥￥]/.test(txt(ch))));
  const bodyLen = document.body ? document.body.innerHTML.length : 0;
  if (!deepest.length) {
    return {
      found: 0, bodyLen,
      body_head: document.body ? document.body.innerHTML.slice(0, 2500) : '',
      note: '没有任何元素含 ¥ —— 当前 context 可能不是列表页',
    };
  }
  const c0 = deepest[0];
  // 往上找一个"像卡片"的祖先（含标题与价格）
  let card = c0;
  for (let i = 0; i < 8 && card.parentElement; i++) {
    const t = txt(card.parentElement);
    if (t.length > 900) break;
    card = card.parentElement;
    if (/已售|销量/.test(t) && t.length >= 20) break;
  }
  const attrs = [];
  for (const e of [card, ...card.querySelectorAll('*')].slice(0, 80)) {
    for (const a of (e.attributes || [])) {
      if (a.value && a.value.length < 160) attrs.push(e.tagName + '[' + a.name + '=' + a.value + ']');
    }
  }
  return {
    found: deepest.length, bodyLen,
    price_elements: deepest.slice(0, 5).map(e => ({ tag: e.tagName, cls: (e.className||'').toString().slice(0,50), text: txt(e).slice(0,80) })),
    card_text: txt(card).slice(0, 600),
    card_html: card.outerHTML.slice(0, 1800),
    attrs: [...new Set(attrs)].slice(0, 50),
    imgs: [...card.querySelectorAll('img')].map(i => (i.src || '').slice(0, 160)).slice(0, 4),
    inner_imgs: [...document.querySelectorAll('img')].map(i => (i.src||'').slice(0,120)).filter(Boolean).slice(0, 5),
  };
})()
`;

// ---------- 数据层探测：小程序把接口数据放在 __wxAppData / __wxConfig 里 ----------
const PROBE_DATA_SRC = `
(() => {
  const safe = (fn) => { try { return fn(); } catch (e) { return 'ERR:' + e.message; } };
  const out = { keys: {}, samples: {}, idHits: [] };

  for (const name of ['__wxAppData','__wxConfig','__wxAppCode__']) {
    out.keys[name] = safe(() => Object.keys(window[name] || {}).slice(0, 30));
  }

  // __wxAppData 通常按页面路径分组：{ "pages/index/index": { data: {...} } }
  const ad = window.__wxAppData;
  if (ad) {
    const paths = safe(() => Object.keys(ad)) || [];
    for (const path of paths.slice(0, 12)) {
      const v = safe(() => ad[path]);
      out.samples[path] = safe(() => JSON.stringify(v && v.data !== undefined ? v.data : v).slice(0, 400));
    }
    // 全量扫一遍找 productId
    const raw = safe(() => JSON.stringify(ad));
    if (typeof raw === 'string') {
      const re = /"(?:productId|product_id|goodsId|spuId)"\\s*:\\s*"?([0-9]{8,20})"?/g;
      let m, n = 0;
      while ((m = re.exec(raw)) && n < 30) { out.idHits.push(m[1]); n++; }
      out.ad_len = raw.length;
    }
  }

  // 兜底：从页面 XML 数据（WXML 渲染源）里找
  if (!out.idHits.length) {
    const raw2 = safe(() => document.documentElement.outerHTML);
    if (typeof raw2 === 'string') {
      const re2 = /["']?(?:productId|product_id|goodsId|spuId)["']?\\s*[:=]\\s*["']?([0-9]{8,20})/g;
      let m2, n2 = 0;
      while ((m2 = re2.exec(raw2)) && n2 < 30) { out.idHits.push('dom:' + m2[1]); n2++; }
    }
  }
  out.hitCount = out.idHits.length;
  return out;
})()
`;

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
    if (r.exceptionDetails) return { __exception: r.exceptionDetails.text || 'exception' };
    const res = r.result && r.result.result;
    return res ? res.value : null;
  };

  // 选 context：指定 > 文本最多的
  let ctx = WANT_CTX && WANT_CTX !== true ? Number(WANT_CTX) : null;
  const probe = [];
  if (!ctx) {
    for (let i = 1; i <= 12; i++) {
      const len = await evIn(i, 'typeof document!=="undefined"&&document.body?document.body.innerText.length:-1', 5000);
      if (typeof len === 'number' && len >= 0) probe.push({ ctx: i, len });
    }
    probe.sort((a, b) => b.len - a.len);
    ctx = probe.length ? probe[0].ctx : 1;
  }

  const evalSrc = argVal('eval', null);
  const mode = process.argv.includes('--dump') ? 'dump'
             : process.argv.includes('--probe-data') ? 'probe-data'
             : (evalSrc && evalSrc !== true) ? 'eval'
             : 'extract';
  const expr = mode === 'dump' ? DUMP_SRC
             : mode === 'probe-data' ? PROBE_DATA_SRC
             : mode === 'eval' ? String(evalSrc)
             : EXTRACT_SRC;
  const t0 = Date.now();
  const val = await evIn(ctx, expr, 30000);
  const ms = Date.now() - t0;

  const out = { ok: true, port: PORT, ctx, mode, ms, probe, result: val };
  const outFile = argVal('out', null);
  if (outFile && outFile !== true && val && val.products) {
    fs.writeFileSync(outFile, JSON.stringify(val.products, null, 2), 'utf8');
    out.written = outFile;
  }
  console.log(JSON.stringify(out, null, 2));
  try { ws.close(); } catch (_) {}
})();
