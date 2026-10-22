#!/usr/bin/env node
/**
 * 导入原版葫芦娃的完整采集产物（G:\Users\Administrator\Documents\葫芦娃采集数据\）
 *
 * 这套文件是**原版软件采的成品**，字段比我们自己采的全得多，而且**带视频**：
 *   _raw.headVideoInfo[]     视频（playableVideoUrl / videoH265Url / videoUrl / videoHeadImg / videoLen）
 *   videoUrls[]              已提取好的视频地址
 *   _raw.detail.detailImg[]  详情图
 *   _raw.detail.desc         商品描述
 *   saleAttrsText            规格文本
 *   skuSpecs[]               SKU（skuId / spec / price / originPrice）
 *   minPrice_yuan / maxPrice_yuan / totalStock / totalSold / services / brandId / catId
 *
 * 用法:
 *   node tools/import-huluwa-export.mjs --dry-run
 *   node tools/import-huluwa-export.mjs
 *   node tools/import-huluwa-export.mjs --dir "G:\...\关键词采集"
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'D:\\huluwa_clone';
const BASE = 'G:\\Users\\Administrator\\Documents\\葫芦娃采集数据';
const LIB = path.join(ROOT, 'data', 'products.jsonl');
const DRY = process.argv.includes('--dry-run');
const DIR_ARG = (() => {
  const i = process.argv.indexOf('--dir');
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
})();

const num = (v) => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const arr = (v) => (Array.isArray(v) ? v.filter((x) => x != null && String(x).trim() !== '') : []);
const str = (v) => (v == null ? '' : String(v).trim());

/** 从 _raw.param 里取品牌名（param 是 [{categorys:[{name:键},{name:值}]}]） */
function brandFromParam(param) {
  if (!Array.isArray(param)) return '';
  for (const p of param) {
    const list = Array.isArray(p.categorys) ? p.categorys : [];
    if (list.length >= 2 && str(list[0].name) === '品牌') return str(list[1].name);
  }
  return '';
}

function parseOne(j) {
  const pid = str(j.productId || j.itemId);
  if (!pid) return null;
  const raw = j._raw || {};

  // 视频：优先顶层 videoUrls，其次 _raw.headVideoInfo
  let videos = arr(j.videoUrls);
  if (!videos.length && Array.isArray(raw.headVideoInfo)) {
    for (const v of raw.headVideoInfo) {
      for (const k of ['playableVideoUrl', 'videoH264Url', 'videoUrl', 'videoH265Url']) {
        if (v && str(v[k])) videos.push(str(v[k]));
      }
    }
  }
  videos = [...new Set(videos)];

  const detailImgs = arr(raw.detail && raw.detail.detailImg);
  const headImgs = arr(j.headImgs).length ? arr(j.headImgs) : arr(j.headImg);

  const skuSpecs = Array.isArray(j.skuSpecs) ? j.skuSpecs : [];
  const skus = skuSpecs.map((s) => ({
    skuId: str(s.skuId),
    name: str(s.spec),
    price: num(s.price),
    originPrice: num(s.originPrice),
    stock: null,
    image: '',
  })).filter((s) => s.skuId);

  const services = str(j.services);

  return {
    productId: pid,
    title: str(j.title || raw.title),
    shop: '',
    shopId: '',
    appid: str(j.appid),
    price: num(j.minPrice_yuan != null ? j.minPrice_yuan : j.minPrice),
    priceMax: num(j.maxPrice_yuan != null ? j.maxPrice_yuan : j.maxPrice),
    salesText: j.totalSold != null ? '已售' + j.totalSold : '',
    sales: num(j.totalSold),
    stock: num(j.totalStock),
    skuCount: skus.length || num(j.skuCount) || 0,
    skus,
    images: headImgs,
    detailImgs,
    desc: str(raw.detail && raw.detail.desc),
    attrText: str(j.saleAttrsText),
    brand: brandFromParam(raw.param) || str(j.brandId),
    categoryIds: str(j.catId) ? str(j.catId).split('/').filter(Boolean) : [],
    services,
    videos,
    videoCount: videos.length,
    captureLevel: 'detail',
    source: 'huluwa-export',
    collectedAt: new Date().toISOString(),
  };
}

// ---------- 扫描 ----------
const dirs = DIR_ARG
  ? [DIR_ARG]
  : ['关键词采集', '整店采集', '指定链接解析', '同行采集'].map((d) => path.join(BASE, d)).filter((d) => fs.existsSync(d));

const all = [];
for (const d of dirs) {
  const files = fs.readdirSync(d).filter((f) => f.endsWith('.json'));
  let ok = 0;
  for (const f of files) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch { continue; }
    // 有些文件可能是数组
    const items = Array.isArray(j) ? j : [j];
    for (const it of items) {
      const rec = parseOne(it);
      if (rec) { all.push(rec); ok++; }
    }
  }
  console.log(`${path.basename(d)}: 扫描 ${files.length} 文件，解析 ${ok} 条`);
}

