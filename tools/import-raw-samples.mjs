#!/usr/bin/env node
/**
 * 把真实详情原始数据（raw-samples）解析入库，补齐上微模板缺的列。
 *
 * 背景：`04_logs/raw-samples/detail-*.json` 是引擎返回的**真实商品详情**（真实 productId / appid /
 *      图片 CDN / SKU 价格），结构是 { productId, appid, info: {...} }，字段名与列表接口完全不同：
 *        info.detail.detailImg[]    详情图
 *        info.detail.desc           商品描述
 *        info.param[].categorys[]   属性（品牌/材质/风格/尺寸… 成对出现）
 *        info.skuList.skuInfo[]     SKU（price 单位=分）
 *        info.productSaleAttrs[]    销售规格（颜色/尺码… 带 skuIds 与预览图）
 *        info.totalStockNum         库存
 *        info.totalSoldNum          销量
 *      旧解析器只认 headImg/skuBase 那套，所以这些数据一直没进库，上微模板因此缺列。
 *
 * 用法:
 *   node tools/import-raw-samples.mjs --dry-run        # 只报告能补出什么，不写库
 *   node tools/import-raw-samples.mjs                  # 写入 data/products.jsonl（自动备份）
 *   node tools/import-raw-samples.mjs --dir <目录>
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'D:\\huluwa_clone';
const SRC_DIR = (() => {
  const i = process.argv.indexOf('--dir');
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : 'D:\\huluwa_reuse_lab\\04_logs\\raw-samples';
})();
const LIB = path.join(ROOT, 'data', 'products.jsonl');
const DRY = process.argv.includes('--dry-run');

const cents = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) / 100 : null;
};

/** productSaleAttrs → { skuId: {specText, imgUrl} } + 属性文本 */
function buildSpecMap(saleAttrs) {
  const map = new Map();       // skuId -> {parts:[], img}
  const groups = [];           // [{key, values:[]}]
  if (!Array.isArray(saleAttrs)) return { map, groups };
  for (const g of saleAttrs) {
    const key = String(g.key || '').trim();
    const items = Array.isArray(g.items) ? g.items : [];
    if (!key || !items.length) continue;
    groups.push({ key, values: items.map((x) => String(x.value || '').trim()).filter(Boolean) });
    for (const it of items) {
      const val = String(it.value || '').trim();
      const img = it.imgUrl || '';
      for (const sid of it.skuIds || []) {
        const k = String(sid);
        if (!map.has(k)) map.set(k, { parts: [], img: '' });
        const rec = map.get(k);
        rec.parts.push(`${key}:${val}`);
        if (!rec.img && img) rec.img = img;
      }
    }
  }
  return { map, groups };
}

/** info.param 里第一对 {name:键} {name:值} 是属性；"品牌"那条单独取出 */
function parseParams(param) {
  const attrs = [];
  let brand = '';
  if (!Array.isArray(param)) return { attrs, brand };
  for (const p of param) {
    const list = Array.isArray(p.categorys) ? p.categorys : [];
    if (list.length < 2) continue;
    const k = String(list[0].name || '').trim();
    const v = String(list[1].name || '').trim();
    if (!k || !v || k === v) continue;
    if (k === '品牌') { brand = v; continue; }
    attrs.push(`${k}:${v}`);
  }
  return { attrs, brand };
}

function parseOne(obj) {
  const info = obj.info || obj;
  const pid = String(obj.productId || info.productId || '');
  if (!pid) return null;

  const skuList = info.skuList || {};
  const skuInfo = Array.isArray(skuList.skuInfo) ? skuList.skuInfo : [];
  const { map: specMap, groups } = buildSpecMap(info.productSaleAttrs);
  const { attrs, brand } = parseParams(info.param);

  const skus = skuInfo.map((s) => {
    const sid = String(s.skuId || '');
    const spec = specMap.get(sid);
    return {
      skuId: sid,
      name: spec ? spec.parts.join(' ') : '',
      price: cents(s.discountedPrice != null ? s.discountedPrice : s.price),
      originPrice: cents(s.originPrice),
      stock: null,                       // 详情数据里没有单 SKU 库存，留 null 不编
      image: spec ? spec.img : '',
      barCode: s.barCode || '',
    };
  }).filter((s) => s.skuId);

  const detailImgs = (info.detail && Array.isArray(info.detail.detailImg)) ? info.detail.detailImg : [];
  const headImgs = Array.isArray(info.headImg) ? info.headImg : [];

  return {
    productId: pid,
    title: String(info.title || ''),
    subTitle: String(info.subTitle || ''),
    appid: String(obj.appid || info.appidForMedia || ''),
    price: cents(skuList.minPrice),
    priceMax: cents(skuList.maxPrice),
    salesText: info.totalSoldNum != null ? ('已售' + info.totalSoldNum) : '',
    sales: Number(info.totalSoldNum) || 0,
    stock: info.totalStockNum != null ? Number(info.totalStockNum) : null,
    skuCount: skus.length,
    skus,
    images: headImgs,
    detailImgs,
    desc: info.detail ? String(info.detail.desc || '') : '',
    attrText: attrs.join('|'),
    attrGroups: groups,
    brand: brand || (info.brandId ? String(info.brandId) : ''),
    categoryIds: Array.isArray(info.category) ? info.category.map((c) => String(c.catId)) : [],
    videos: [],                          // 这批数据里确实没有 headVideoInfo
    videoCount: 0,
    captureLevel: 'detail',
    source: 'detail-raw',
    collectedAt: new Date().toISOString(),
    rawFile: '',
  };
}

