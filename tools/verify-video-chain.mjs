#!/usr/bin/env node
/**
 * 视频链路端到端验证（离线，不写生产库）
 *
 * 目的：证明「raw 里有 headVideoInfo → 解析 → 落盘 videoUrls 非空」这条链是通的。
 * 不证明「能从小程序采到视频」—— 那需要小程序连着，是数据源问题，不是链路问题。
 *
 * 用法:
 *   node tools/verify-video-chain.mjs                  # 用 test/mock_detail.json
 *   node tools/verify-video-chain.mjs --file <路径>    # 用指定 raw 文件
 *   node tools/verify-video-chain.mjs --dir <目录>     # 批量跑目录下所有 json
 *
 * 输出写到 data/exports/_fixture-verify/ ，绝不碰 data/products.jsonl。
 * 每条都打 source=fixture 标记，验收报告里必须如实说明这是夹具不是真实采集。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { normalizeProduct } = require('../lib/parse.js');
const { extractVideoUrls } = require('../lib/video.js');

const ROOT = 'D:\\huluwa_clone';
const OUT_DIR = path.join(ROOT, 'data', 'exports', '_fixture-verify');

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return null;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

function collectFiles() {
  const dir = arg('dir');
  if (typeof dir === 'string') {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => path.join(dir, f));
  }
  const one = arg('file');
  if (typeof one === 'string') return [one];
  return [path.join(ROOT, 'test', 'mock_detail.json')];
}

const files = collectFiles();
if (!files.length) { console.log('没找到任何 json'); process.exit(1); }

fs.mkdirSync(OUT_DIR, { recursive: true });

let ok = 0, noVid = 0, bad = 0;
const written = [];

for (const f of files) {
  if (!fs.existsSync(f)) { console.log(`跳过（不存在）: ${f}`); bad++; continue; }
  let raw;
  try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { console.log(`跳过（解析失败）: ${path.basename(f)} — ${e.message}`); bad++; continue; }

  // 有些落盘文件外面还包了一层 { raw: ... } 或 { data: ... }
  const node = raw.raw || raw.data || raw;

  const v = extractVideoUrls(node);
  const rec = normalizeProduct(node, 'detail');

  // 模拟 store.upsertProduct 会拿到的字段（与 lib/store.js 的键名一致）
  const persisted = {
    productId: rec.product_id,
    title: rec.title,
    price: rec.price_min,
    priceMax: rec.price_max,
    images: rec.images,
    detailImgs: Array.isArray(node.detailImgs)
      ? node.detailImgs.map((x) => (typeof x === 'string' ? x : x && (x.url || x.src))).filter(Boolean)
      : [],
    skus: rec.skus,
    videoCount: rec.video_count,
    videos: rec.video_urls,
    source: 'fixture',
    capturedAt: new Date().toISOString(),
    note: 'FIXTURE 数据，用于验证解析链路，不是真实采集结果',
  };

  const name = path.basename(f, '.json');
  const out = path.join(OUT_DIR, `verify-${name}.jsonl`);
  fs.writeFileSync(out, JSON.stringify(persisted) + '\n', 'utf8');
  written.push(out);

  const pass = Array.isArray(persisted.videos) && persisted.videos.length > 0;
  if (pass) ok++; else noVid++;

  console.log(`\n--- ${path.basename(f)} ---`);
  console.log(`  productId   : ${persisted.productId || '(空)'}`);
  console.log(`  title       : ${String(persisted.title || '').slice(0, 40)}`);
  console.log(`  视频条数    : ${persisted.videoCount}  ${pass ? '✅ 非空' : '⚠ 为空'}`);
  console.log(`  详情图条数  : ${persisted.detailImgs.length}`);
  console.log(`  SKU 条数    : ${persisted.skus.length}`);
  if (pass) {
    persisted.videos.slice(0, 3).forEach((u, i) => console.log(`    [${i + 1}] ${u.slice(0, 90)}`));
  }
  console.log(`  落盘        : ${out}`);
}

console.log('\n================ 汇总 ================');
console.log(`跑 ${files.length} 个样本：视频非空 ${ok}，视频为空 ${noVid}，失败 ${bad}`);
console.log(`产物目录：${OUT_DIR}`);
console.log('\n⚠ 这是 FIXTURE 验证：证明「有 headVideoInfo 就能解析并落盘」，');
console.log('  不代表能从小程序采到视频。真实采集需要小程序连着（attached > 0）。');

process.exit(bad > 0 ? 1 : 0);
