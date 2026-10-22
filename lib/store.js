'use strict';
/**
 * 商品库（完全独立，不与葫芦娃共用一个字节）
 *
 *   D:\huluwa_clone\data\
 *     products.jsonl   每行一条商品（按 productId 去重，后采覆盖前采）
 *     media\           下载下来的视频/图片
 *     exports\         CSV / JSON 导出
 *     shops.json       店铺台账（我们自己的，不读它的）
 *     settings.json    本软件设置
 *
 * 设计取舍：用 JSONL 而不是 SQLite —— 零依赖、可手改、坏一条不影响全库；
 * 十万条以内查询用内存索引足够。
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DIRS = {
  root: DATA_DIR,
  media: path.join(DATA_DIR, 'media'),
  exports: path.join(DATA_DIR, 'exports'),
  logs: path.join(__dirname, '..', 'logs'),
};
const FILES = {
  products: path.join(DATA_DIR, 'products.jsonl'),
  shops: path.join(DATA_DIR, 'shops.json'),
  settings: path.join(DATA_DIR, 'settings.json'),
};

let _index = null; // Map<productId, record>

function ensureDirs() {
  for (const d of Object.values(DIRS)) {
    try { fs.mkdirSync(d, { recursive: true }); } catch (_) {}
  }
}

function nowIso() { return new Date().toISOString(); }

function loadIndex(force) {
  if (_index && !force) return _index;
  ensureDirs();
  _index = new Map();
  if (!fs.existsSync(FILES.products)) return _index;
  const text = fs.readFileSync(FILES.products, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    try {
      const rec = JSON.parse(s);
      const id = rec && (rec.productId || rec.product_id || rec.id);
      if (id) _index.set(String(id), rec);
    } catch (_) {}
  }
  return _index;
}

function rebuildFile() {
  ensureDirs();
  const tmp = FILES.products + '.tmp';
  const lines = [];
  for (const rec of loadIndex().values()) lines.push(JSON.stringify(rec));
  fs.writeFileSync(tmp, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
  fs.renameSync(tmp, FILES.products);
}

/**
 * 写入/更新一条商品
 * @returns {{action:'created'|'updated'|'skipped', productId:string}}
 */
function upsertProduct(rec, opts) {
  opts = opts || {};
  loadIndex();
  const id = String(rec.productId || rec.product_id || rec.id || '').trim();
  if (!id) return { action: 'skipped', reason: 'no productId' };

  const prev = _index.get(id);
  const merged = Object.assign({}, prev || {}, rec, {
    productId: id,
    updatedAt: nowIso(),
    firstSeenAt: (prev && prev.firstSeenAt) || nowIso(),
  });
  // 视频地址合并（新采到的并进旧记录，老的保留）
  const vids = new Set([...(prev && prev.videos) || [], ...(rec.videos) || []]);
  merged.videos = [...vids];
  if (!merged.collectedAt) merged.collectedAt = nowIso();

  const action = prev ? 'updated' : 'created';
  _index.set(id, merged);

  ensureDirs();
  fs.appendFileSync(FILES.products, JSON.stringify(merged) + '\n', 'utf8');
  if (_index.size % 200 === 0) rebuildFile(); // 定期压实，避免无限追加
  return { action, productId: id };
}

function getProduct(id) {
  return loadIndex().get(String(id)) || null;
}

function listProducts(query) {
  query = query || {};
  let arr = [...loadIndex().values()];
  if (query.q) {
    const q = String(query.q).toLowerCase();
    arr = arr.filter((r) =>
      String(r.title || '').toLowerCase().includes(q) ||
      String(r.shop || r.shopName || '').toLowerCase().includes(q) ||
      String(r.productId).includes(q)
    );
  }
  if (query.shop) {
    const s = String(query.shop);
    arr = arr.filter((r) => String(r.shop || r.shopName || '') === s);
  }
  if (query.hasVideo) arr = arr.filter((r) => Array.isArray(r.videos) && r.videos.length);
  if (query.since) {
    const t = Date.parse(query.since);
    if (!Number.isNaN(t)) arr = arr.filter((r) => Date.parse(r.collectedAt || r.updatedAt || 0) >= t);
  }
  arr.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  const total = arr.length;
  const offset = Math.max(0, Number(query.offset) || 0);
  const limit = Math.min(2000, Math.max(1, Number(query.limit) || 200));
  return { total, offset, limit, items: arr.slice(offset, offset + limit) };
}

function removeProduct(id) {
  const ok = loadIndex().delete(String(id));
  if (ok) rebuildFile();
  return ok;
}

