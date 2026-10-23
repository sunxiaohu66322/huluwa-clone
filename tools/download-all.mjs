#!/usr/bin/env node
/**
 * 全量下载器：把库里所有商品的图片与视频下到本机。
 *
 * 产物结构：
 *   <out>/<productId>/
 *       main/   主图 1.jpg, 2.jpg …
 *       detail/ 详情图 1.jpg …
 *       sku/    SKU 图 1.jpg …（与 skus 数组下标对应）
 *       video/  视频.mp4（链接通常已过期，下了就是下了，下不到会记在 _missing.json）
 *       _index.json  这个商品下成功的清单（给卡片页面和本机模板用）
 *
 * 用法：
 *   node tools\download-all.mjs --report                 只看要下多少，不动手
 *   node tools\download-all.mjs                          全量下载
 *   node tools\download-all.mjs --limit 20               只下前 20 个商品
 *   node tools\download-all.mjs --only images            只下图
 *   node tools\download-all.mjs --only videos            只下视频
 *   node tools\download-all.mjs --concurrency 8          并发数（默认 6）
 *   node tools\download-all.mjs --ids 10001,10002        指定商品
 *
 * 特性：
 *   - 已存在的文件直接跳过（可反复跑、断点续传）
 *   - 图片自动加 imageView2 缩略参数（800 宽），省流量的同时够看
 *   - 失败重试 2 次，最终失败记入 _missing.json，不中断整体
 *   - 每 20 个商品打印一次进度
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'D:\\huluwa_clone';
const LIB = path.join(ROOT, 'data', 'products.jsonl');
const OUT = (() => {
  const i = process.argv.indexOf('--out');
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : path.join(ROOT, 'downloads');
})();

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const ONLY = arg('only', 'all');           // all | images | videos
const LIMIT = Number(arg('limit', 0)) || 0;
const CONC = Number(arg('concurrency', 6)) || 6;
const REPORT = process.argv.includes('--report');
const IDS = arg('ids', null);

const THUMB = '?imageView2/1/w/800/q/85';

function loadProducts() {
  const rows = [];
  for (const line of fs.readFileSync(LIB, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* 坏行跳过 */ }
  }
  if (typeof IDS === 'string') {
    const want = new Set(IDS.split(/[,，\s]+/).filter(Boolean));
    return rows.filter((r) => want.has(String(r.productId)));
  }
  return LIMIT ? rows.slice(0, LIMIT) : rows;
}

function safeName(s) {
  return String(s).replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
}

/** 给图片 URL 加缩略参数（已有 ? 就不重复加） */
function thumbUrl(u) {
  const s = String(u || '').trim();
  if (!s.startsWith('http')) return '';
  if (s.includes('imageView2')) return s;
  return s + THUMB;
}

async function fetchToFile(url, dest, timeoutMs = 45000) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 512) return { ok: true, skipped: true };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) {
        if (attempt === 2) return { ok: false, error: 'HTTP ' + r.status };
        await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
        continue;
      }
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 512) {
        if (attempt === 2) return { ok: false, error: 'too small ' + buf.length };
        await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
        continue;
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      return { ok: true, bytes: buf.length };
    } catch (e) {
      if (attempt === 2) return { ok: false, error: String(e.message || e).slice(0, 80) };
      await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
    }
  }
  return { ok: false, error: 'unknown' };
}

