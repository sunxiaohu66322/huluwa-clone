#!/usr/bin/env node
/**
 * 生成本机版上微模板：图片/视频地址换成本地文件路径，商品ID与SKU ID 重新按顺序编号。
 *
 * 与 export-shangwei.mjs 的区别：
 *   那个导的是「云端地址」，给别人上货用；
 *   这个导的是「本机路径」，给你自己核对图片用。
 *
 * 用法：
 *   node tools\make-local-template.mjs
 *   node tools\make-local-template.mjs --out D:\x\本机模板.csv
 *   node tools\make-local-template.mjs --stub            # 下载还没跑完时用：只写计划路径，不检查文件是否存在
 *   node tools\make-local-template.mjs --sep "、"        # 自定义多值分隔符（默认 ;）
 *
 * 规则（按主人 2026-10-23 要求）：
 *   - 商品ID / SKU ID 一律重新编号，按顺序从 1 开始，不沿用别人的 ID
 *   - SKU 名称内的多个规格用分隔符连接（默认「;」），不再靠空格
 *   - 图片列写成本机相对路径（downloads/<原ID>/main/01.jpg 这类），路径里用 / 以便跨工具
 *   - 下载失败的图，该位置写 __缺图__，并在报告里列出，不填空冒充
 *   - 编号映射单独存 id-map.json，便于和原始数据对账
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'D:\\huluwa_clone';
const LIB = path.join(ROOT, 'data', 'products.jsonl');
const DL = path.join(ROOT, 'downloads');
const STUB = process.argv.includes('--stub');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const SEP = typeof arg('sep', ';') === 'string' ? arg('sep', ';') : ';';
const OUT = typeof arg('out', null) === 'string'
  ? arg('out')
  : path.join(ROOT, 'data', 'exports', `本机模板_${new Date().toISOString().replace(/[-:T]/g, '').replace(/\./g, '').slice(0, 14)}.csv`);

const HEAD = [
  '商品ID', '商品名称', '品牌', '分类', '库存',
  '团购价格', '单买价格', '商品主图', '商品轮播图', '商品详情图',
  '商品描述', '商品视频', '商品属性',
  'SKUID', 'SKU名称', 'SKU库存', 'SKU团购价格', 'SKU单买价格', 'SKU预览图',
];

const s = (v) => (v == null ? '' : String(v).trim());
const num = (v) => {
  if (v == null || v === '') return '';
  const n = Number(String(v).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? String(n) : '';
};

function loadProducts() {
  const rows = [];
  for (const line of fs.readFileSync(LIB, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* 坏行 */ }
  }
  return rows;
}

/** 商品的下载清单：优先读 _index.json，没有就按约定路径猜 */
function localFiles(pid) {
  const dir = path.join(DL, pid);
  const idxFile = path.join(dir, '_index.json');
  if (fs.existsSync(idxFile)) {
    try {
      const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
      const rel = (arr) => (arr || []).map((f) => `downloads/${pid}/${f}`);
      return { main: rel(idx.main), detail: rel(idx.detail), sku: rel(idx.sku), video: rel(idx.video), known: true };
    } catch { /* 落到猜 */ }
  }
  const listDir = (sub) => {
    const d = path.join(dir, sub);
    if (!fs.existsSync(d)) return [];
    return fs.readdirSync(d).filter((f) => /\.(jpg|jpeg|png|webp|mp4)$/i.test(f)).sort()
      .map((f) => `downloads/${pid}/${sub}/${f}`);
  };
  return { main: listDir('main'), detail: listDir('detail'), sku: listDir('sku'), video: listDir('video'), known: false };
}

