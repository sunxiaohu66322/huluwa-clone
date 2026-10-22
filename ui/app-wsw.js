/* ============================================================
 * 微上微 · 原版同构界面适配层
 * 目的：DOM 与原版 1:1 一致（原版 ui.html 的 style + body 原样复用），
 *       只把原版内联 JS 换成调用本程序 /api 的实现。
 * 后端真实接口（server.js）：
 *   GET  /api/status            GET  /api/engine/logs?n=
 *   POST /api/engine/start|stop|restart
 *   POST /api/collect/keyword {kw,maxPages,sort,priceMin,priceMax,services,recommend,delayMs}
 *   POST /api/collect/product {id|url}      POST /api/collect/shop {shop|id|name}
 *   POST /api/collect/shops                 POST /api/collect/page
 *   GET  /api/products?q=&shop=&hasVideo=&offset=&limit=
 *   GET  /api/product?id=      DELETE /api/product?id=
 *   POST /api/export/csv|json  GET/POST /api/settings  GET /api/shops
 * 说明：原版依赖服务器下发的采集脚本与它的 electron 桥；本程序无这两样，
 *       凡后端没有的能力（同行采集、补评论数、服务器端停采），
 *       按钮会如实提示"未接入"，不做假动作。
 * ============================================================ */
'use strict';

const WS = {
  state: { status: null, kw: [], link: [], shop: [], peer: [] },
  abort: { kw: false, link: false, shop: false, peer: false },
  busy: { kw: false, link: false, shop: false, peer: false },
};

const $ = (id) => document.getElementById(id);
const qsa = (sel, root) => Array.from((root || document).querySelectorAll(sel));

async function api(path, opts) {
  const r = await fetch(path, Object.assign({
    headers: { 'Content-Type': 'application/json' },
  }, opts || {}));
  if (!r.ok) {
    let t = '';
    try { t = await r.text(); } catch (_) {}
    throw new Error('HTTP ' + r.status + ' ' + t.slice(0, 200));
  }
  return r.json();
}

/* ---------------- 日志 ---------------- */
function pageLog(boxId, msg, kind) {
  const box = $(boxId);
  if (!box) { console.log(msg); return; }
  const t = new Date().toTimeString().slice(0, 8);
  const color = kind === 'err' ? '#e03131' : kind === 'ok' ? '#2b8a3e' : kind === 'warn' ? '#e8590c' : '#495057';
  const div = document.createElement('div');
  div.style.color = color;
  div.textContent = `[${t}] ${msg}`;
  box.appendChild(div);
  if ($('autoScroll') ? $('autoScroll').checked : true) box.scrollTop = box.scrollHeight;
}

let toastTimer = null;
function toast(msg, kind) {
  let el = $('__toast');
  if (!el) {
    el = document.createElement('div');
    el.id = '__toast';
    el.style.cssText = 'position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:99999;'
      + 'padding:8px 16px;border-radius:8px;font:13px "Microsoft YaHei";color:#fff;'
      + 'box-shadow:0 6px 20px rgba(0,0,0,.25);transition:opacity .2s';
    document.body.appendChild(el);
  }
  el.style.background = kind === 'err' ? '#e03131' : kind === 'warn' ? '#e8590c' : '#2b8a3e';
  el.textContent = msg;
  el.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.opacity = '0'; }, 2200);
}

/* ---------------- 确认框 ---------------- */
let confirmCb = null;
function showConfirm(title, msg, cb) {
  if ($('confirmTitle')) $('confirmTitle').textContent = title || '确认';
  if ($('confirmMsg')) $('confirmMsg').textContent = msg || '';
  if ($('confirmMask')) $('confirmMask').classList.add('show');
  confirmCb = cb || null;
}
function closeDlg(id) {
  const el = $(id || 'confirmMask');
  if (el) el.classList.remove('show');
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    if ($('confirmOk')) $('confirmOk').onclick = () => { const cb = confirmCb; closeDlg('confirmMask'); if (cb) cb(); };
    if ($('confirmCancel')) $('confirmCancel').onclick = () => closeDlg('confirmMask');
  });
}

/* ---------------- 筛选设置面板 ---------------- */
function openSet(id) { const el = $(id); if (el) el.classList.add('show'); }
function closeSet(id) { const el = $(id); if (el) el.classList.remove('show'); }

/* ---------------- 连接状态（原版 checkConn） ---------------- */
function fmtPorts(p) { return p ? `${p.debug}/${p.ctrl}/${p.cdp}` : '-'; }

