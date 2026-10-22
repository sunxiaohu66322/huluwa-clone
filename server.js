'use strict';
/**
 * 微上微采集助手 · 本地服务与 API
 *
 * 原则：
 *   - 只连本机回环（127.0.0.1），不向任何外部服务器发送数据；
 *   - 无登录、无卡密、无验证码、无使用期限；
 *   - 数据全部落在 D:\huluwa_clone\data，与其它软件互不相干。
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const { URL } = require('url');

const { Engine, defaultRuntimeDir } = require('./lib/engine');
const { buildScriptBundle, DETAIL_JS } = require('./lib/scripts');
const { detect } = require('./lib/wechat');
const { normalizeProduct } = require('./lib/parse');
const { extractVideoUrls } = require('./lib/video');
const store = require('./lib/store');
const proxy18801 = require('./lib/proxy18801');

const PORT = Number(process.env.WSW_PORT || 18802);
const HOST = '127.0.0.1';
const UI_DIR = path.join(__dirname, 'ui');

store.ensureDirs();

const settings = store.readSettings();
const engine = new Engine({
  runtimeDir: settings.engineRuntimeDir || defaultRuntimeDir(),
  scriptBundle: buildScriptBundle(),
  logFile: path.join(store.DIRS.logs, 'engine.log'),
});

// ---------------- 工具 ----------------
function json(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > (limit || 8 * 1024 * 1024)) { req.destroy(); resolve({}); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return resolve({});
      try { resolve(JSON.parse(text)); } catch (_) { resolve({ _raw: text }); }
    });
    req.on('error', () => resolve({}));
  });
}

function safeJsonParse(s) {
  if (s == null) return null;
  if (typeof s === 'object') return s;
  try { return JSON.parse(String(s)); } catch (_) { return null; }
}

/** 把引擎返回的各种形状，统一挖出「商品对象数组」 */
function digProducts(payload) {
  const out = [];
  const seen = new Set();
  const push = (o) => {
    if (!o || typeof o !== 'object') return;
    const id = o.productId || o.product_id || (o.item && (o.item.productId || o.item.product_id));
    if (!id) return;
    const key = String(id);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(o);
  };
  const walk = (node, depth) => {
    if (node == null || depth > 6) return;
    if (Array.isArray(node)) { node.forEach((x) => walk(x, depth + 1)); return; }
    if (typeof node !== 'object') return;
    if (node.productId || node.product_id) { push(node); }
    // 常见容器
    for (const k of ['items', 'list', 'products', 'productList', 'searchResultList', 'shops', 'data', 'result', 'rows']) {
      if (node[k]) walk(node[k], depth + 1);
    }
    // 兜底：扫对象值
    for (const k of Object.keys(node)) {
      const v = node[k];
      if (v && typeof v === 'object') walk(v, depth + 1);
    }
  };
  walk(payload, 0);
  return out;
}

/** 规范化 + 落库 */
function ingest(rawList, source) {
  const saved = [];
  for (const raw of rawList) {
    let norm;
    try { norm = normalizeProduct(raw, 'detail'); } catch (e) { continue; }
    if (!norm || !norm.product_id) continue;
    const imgs = norm.images || { head: [], detail: [], qual: [] };
    const videos = norm.video_urls && norm.video_urls.length
      ? norm.video_urls
      : extractVideoUrls(raw).urls;
    const rec = {
      productId: String(norm.product_id),
      title: norm.title || '',
      shop: norm.shop_name || '',
      shopId: norm.shop_id || '',
      appid: norm.appid || '',
      price: norm.price_min,
      priceMax: norm.price_max,
      salesText: norm.sales_text || '',
      skuCount: norm.sku_count || 0,
      skus: norm.skus || [],
      images: imgs.head || [],
      detailImgs: imgs.detail || [],
      qualImgs: imgs.qual || [],
      videos,
      videoCount: videos.length,
      captureLevel: norm.capture_level || 'detail',
      source: source || 'unknown',
      collectedAt: new Date().toISOString(),
    };
    const r = store.upsertProduct(rec);
    saved.push({ productId: rec.productId, title: rec.title, action: r.action, videos: videos.length });
  }
  return saved;
}

