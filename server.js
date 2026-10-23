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
const cdp = require('./lib/cdp');
// 2026-10-22：18801 必须留给真 proxy-service.exe（SunnyNet 抓包引擎）。
// 旧 lib/proxy18801.js 是假服务，占了端口导致真引擎起不来 → attached=0、恒 0 件。
const proxysvc = require('./lib/proxysvc');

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
/**
 * 采到即下：入库后立刻把图片和视频落盘。
 *
 * 为什么必须当场下（实测三次）：微信视频链接带 wdis_t 签名，约 12 小时过期，
 * 过期后 HEAD 返回 400，文件永久拿不到。库里 19 个历史视频地址已全部过期。
 * 所以不能在"以后批量补"，只能在拿到链接的这一刻就下。
 *
 * 不 await：下载失败不能影响采集主流程。
 */
const _vd = require('./lib/video-download');
const _dlPending = new Set();
function kickDownload(rec) {
  try {
    if (!rec || !rec.productId) return;
    const id = String(rec.productId);
    if (_dlPending.has(id)) return;          // 同一商品并发入库时只下一次
    _dlPending.add(id);
    setImmediate(async () => {
      try {
        const r = await _vd.downloadForProduct(rec);
        if (r.failed && r.failed.length) {
          console.log(`  [dl] ${r.productId} 图片${r.images} 视频${r.videos} 失败${r.failed.length}`);
        }
      } catch (e) {
        console.log(`  [dl] ${id} 下载异常: ${String(e.message || e).slice(0, 60)}`);
      } finally {
        _dlPending.delete(id);
      }
    });
  } catch (_) { /* 下载永远不许影响采集 */ }
}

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
      evalCount: norm.eval_count == null ? null : norm.eval_count,
      shopSold: norm.shop_sold == null ? null : norm.shop_sold,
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
    kickDownload(rec);
    saved.push({ productId: rec.productId, title: rec.title, action: r.action, videos: videos.length });
  }
  return saved;
}

/**
 * ★ CDP 兜底入库（2026-10-22）
 * 背景：引擎 /collect/keyword 在「跳搜索页」后小程序 context 重建（旧 ctx 4 消失、
 * 新 ctx 6 承载结果），引擎仍绑旧 ctx → 滚动照做、数据恒为 0。
 * 这里改用 lib/cdp.js 实时探测有数据的 context 再提取。
 * 注意：CDP 路径拿不到真实 productId（半原生小程序，ID 在原生层），
 * 用「标题+价格+店铺」合成稳定键并打标 idSynthetic，供后续替换。
 */
