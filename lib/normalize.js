'use strict';
/**
 * lib/normalize.js —— 字段归一适配层
 *
 * 目标：任何来源的商品记录都归一到 research/data-contract.md 的契约格式，
 *       下游（导出、筛选、入库）不再判断来源。
 *
 * 支持输入：
 *   - huluwa   ：葫芦娃 /collect/* 的商品对象（productId/title/sellingPrice/sales/shop/appid/img …）
 *   - weishangwei：微上微 products.jsonl（productId/title/price/priceMax/salesText/images/shop/appid …）
 *   - contract ：已经是契约格式的（fixture），保证往返不变
 *
 * 硬规则（沿用 data-contract.md）：
 *   1. 缺失一律 null，不填 0
 *   2. product_id 为去重主键；缺失时用 (title+shop_name+price_value) 的稳定哈希
 *   3. raw_fields 只存商品字段，剔除 token/cookie/sign 等
 *   4. collected_at 必须带时区
 *   5. quality_flags 取值固定枚举
 *   6. 换通道只允许新增 source 取值
 */

const crypto = require('crypto');

const FLAGS = ['no_price', 'no_sales', 'no_url', 'no_shop', 'no_id', 'no_image', 'partial_page'];
const RAW_DENY = /token|cookie|sign|secret|auth|ticket|session|password|phone|mobile|openid|unionid/i;

// ---------- 基础解析 ----------

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/[,，\s]/g, '');
  // 取第一个数字（"¥86" / "86-99" / "86元起"）
  const m = s.match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function sales(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v);
  if (/万/.test(s)) {
    const m = s.match(/(\d+(\.\d+)?)\s*万/);
    if (m) return Math.round(Number(m[1]) * 10000);
  }
  const m = s.match(/(\d[\d,]*)/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function priceText(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'string' && /[¥￥]/.test(v)) return v.trim();
  const n = num(v);
  return n === null ? null : `¥${n}`;
}

function isoWithTz(v) {
  if (!v) return null;
  const d = new Date(v);
  if (isNaN(d.getTime())) return null;
  // 统一成带 +08:00 的本地时间表达，便于跨机器对账
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const pad = (x) => String(Math.floor(Math.abs(x))).padStart(2, '0');
  const local = new Date(d.getTime() + off * 60000);
  return local.toISOString().replace('Z', `${sign}${pad(off / 60)}:${pad(off % 60)}`);
}

function pickRaw(obj, extra) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === null || v === undefined) continue;
    if (RAW_DENY.test(k)) continue;
    if (typeof v === 'object') continue;          // 嵌套结构不进 raw_fields
    out[k] = v;
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v === null || v === undefined) continue;
      if (RAW_DENY.test(k)) continue;
      out[k] = v;
    }
  }
  return out;
}

function syntheticId(title, shop, price) {
  const basis = `${(title || '').trim()}|${(shop || '').trim()}|${price === null ? '' : price}`;
  return 'syn_' + crypto.createHash('sha1').update(basis).digest('hex').slice(0, 16);
}

// ---------- 各来源的字段映射 ----------

function fromHuluwa(o, ctx) {
  // 葫芦娃 /collect/* 的商品对象。
  // 关键：关键词接口与详情接口的键名不一样 —— 关键词给 shop/salesText，
  // 详情摘要给 shopName/totalSold。只认一套就会得出"店铺、销量全空"的结论
  // （库里 242 条正是这样：标题价格有，店铺销量全空）。这里按优先级都收。
  const priceValue = num(o.sellingPrice) ?? num(o.price) ?? num(o.priceMin);
  const shopName = o.shop || o.shopName || o.shop_name || o.mallName || o.mall_name || o.shopTitle || null;
  const salesRaw = o.salesText ?? o.totalSold ?? o.sold ?? o.sales ?? null;
  const evalRaw = o.evalCount ?? o.commentCount ?? o.commentNum ?? o.reviewCount ?? null;
  return {
    source: ctx.source || 'huluwa:/collect/keyword',
    query: ctx.query ?? null,
    product_id: o.productId ? String(o.productId) : (o.id ? String(o.id) : null),
    title: o.title ?? o.name ?? null,
    price_text: o.priceWording || priceText(o.sellingPrice) || priceText(o.price),
    price_value: priceValue,
    currency: 'CNY',
    image_url: o.img || o.headImg || o.image || (Array.isArray(o.images) && o.images[0]) || null,
    product_url: o.productUrl || o.url || null,
    shop_name: shopName,
    sales_text: salesRaw !== null && salesRaw !== undefined && salesRaw !== ''
      ? (typeof salesRaw === 'number' ? String(salesRaw) : String(salesRaw))
      : null,
    sales_value: sales(salesRaw),
    shop_sales: num(o.shopSales) ?? num(o.shopSold) ?? null,
    eval_count: num(evalRaw),
    appid: o.appid || null,
    collected_at: isoWithTz(ctx.collectedAt || o.collectedAt),
    page_no: ctx.page_no ?? null,
    raw_fields: pickRaw(o),
    quality_flags: [],
  };
}