/** 用我们自己的页面脚本直接读当前页面（不依赖服务器脚本） */
async function readCurrentPage() {
  const r = await engine.evalJs(DETAIL_JS);
  const arr = r.json;
  let payload = null;
  if (Array.isArray(arr)) {
    for (const it of arr) {
      const parsed = safeJsonParse(it && (it.result || it.value || it.out));
      if (parsed && parsed.raw) { payload = parsed; break; }
    }
  } else if (arr && typeof arr === 'object') {
    payload = safeJsonParse(arr.result || arr.value || arr);
  }
  if (!payload) return { ok: false, error: '页面无返回（可能小程序没打开）', raw: r };
  const raw = Object.assign({}, payload.raw || {});
  if (payload.fields) {
    if (payload.fields.title && !raw.title) raw.title = payload.fields.title;
    if (payload.fields.videos) raw.__videos = payload.fields.videos;
    if (payload.fields.sku && !raw.skuBase) raw.skuBase = payload.fields.sku;
    if (payload.fields.images && !raw.images) raw.images = payload.fields.images;
  }
  if (payload.productId && !raw.productId) raw.productId = payload.productId;
  return { ok: true, route: payload.route, productId: payload.productId, raw, videos: payload.fields && payload.fields.videos };
}

// ---------------- 业务动作 ----------------
async function actionStatus() {
  const [attach, wx] = await Promise.all([
    engine.attachInfo(),
    Promise.resolve(detect()),
  ]);
  // 一句话告诉人现在到底能不能采
  let hint;
  if (!attach.alive) {
    hint = '引擎没在跑：点上面的「启动引擎」。若原软件正在跑，会直接复用它。';
  } else if (attach.attached > 0) {
    hint = `已连上 ${attach.attached} 个小程序进程（上下文 ${attach.contexts} 个），可以直接采集。`;
  } else {
    hint = '引擎在跑，但还没连上小程序 —— 请先在微信里打开「微信小店」或任意商品详情页，停 3~5 秒再点采集。';
  }
  if (attach.alive && attach.refused > 0) hint += ` 有 ${attach.refused} 个进程被拒绝注入。`;
  return {
    ok: true,
    engine: {
      running: engine.isRunning(),
      adopted: attach.adopted,
      ports: engine.ports(),
      attach,
      hint,
      logs: engine.recentLogs(40),
    },
    wechat: wx,
    store: store.stats(),
    dataDir: store.DATA_DIR,
    version: require('./package.json').version,
    time: new Date().toISOString(),
  };
}

async function actionStartEngine() {
  const r = await engine.start();
  if (r.ok) {
    const a = await engine.attachInfo();
    r.attach = a;
    r.hint = a.attached > 0
      ? `已连上 ${a.attached} 个小程序进程`
      : '引擎已就绪，请先在微信里打开「微信小店」页面再采集';
  }
  return r;
}

async function actionCollectKeyword(body) {
  const kw = String(body.kw || body.keyword || '').trim();
  if (!kw) return { ok: false, error: '缺少关键词' };
  const res = await engine.collectKeyword(Object.assign({ kw }, body));
  const found = digProducts(res.json);
  let saved = ingest(found, 'keyword:' + kw);
  if (!saved.length) {
    const page = await readCurrentPage();
    if (page.ok) saved = ingest([page.raw], 'keyword:' + kw);
  }
  return { ok: true, keyword: kw, engine: res.json || res.text, saved };
}

/**
 * 由引擎的详情摘要 + 引擎落盘的原始文件，直接组装一条记录。
 * 为什么不用 normalizeProduct：引擎返回的摘要字段名与页面 raw 不同，
 * 而 raw 文件的结构随页面版本变化；摘要本身已经是最稳的一份。
 * 视频地址只有 raw 里有（headVideoInfo），所以要去 txt 里抠。
 */
