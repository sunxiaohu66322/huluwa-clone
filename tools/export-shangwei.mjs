#!/usr/bin/env node
/**
 * 导出「上微模板」19 列 CSV（与 G:\...\Desktop\上微模板.csv 列顺序逐列对齐）
 *
 * 用法:
 *   node tools/export-shangwei.mjs                    # 导出全部到 data/exports/
 *   node tools/export-shangwei.mjs --out D:\x\a.csv
 *   node tools/export-shangwei.mjs --ids 10001,10002   # 只导指定商品
 *   node tools/export-shangwei.mjs --report            # 只看字段覆盖率，不写文件
 *
 * 输出是 UTF-8（带 BOM）。上微后台要 GBK，转换用：
 *   pwsh:  $t=[IO.File]::ReadAllText($f,[Text.Encoding]::UTF8); [IO.File]::WriteAllText($g,$t,[Text.Encoding]::GetEncoding('GBK'))
 *
 * 列的取值来源（只认库里真实有的，缺就留空，绝不编造）:
 *   productId/title/price/priceMax/images/detailImgs/videos/skus/salesText/shop/appid
 */
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = 'D:\\huluwa_clone\\data';
const SRC = path.join(DATA_DIR, 'products.jsonl');
const OUT_DIR = path.join(DATA_DIR, 'exports');

// 与上微模板逐列一致（19 列，顺序不可改）
const HEAD = [
  '商品ID', '商品名称', '品牌', '分类', '库存',
  '团购价格', '单买价格', '商品主图', '商品轮播图', '商品详情图',
  '商品描述', '商品视频', '商品属性',
  'SKUID', 'SKU名称', 'SKU库存', 'SKU团购价格', 'SKU单买价格', 'SKU预览图',
];

const MULTI_SEP = ',';   // 轮播图/详情图/视频/属性 用逗号；SKU 系列用 |（与模板一致）
const SKU_SEP = '|';

/**
 * 把微信 CDN 地址变成「字符串以 .jpg/.mp4 结尾」的形式。
 *
 * 为什么必须这么做（实测，2026-10-23）：
 *   微信图片地址是 https://wst.wxapp.tc.qq.com/.../reserved/<32位ID>
 *   它本身返回 200 image/jpeg（390KB 真图），但**路径没有扩展名**。
 *   上微/抖店这类系统靠后缀识别文件类型，没有 .jpg 就判成"读不了"。
 *
 * 加后缀的实测结果：
 *   路径上加 .jpg（.../reserved/xxx.jpg）→ 400，签名被破坏
 *   末尾加 ?.jpg 或 &.jpg（当 query 用）→ 200，拿得到图，且字符串以 .jpg 结尾
 *
 * 所以：没有 ? 用 ?.jpg，已有 ? 用 &.jpg。
 */
function toPublicUrl(u, ext) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) return s;
  const e = ext || 'jpg';
  // 已经以 .jpg/.jpeg/.png/.mp4 结尾的不再重复加
  if (new RegExp('\\.' + e + '$', 'i').test(s)) return s;
  return s.includes('?') ? `${s}&.${e}` : `${s}?.${e}`;
}

const imgUrl = (u) => toPublicUrl(u, 'jpg');
const vidUrl = (u) => toPublicUrl(u, 'mp4');