function ingestFromCdp(products, source) {
  const saved = [];
  for (const p of (products || [])) {
    const title = String(p.title || '').trim();
    if (!title) continue;
    const price = (p.price_value == null || !Number.isFinite(Number(p.price_value))) ? null : Number(p.price_value);
    const productId = p.product_id ? String(p.product_id) : cdp.syntheticId(p);
    const rec = {
      productId,
      title,
      shop: p.shop_name || '',
      shopId: '',
      appid: p.appid || '',
      price,
      priceMax: null,
      salesText: p.sales_text || '',
      evalCount: null,
      shopSold: null,
      skuCount: 0,
      skus: [],
      images: p.image_url ? [p.image_url] : [],
      detailImgs: [],
      qualImgs: [],
      videos: [],
      videoCount: 0,
      captureLevel: 'list',
      idSynthetic: !p.product_id,
      source: source || 'cdp',
      collectedAt: new Date().toISOString(),
    };
    try {
      const r = store.upsertProduct(rec);
      kickDownload(rec);
      saved.push({ productId, title: title.slice(0, 40), action: r && r.action, synthetic: rec.idSynthetic });
    } catch (e) {
      console.log('  [cdp] 入库失败 ' + title.slice(0, 24) + ': ' + e.message);
    }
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
/**
 * ★ 真实会话探活（2026-10-22）
 * attached=1 只说明 frida 注入成功，不代表小程序页面可操作。
 * 实测铁证：同一时刻 /drive/status 报 attached=1、contexts=5，
 *           而 /collect/keyword 回 {"ok":false,"error":"appservice-not-found (小程序是否已连入调试?)"}。
 * 所以用 /drive/nav 传一个必然不存在的路径做无害探针 —— 它只读当前路由、不改变页面
 * （实测连调 4 个不同 path，页面始终停在 productDetail）。
 */
async function probeSession() {
  const r = await engine.nav('/__wsw_probe__').catch((e) => ({ ok: false, text: String((e && e.message) || e) }));
  if (!r || !r.ok) {
    return { reachable: false, reason: (r && (r.text || r.error)) || 'nav 无响应' };
  }
  const arr = Array.isArray(r.json) ? r.json : [];
  const navs = arr.filter((x) => typeof x.value === 'string' && x.value.indexOf('nav:') === 0);
  const renderOnly = arr.filter((x) => typeof x.value === 'string' && x.value.indexOf('wx is not defined') >= 0);
  if (!navs.length) {
    return { reachable: false, reason: '没有可用的小程序逻辑层上下文', renderOnlyCtx: renderOnly.length };
  }
  const routes = Array.from(new Set(navs.map((x) => String(x.value).slice(4))));
  return {
    reachable: true,
    route: routes[0] || '',
    routes,
    contexts: navs.length,
    renderOnlyCtx: renderOnly.length,
  };
}

async function actionStatus() {
  const [attach, wx, proxy] = await Promise.all([
    engine.attachInfo(),
    Promise.resolve(detect()),
    proxysvc.status().catch((e) => ({ reachable: false, error: String((e && e.message) || e) })),
  ]);
  const session = await probeSession().catch(() => ({ reachable: false, reason: '探活异常' }));
  // 一句话告诉人现在到底能不能采
  let hint;
  if (!attach.alive) {
    hint = '引擎没在跑：点上面的「启动引擎」。若原软件正在跑，会直接复用它。';
  } else if (proxy && proxy.reachable) {
    hint = attach.attached > 0
      ? `抓包通道已就绪（18801）+ 已连上 ${attach.attached} 个小程序进程，可以直接采集。`
      : '抓包通道已就绪（18801），等小程序产生请求 —— 在微信里打开商品页翻一下即可。';
  } else if (attach.attached > 0) {
    hint = `已连上 ${attach.attached} 个小程序进程（上下文 ${attach.contexts} 个），可以直接采集。`;
  } else {
    hint = '引擎在跑，但还没连上小程序 —— 请先在微信里打开「微信小店」或任意商品详情页，停 3~5 秒再点采集。';
  }
  if (attach.alive && attach.refused > 0) hint += ` 有 ${attach.refused} 个进程被拒绝注入。`;
  if (proxy && !proxy.reachable) hint += ' 抓包通道（18801）没起来，采集会退回到页面读取。';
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
    proxy,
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
  await proxysvc.beginCapture();
  const res = await engine.collectKeyword(Object.assign({ kw }, body));
  const found = digProducts(res.json);
  let saved = ingest(found, 'keyword:' + kw);
  let cdpInfo = null;
  let proxyInfo = null;
  if (!saved.length) {
    const fb = await proxyFallback('keyword:' + kw);
    saved = fb.saved;
    proxyInfo = fb.info;
  }
  if (!saved.length) {
    // 引擎采不到：滚动其实做了，是它绑错了重建后的 context → 自己按当前页面提取。
    // 走与店铺路径同一个兜底（带 attached 前置判据，避免白等 30s）。
    const fb = await cdpFallback('keyword:' + kw);
    saved = fb.saved;
    cdpInfo = fb.info;
  }
  if (!saved.length) {
    const page = await readCurrentPage();
    if (page.ok) saved = ingest([page.raw], 'keyword:' + kw);
  }
  // 一条都没采到 + 引擎没接上小程序 → 一定是"商品卡还没打开"。
  // 点卡这件事程序代不了（窗口坐标一直漂），所以直接把请求挂给人，界面会弹层 + 响铃 + 置前。
  if (!saved.length) {
    try {
      const a = await engine.attachInfo();
      if (!(a.attached > 0)) {
        askHuman('请在微信里打开那张商品卡',
          '在「新疆拍单号」对话里点开商品卡，等小程序页面出来，再点「我已打开」');
      }
    } catch (_) {}
  }
  return { ok: true, keyword: kw, engine: res.json || res.text, proxy: proxyInfo, cdp: cdpInfo, saved };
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
  // 单位统一为「元」：关键词路径的 sellingPrice 也是元（106.9 表示 ¥106.90）。
  // 这里曾经乘 100 当成"分"，导致详情采集的价签比关键词采集大 100 倍。
  const yuan = (v) => {
    const n = Number(String(v == null ? '' : v).replace(/[^\d.]/g, ''));
    return Number.isFinite(n) ? n : null;
  };
  const rec = {
    productId: String(j.id || j.productId),
    title: j.title || '',
    shop: j.shopName || j.shop || '',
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
  kickDownload(rec);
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

/**
 * ★ 店铺路径的 CDP 兜底（2026-10-22 补）
 * 背景与关键词路径同一个病：引擎在「跳搜索页/进店铺页」之后，小程序 context 会重建
 * （旧 ctx 消失、新 ctx 承载数据），引擎仍绑旧 ctx → 滚动照做、数据恒为 0。
 * 关键词路径此前已加兜底，店铺路径漏了 —— 而「整店采集」正是主人主用的那一个。
 * 这里同样不缓存 ctx id：每次调用让 lib/cdp.js 重新探测。
 */
/**
 * ★ 抓包侧兜底（2026-10-22 新增，优先级高于 CDP）
 * 数据来源是 proxy-service（SunnyNet）拦截 WeChatAppEx.exe 得到的 HTTPS 响应，
 * 也就是微信小店自己的接口原文（/api/products、saleAttrs、minPrice_yuan、totalSold…）。
 * 这条路不依赖 DOM、不依赖 context 绑定，是小程序采集最稳的一层。
 * 只有 Sunny 侧一条都没有时，才退回 CDP 读当前页面。
 */
async function proxyFallback(tag) {
  const st = await proxysvc.status();
  if (!st.reachable) {
    return { saved: [], info: { ok: false, skipped: 'proxy-service 未就绪（18801 无响应）' } };
  }
  const r = await proxysvc.productsAll();
  if (!r.ok) return { saved: [], info: { ok: false, error: r.error } };
  let saved = [];
  if (r.list && r.list.length) {
    const dug = digProducts(r.list);
    const useList = dug.length ? dug : r.list;
    saved = ingest(useList, 'proxy:' + tag);
    console.log(`  [proxy] ${tag} link=${r.link} shop=${r.shop} 入库=${saved.length}`);
  }
  return { saved, info: { ok: true, total: r.total, link: r.link, shop: r.shop, capture: st.capture } };
}

async function cdpFallback(tag) {
  // ① 前置判据：小程序根本没连上调试口时，CDP 也一样读不到东西，
  //    而工具要等满 30s 超时才肯收工 —— 白让主人多等半分钟。
  //    实测：引擎回 appservice-not-found 时 attached=0；引擎绑错 ctx 时 attached>0。
  //    所以 attached 就是「该不该走 CDP」的分水岭。
  try {
    const a = await engine.attachInfo();
    if (!(a && a.attached > 0)) {
      return { saved: [], info: { ok: false, skipped: '小程序未连入调试口（attached=0），跳过 CDP' }, noAttach: true };
    }
  } catch (_) { /* 判不了就照走，不因探测失败放弃兜底 */ }

  // ② 超时给 35s：工具有数据时只要 78–137ms，但「确实没数据」时要等满它自己的 30s
  //    才打印结论；给 15s 会被 execFile 提前杀掉、连结论都拿不到（实测过）。
  const cd = await cdp.extract({ timeout: 35000 });
  const info = {
    ok: cd.ok, ctx: cd.ctx, ms: cd.ms, cards: cd.cards,
    coverage: cd.coverage, timeout: cd.timeout, error: cd.error,
  };
  let saved = [];
  if (cd.ok && cd.products.length) {
    saved = ingestFromCdp(cd.products, 'cdp:' + tag);
    console.log(`  [cdp] ${tag} ctx=${cd.ctx} 卡片=${cd.cards} 入库=${saved.length} 用时=${cd.ms}ms`);
  }
  if (!saved.length) {
    const page = await readCurrentPage();
    if (page.ok) saved = ingest([page.raw], tag);
  }
  return { saved, info };
}

async function actionCollectShop(body) {
  await proxysvc.beginCapture();
  const res = await engine.collectShop(body || {});
  const found = digProducts(res.json);
  let saved = ingest(found, 'shop');
  let cdpInfo = null;
  let proxyInfo = null;
  if (!saved.length) {
    const fb = await proxyFallback('shop');
    saved = fb.saved;
    proxyInfo = fb.info;
  }
  if (!saved.length) {
    const fb = await cdpFallback('shop');
    saved = fb.saved;
    cdpInfo = fb.info;
  }
  if (!saved.length) {
    try {
      const a = await engine.attachInfo();
      if (!(a.attached > 0)) {
        askHuman('请在微信里打开那张商品卡',
          '在「新疆拍单号」对话里点开商品卡，等小程序页面出来，再点「我已打开」');
      }
    } catch (_) {}
  }
  return { ok: true, engine: res.json || res.text, proxy: proxyInfo, cdp: cdpInfo, saved };
}

async function actionCollectShopsBatch(body) {
  await proxysvc.beginCapture();
  const res = await engine.collectShopsBatch(body || {});
  const found = digProducts(res.json);
  let saved = ingest(found, 'shops');
  let cdpInfo = null;
  let proxyInfo = null;
  // 批量兜底只能救「最后停在的那一页」—— CDP 读的是当前页面，救不回沿途每一家。
  // 所以这里只在整批一条都没有时才兜，且汇报里明确标出这一段是补采的。
  if (!saved.length) {
    const fb = await proxyFallback('shops');
    saved = fb.saved;
    proxyInfo = fb.info;
  }
  if (!saved.length) {
    const fb = await cdpFallback('shops');
    saved = fb.saved;
    cdpInfo = fb.info;
  }
  return { ok: true, engine: res.json || res.text, proxy: proxyInfo, cdp: cdpInfo, saved };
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

// 抓包引擎（proxy-service / SunnyNet）直连口
route('GET', '/api/proxy/status', async () => ({ ok: true, proxy: await proxysvc.status() }));
route('POST', '/api/proxy/start', async () => ({ ok: true, proxy: await proxysvc.start() }));
route('GET', '/api/proxy/products', async () => {
  const a = await proxysvc.productsAll();
  return { ok: a.ok, total: a.total, link: a.link, shop: a.shop, error: a.error, items: (a.list || []).slice(0, 5) };
});
route('GET', '/api/proxy/source', async (req, m, url) => {
  const name = url.searchParams.get('name');
  if (!name) return { ok: true, proxy: await proxysvc.probe(1500) };
  const r = await proxysvc.setSource(name);
  return { ok: r.ok, switched: name, raw: r.json || r.text };
});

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

/**
 * 前端把表格内容直接交给后端落盘。
 * 为什么需要它：pywebview(WebView2) 不处理 <a download> 的 Blob 下载，
 * 前端点"导出"不会有任何反应（实测就是这个现象）。改由后端写文件、回传路径。
 */
route('POST', '/api/export/save', async (req, m, url, body) => {
  const rawName = String((body && body.name) || '');
  const text = String((body && body.text) || '');
  if (!text) return { ok: false, error: '内容为空' };
  const name = (rawName.replace(/[\\/:*?"<>|]/g, '_') || `export-${Date.now()}.txt`);
  const dir = path.join(__dirname, 'data', 'exports');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  const file = path.join(dir, name);
  fs.writeFileSync(file, text, 'utf8');
  return { ok: true, file, bytes: Buffer.byteLength(text, 'utf8') };
});

/* ---------------- 人工介入请求 ----------------
 * 为什么有它：打开微信小店商品卡只能由人点（自动化点会被窗口漂移搞砸）。
 * 程序需要人动手时，在这里挂一条请求；界面轮询到就弹层 + 响提示音，
 * 人处理完点"我已打开"清掉。
 */
let HUMAN_REQ = null;

/** 系统级提示音。页面里那段 WebAudio 要用户先点过页面才出声，
 *  人是被叫去微信那边操作的 —— 那时候必须能听见，所以这里用 PC 喇叭直接响。
 *  windowsHide 不能省：父进程是 pythonw（无控制台），不给这个标志会闪黑框。 */
function beepPc(times) {
  try {
    const { spawn } = require('child_process');
    const n = Math.max(1, Math.min(5, times || 2));
    const one = '[console]::Beep(880,220);[console]::Beep(1180,180)';
    const cmd = Array.from({ length: n }, () => one).join(';Start-Sleep -m 140;');
    spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', cmd],
      { windowsHide: true, stdio: 'ignore', detached: true }).unref();
  } catch (_) {}
}

function askHuman(title, detail) {
  HUMAN_REQ = {
    id: Date.now(),
    title: String(title || '需要你手动操作'),
    detail: String(detail || ''),
    at: new Date().toISOString(),
  };
  console.log('[人工] ' + HUMAN_REQ.title + (HUMAN_REQ.detail ? ' — ' + HUMAN_REQ.detail : ''));
  try {
    fs.appendFileSync(path.join(__dirname, 'logs', 'human-request.log'),
      `[${HUMAN_REQ.at}] ${HUMAN_REQ.title}${HUMAN_REQ.detail ? ' — ' + HUMAN_REQ.detail : ''}\n`, 'utf8');
  } catch (_) {}
  beepPc(2);
  return HUMAN_REQ;
}

route('POST', '/api/need-human', async (req, m, url, body) => {
  const r = askHuman((body && body.title), (body && body.detail));
  return { ok: true, request: r };
});
route('GET', '/api/need-human', async () => ({ ok: true, request: HUMAN_REQ }));
route('POST', '/api/need-human/clear', async () => { HUMAN_REQ = null; return { ok: true }; });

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

  /* ★ 2026-10-22 审计后改为「默认不自动起任何会碰微信的东西」。
   *
   * proxy-service.exe = SunnyNet 中间人代理：
   *   ① 要在系统信任区装根证书才能解 HTTPS —— 2026-10-22 实测它接管后
   *      微信小程序整体 TLS 校验失败、商品卡点不开，必须删证书+重启微信才恢复；
   *   ② 本机系统代理是 Clash 127.0.0.1:7890，实测它抓到的 URL 被改写成
   *      https://127.0.0.1:7890/... ，解析器按域名匹配，永远匹配不上 → 0 条入库。
   * 所以它不能默认起，只能在人明确知道代价时手动开（POST /api/proxy/start）。
   *
   * driver（frida 注入 WeChatAppEx）同理：注入会短暂影响微信进程，
   * 一律由人点「启动引擎」触发，不在服务启动时偷偷做。
   */
  const st = store.readSettings();
  console.log('[策略] 自动启动 proxy-service = ' + (st.autoStartProxy === true ? '开' : '关（默认）')
    + ' ｜ 自动启动引擎 = ' + (st.autoStartEngine === true ? '开' : '关（默认）'));

  if (st.autoStartProxy === true) {
    console.log('[代理] 启动 proxy-service（18801）…');
    const pr = await proxysvc.start();
    console.log('[代理] ' + (pr.ok ? (pr.adopted ? '已复用现有实例' : '已就绪 pid=' + pr.pid)
      : '启动失败: ' + pr.error));
    if (pr.ok) {
      const b = await proxysvc.beginCapture();
      console.log('[代理] 开始抓取 ' + (b.ok ? 'ok' : '失败:' + b.error));
    }
  }

  if (st.autoStartEngine === true) {
    console.log('[引擎] 自动启动中…');
    const r = await actionStartEngine();
    console.log('[引擎] ' + (r.ok ? '已就绪 pid=' + r.pid : '启动失败: ' + r.error));
  }
});

module.exports = { server, engine };