/** 简单并发池 */
async function pool(items, worker, conc) {
  let i = 0;
  const results = new Array(items.length);
  const runners = Array.from({ length: Math.min(conc, items.length || 1) }, async () => {
    while (true) {
      const idx = i++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

// ---------------- 主流程 ----------------
const products = loadProducts();
console.log(`商品 ${products.length} 个，输出到 ${OUT}`);
console.log(`模式: ${ONLY}  并发: ${CONC}`);

if (REPORT) {
  let imgs = 0, vids = 0, vidsAlive = 0;
  for (const p of products) {
    imgs += (p.images || []).length + (p.detailImgs || []).length + (p.skus || []).filter((s) => s.image).length;
    vids += (p.videos || []).length;
  }
  console.log(`\n图片共 ${imgs} 张（主图+详情图+SKU图）`);
  console.log(`视频共 ${vids} 条`);
  // 抽查 20 个视频链接是否还活着
  const sample = products.flatMap((p) => p.videos || []).slice(0, 20);
  for (const u of sample) {
    try {
      const r = await fetch(u, { method: 'HEAD', signal: AbortSignal.timeout(8000) });
      if (r.ok) vidsAlive++;
    } catch { /* 过期 */ }
  }
  console.log(`视频抽检 ${sample.length} 条，仍有效 ${vidsAlive} 条（其余签名已过期）`);
  console.log('\n（--report 模式，未下载）');
  process.exit(0);
}

const stat = { imgOk: 0, imgSkip: 0, imgFail: 0, vidOk: 0, vidFail: 0 };
const missing = [];
let done = 0;

for (const p of products) {
  const pid = safeName(p.productId);
  const dir = path.join(OUT, pid);
  const index = { productId: p.productId, title: p.title, main: [], detail: [], sku: [], video: [], missing: [] };

  // ---- 图片 ----
  if (ONLY === 'all' || ONLY === 'images') {
    const tasks = [];
    (p.images || []).forEach((u, i) => tasks.push({ kind: 'main', url: thumbUrl(u), name: `main/${String(i + 1).padStart(2, '0')}.jpg` }));
    (p.detailImgs || []).forEach((u, i) => tasks.push({ kind: 'detail', url: thumbUrl(u), name: `detail/${String(i + 1).padStart(3, '0')}.jpg` }));
    (p.skus || []).forEach((s, i) => { if (s.image) tasks.push({ kind: 'sku', url: thumbUrl(s.image), name: `sku/${String(i + 1).padStart(3, '0')}.jpg` }); });

    await pool(tasks, async (t) => {
      const dest = path.join(dir, t.name);
      const r = await fetchToFile(t.url, dest);
      if (r.ok) {
        stat.imgOk++;
        if (r.skipped) stat.imgSkip++;
        index[t.kind].push(t.name.replace(/\\/g, '/'));
      } else {
        stat.imgFail++;
        index.missing.push({ kind: t.kind, url: t.url, error: r.error });
        missing.push({ productId: p.productId, kind: t.kind, url: t.url, error: r.error });
      }
    }, CONC);
  }

  // ---- 视频 ----
  if (ONLY === 'all' || ONLY === 'videos') {
    await pool((p.videos || []).map((u, i) => ({ url: u, name: `video/${i + 1}.mp4` })), async (t) => {
      const dest = path.join(dir, t.name);
      const r = await fetchToFile(t.url, dest, 90000);
      if (r.ok) { stat.vidOk++; index.video.push(t.name); }
      else { stat.vidFail++; index.missing.push({ kind: 'video', url: t.url, error: r.error }); missing.push({ productId: p.productId, kind: 'video', url: t.url, error: r.error }); }
    }, Math.min(3, CONC));
  }

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '_index.json'), JSON.stringify(index, null, 1), 'utf8');

  done++;
  if (done % 20 === 0 || done === products.length) {
    console.log(`[${done}/${products.length}] 图片 ok=${stat.imgOk}(跳过${stat.imgSkip}) 失败=${stat.imgFail} | 视频 ok=${stat.vidOk} 失败=${stat.vidFail}`);
  }
}

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, '_missing.json'), JSON.stringify(missing, null, 1), 'utf8');

console.log('\n=== 汇总 ===');
console.log(`图片: 成功 ${stat.imgOk}（其中已存在跳过 ${stat.imgSkip}），失败 ${stat.imgFail}`);
console.log(`视频: 成功 ${stat.vidOk}，失败 ${stat.vidFail}`);
console.log(`失败清单: ${path.join(OUT, '_missing.json')}`);
console.log(`输出目录: ${OUT}`);