function ingestFromEngineSummary(j, txtPath) {
  if (!j || !(j.id || j.productId)) return [];
  let videos = [];
  if (txtPath && fs.existsSync(txtPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(txtPath, 'utf8'));
      const node = raw.raw || raw.data || raw;
      videos = extractVideoUrls(node).urls;
    } catch (_) {}
  }
  const yuan = (v) => {
    const n = Number(String(v == null ? '' : v).replace(/[^\d.]/g, ''));
    return Number.isFinite(n) ? Math.round(n * 100) : 0;
  };
  const rec = {
    productId: String(j.id || j.productId),
    title: j.title || '',
    shop: j.shopName || '',
    shopId: '',
    appid: j.appid || '',
    price: yuan(j.sellingPrice),
    priceMax: yuan(String(j.originPrice || '').split('~').pop()),
    salesText: j.totalSold != null ? String(j.totalSold) : '',
    skuCount: Number(j.skuCount || 0),
    skus: [],
    images: Array.isArray(j.headImgs) ? j.headImgs : [],
    detailImgs: Array.isArray(j.detailImgs) ? j.detailImgs : [],
    qualImgs: [],
    videos,
    videoCount: videos.length,
    captureLevel: 'detail',
    source: 'product',
    collectedAt: new Date().toISOString(),
  };
  const r = store.upsertProduct(rec);
  return [{ productId: rec.productId, title: rec.title, action: r.action, videos: videos.length }];
}

async function actionCollectProduct(body) {
  const id = String(body.id || body.productId || '').trim();
  const url = String(body.url || '').trim();
  if (!id && !url) return { ok: false, error: '缺少 id 或 url' };
  const payload = {};
  if (id) payload.id = id;
  if (url) payload.url = url;
  const res = await engine.collectProduct(payload);

  // ★ 引擎会把这件商品的**原始数据**落成 txt/json 文件并回传路径（实测字段名 txt）。
  //   原始数据里才有 headVideoInfo（视频三路地址）；接口直接返回的是已整理的摘要，没有视频。
  let saved = [];
  let txtPath = null;
  if (res.json && typeof res.json === 'object') {
    txtPath = res.json.txt || (res.json.data && res.json.data.txt) || null;
    // ① 首选：引擎摘要 + raw 文件里抠视频
    saved = ingestFromEngineSummary(res.json, txtPath);
  }
  // ② 次选：raw 文件按页面结构走通用解析
  if (!saved.length && txtPath && fs.existsSync(txtPath)) {
    const raw = safeJsonParse(fs.readFileSync(txtPath, 'utf8'));
    const node = raw && (raw.raw || raw.data || raw);
    if (node) saved = ingest([node], 'product');
  }
  // ③ 再退：读当前页面
  if (!saved.length) {
    const page = await readCurrentPage();
    if (page.ok) saved = ingest([page.raw], 'product');
  }
  return { ok: true, engine: res.json || res.text, txtPath, saved };
}

async function actionCollectShop(body) {
  const res = await engine.collectShop(body || {});
  const found = digProducts(res.json);
  const saved = ingest(found, 'shop');
  return { ok: true, engine: res.json || res.text, saved };
}

async function actionCollectShopsBatch(body) {
  const res = await engine.collectShopsBatch(body || {});
  const found = digProducts(res.json);
  const saved = ingest(found, 'shops');
  return { ok: true, engine: res.json || res.text, saved };
}

async function actionReadPage() {
  const page = await readCurrentPage();
  if (!page.ok) return page;
  const saved = ingest([page.raw], 'page');
  return Object.assign({ ok: true, saved }, page);
}

// ---------------- 路由 ----------------
const routes = [];
function route(method, pattern, handler) {
  routes.push({ method, pattern, handler });
}

route('GET', '/api/status', async () => actionStatus());
route('POST', '/api/engine/start', async () => actionStartEngine());
route('POST', '/api/engine/stop', async () => engine.stop());
route('POST', '/api/engine/restart', async () => engine.restart());
route('GET', '/api/engine/logs', async (req, m, url) => {
  const n = Number(url.searchParams.get('n') || 200);
  return { ok: true, logs: engine.recentLogs(n) };
});
route('GET', '/api/wechat', async () => ({ ok: true, wechat: detect() }));