async function checkConn() {
  let s;
  try { s = await api('/api/status'); }
  catch (e) {
    if ($('connText')) $('connText').textContent = '本地服务无响应';
    if ($('connHint')) $('connHint').textContent = '服务没起来：关掉本窗口重开，或看 logs\\client.log';
    if ($('statusbar')) $('statusbar').textContent = '● 服务无响应';
    return;
  }
  WS.state.status = s;
  const e = s.engine || {};
  const a = e.attach || {};
  const ss = s.session || {};
  const att = a.attached || 0;
  const running = !!e.running || !!e.adopted;

  // ★ 分三层，不许再用 attached 一个字段代表"已连接"
  //   L1 引擎在跑  L2 已注入(frida)  L3 页面会话可操作
  //   实测铁证：/drive/status 说 attached=1 的同时，
  //             /collect/keyword 回 "appservice-not-found (小程序是否已连入调试?)"
  let text = '未连接', color = '#e03131', level = 'down';
  if (!running) {
    text = '引擎未启动'; color = '#e03131'; level = 'engine-down';
  } else if (ss.reachable) {
    text = '已就绪 · ' + (ss.route || '小程序页面'); color = '#2b8a3e'; level = 'ready';
  } else if (att > 0) {
    text = '已注入 · 小程序未连入'; color = '#e8590c'; level = 'attached-only';
  } else {
    text = '引擎在跑 · 未注入'; color = '#e8590c'; level = 'no-attach';
  }
  WS.state.connLevel = level;

  if ($('connText')) { $('connText').textContent = text; $('connText').style.color = color; }
  if ($('connHint')) $('connHint').textContent = e.hint || '';
  if ($('authBar')) $('authBar').textContent = '';
  if ($('wxVer')) {
    const w = s.wechat || {};
    $('wxVer').textContent = w.found ? `微信 ${w.version || ''}（${w.processes || 0} 进程）` : '微信未运行';
  }
  // 注意：connText / connHint 原本就在 #statusbar 内部，
  // 所以绝不能覆盖 statusbar 的 innerHTML（会把它们删掉）。
    const st = $('statusbar');
  if (st) {
    st.classList.toggle('ok', level === 'ready');
    let extra = $('__wswExtra');
    if (!extra) {
      extra = document.createElement('span');
      extra.id = '__wswExtra';
      extra.style.cssText = 'color:#868e96;font-size:11.5px;margin-left:8px';
      st.appendChild(extra);
    }
    extra.textContent = `· 端口 ${fmtPorts(e.ports)}`
      + ` · 注入 ${att}`
      + ` · 上下文 ${a.contexts || 0}`
      + ` · 会话 ${ss.reachable ? '可用' : '不可用'}`
      + ` · 商品库 ${(s.store && (s.store.total || s.store.products || 0)) || 0} 件`
      + ` · ${new Date().toTimeString().slice(0, 8)}`;
  }
  return s;
}

