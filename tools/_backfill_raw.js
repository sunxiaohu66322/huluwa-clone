'use strict';
/**
 * 用磁盘上已采到的原始 JSON 回填商品库（补上旧的空列：店铺 / 销量 / 店铺已售）。
 * 只读原始文件 + 只往 data/products.jsonl 追加合并记录，不发网络请求。
 * 空值不覆盖旧值：每个字段只在有值时写入。
 */
const fs = require('fs');
const path = require('path');
const { normalizeProduct } = require('../lib/parse');
const { extractVideoUrls } = require('../lib/video');
const store = require('../lib/store');

const DIR = 'G:\\Users\\Administrator\\Documents\\葫芦娃采集数据\\keyword';

function dig(payload) {
  const out = [];
  const seen = new Set();
  const walk = (n, d) => {
    if (n == null || d > 6) return;
    if (Array.isArray(n)) { n.forEach((x) => walk(x, d + 1)); return; }
    if (typeof n !== 'object') return;
    const id = n.productId || n.product_id;
    if (id && !seen.has(String(id))) { seen.add(String(id)); out.push(n); }
    for (const k of Object.keys(n)) if (n[k] && typeof n[k] === 'object') walk(n[k], d + 1);
  };
  walk(payload, 0);
  return out;
}

const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'));
let created = 0, updated = 0, withShop = 0, withSales = 0, total = 0;
const missing = [];

for (const f of files) {
  let j;
  try { j = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch (_) { continue; }
  const list = dig(j);
  const kw = String((j && j.keyword) || f.split('_')[0] || '');
  for (const raw of list) {
    let n;
    try { n = normalizeProduct(raw, 'detail'); } catch (_) { continue; }
    if (!n || !n.product_id) continue;
    total++;
    const videos = (n.video_urls && n.video_urls.length) ? n.video_urls : extractVideoUrls(raw).urls;
    const rec = {
      productId: String(n.product_id),
      title: n.title || '',
      price: n.price_min,
      priceMax: n.price_max,
      skuCount: n.sku_count || 0,
      skus: n.skus || [],
      videoCount: videos.length,
      videos,
      captureLevel: n.capture_level || 'detail',
      source: 'keyword:' + kw,
      collectedAt: new Date().toISOString(),
    };
    // 只写有值的列，避免空值把之前补好的覆盖掉
    if (n.shop_name) { rec.shop = n.shop_name; withShop++; } else missing.push(n.product_id + ' shop');
    if (n.sales_text !== '' && n.sales_text != null) { rec.salesText = String(n.sales_text); withSales++; }
    if (n.shop_sold != null) rec.shopSold = n.shop_sold;
    if (n.eval_count != null) rec.evalCount = n.eval_count;
    if (n.appid) rec.appid = n.appid;
    if (n.shop_id) rec.shopId = n.shop_id;
    const r = store.upsertProduct(rec);
    if (r.action === 'created') created++; else if (r.action === 'updated') updated++;
  }
}

const st = store.stats();
console.log(JSON.stringify({
  files: files.length, rawProducts: total,
  created, updated, withShop, withSales, missingShop: missing.length,
  store: st
}, null, 2));