route('POST', '/api/collect/keyword', async (req, m, url, body) => actionCollectKeyword(body));
route('POST', '/api/collect/product', async (req, m, url, body) => actionCollectProduct(body));
route('POST', '/api/collect/shop', async (req, m, url, body) => actionCollectShop(body));
route('POST', '/api/collect/shops', async (req, m, url, body) => actionCollectShopsBatch(body));
route('POST', '/api/collect/page', async () => actionReadPage());

route('POST', '/api/drive/eval', async (req, m, url, body) => {
  const code = String(body.code || '');
  if (!code) return { ok: false, error: '缺少 code' };
  const r = await engine.evalJs(code);
  return { ok: r.ok, engine: r.json || r.text };
});

route('POST', '/api/proxy', async (req, m, url, body) => {
  const p = String(body.path || '');
  const method = String(body.method || 'POST').toUpperCase();
  const r = await engine.proxy(method, p, body.body || {}, body.timeout || 300000);
  return { ok: r.ok, status: r.status, engine: r.json || r.text };
});

route('GET', '/api/products', async (req, m, url) => {
  const q = {
    q: url.searchParams.get('q') || '',
    shop: url.searchParams.get('shop') || '',
    hasVideo: url.searchParams.get('hasVideo') === '1',
    offset: Number(url.searchParams.get('offset') || 0),
    limit: Number(url.searchParams.get('limit') || 200),
  };
  const r = store.listProducts(q);
  return Object.assign({ ok: true }, r);
});

route('GET', '/api/product', async (req, m, url) => {
  const id = url.searchParams.get('id');
  const rec = id ? store.getProduct(id) : null;
  return rec ? { ok: true, product: rec } : { ok: false, error: '未找到' };
});

route('DELETE', '/api/product', async (req, m, url) => {
  const id = url.searchParams.get('id');
  return { ok: store.removeProduct(id), id };
});

route('POST', '/api/export/csv', async (req, m, url, body) => {
  const r = store.exportCsv(body || {});
  return Object.assign({ ok: true }, r);
});
route('POST', '/api/export/json', async (req, m, url, body) => {
  const r = store.exportJson(body || {});
  return Object.assign({ ok: true }, r);
});

route('GET', '/api/settings', async () => ({ ok: true, settings: store.readSettings() }));
route('POST', '/api/settings', async (req, m, url, body) => ({ ok: true, settings: store.writeSettings(body || {}) }));

route('GET', '/api/shops', async () => {
  const r = await engine.shops();
  return { ok: r.ok, engine: r.json || null, local: store.readShops() };
});

// ---------------- 静态文件 ----------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  const file = path.join(UI_DIR, rel.replace(/^\/+/, ''));
  if (!file.startsWith(UI_DIR)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('未找到: ' + rel); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(buf);
  });
}

// ---------------- 启动 ----------------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const pathname = url.pathname;

  if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);

  const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await readBody(req) : {};
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = r.pattern === pathname ? [] : null;
    if (!m) continue;
    try {
      const out = await r.handler(req, m, url, body);
      return json(res, 200, out);
    } catch (e) {
      return json(res, 500, { ok: false, error: String((e && e.message) || e) });
    }
  }
  json(res, 404, { ok: false, error: '未知接口: ' + req.method + ' ' + pathname });
});

server.listen(PORT, HOST, async () => {
  console.log(`[服务] http://${HOST}:${PORT}  数据目录 ${store.DATA_DIR}`);
  // 引擎需要 PROXY_BASE(18801) 存在，否则不会 attach —— 起一个最小兼容服务
  await proxy18801.start();
  if (store.readSettings().autoStartEngine) {
    console.log('[引擎] 自动启动中…');
    const r = await actionStartEngine();
    console.log('[引擎] ' + (r.ok ? '已就绪 pid=' + r.pid : '启动失败: ' + r.error));
  }
});

module.exports = { server, engine };