/* ---------------- 表格渲染 ---------------- */
function money(v) {
  if (v == null || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  // 我们的库 price/priceMax 存的是「元」（葫芦娃的 /collect 返回 sellingPrice=106.9）。
  // 原版界面按「分」处理（除以 100），照搬会把 ¥106.90 显示成 ¥1.07 —— 已改。
  return '¥' + n.toFixed(2).replace(/\.00$/, '');
}
function pd(img) { return img || ''; }

const BANNED = {
  get() {
    try { return JSON.parse(localStorage.getItem('wsw.banned') || '[]'); } catch (_) { return []; }
  },
  set(list) { localStorage.setItem('wsw.banned', JSON.stringify(list)); updateBannedTip(); },
};
function hitBanned(text) {
  const t = String(text || '');
  for (const w of BANNED.get()) { if (w && t.indexOf(w) >= 0) return w; }
  return '';
}
function updateBannedTip() {
  const n = BANNED.get().length;
  if ($('bannedCntTip')) $('bannedCntTip').textContent = n ? `已设 ${n} 个屏蔽词` : '未设屏蔽词';
}
function openBanned() {
  if ($('bannedText')) $('bannedText').value = BANNED.get().join('\n');
  if ($('bannedMask')) $('bannedMask').classList.add('show');
}
function closeBanned() { if ($('bannedMask')) $('bannedMask').classList.remove('show'); }
function saveBanned() {
  const list = String(($('bannedText') || {}).value || '')
    .split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  BANNED.set(list);
  closeBanned();
  toast(`已保存 ${list.length} 个屏蔽词`);
  refreshAll();
}

/* 通用：从库里取数据（按页需求过滤） */
async function loadProducts(limit) {
  const d = await api('/api/products?limit=' + (limit || 2000));
  const rows = d.items || d.products || d.rows || d.list || [];
  return Array.isArray(rows) ? rows : [];
}

function applySort(list, key, dir) {
  if (!key) return list;
  const get = (o) => {
    if (key === 'i') return 0;
    const v = o[key];
    if (key === 'sales') return Number(String(o.salesText || o.sales || 0).replace(/[^\d.]/g, '')) || 0;
    return v == null ? '' : v;
  };
  return list.slice().sort((a, b) => {
    const x = get(a), y = get(b);
    if (typeof x === 'number' && typeof y === 'number') return dir === 'desc' ? y - x : x - y;
    return dir === 'desc' ? String(y).localeCompare(String(x)) : String(x).localeCompare(String(y));
  });
}

/* ---------------- 关键词页 ---------------- */
function kwFilter(list) {
  const num = (v) => { const n = Number(String(v == null ? '' : v).replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? n : null; };
  let out = list.slice();

  if ($('fPriceOn') && $('fPriceOn').checked) {
    const lo = num($('fPriceMin') && $('fPriceMin').value);
    const hi = num($('fPriceMax') && $('fPriceMax').value);
    out = out.filter((o) => {
      const p = Number(o.price || 0);   // 库里就是元，不再 ÷100
      if (lo != null && p < lo) return false;
      if (hi != null && hi > 0 && p > hi) return false;
      return true;
    });
  }
  if ($('fSalesOn') && $('fSalesOn').checked) {
    const lo = num($('fSalesMin') && $('fSalesMin').value);
    const hi = num($('fSalesMax') && $('fSalesMax').value);
    out = out.filter((o) => {
      const s = Number(String(o.salesText || '').replace(/[^\d.]/g, '')) || 0;
      if (lo != null && s < lo) return false;
      if (hi != null && hi > 0 && s > hi) return false;
      return true;
    });
  }
  if ($('fDupId') && $('fDupId').checked) {
    const seen = new Set();
    out = out.filter((o) => { const k = o.productId; if (!k || seen.has(k)) return false; seen.add(k); return true; });
  }
  // 注意：原版 id="fShop" 是复选框（value 恒为 "on"），不是店铺文本框。
  // 用它做店铺过滤会把全部行过滤掉（就是这里踩过的坑）。
  const shopEl = $('fShop');
  if (shopEl && shopEl.type !== 'checkbox' && String(shopEl.value || '').trim()) {
    const kw = String(shopEl.value).trim();
    out = out.filter((o) => String(o.shop || '').indexOf(kw) >= 0);
  }
  const sortKey = ($('fSort') && $('fSort').value) || '';
  out = applySort(out, sortKey === 'price' ? 'price' : sortKey === 'sales' ? 'sales' : '', 'desc');
  return out;
}

function renderKw() {
  const body = $('kwBody');
  if (!body) return;
  const rows = kwFilter(WS.state.kw);
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="9" style="text-align:center;color:#adb5bd;padding:28px">'
      + (WS.busy.kw ? '采集中…' : '暂无数据：左边填关键词，点「开始采集」') + '</td></tr>';
    if ($('countInfo')) $('countInfo').textContent = '0 条';
    return;
  }
  body.innerHTML = rows.map((o, i) => {
    const bad = hitBanned(o.title) || hitBanned(o.shop);
    const style = bad ? 'background:#fff5f5' : '';
    const img = (o.images && o.images[0]) || '';
    return `<tr style="${style}">
      <td>${i + 1}</td>
      <td title="${o.productId || ''}">${o.productId || ''}</td>
      <td title="${(o.title || '').replace(/"/g, '&quot;')}">${img ? `<img src="${img}" style="width:26px;height:26px;object-fit:cover;border-radius:3px;vertical-align:middle;margin-right:5px" onerror="this.style.display='none'">` : ''}${o.title || ''}${bad ? ` <span style="color:#e03131;font-size:11px">[屏蔽:${bad}]</span>` : ''}</td>
      <td>${money(o.price)}</td>
      <td>${o.salesText || ''}</td>
      <td>${o.evalCount != null ? o.evalCount : '-'}</td>
      <td>${(o.source || '').indexOf('keyword:') === 0 ? o.source.slice(8) : ''}</td>
      <td>${o.shop || ''}</td>
      <td>${o.shopSold != null ? o.shopSold : '-'}</td>
    </tr>`;
  }).join('');
  if ($('countInfo')) $('countInfo').textContent = rows.length + ' 条';
}

async function startKw() {
  if (WS.busy.kw) return toast('正在采集中', 'warn');
  const raw = String(($('kwInput') || {}).value || '').trim();
  if (!raw) return toast('请先填关键词（一行一个）', 'err');
  const kws = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const maxPages = Number(($('maxPages') || {}).value || 1);

  WS.busy.kw = true; WS.abort.kw = false;
  if ($('btnStart')) $('btnStart').disabled = true;
  if ($('btnStop')) $('btnStop').disabled = false;
  pageLog('kwLog', `开始采集：${kws.length} 个关键词 × 每词 ${maxPages} 页`);

  let okCount = 0;
  for (const kw of kws) {
    if (WS.abort.kw) { pageLog('kwLog', '已按「停止采集」中断后续关键词', 'warn'); break; }
    pageLog('kwLog', `→ 关键词「${kw}」`);
    try {
      const r = await api('/api/collect/keyword', {
        method: 'POST',
        body: JSON.stringify({ kw, maxPages, delayMs: 600 }),
      });
      const saved = (r.saved || []);
      okCount += saved.length;
      pageLog('kwLog', `  「${kw}」入库 ${saved.length} 件`
        + (saved.length ? `（新 ${saved.filter((x) => x.action === 'created').length}）` : ''),
        saved.length ? 'ok' : 'warn');
      if (!saved.length) pageLog('kwLog', '  没采到：先确认已连上小程序（看右上角连接状态）', 'err');
      WS.state.kw = await loadProducts(2000);
      renderKw();
    } catch (e) {
      pageLog('kwLog', `  「${kw}」失败：${e.message}`, 'err');
    }
  }
  pageLog('kwLog', `完成：共入库 ${okCount} 件`, 'ok');
  WS.busy.kw = false;
  if ($('btnStart')) $('btnStart').disabled = false;
  if ($('btnStop')) $('btnStop').disabled = true;
  WS.state.kw = await loadProducts(2000);
  renderKw();
}

function stopKw() {
  WS.abort.kw = true;
  pageLog('kwLog', '已请求停止：当前这一个关键词会跑完再停（后端没有单次中断接口）', 'warn');
}

/* ---------------- 链接解析页 ---------------- */
function renderLink() {
  const body = $('linkBody');
  if (!body) return;
  const rows = WS.state.link;
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="16" style="text-align:center;color:#adb5bd;padding:28px">'
      + (WS.busy.link ? '解析中…' : '暂无数据：左边填商品ID或链接，点「开始解析」') + '</td></tr>';
    return;
  }
  body.innerHTML = rows.map((o, i) => {
    const bad = hitBanned(o.title) || hitBanned(o.shop);
    return `<tr style="${bad ? 'background:#fff5f5' : ''}">
      <td>${i + 1}</td>
      <td>${o.productId || ''}</td>
      <td title="${(o.title || '').replace(/"/g, '&quot;')}">${o.title || ''}${bad ? ` <span style="color:#e03131;font-size:11px">[屏蔽:${bad}]</span>` : ''}</td>
      <td>${o.catId || '-'}</td>
      <td>${o.skuCount != null ? o.skuCount : (o.skus ? o.skus.length : 0)}</td>
      <td>${(o.skus || []).map((s) => s.name || s).slice(0, 3).join(' / ')}</td>
      <td>${money(o.priceMax)}</td>
      <td>${money(o.price)}</td>
      <td>${o.totalStock != null ? o.totalStock : '-'}</td>
      <td>${o.salesText || ''}</td>
      <td>${o.evalCount != null ? o.evalCount : '-'}</td>
      <td>${o.shopProductCount != null ? o.shopProductCount : '-'}</td>
      <td>${o.shopSold != null ? o.shopSold : '-'}</td>
      <td>${(o.images || []).length}</td>
      <td>${(o.detailImgs || []).length}</td>
      <td>${(o.videoCount || 0) > 0 ? '含视频' : '已入库'}</td>
    </tr>`;
  }).join('');
}