// ---------- 读样本 ----------
const files = fs.readdirSync(SRC_DIR).filter((f) => f.endsWith('.json'));
const parsedList = [];
let skipped = 0;
for (const f of files) {
  const full = path.join(SRC_DIR, f);
  let j;
  try { j = JSON.parse(fs.readFileSync(full, 'utf8')); } catch { skipped++; continue; }
  const arr = Array.isArray(j) ? j : [j];
  for (const obj of arr) {
    if (!obj || typeof obj !== 'object') continue;
    const rec = parseOne(obj);
    if (rec) { rec.rawFile = f; parsedList.push(rec); }
    else skipped++;
  }
}

console.log(`扫描 ${files.length} 个文件，解析出 ${parsedList.length} 条商品，跳过 ${skipped}`);

// 按 productId 去重，后出现的覆盖（同商品多次采样取最后一次）
const byId = new Map();
for (const r of parsedList) byId.set(r.productId, r);
const recs = [...byId.values()];

const stat = {
  有详情图: recs.filter((r) => r.detailImgs.length).length,
  有SKU: recs.filter((r) => r.skus.length).length,
  有属性: recs.filter((r) => r.attrText).length,
  有品牌: recs.filter((r) => r.brand).length,
  有库存: recs.filter((r) => r.stock != null).length,
  有描述: recs.filter((r) => r.desc).length,
  有分类: recs.filter((r) => r.categoryIds.length).length,
  有视频: recs.filter((r) => r.videos.length).length,
};
console.log(`去重后 ${recs.length} 条`);
console.log('覆盖:', Object.entries(stat).map(([k, v]) => `${k} ${v}/${recs.length}`).join('  '));

if (recs.length) {
  const s = recs[0];
  console.log('\n样例:');
  console.log('  ', s.productId, s.title.slice(0, 30));
  console.log('   详情图', s.detailImgs.length, '| SKU', s.skus.length, '| 库存', s.stock, '| 品牌', s.brand);
  console.log('   属性', s.attrText.slice(0, 80));
  console.log('   首个SKU', JSON.stringify(s.skus[0]));
}

if (DRY) { console.log('\n（--dry-run 未写库）'); process.exit(0); }
if (!recs.length) { console.log('没有可写入的记录'); process.exit(0); }

// ---------- 合并进 products.jsonl ----------
const lines = fs.existsSync(LIB) ? fs.readFileSync(LIB, 'utf8').split(/\r?\n/).filter(Boolean) : [];
const existing = new Map();
for (const line of lines) {
  try { const o = JSON.parse(line); existing.set(String(o.productId), o); } catch { /* 坏行忽略 */ }
}

let added = 0, updated = 0;
for (const r of recs) {
  const old = existing.get(r.productId);
  if (!old) {
    existing.set(r.productId, {
      productId: r.productId,
      title: r.title,
      shop: old?.shop || '',
      shopId: '',
      appid: r.appid,
      price: r.price,
      priceMax: r.priceMax,
      salesText: r.salesText,
      sales: r.sales,
      stock: r.stock,
      skuCount: r.skuCount,
      skus: r.skus,
      images: r.images,
      detailImgs: r.detailImgs,
      qualImgs: [],
      desc: r.desc,
      attrText: r.attrText,
      brand: r.brand,
      categoryIds: r.categoryIds,
      videos: [],
      videoCount: 0,
      captureLevel: 'detail',
      source: 'detail-raw',
      collectedAt: r.collectedAt,
      updatedAt: r.collectedAt,
      firstSeenAt: r.collectedAt,
    });
    added++;
  } else {
    // 只补空字段，不覆盖已有的非空值
    const patch = (k, v) => {
      const cur = old[k];
      const empty = cur == null || cur === '' || (Array.isArray(cur) && !cur.length);
      if (empty && v != null && v !== '' && !(Array.isArray(v) && !v.length)) old[k] = v;
    };
    patch('skus', r.skus);
    patch('detailImgs', r.detailImgs);
    patch('desc', r.desc);
    patch('attrText', r.attrText);
    patch('brand', r.brand);
    patch('categoryIds', r.categoryIds);
    patch('stock', r.stock);
    patch('images', r.images);
    if (r.skuCount && !old.skuCount) old.skuCount = r.skuCount;
    old.updatedAt = r.collectedAt;
    updated++;
  }
}

const out = [...existing.values()];
const bak = LIB + '.bak-补详情-' + new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
fs.copyFileSync(LIB, bak);
fs.writeFileSync(LIB, out.map((o) => JSON.stringify(o)).join('\n') + '\n', 'utf8');

console.log(`\n新增 ${added} 条，补齐 ${updated} 条，库总数 ${out.length}`);
console.log(`备份: ${bak}`);
console.log('现在跑: node tools\\export-shangwei.mjs');
