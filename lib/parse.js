'use strict';
/**
 * 商品 raw 规范化器（纯本地，不联网）
 * 输入：小程序页面里的原始对象（列表项 searchResultList / 详情 raw）
 * 输出：统一记录，字段对齐原软件导出列
 *
 * 依据：driver\index.jsc 内置脚本 + 解析零件名
 *   productList / searchResultList、productId、title、sellingPrice(/100)、appid、
 *   shopWindowProfileName、salesWording、shopCard.profileInfo、
 *   item.images、skuBase.skus、skuCore.sku2info、detailImgs、headImgs、qualImgs
 */
const { extractVideoUrls } = require('./video');

const cents = (v) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  // 微信小店价格单位是"分"；大于 1 亿的按分处理
  return n > 100000 ? Math.round(n) / 100 : n;
};

const yuan = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  const m = String(v).match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
};

function pick(obj, paths, dflt) {
  for (const p of paths) {
    let cur = obj;
    let ok = true;
    for (const seg of p.split('.')) {
      if (cur == null || typeof cur !== 'object') { ok = false; break; }
      cur = cur[seg];
    }
    if (ok && cur != null && cur !== '') return cur;
  }
  return dflt;
}

/** 从 skuBase + skuCore 还原 SKU 列表（原软件就是这套零件） */
function buildSkus(raw) {
  const res = pick(raw, ['skuBase', 'data.skuBase', 'item.skuBase'], null) || {};
  const core = pick(raw, ['skuCore', 'data.skuCore', 'item.skuCore'], null) || {};
  const skus = Array.isArray(res.skus) ? res.skus : [];
  const props = Array.isArray(res.props) ? res.props : [];
  const info = core.sku2info || {};

  // propPath: "1627207:37960978369;..." -> 中文规格名
  const vidName = {};
  for (const p of props) {
    for (const v of (p.values || [])) {
      if (v && v.vid != null) vidName[String(v.vid)] = v.name || v.text || String(v.vid);
    }
  }
  const specName = (propPath) => {
    if (!propPath) return '';
    return String(propPath).split(';').filter(Boolean).map((seg) => {
      const vid = seg.split(':')[1];
      return vidName[String(vid)] || seg;
    }).join(' / ');
  };

  const out = [];
  for (const s of skus) {
    const id = String(s.skuId != null ? s.skuId : (s.sku_id != null ? s.sku_id : ''));
    if (!id || id === '0') continue;              // 排掉"未选规格"的假 SKU
    const inf = info[id] || {};
    const priceObj = inf.price || {};
    const subObj = inf.subPrice || {};
    const listPrice = yuan(priceObj.priceText);
    const salePrice = yuan(subObj.priceText);
    out.push({
      sku_id: id,
      name: specName(s.propPath || s.specs),
      prop_path: s.propPath || '',
      price: salePrice != null ? salePrice : listPrice,
      list_price: listPrice,
      sale_price: salePrice,
      stock: inf.quantity != null ? Number(inf.quantity) : null,
      thumb: inf.skuThumb || inf.thumb || null
    });
  }
  return out;
}

function collectImages(raw) {
  const bags = [
    pick(raw, ['item.images', 'images', 'headImgs'], []),
    pick(raw, ['detailImgs', 'item.detailImgs', 'descImgs'], []),
    pick(raw, ['qualImgs', 'item.qualImgs'], [])
  ];
  const out = { head: [], detail: [], qual: [] };
  // 关键词接口只给一个主图字段 img / headImg / image（单个字符串，不是数组）。
  // 只认数组会让列表页的图全丢 —— 库里 295 条 images 全空就是这条。
  const single = pick(raw, ['img', 'headImg', 'image', 'picUrl'], '');
  if (typeof single === 'string' && /^https?:\/\//i.test(single)) out.head.push(single);
  const keys = ['head', 'detail', 'qual'];
  bags.forEach((bag, i) => {
    if (!Array.isArray(bag)) return;
    for (const it of bag) {
      const u = typeof it === 'string' ? it : (it && (it.url || it.src || it.picUrl));
      if (u && /^https?:\/\//i.test(u)) out[keys[i]].push(u);
    }
  });
  return out;
}

/**
 * 单条商品规范化
 * @param {object} raw
 * @param {'list'|'detail'} level
 */
function normalizeProduct(raw, level) {
  raw = raw || {};
  const priceRange = pick(raw, ['priceRange', 'item.priceRange'], null);
  const video = extractVideoUrls(raw);

  const prices = [];
  if (priceRange && priceRange[0] != null) {
    const a = yuan(priceRange[0]);
    const b = yuan(priceRange[1] != null ? priceRange[1] : priceRange[0]);
    if (a != null) prices.push(a);
    if (b != null) prices.push(b);
  }
  const single = cents(pick(raw, ['sellingPrice', 'price', 'item.price'], null));
  if (single != null) prices.push(single);

  const skus = buildSkus(raw);
  for (const s of skus) if (s.price != null) prices.push(s.price);

  const shopCard = pick(raw, ['shopCard', 'item.shopCard'], null) || {};
  const profile = shopCard.profileInfo || {};

  // 计数类字段可能是数字也可能是"5230人付款"这种文本，统一抽数字
  const countOf = (keys) => {
    const v = pick(raw, keys, null);
    if (v === null || v === undefined || v === '') return null;
    const s = String(v);
    const m = s.match(/(\d+(\.\d+)?)\s*万/);
    if (m) return Math.round(Number(m[1]) * 10000);
    const d = s.match(/(\d[\d,]*)/);
    if (!d) return null;
    const n = Number(d[1].replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  };

  return {
    product_id: String(pick(raw, ['productId', 'product_id', 'item.productId', 'item.id', 'id'], '')),
    title: pick(raw, ['title', 'item.title', 'goodsName', 'name'], ''),
    // 关键词接口给 shop / shopName，详情接口给 shopWindowProfileName / shopCard.profileInfo.nickname。
    // 只认一套就会"店铺列全空"——库里 242 条就是这样，这里按优先级全收。
    shop_name: pick(raw, ['shopWindowProfileName', 'shopName', 'shop', 'mallName', 'shop_name', 'item.shopName'], '')
      || profile.nickname || '',
    shop_id: profile.appid || pick(raw, ['shopId', 'shop_id'], ''),
    appid: pick(raw, ['appid', 'item.appid', 'appId'], '') || profile.appid || '',
    // 同理：销量有 salesWording / soldQuantity / salesText / totalSold 多种写法
    sales_text: pick(raw, ['salesWording', 'item.salesWording', 'soldQuantity', 'salesText', 'totalSold', 'sold', 'sales'], ''),
    eval_count: countOf(['evalCount', 'commentCount', 'commentNum', 'reviewCount', 'evalNum']),
    shop_sold: countOf(['shopSold', 'shopSales', 'shopTotalSold']),
    // 同一值再给一个别名：server.js 的 ingest 读的是 shop_sales，只给 shop_sold
    // 会导致"店铺已售"永远为空（实测 20/20 → 0/20 就是这么来的）。
    shop_sales: countOf(['shopSold', 'shopSales', 'shopTotalSold']),
    price_min: prices.length ? Math.min(...prices) : null,
    price_max: prices.length ? Math.max(...prices) : null,
    sku_count: skus.length,
    skus,
    images: collectImages(raw),
    video_url: video.primary || '',
    video_urls: video.urls,
    video_count: video.count,
    capture_level: level || 'detail'
  };
}

module.exports = { normalizeProduct, buildSkus, collectImages, cents, yuan, pick };