async function startLink() {
  if (WS.busy.link) return toast('正在解析中', 'warn');
  const raw = String(($('linkInput') || {}).value || '').trim();
  if (!raw) return toast('请先填商品ID或链接', 'err');
  const lines = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  WS.busy.link = true; WS.abort.link = false;
  if ($('btnParse')) $('btnParse').disabled = true;
  if ($('btnParseStop')) $('btnParseStop').disabled = false;
  pageLog('linkLog', `开始解析 ${lines.length} 条`);
  let ok = 0;
  for (const line of lines) {
    if (WS.abort.link) { pageLog('linkLog', '已中断后续条目', 'warn'); break; }
    const isId = /^\d{8,}$/.test(line);
    const payload = isId ? { id: line } : { url: line };
    try {
      const r = await api('/api/collect/product', { method: 'POST', body: JSON.stringify(payload) });
      const n = (r.saved || []).length;
      ok += n;
      pageLog('linkLog', `${line.slice(0, 28)}… → ${n ? '入库 1 件' : '无返回'}`, n ? 'ok' : 'err');
      WS.state.link = await loadProducts(2000);
      renderLink();
    } catch (e) {
      pageLog('linkLog', `${line.slice(0, 28)}… 失败：${e.message}`, 'err');
    }
  }
  pageLog('linkLog', `完成：入库 ${ok} 件`, 'ok');
  WS.busy.link = false;
  if ($('btnParse')) $('btnParse').disabled = false;
  if ($('btnParseStop')) $('btnParseStop').disabled = true;
}