/** 文件真实存在？stub 模式下不检查 */
function exists(relPath) {
  if (STUB) return true;
  return fs.existsSync(path.join(ROOT, relPath.replace(/\//g, path.sep)));
}

const MISS = '__缺图__';

/** 拼本机路径；expect=true 表示「库里本来有这张图」——
 *  有数据但下载缺了 → 写 __缺图__ 让人看见；库里本来就没有 → 留空，不算缺 */
function joinLocal(list, expect) {
  const ok = list.filter(exists);
  if (ok.length) return ok.map(toAbs).join(SEP);
  return expect ? MISS : '';
}

function attrText(r) {
  for (const k of ['attrText', 'saleAttrsText', 'attrsText', 'specText']) {
    if (r[k] && String(r[k]).trim()) return String(r[k]).trim();
  }
  const skus = Array.isArray(r.skus) ? r.skus : [];
  const groups = new Map();
  for (const sku of skus) {
    const src = sku.attrs || sku.specs || sku.props;
    if (!Array.isArray(src)) continue;
    for (const a of src) {
      const k = s(a.name || a.key);
      const v = s(a.value || a.val);
      if (!k || !v) continue;
      if (!groups.has(k)) groups.set(k, new Set());
      groups.get(k).add(v);
    }
  }
  return [...groups.entries()].map(([k, vs]) => k + ':' + [...vs].join(',')).join('|');
}

/** SKU 名称：把「颜色:米白 规格:10升背包」这种空格分隔改成统一分隔符 */
function skuName(raw) {
  const t = s(raw);
  if (!t) return '';
  // 已经是 ; 或 | 分隔的不动
  if (t.includes(';') || t.includes('|')) return t;
  // 「键:值 键:值」→ 键:值;键:值
  return t.replace(/\s+(?=[^\s:]{1,12}:)/g, SEP);
}

// ---------------- 主流程 ----------------
const products = loadProducts();
const idMap = [];
const warnings = [];
let seq = 1;

/** 相对路径 → 绝对路径（Windows 用反斜杠，Excel/WPS 里能直接点开） */
function toAbs(relPath) {
  const abs = path.join(ROOT, relPath.replace(/\//g, path.sep));
  return USE_ABS ? abs : relPath;
}
const USE_ABS = !process.argv.includes('--rel');   // 默认绝对路径

const lines = [HEAD.join(',')];

for (const r of products) {
  const origId = String(r.productId);
  const newId = String(seq++);
  const local = localFiles(origId);
  const hasAny = local.main.length || local.detail.length || local.sku.length || local.video.length;
  if (!hasAny) warnings.push({ productId: origId, note: '本机无任何下载文件' });

  const skus = Array.isArray(r.skus) ? r.skus : [];
  const skuIdMap = skus.map((x, i) => ({ orig: s(x.skuId), neu: `${newId}-${i + 1}` }));
  idMap.push({ newProductId: newId, origProductId: origId, skus: skuIdMap });

  const row = [
    newId,                                            // 1
    s(r.title),                                       // 2
    s(r.brand),                                       // 3
    s((Array.isArray(r.categoryIds) && r.categoryIds.join(',')) || r.category || ''), // 4
    num(r.stock),                                     // 5
    num(r.price),                                     // 6
    num(r.priceMax),                                  // 7
    local.main[0] && exists(local.main[0]) ? toAbs(local.main[0]) : ((r.images || []).length ? MISS : ''),   // 8 主图
    joinLocal(local.main, (r.images || []).length > 0),        // 9 轮播图（全部主图）
    joinLocal(local.detail, (r.detailImgs || []).length > 0),  // 10 详情图
    s(r.desc),                                        // 11
    local.video.length && exists(local.video[0]) ? local.video.map(toAbs).join(SEP) : '', // 12 视频
    attrText(r),                                      // 13
    skuIdMap.map((x) => x.neu).join('|'),             // 14 SKUID（新编号）
    skus.map((x) => skuName(x.name)).join('|'),       // 15 SKU名称（统一分隔符）
    skus.map((x) => num(x.stock)).join('|'),          // 16 SKU库存
    skus.map((x) => num(x.price)).join('|'),          // 17
    skus.map((x) => num(x.originPrice)).join('|'),    // 18
    (local.sku.length ? local.sku.map(toAbs) : []).join('|'),    // 19 SKU预览图
  ];

  lines.push(row.map((v) => {
    const t = String(v == null ? '' : v);
    return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }).join(','));
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, '\uFEFF' + lines.join('\r\n'), 'utf8');

const mapFile = OUT.replace(/\.csv$/, '_id映射.json');
fs.writeFileSync(mapFile, JSON.stringify(idMap, null, 1), 'utf8');

// GBK 版
const gbkPath = OUT.replace(/\.csv$/, '_GBK.csv');

console.log(`已写出 ${lines.length - 1} 行 × ${HEAD.length} 列`);
console.log(`本机模板: ${OUT}`);
console.log(`编号映射: ${mapFile}`);
if (!STUB) {
  const miss = lines.slice(1).filter((l) => l.includes(MISS)).length;
  console.log(`缺图行数: ${miss}（下载还没跑完就再用 --stub，或等下载结束重跑）`);
}
if (warnings.length) console.log(`无任何下载文件的商品: ${warnings.length} 个`);

// 顺手转一份 GBK（用 Node 内置做不了 GBK，交给 PowerShell 后处理；这里只提示）
console.log(`\n转 GBK（需要时执行）:`);
console.log(`  $t=[IO.File]::ReadAllText('${OUT}',[Text.Encoding]::UTF8); [IO.File]::WriteAllText('${gbkPath}',$t,[Text.Encoding]::GetEncoding('GBK'))`);
