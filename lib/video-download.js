'use strict';
/**
 * 视频/图片「采到即下」模块
 *
 * 为什么必须现在就下（实测三次，规律稳定）：
 *   微信视频 snssvpdownload 链接带 wdis_t 签名时间戳，有效期约 12 小时。
 *   过期后 HEAD 返回 400，文件永远拿不到。库里 19 个历史视频地址已全部 400。
 *   图片 snscosdownload 长期有效，但也一并下，节省以后重复请求。
 *
 * 用法：
 *   库内调用： const vd = require('./lib/video-download'); await vd.downloadForProduct(rec);
 *   命令行：  node lib/video-download.js --id 10001314901341
 *             node lib/video-download.js --all-missing
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DL = path.join(ROOT, 'downloads');

/** 微信地址加扩展名（服务器按后缀认类型；路径上加会被签名拒绝，只能当 query 用） */
function withExt(u, ext) {
  const s = String(u || '').trim();
  if (!/^https?:\/\//i.test(s)) return '';
  if (new RegExp('\\.' + ext + '$', 'i').test(s)) return s;
  return s.includes('?') ? `${s}&.${ext}` : `${s}?.${ext}`;
}

const pad = (n, w = 3) => String(n).padStart(w, '0');

async function fetchToFile(url, file, timeoutMs = 60000) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file) && fs.statSync(file).size > 1024) {
      return { ok: true, skipped: true, size: fs.statSync(file).size };
    }
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return { ok: false, status: r.status };
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 1024) return { ok: false, status: r.status, reason: 'too-small', size: buf.length };
    fs.writeFileSync(file, buf);
    return { ok: true, size: buf.length };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

/**
 * 下载单商品的图片与视频
 * @param {object} rec 库记录（需要 productId / images / detailImgs / skus / videos）
 * @returns {Promise<{productId, images:number, videos:number, failed:Array}>}
 */
async function downloadForProduct(rec) {
  const id = String(rec.productId || '').trim();
  if (!id) return { productId: '', images: 0, videos: 0, failed: [] };
  const base = path.join(DL, id);
  const failed = [];
  let imgOk = 0, vidOk = 0;

  const imgList = [];
  (rec.images || []).forEach((u, i) => imgList.push({ url: u, file: path.join(base, 'main', pad(i + 1) + '.jpg') }));
  (rec.detailImgs || []).forEach((u, i) => imgList.push({ url: u, file: path.join(base, 'detail', pad(i + 1) + '.jpg') }));
  (rec.skus || []).forEach((s, i) => {
    if (s && s.image) imgList.push({ url: s.image, file: path.join(base, 'sku', pad(i + 1) + '.jpg') });
  });

  for (const it of imgList) {
    const r = await fetchToFile(withExt(it.url, 'jpg'), it.file);
    if (r.ok) imgOk++;
    else failed.push({ type: 'image', url: it.url, ...r });
  }

  // 视频：优先原 URL（带签名），接口过期就记下来
  for (let i = 0; i < (rec.videos || []).length; i++) {
    const u = rec.videos[i];
    const file = path.join(base, 'video', pad(i + 1) + '.mp4');
    const r = await fetchToFile(u, file, 180000);
    if (r.ok) vidOk++;
    else failed.push({ type: 'video', url: u, ...r });
  }

  return { productId: id, images: imgOk, videos: vidOk, failed };
}

/** 判断链接是否已过期（解 wdis_t） */
function expiresAt(url) {
  const m = String(url || '').match(/[?&]wdis_t=(\d+)/);
  if (!m) return null;
  return new Date(Number(m[1]) * 1000);
}
function isExpired(url) {
  const t = expiresAt(url);
  return t ? t.getTime() < Date.now() : false;
}

function loadLib() {
  const f = path.join(ROOT, 'data', 'products.jsonl');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

async function main() {
  const argv = process.argv;
  const idIdx = argv.indexOf('--id');
  if (idIdx > 0) {
    const id = argv[idIdx + 1];
    const rec = loadLib().find((r) => String(r.productId) === String(id));
    if (!rec) { console.log('库里没有这个商品'); return; }
    const r = await downloadForProduct(rec);
    console.log(`图片 ${r.images} 张，视频 ${r.videos} 条，失败 ${r.failed.length}`);
    r.failed.slice(0, 5).forEach((f) => console.log('  失败:', f.type, f.status || f.error));
    return;
  }

  if (argv.includes('--check-videos')) {
    const recs = loadLib();
    const withV = recs.filter((r) => Array.isArray(r.videos) && r.videos.length);
    console.log(`带视频 ${withV.length} 条`);
    let alive = 0, dead = 0;
    for (const r of withV) {
      for (const u of r.videos) {
        if (isExpired(u)) dead++;
        else alive++;
      }
    }
    console.log(`未过期 ${alive} 条 / 已过期 ${dead} 条`);
    if (withV.length) {
      const t = expiresAt(withV[0].videos[0]);
      console.log(`样例过期时间：${t ? t.toLocaleString('zh-CN') : '无签名'}`);
    }
    return;
  }

  console.log('用法：node lib/video-download.js --id <商品ID> | --check-videos');
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });

module.exports = { downloadForProduct, withExt, expiresAt, isExpired, fetchToFile };