function stopLink() { WS.abort.link = true; pageLog('linkLog', '已请求停止（当前条跑完即停）', 'warn'); }

/* ---------------- 整店采集页 ---------------- */
function renderShop() {
  const body = $('shopBody');
  if (!body) return;
  const rows = WS.state.shop;
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="9" style="text-align:center;color:#adb5bd;padding:28px">'
      + (WS.busy.shop ? '采集中…' : '暂无数据：右边填店铺名，点「开始采集」') + '</td></tr>';
    return;
  }
  body.innerHTML = rows.map((o, i) => {
    const bad = hitBanned(o.title) || hitBanned(o.shop);
    return `<tr style="${bad ? 'background:#fff5f5' : ''}">
      <td>${i + 1}</td>
      <td>${o.productId || ''}</td>
      <td title="${(o.title || '').replace(/"/g, '&quot;')}">${o.title || ''}</td>
      <td>${money(o.price)}</td>
      <td>${o.salesText || ''}</td>
      <td>${o.evalCount != null ? o.evalCount : '-'}</td>
      <td>${o.shop || ''}</td>
      <td>${o.shopProductCount != null ? o.shopProductCount : '-'}</td>
      <td>${o.shopSold != null ? o.shopSold : '-'}</td>
    </tr>`;
  }).join('');
}

async function startShopDeep() {
  if (WS.busy.shop) return toast('正在采集中', 'warn');
  const raw = String(($('shopNames') || {}).value || '').trim();
  if (!raw) return toast('请先填店铺名（一行一个）', 'err');
  const names = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  WS.busy.shop = true; WS.abort.shop = false;
  if ($('btnShopStart')) $('btnShopStart').disabled = true;
  if ($('btnShopStop')) $('btnShopStop').disabled = false;
  pageLog('shopLog', `开始整店采集 ${names.length} 个店铺`);
  for (const name of names) {
    if (WS.abort.shop) { pageLog('shopLog', '已中断后续店铺', 'warn'); break; }
    pageLog('shopLog', `→ 店铺「${name}」`);
    try {
      const r = await api('/api/collect/shop', {
        method: 'POST',
        body: JSON.stringify({ shop: name, name, id: name }),
      });
      const n = (r.saved || []).length;
      pageLog('shopLog', `  「${name}」入库 ${n} 件`, n ? 'ok' : 'warn');
      WS.state.shop = await loadProducts(2000);
      renderShop();
    } catch (e) {
      pageLog('shopLog', `  「${name}」失败：${e.message}`, 'err');
    }
  }
  WS.busy.shop = false;
  if ($('btnShopStart')) $('btnShopStart').disabled = false;
  if ($('btnShopStop')) $('btnShopStop').disabled = true;
}

function stopShopDeep() { WS.abort.shop = true; pageLog('shopLog', '已请求停止（当前店跑完即停）', 'warn'); }

/* ---------------- 同行采集页（后端未接入，按本地库聚合） ---------------- */
function renderPeer() {
  const body = $('peerBody');
  if (!body) return;
  const rows = WS.state.peer;
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="7" style="text-align:center;color:#adb5bd;padding:28px">'
      + '点「查找同行」按本地商品库聚合店铺；原版的实时同行搜索走服务器脚本，本程序未接入</td></tr>';
    return;
  }
  body.innerHTML = rows.map((o, i) => `<tr>
    <td><input type="checkbox" class="peer-cb" data-shop="${(o.shop || '').replace(/"/g, '&quot;')}"></td>
    <td>${i + 1}</td>
    <td>${o.shop || ''}</td>
    <td>${o.sameCount || 0}</td>
    <td>${o.totalProducts || 0}</td>
    <td>${o.shopSold != null ? o.shopSold : '-'}</td>
    <td style="font-size:11px;color:#868e96">${o.appid || '-'}</td>
  </tr>`).join('');
}

