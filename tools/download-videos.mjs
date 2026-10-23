#!/usr/bin/env node
/**
 * 把库里的视频 URL 立刻下载成本地 mp4 —— 解决「链接过几个小时就 400」的根本问题。
 *
 * 背景（实测）：微信 CDN 的 snssvpdownload 链带 wdis_t 过期时间戳，
 *   有效期内 GET 返回 200 + video/mp4；过期后一律 400。
 *   所以采集到 URL 的当次就必须下载，只存 URL 等于没存。
 *
 * 用法:
 *   node tools/download-videos.mjs                 # 下载库里所有还没下过的视频
 *   node tools/download-videos.mjs --all           # 连已下过的也重试
 *   node tools/download-videos.mjs --ids 10001,10002
 *   node tools/download-videos.mjs --out <目录>     # 默认 D:\huluwa_clone\data\media\videos
 *
 * 结果写回 products.jsonl 的 videoFiles 字段（成功的本地路径），失败记 videoExpired=true。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'D:\\huluwa_clone';
const LIB = path.join(ROOT, 'data', 'products.jsonl');
const argOf = (n) => {
  const i = process.argv.indexOf('--' + n);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
};
const OUT = argOf('out') || path.join(ROOT, 'data', 'media', 'videos');
const ALL = process.argv.includes('--all');
const IDS = argOf('ids');

fs.mkdirSync(OUT, { recursive: true });

const lines = fs.readFileSync(LIB, 'utf8').split(/\r?\n/).filter(Boolean);
const recs = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

const wantIds = IDS ? new Set(IDS.split(/[,，\s]+/).filter(Boolean)) : null;

/** 从 URL 里取出 wdis_t，判断是否已过期 */
function expiryOf(u) {
  const m = /[?&]wdis_t=(\d+)/.exec(u);
  if (!m) return null;
  return Number(m[1]) * 1000;
}

async function download(url, dest) {
  const ctl = AbortSignal.timeout(120000);
  const r = await fetch(url, { signal: ctl });
  if (!r.ok) return { ok: false, status: r.status };
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 1000) return { ok: false, status: r.status, note: 'too small' };
  // 校验 mp4 头：前 4 字节是 box 长度，5-8 是 ftyp
  const head = buf.subarray(4, 8).toString('ascii');
  if (head !== 'ftyp') return { ok: false, status: r.status, note: 'not mp4: ' + head };
  fs.writeFileSync(dest, buf);
  return { ok: true, status: r.status, size: buf.length };
}

const targets = recs.filter((r) => {
  if (!Array.isArray(r.videos) || !r.videos.length) return false;
  if (wantIds && !wantIds.has(String(r.productId))) return false;
  if (!ALL && Array.isArray(r.videoFiles) && r.videoFiles.length) return false;
  return true;
});

console.log(`待处理 ${targets.length} 件商品，输出目录 ${OUT}\n`);

let okCount = 0, expired = 0, failed = 0, filesGot = 0;
const now = Date.now();

for (const r of targets) {
  r.videoFiles = Array.isArray(r.videoFiles) ? r.videoFiles : [];
  let got = 0;
  for (let i = 0; i < r.videos.length; i++) {
    const u = r.videos[i];
    const exp = expiryOf(u);
    const tag = exp ? (exp < now ? '已过期' : `剩${Math.round((exp - now) / 3600000)}h`) : '无时间戳';
    const name = `${r.productId}_${i + 1}.mp4`;
    const dest = path.join(OUT, name);

    if (exp && exp < now) {
      console.log(`  ${r.productId} [${i + 1}] ${tag} → 跳过`);
      expired++;
      continue;
    }

    try {
      const res = await download(u, dest);
      if (res.ok) {
        got++;
        okCount++;
        filesGot++;
        r.videoFiles[i] = dest;
        console.log(`  ${r.productId} [${i + 1}] ${tag} → OK ${(res.size / 1048576).toFixed(2)}MB`);
      } else {
        failed++;
        console.log(`  ${r.productId} [${i + 1}] ${tag} → HTTP ${res.status} ${res.note || ''}`);
      }
    } catch (e) {
      failed++;
      console.log(`  ${r.productId} [${i + 1}] ${tag} → ERR ${String(e.message).slice(0, 60)}`);
    }
  }
  r.videoFiles = r.videoFiles.filter(Boolean);
  if (r.videoFiles.length) r.videoExpired = false;
  else if (r.videos.length) r.videoExpired = true;
}

if (targets.length) {
  const bak = LIB + '.bak-视频下载-' + new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
  fs.copyFileSync(LIB, bak);
  fs.writeFileSync(LIB, recs.map((o) => JSON.stringify(o)).join('\n') + '\n', 'utf8');
  console.log(`\n库已更新（备份 ${path.basename(bak)}）`);
}

console.log('\n=========== 汇总 ===========');
console.log(`成功下载 ${filesGot} 个文件 · 跳过过期 ${expired} · 失败 ${failed}`);
const totalFiles = recs.reduce((a, r) => a + (Array.isArray(r.videoFiles) ? r.videoFiles.length : 0), 0);
console.log(`全库已有本地视频文件 ${totalFiles} 个`);
if (filesGot) console.log(`目录：${OUT}`);

// 提醒：还有多少带 URL 但没文件的（=过期了只能重采）
const urlNoFile = recs.filter((r) => Array.isArray(r.videos) && r.videos.length && !(Array.isArray(r.videoFiles) && r.videoFiles.length)).length;
if (urlNoFile) {
  console.log(`\n⚠ 还有 ${urlNoFile} 件商品只有 URL 没有本地文件（链接已过期，需重新采集才能拿到新链接）`);
}