function stats() {
  const arr = [...loadIndex().values()];
  const withVideo = arr.filter((r) => Array.isArray(r.videos) && r.videos.length).length;
  const shops = new Set(arr.map((r) => r.shop || r.shopName || '').filter(Boolean));
  return { total: arr.length, withVideo, shops: shops.size, dataDir: DATA_DIR };
}

// ---------- 导出 ----------
const CSV_COLUMNS = [
  ['productId', '商品ID'], ['title', '商品名'], ['shop', '店铺'],
  ['price', '现价'], ['priceMax', '最高价'], ['originalPrice', '原价'],
  ['sales', '销量'], ['shopSold', '店铺已售'], ['evalCount', '评论数'], ['stock', '库存'], ['skuCount', '规格数'],
  ['images', '主图'], ['detailImgs', '详情图'], ['videoCount', '视频数'],
  ['videos', '视频链接'], ['collectedAt', '采集时间'], ['source', '来源'],
];

function csvCell(v) {
  if (v == null) return '';
  let s = Array.isArray(v) ? v.join(' | ') : String(v);
  if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function exportCsv(query) {
  ensureDirs();
  const { items } = listProducts(Object.assign({ limit: 2000, offset: 0 }, query, { limit: 2000, offset: 0 }));
  let all = items;
  if ((query && query.limit) === 'all' || (query && query.all)) all = listProducts(Object.assign({}, query, { limit: 1e9, offset: 0 })).items;
  const header = CSV_COLUMNS.map((c) => c[1]).join(',');
  const rows = all.map((r) => CSV_COLUMNS.map(([k]) => {
    // 销量在库里叫 salesText（"已售5230"），历史上还有 sales 这名字。只读一个键会导出空列。
    if (k === 'sales') return csvCell(r.salesText || r.sales || '');
    if (k === 'skuCount') return csvCell((r.skus || []).length);
    if (k === 'videoCount') return csvCell((r.videos || []).length);
    return csvCell(r[k]);
  }).join(','));
  const csv = '\uFEFF' + [header, ...rows].join('\r\n');
  const file = path.join(DIRS.exports, `products-${stamp()}.csv`);
  fs.writeFileSync(file, csv, 'utf8');
  return { file, count: all.length };
}

function exportJson(query) {
  ensureDirs();
  const all = listProducts(Object.assign({}, query, { limit: 1e9, offset: 0 })).items;
  const file = path.join(DIRS.exports, `products-${stamp()}.json`);
  fs.writeFileSync(file, JSON.stringify(all, null, 2), 'utf8');
  return { file, count: all.length };
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// ---------- 设置 ----------
const DEFAULT_SETTINGS = {
  // ★ 2026-10-22 审计后默认关闭。理由见 server.js 启动段注释：
  //   proxy-service 需装根证书且与 Clash 冲突（实测抓到的 URL 被改成 127.0.0.1:7890）；
  //   driver 的 frida 注入会短暂影响微信进程。
  //   两者都必须由人显式触发，不许开机自动做。
  autoStartProxy: false,
  autoStartEngine: false,
  autoCollectDetail: true,
  downloadVideo: false,
  videoDir: DIRS.media,
  forceTableVersion: null, // 强制使用的地址表版本（null = 自动）
  keywordLimit: 50,
  engineRuntimeDir: '',
};

function readSettings() {
  ensureDirs();
  try {
    if (fs.existsSync(FILES.settings)) {
      return Object.assign({}, DEFAULT_SETTINGS, JSON.parse(fs.readFileSync(FILES.settings, 'utf8')));
    }
  } catch (_) {}
  return Object.assign({}, DEFAULT_SETTINGS);
}

function writeSettings(patch) {
  const next = Object.assign(readSettings(), patch || {});
  ensureDirs();
  fs.writeFileSync(FILES.settings, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

// ---------- 店铺台账 ----------
function readShops() {
  ensureDirs();
  try {
    if (fs.existsSync(FILES.shops)) return JSON.parse(fs.readFileSync(FILES.shops, 'utf8'));
  } catch (_) {}
  return [];
}
function writeShops(arr) {
  ensureDirs();
  fs.writeFileSync(FILES.shops, JSON.stringify(arr || [], null, 2), 'utf8');
  return arr;
}

module.exports = {
  DATA_DIR, DIRS, FILES,
  ensureDirs, upsertProduct, getProduct, listProducts, removeProduct, stats,
  exportCsv, exportJson, readSettings, writeSettings, readShops, writeShops,
  loadIndex, rebuildFile, stamp,
};