function findPeers() {
  const list = WS.state.kw.length ? WS.state.kw : WS.state.shop;
  if (!list.length) { pageLog('peerLog', '本地库还没有商品，先采一批再聚合', 'warn'); return; }
  const map = new Map();
  for (const o of list) {
    const k = o.shop || '(未知店铺)';
    if (!map.has(k)) map.set(k, { shop: k, appid: o.appid || '', sameCount: 0, totalProducts: 0, shopSold: o.shopSold || null });
    const it = map.get(k);
    it.sameCount += 1;
    it.totalProducts = Math.max(it.totalProducts, Number(o.shopProductCount || 0));
  }
  WS.state.peer = Array.from(map.values()).sort((a, b) => b.sameCount - a.sameCount);
  renderPeer();
  pageLog('peerLog', `按本地库聚合出 ${WS.state.peer.length} 个店铺（按同款数排序）`, 'ok');
}

function collectPeers() {
  const checked = qsa('.peer-cb').filter((c) => c.checked).map((c) => c.getAttribute('data-shop'));
  if (!checked.length) return toast('先勾选要采集的同行', 'warn');
  const box = $('shopNames');
  if (box) {
    box.value = checked.join('\n');
    document.querySelector('.tab[data-tab="shop"]')?.click();
    toast(`已把 ${checked.length} 个同行店铺填进「整店采集」`);
  }
}
function stopPeers() { WS.abort.peer = true; }
function togglePeerAll(cb) { qsa('.peer-cb').forEach((c) => { c.checked = !!(cb && cb.checked); }); }
function togglePeerTitleEdit() { toast('标题批量编辑未接入（原版走服务器脚本）', 'warn'); }