function fromWeishangwei(o, ctx) {
  const priceValue = num(o.price) ?? num(o.priceMax);
  return {
    source: ctx.source || 'weishangwei:products',
    query: ctx.query ?? (o.source ? String(o.source).replace(/^keyword:/, '') : null),
    product_id: o.productId ? String(o.productId) : null,
    title: o.title ?? null,
    price_text: priceText(o.price),
    price_value: priceValue,
    currency: 'CNY',
    image_url: (Array.isArray(o.images) && o.images[0]) || null,
    product_url: o.productUrl || o.url || null,
    shop_name: o.shop || null,
    sales_text: o.salesText || null,
    sales_value: sales(o.salesText),
    shop_sales: num(o.shopSales),
    appid: o.appid || null,
    collected_at: isoWithTz(o.collectedAt || o.updatedAt),
    page_no: null,
    raw_fields: pickRaw(o),
    quality_flags: [],
  };
}

function fromContract(o, ctx) {
  const rec = {
    source: o.source || ctx.source || 'contract',
    query: o.query ?? ctx.query ?? null,
    product_id: o.product_id ? String(o.product_id) : null,
    title: o.title ?? null,
    price_text: o.price_text ?? null,
    price_value: num(o.price_value),
    currency: o.currency || 'CNY',
    image_url: o.image_url ?? null,
    product_url: o.product_url ?? null,
    shop_name: o.shop_name ?? null,
    sales_text: o.sales_text ?? null,
    sales_value: num(o.sales_value),
    shop_sales: num(o.shop_sales),
    appid: o.appid ?? null,
    collected_at: isoWithTz(o.collected_at),
    page_no: o.page_no ?? null,
    raw_fields: pickRaw(o.raw_fields || {}),
    quality_flags: Array.isArray(o.quality_flags) ? o.quality_flags.slice() : [],
  };
  return rec;
}

// ---------- 主流程 ----------

function detect(records) {
  const first = records.find((r) => r && typeof r === 'object') || {};
  if ('price_text' in first || 'product_id' in first) return 'contract';
  if ('sellingPrice' in first || 'skuNum' in first || 'priceWording' in first) return 'huluwa';
  if ('captureLevel' in first || 'priceMax' in first || 'firstSeenAt' in first) return 'weishangwei';
  return 'huluwa';
}

function finish(rec) {
  const flags = new Set(rec.quality_flags || []);
  if (rec.price_value === null) flags.add('no_price');
  if (rec.sales_value === null) flags.add('no_sales');
  if (!rec.product_url) flags.add('no_url');
  if (!rec.shop_name) flags.add('no_shop');
  if (!rec.image_url) flags.add('no_image');
  if (!rec.product_id) {
    flags.add('no_id');
    rec.product_id = syntheticId(rec.title, rec.shop_name, rec.price_value);
    rec.quality_flags = [...flags].filter((f) => FLAGS.includes(f));
    rec._synthetic_id = true;
    return rec;
  }
  rec.quality_flags = [...flags].filter((f) => FLAGS.includes(f));
  return rec;
}

/**
 * @param {Array<object>} records 原始记录
 * @param {object} opts { via, source, query, collectedAt, page_no }
 * @returns {{records: Array, stats: object}}
 */
function normalize(records, opts = {}) {
  const input = Array.isArray(records) ? records : [records];
  const via = opts.via || detect(input);

  const mapped = input.map((o) => {
    if (via === 'contract') return fromContract(o, opts);
    if (via === 'weishangwei') return fromWeishangwei(o, opts);
    return fromHuluwa(o, opts);
  }).map(finish);

  // 去重：product_id 为主键，保留 collected_at 最新
  const byKey = new Map();
  let dup = 0;
  for (const r of mapped) {
    const k = r.product_id;
    const prev = byKey.get(k);
    if (!prev) { byKey.set(k, r); continue; }
    dup++;
    const a = prev.collected_at ? Date.parse(prev.collected_at) : 0;
    const b = r.collected_at ? Date.parse(r.collected_at) : 0;
    if (b >= a) byKey.set(k, r);
  }

  const out = [...byKey.values()];
  const flagCount = {};
  for (const r of out) for (const f of r.quality_flags) flagCount[f] = (flagCount[f] || 0) + 1;

  const coverage = {
    product_id: pct(out, (r) => r.product_id && !r._synthetic_id),
    title: pct(out, (r) => r.title),
    price_value: pct(out, (r) => r.price_value !== null),
    image_url: pct(out, (r) => r.image_url),
    product_url: pct(out, (r) => r.product_url),
    shop_name: pct(out, (r) => r.shop_name),
    sales_value: pct(out, (r) => r.sales_value !== null),
    appid: pct(out, (r) => r.appid),
  };

  return {
    records: out,
    stats: {
      via,
      input: input.length,
      output: out.length,
      duplicates_merged: dup,
      flags: flagCount,
      coverage,
    },
  };
}

function pct(arr, fn) {
  if (!arr.length) return 0;
  const n = arr.filter(fn).length;
  return Math.round((n / arr.length) * 1000) / 10;
}

// ---------- 导出 ----------

function toCSV(records) {
  const cols = ['source', 'query', 'product_id', 'title', 'price_text', 'price_value', 'currency',
    'shop_name', 'sales_text', 'sales_value', 'shop_sales', 'appid', 'image_url', 'product_url',
    'collected_at', 'page_no', 'quality_flags'];
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    if (Array.isArray(v)) v = v.join('|');
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.join(',')];
  for (const r of records) lines.push(cols.map((c) => esc(r[c])).join(','));
  return lines.join('\r\n') + '\r\n';
}

module.exports = { normalize, toCSV, num, sales, isoWithTz, FLAGS };