// 去重：同 productId 取字段更全的那条
const byId = new Map();
for (const r of all) {
  const prev = byId.get(r.productId);
  const score = (x) => (x.videos.length ? 8 : 0) + (x.detailImgs.length ? 4 : 0) + (x.skus.length ? 2 : 0) + (x.desc ? 1 : 0);
  if (!prev || score(r) > score(prev)) byId.set(r.productId, r);
}
const recs = [...byId.values()];

const stat = {
  有视频: recs.filter((r) => r.videos.length).length,
  有详情图: recs.filter((r) => r.detailImgs.length).length,
  有SKU: recs.filter((r) => r.skus.length).length,
  有属性: recs.filter((r) => r.attrText).length,
  有品牌: recs.filter((r) => r.brand).length,
  有库存: recs.filter((r) => r.stock != null).length,
  有分类: recs.filter((r) => r.categoryIds.length).length,
  有描述: recs.filter((r) => r.desc).length,
  有服务: recs.filter((r) => r.services).length,
};
console.log(`\n去重后 ${recs.length} 条`);
console.log('覆盖:', Object.entries(stat).map(([k, v]) => `${k} ${v}/${recs.length}`).join('  '));

const withVid = recs.filter((r) => r.videos.length);
if (withVid.length) {
  console.log('\n带视频样例:');
  withVid.slice(0, 3).forEach((r) => {
    console.log(`  ${r.productId} ${r.title.slice(0, 26)}  视频 ${r.videos.length} 条`);
    console.log(`     ${r.videos[0].slice(0, 110)}`);
  });
}

if (DRY) { console.log('\n（--dry-run 未写库）'); process.exit(0); }
if (!recs.length) { console.log('没有可写入的记录'); process.exit(0); }

// ---------- 合并进库 ----------
const lines = fs.existsSync(LIB) ? fs.readFileSync(LIB, 'utf8').split(/\r?\n/).filter(Boolean) : [];
const existing = new Map();
for (const line of lines) {
  try { const o = JSON.parse(line); existing.set(String(o.productId), o); } catch { /* 坏行 */ }
}

let added = 0, updated = 0, videoAdded = 0;
for (const r of recs) {
  const old = existing.get(r.productId);
  if (!old) {
    existing.set(r.productId, {
      productId: r.productId, title: r.title, shop: '', shopId: '', appid: r.appid,
      price: r.price, priceMax: r.priceMax, salesText: r.salesText, sales: r.sales,
      stock: r.stock, skuCount: r.skuCount, skus: r.skus,
      images: r.images, detailImgs: r.detailImgs, qualImgs: [],
      desc: r.desc, attrText: r.attrText, brand: r.brand, categoryIds: r.categoryIds,
      services: r.services,
      videos: r.videos, videoCount: r.videoCount,
      captureLevel: 'detail', source: 'huluwa-export',
      collectedAt: r.collectedAt, updatedAt: r.collectedAt, firstSeenAt: r.collectedAt,
    });
    added++;
    if (r.videos.length) videoAdded++;
  } else {
    const patch = (k, v) => {
      const cur = old[k];
      const empty = cur == null || cur === '' || (Array.isArray(cur) && !cur.length);
      if (empty && v != null && v !== '' && !(Array.isArray(v) && !v.length)) old[k] = v;
    };
    const hadVideo = Array.isArray(old.videos) && old.videos.length;
    patch('videos', r.videos);
    patch('detailImgs', r.detailImgs);
    patch('skus', r.skus);
    patch('desc', r.desc);
    patch('attrText', r.attrText);
    patch('brand', r.brand);
    patch('categoryIds', r.categoryIds);
    patch('stock', r.stock);
    patch('services', r.services);
    patch('images', r.images);
    if (r.skuCount && !old.skuCount) old.skuCount = r.skuCount;
    if (Array.isArray(old.videos) && old.videos.length) {
      old.videoCount = old.videos.length;
      if (!hadVideo) videoAdded++;
    }
    old.updatedAt = r.collectedAt;
    updated++;
  }
}

const out = [...existing.values()];
const bak = LIB + '.bak-导入原版-' + new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
fs.copyFileSync(LIB, bak);
fs.writeFileSync(LIB, out.map((o) => JSON.stringify(o)).join('\n') + '\n', 'utf8');

const finalVid = out.filter((o) => Array.isArray(o.videos) && o.videos.length).length;
console.log(`\n新增 ${added} 条，补齐 ${updated} 条（其中新获得视频 ${videoAdded} 条）`);
console.log(`库总数 ${out.length}，全库带视频 ${finalVid} 条`);
console.log(`备份: ${bak}`);
console.log('\n现在跑: node tools\\export-shangwei.mjs');