/* ---------------- 导出 / 复制 ---------------- */
function download(name, text, mime) {
  const blob = new Blob(['\ufeff' + text], { type: mime || 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/**
 * 导出优先走"后端落盘"。
 * pywebview(WebView2) 不会处理 <a download> 的 Blob 下载 —— 点了完全没有反应，
 * 这就是"导出失败"的真实原因。后端写文件 + 回传路径才是可靠的那条路；
 * 只有在普通浏览器里打开、后端不可用时才退回 Blob 下载。
 */
async function saveToDisk(name, text) {
  const body = '\ufeff' + text;   // Excel 直接双击打开中文不乱码
  try {
    const r = await api('/api/export/save', {
      method: 'POST',
      body: JSON.stringify({ name, text: body }),
    });
    if (!r || !r.ok) throw new Error((r && r.error) || '后端未返回路径');
    toast(`已保存 ${r.bytes} 字节 → ${r.file}`);
    return r.file;
  } catch (e) {
    download(name, text);
    toast('后端不可用，已改走浏览器下载：' + name, 'warn');
    return null;
  }
}
function toCsv(rows, cols) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [cols.map((c) => esc(c.t)).join(',')]
    .concat(rows.map((o, i) => cols.map((c) => esc(c.f(o, i))).join(','))).join('\r\n');
}
const KW_COLS = [
  { t: '序号', f: (o, i) => i + 1 }, { t: '商品ID', f: (o) => o.productId },
  { t: '宝贝标题', f: (o) => o.title }, { t: '到手价', f: (o) => money(o.price) },
  { t: '销量', f: (o) => o.salesText }, { t: '评论数', f: (o) => o.evalCount },
  { t: '关键词', f: (o) => (o.source || '').replace('keyword:', '') },
  { t: '店铺', f: (o) => o.shop }, { t: '店铺已售', f: (o) => o.shopSold },
];
const SHOP_COLS = [
  { t: '序号', f: (o, i) => i + 1 }, { t: '商品ID', f: (o) => o.productId },
  { t: '宝贝标题', f: (o) => o.title }, { t: '价格', f: (o) => money(o.price) },
  { t: '销量', f: (o) => o.salesText }, { t: '评论数', f: (o) => o.evalCount },
  { t: '所属店铺', f: (o) => o.shop }, { t: '店铺商品数', f: (o) => o.shopProductCount },
  { t: '店铺已售', f: (o) => o.shopSold },
];

function ts() { return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14); }

async function saveText(page) {
  const rows = page === 'shop' ? WS.state.shop : kwFilter(WS.state.kw);
  if (!rows.length) return toast('没有可保存的数据', 'warn');
  pageLog(page === 'shop' ? 'shopLog' : 'kwLog', `导出 TXT：${rows.length} 行…`);
  const file = await saveToDisk(`微上微_${page}_${ts()}.txt`, rows.map((o) => `${o.productId}\t${o.title}`).join('\r\n'));
  pageLog(page === 'shop' ? 'shopLog' : 'kwLog', file ? `已保存 → ${file}` : '后端不可用，已走浏览器下载', file ? 'ok' : 'warn');
}
async function saveCsv(page) {
  const rows = page === 'shop' ? WS.state.shop : kwFilter(WS.state.kw);
  if (!rows.length) return toast('没有可保存的数据', 'warn');
  pageLog(page === 'shop' ? 'shopLog' : 'kwLog', `导出 CSV：${rows.length} 行…`);
  const file = await saveToDisk(`微上微_${page}_${ts()}.csv`, toCsv(rows, KW_COLS));
  pageLog(page === 'shop' ? 'shopLog' : 'kwLog', file ? `已保存 → ${file}` : '后端不可用，已走浏览器下载', file ? 'ok' : 'warn');
}
function saveShopText() { saveText('shop'); }
function saveShopCsv() { saveCsv('shop'); }

function copyText(text, label) {
  if (!text) return toast('没有可复制的内容', 'warn');
  (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject())
    .then(() => toast(`已复制 ${label}`))
    .catch(() => {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
      toast(`已复制 ${label}`);
    });
}
function copyAllKwIds() { copyText(kwFilter(WS.state.kw).map((o) => o.productId).join('\n'), '商品ID'); }
function copyAllKwTitles() { copyText(kwFilter(WS.state.kw).map((o) => o.title).join('\n'), '商品名称'); }
function copyAllKwShops() {
  copyText(Array.from(new Set(kwFilter(WS.state.kw).map((o) => o.shop).filter(Boolean))).join('\n'), '店铺名称');
}
function copyAllShopIds() { copyText(WS.state.shop.map((o) => o.productId).join('\n'), '商品ID'); }
function copyAllDetail() { copyText(WS.state.link.map((o) => o.productId).join('\n'), '商品ID'); }
function exportLinkBatch() { saveCsv('link'); }

function fillEvalCounts() {
  toast('补评论数未接入：原版由服务器脚本提供，本程序详情接口不含评论字段', 'warn');
  pageLog('kwLog', '补评论数：后端无此接口，未执行', 'warn');
}

/* ---------------- 清空 ---------------- */
function clearTable(page) {
  if (page === 'kw') { WS.state.kw = []; renderKw(); }
  else if (page === 'link') { WS.state.link = []; renderLink(); }
  else if (page === 'shop') { WS.state.shop = []; renderShop(); }
  else if (page === 'peer') { WS.state.peer = []; renderPeer(); }
  toast('已清空列表（库里的商品还在）');
}
function purgeAll(page) {
  showConfirm('彻底清空', '会把这些商品从本地库删除（不是只清表格）。确定吗？', async () => {
    const rows = page === 'shop' ? WS.state.shop : kwFilter(WS.state.kw);
    let n = 0;
    for (const o of rows) {
      try { await api('/api/product?id=' + encodeURIComponent(o.productId), { method: 'DELETE' }); n += 1; } catch (_) {}
    }
    refreshAll();
    toast(`已从库中删除 ${n} 件`);
  });
}

/* ---------------- 页签 ---------------- */
function initTabs() {
  const tabs = qsa('.tab');
  tabs.forEach((t) => {
    t.onclick = () => {
      tabs.forEach((x) => x.classList.remove('active'));
      t.classList.add('active');
      qsa('.page').forEach((p) => p.classList.remove('active'));
      const pg = $('page-' + t.dataset.tab);
      if (pg) pg.classList.add('active');
    };
  });
}

/* ---------------- 表格排序（表头点击） ---------------- */
function initSort() {
  qsa('th[data-sort]').forEach((th) => {
    th.style.cursor = 'pointer';
    th.onclick = () => {
      const page = th.closest('.page');
      if (!page) return;
      const key = th.dataset.sort;
      const cur = th.dataset.dir === 'desc' ? 'asc' : 'desc';
      qsa('th[data-sort]', page).forEach((x) => { delete x.dataset.dir; });
      th.dataset.dir = cur;
      if (page.id === 'page-kw') { WS.state.kw = applySort(WS.state.kw, key, cur); renderKw(); }
      if (page.id === 'page-link') { WS.state.link = applySort(WS.state.link, key, cur); renderLink(); }
      if (page.id === 'page-shop') { WS.state.shop = applySort(WS.state.shop, key, cur); renderShop(); }
      if (page.id === 'page-peer') { WS.state.peer = applySort(WS.state.peer, key, cur); renderPeer(); }
    };
  });
}

/* ---------------- 窗口按钮（原版调 electron） ---------------- */
window.electron = {
  minimize() { try { window.pywebview.api.win_min(); } catch (_) {} },
  maximize() { try { window.pywebview.api.win_max(); } catch (_) {} },
  close() { try { window.pywebview.api.win_close(); } catch (_) { window.close(); } },
};

/* ---------------- 人工介入提示（需要人点商品卡时用） ----------------
 * 打开微信小店商品卡不由程序代点：窗口位置一直漂，坐标点法会落空。
 * 程序需要人动手时，后端挂一条请求，这里轮询到就弹大提示 + 响提示音，
 * 人点"我已打开"清掉。提示音用 WebAudio 现场合成，不依赖任何音频文件。
 */
let _humanSeen = null;
let _beepTimer = null;

function beep(times) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = beep._ctx || (beep._ctx = new Ctx());
    if (ctx.state === 'suspended') ctx.resume();
    const n = times || 2;
    for (let i = 0; i < n; i++) {
      const t0 = ctx.currentTime + i * 0.34;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, t0);
      osc.frequency.setValueAtTime(1180, t0 + 0.11);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.28, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0); osc.stop(t0 + 0.32);
    }
  } catch (_) {}
}