// --trim：把超长字段压到常见电商后台能吃的长度（默认关）
// 上微这类后台常见限制：单字段 5000~10000 字符、单次导入几百条。
// 判定依据不是猜的：标准模板里各列最长只有几百字节，我们导出的 SKU名称 11KB、SKU预览图 11KB。
const TRIM = process.argv.includes('--trim');
const LIMIT = (() => {
  const i = process.argv.indexOf('--limit');
  if (i < 0) return 0;
  const n = Number(process.argv[i + 1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
})();
const TRIM_CAP = { img: 12, skuName: 2000, skuImg: 8 };  // 图片最多 12 张、SKU名称最多 2000 字、SKU预览图最多 8 张

function arg(name, def = null) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

function load() {
  if (!fs.existsSync(SRC)) throw new Error('找不到 ' + SRC);
  const rows = [];
  for (const line of fs.readFileSync(SRC, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* 跳过坏行 */ }
  }
  return rows;
}

const arr = (v) => (Array.isArray(v) ? v.filter((x) => x != null && String(x).trim() !== '') : []);
const s = (v) => (v == null ? '' : String(v).trim());
const num = (v) => {
  if (v == null || v === '') return '';
  const n = Number(String(v).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? String(n) : '';
};

/** 一套 SKU 数据 → 6 个 SKU 列（各自用 | 拼） */
function skuCols(skus) {
  const list = Array.isArray(skus) ? skus.filter((x) => x && typeof x === 'object') : [];
  if (!list.length) return { id: '', name: '', stock: '', gp: '', sp: '', img: '' };
  const pick = (keys) => {
    for (const k of keys) {
      if (list.some((x) => x[k] != null && x[k] !== '')) return list.map((x) => s(x[k]));
    }
    return list.map(() => '');
  };
  return {
    id: pick(['skuId', 'sku_id', 'id']).join(SKU_SEP),
    name: pick(['name', 'skuName', 'specText', 'title', 'spec']).join(SKU_SEP),
    stock: pick(['stock', '库存', 'quantity']).map(num).join(SKU_SEP),
    gp: pick(['price', 'groupPrice', '团购价']).map(num).join(SKU_SEP),
    sp: pick(['originPrice', 'marketPrice', '单买价', 'priceMax']).map(num).join(SKU_SEP),
    img: pick(['image', 'img', 'previewImg', 'thumb']).map(imgUrl).join(SKU_SEP),
  };
}

/** 商品属性：模板形态是「颜色:白,灰|尺码:M,L|材质:棉」 */
function attrText(r) {
  // 优先用库里已经算好的规格/属性文本（详情导入写的是 attrText）
  for (const k of ['attrText', 'saleAttrsText', 'attrsText', 'specText']) {
    if (r[k] && String(r[k]).trim()) return String(r[k]).trim();
  }
  const skus = Array.isArray(r.skus) ? r.skus : [];
  if (!skus.length) return '';
  // 退回：从 skus 的规格键名聚合
  const groups = new Map();
  for (const sku of skus) {
    const src = sku.attrs || sku.specs || sku.props;
    if (Array.isArray(src)) {
      for (const a of src) {
        const k = s(a.name || a.key || a.attrName);
        const v = s(a.value || a.val || a.attrValue);
        if (!k || !v) continue;
        if (!groups.has(k)) groups.set(k, new Set());
        groups.get(k).add(v);
      }
    }
  }
  return [...groups.entries()].map(([k, vs]) => k + ':' + [...vs].join(',')).join('|');
}

function toRow(r) {
  const imgs = arr(r.images);
  const det = arr(r.detailImgs);
  const vids = arr(r.videos);
  const sk = skuCols(r.skus);
  let row = [
    s(r.productId),           // 1 商品ID
    s(r.title),               // 2 商品名称
    s(r.brand),               // 3 品牌（库里没有就别填）
    // 4 分类：优先分类名，其次分类ID（详情数据里只有 catId，没有名称）
    s(r.category || r.cateName || (Array.isArray(r.categoryIds) ? r.categoryIds.join(',') : '')),
    num(r.stock),             // 5 库存
    num(r.price),             // 6 团购价格
    num(r.priceMax),          // 7 单买价格
    imgUrl(imgs[0] || ''),    // 8 商品主图
    imgs.map(imgUrl).join(MULTI_SEP),     // 9 商品轮播图
    det.map(imgUrl).join(MULTI_SEP),      // 10 商品详情图
    s(r.desc || r.description), // 11 商品描述
    vids.map(vidUrl).join(MULTI_SEP),     // 12 商品视频
    attrText(r),              // 13 商品属性
    sk.id, sk.name, sk.stock, sk.gp, sk.sp, sk.img, // 14-19
  ];
  if (TRIM) {
    // 图片列：只留前 N 张，避免单字段过大
    const capList = (v, n) => {
      const parts = String(v || '').split(MULTI_SEP).filter(Boolean);
      return parts.length > n ? parts.slice(0, n).join(MULTI_SEP) : v;
    };
    row[8] = capList(row[8], TRIM_CAP.img);
    row[9] = capList(row[9], TRIM_CAP.img);
    row[15] = capList(row[15], TRIM_CAP.img);
    row[18] = capList(row[18], TRIM_CAP.skuImg);
    // SKU名称按字符截断
    if (String(row[14]).length > TRIM_CAP.skuName) row[14] = String(row[14]).slice(0, TRIM_CAP.skuName);
  }
  return row;
}

function needQuote(v) {
  return /[",\r\n]/.test(v);
}
function cell(v) {
  const t = String(v == null ? '' : v);
  return needQuote(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
}

function writeCsv(rows, outPath) {
  const lines = [HEAD.map(cell).join(',')];
  for (const r of rows) lines.push(toRow(r).map(cell).join(','));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  // BOM 让 Excel 直接认 UTF-8；要 GBK 见文件头注释
  fs.writeFileSync(outPath, '\uFEFF' + lines.join('\r\n'), 'utf8');
  return lines.length - 1;
}

// ---------------- 主流程 ----------------
const all = load();
const idsArg = arg('ids');
let rows = all;
if (idsArg && typeof idsArg === 'string') {
  const want = new Set(idsArg.split(/[,，\s]+/).filter(Boolean));
  rows = all.filter((r) => want.has(String(r.productId)));
}
// --full-only：只导有完整数据的那些（详情图 + SKU 都在）—— 必须在 --limit 之前过滤
if (process.argv.includes('--full-only')) {
  rows = rows.filter((r) => arr(r.detailImgs).length && Array.isArray(r.skus) && r.skus.length);
}
// --limit：只导前 N 条（排查「是不是条数太多后台不收」用）
if (LIMIT && rows.length > LIMIT) rows = rows.slice(0, LIMIT);

// 字段覆盖率报告（每次运行都打，让人一眼看出这批量能不能用上微模板）
const stat = {
  有主图: rows.filter((r) => arr(r.images).length).length,
  有详情图: rows.filter((r) => arr(r.detailImgs).length).length,
  有视频: rows.filter((r) => arr(r.videos).length).length,
  有SKU: rows.filter((r) => Array.isArray(r.skus) && r.skus.length).length,
  有分类: rows.filter((r) => r.category || r.cateName || (Array.isArray(r.categoryIds) && r.categoryIds.length)).length,
  有品牌: rows.filter((r) => r.brand).length,
  有库存: rows.filter((r) => r.stock != null && r.stock !== '').length,
};
console.log(`商品总数: ${rows.length}`);
console.log('字段覆盖:', Object.entries(stat).map(([k, v]) => `${k} ${v}/${rows.length}`).join('  '));

if (process.argv.includes('--report')) {
  console.log('\n（--report 模式，未写文件）');
  process.exit(0);
}

const outArg = arg('out');
const stamp = new Date().toISOString().replace(/[-:T]/g, '').replace(/\./g, '').slice(0, 14);
const suffix = (TRIM ? '_trim' : '') + (LIMIT ? `_${LIMIT}条` : '');
const outPath = typeof outArg === 'string'
  ? outArg
  : path.join(OUT_DIR, `上微模板_${stamp}${suffix}.csv`);

const n = writeCsv(rows, outPath);
console.log(`\n已写出 ${n} 行 × 19 列 → ${outPath}`);

// 缺列提醒：这三列在微信小店列表接口里根本没有，只有详情页才有
const miss = [];
if (stat.有详情图 === 0) miss.push('商品详情图');
if (stat.有视频 === 0) miss.push('商品视频');
if (stat.有SKU === 0) miss.push('SKU 系列(14-19 列)');
if (miss.length) {
  console.log(`\n⚠ 这几列本批全空：${miss.join(' / ')}`);
  console.log('  原因：它们只存在于商品【详情页】的原始数据（headVideoInfo / detailImgs / skuList），');
  console.log('        列表页接口（GetProductFirstScreen，50 字段）不返回。');
  console.log('  解决：微信里打开商品详情页 → 跑 /collect/product → 再回来导一次。');
}