function hideHumanBar() {
  const el = $('__humanBar');
  if (el) el.remove();
  clearInterval(_beepTimer);
  _beepTimer = null;
}

function showHumanBar(req) {
  if (!req) return hideHumanBar();
  if ($('__humanBar')) return;   // 已在显示
  const el = document.createElement('div');
  el.id = '__humanBar';
  el.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:100000;'
    + 'min-width:420px;max-width:620px;padding:22px 26px;border-radius:14px;background:#fff;'
    + 'border:3px solid #e8590c;box-shadow:0 18px 60px rgba(0,0,0,.45);font:15px "Microsoft YaHei";color:#212529';
  el.innerHTML = ''
    + '<div style="font-size:19px;font-weight:700;color:#e8590c;margin-bottom:10px">⏰ 需要你手动操作一下</div>'
    + '<div style="font-size:16px;line-height:1.7;margin-bottom:14px"></div>'
    + '<div style="display:flex;gap:10px;justify-content:flex-end">'
    + '  <button id="__humanDone" style="padding:9px 20px;border:0;border-radius:8px;background:#2b8a3e;color:#fff;font:15px \'Microsoft YaHei\';cursor:pointer">我已经打开了</button>'
    + '</div>'
    + '<div style="margin-top:10px;font-size:12px;color:#868e96">这个框在你点按钮之前一直响，不会自己消失。</div>';
  el.querySelectorAll('div')[1].textContent = (req.title || '') + (req.detail ? '　—　' + req.detail : '');
  document.body.appendChild(el);
  $('__humanDone').onclick = async () => {
    hideHumanBar();
    try { await api('/api/need-human/clear', { method: 'POST', body: '{}' }); } catch (_) {}
    pageLog('kwLog', '人工介入已完成，继续采集', 'ok');
  };
  beep(3);
  clearInterval(_beepTimer);
  _beepTimer = setInterval(() => beep(2), 8000);   // 一直响到人处理
}

async function pollHumanRequest() {
  try {
    const r = await api('/api/need-human');
    const req = r && r.request;
    if (!req) { if (_humanSeen) { _humanSeen = null; hideHumanBar(); } return; }
    if (_humanSeen !== req.id) {
      _humanSeen = req.id;
      showHumanBar(req);
      pageLog('kwLog', `⏰ 需要人工：${req.title}`, 'warn');
      try { window.pywebview.api.win_focus_self(); } catch (_) {}   // 把窗口提到最前
    }
  } catch (_) {}
}

/** 供后端/脚本主动请求人工介入（也可在控制台调用） */
async function needHuman(title, detail) {
  try { await api('/api/need-human', { method: 'POST', body: JSON.stringify({ title, detail }) }); } catch (_) {}
  pollHumanRequest();
}
window.needHuman = needHuman;

/* ---------------- 启动 ---------------- */
async function refreshAll() {
  try { WS.state.kw = await loadProducts(2000); } catch (_) {}
  WS.state.shop = WS.state.kw;
  renderKw(); renderShop();
  if (WS.state.link.length) renderLink();
  updateBannedTip();
}

async function wswBoot() {
  window.__booted = 'start';
  try {
    initTabs();
    initSort();
    updateBannedTip();
    window.__booted = 'init-done';
    await checkConn();
    window.__booted = 'conn-done';
    await refreshAll();
    window.__booted = 'data-done';
    setInterval(checkConn, 3000);
    pollHumanRequest();
    setInterval(pollHumanRequest, 2000);
    pageLog('kwLog', '界面已就绪（原版同构布局 · 适配层 app-wsw.js）');
    const first = document.querySelector('.tab');
    if (first && !document.querySelector('.tab.active')) first.click();
    window.__booted = 'ok';
  } catch (e) {
    window.__booted = 'error:' + (e && e.message || e);
    try { window.__err.push('boot: ' + (e && e.stack || e)); } catch (_) {}
  }
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', wswBoot);
} else {
  wswBoot();
}
