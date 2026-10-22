#!/usr/bin/env node
/**
 * 视频/详情图补采守护 —— 等小程序连上就自动补，人不用守着。
 *
 * 背景（实证）：
 *   列表页接口 GetProductFirstScreen（50 字段）不带视频/详情图/SKU；
 *   只有 /collect/product（详情）会把原始数据落成文件，里面才有 headVideoInfo。
 *   而 /collect/product 需要小程序连着（attached > 0）。
 *
 * 用法:
 *   node tools/watch-and-collect.mjs                 # 等连上后补前 50 件（默认）
 *   node tools/watch-and-collect.mjs --limit 200     # 补 200 件
 *   node tools/watch-and-collect.mjs --ids 10001,10002
 *   node tools/watch-and-collect.mjs --interval 5000 # 轮询间隔（毫秒）
 *   node tools/watch-and-collect.mjs --deadline 3600 # 最多等多久（秒），到点自己退
 *
 * 行为:
 *   1. 每 interval 查一次 /api/status 的 attach.attached；
 *   2. 一旦 >0，挑选库里「还没有视频/详情图」的商品，逐个 POST /collect/product；
 *   3. 每件之间 sleep --gap（默认 2.5s，模拟人节奏，别把小程序打死）；
 *   4. 全程写 logs/watch-collect.log，随时可查；
 *   5. 小程序中途断开就暂停等它重连，不报错退出。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'D:\\huluwa_clone';
const SRV = 'http://127.0.0.1:18802';
const LOG_DIR = path.join(ROOT, 'logs');
const LOG = path.join(LOG_DIR, 'watch-collect.log');

const argv = process.argv;
function arg(name, def) {
  const i = argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const LIMIT = Number(arg('limit', 50)) || 50;
const INTERVAL = Number(arg('interval', 5000)) || 5000;
const DEADLINE = Number(arg('deadline', 7200)) || 7200; // 秒
const GAP = Number(arg('gap', 2500)) || 2500;
const IDS = arg('ids', null);

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(LOG, line + '\r\n');
  } catch { /* 日志写不进去不影响主流程 */ }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getStatus() {
  try {
    const r = await fetch(`${SRV}/api/status`, { signal: AbortSignal.timeout(6000) });
    return await r.json();
  } catch {
    return null;
  }
}

function loadQueue() {
  // 优先用指定 id；否则挑「缺视频/缺详情图」的
  if (typeof IDS === 'string') return IDS.split(/[,，\s]+/).filter(Boolean).map(String);
  const src = path.join(ROOT, 'data', 'products.jsonl');
  if (!fs.existsSync(src)) return [];
  const want = [];
  for (const line of fs.readFileSync(src, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const noVid = !(Array.isArray(o.videos) && o.videos.length);
    const noDet = !(Array.isArray(o.detailImgs) && o.detailImgs.length);
    if (noVid || noDet) want.push(String(o.productId));
  }
  // 去重保序
  return [...new Set(want)];
}

async function collectOne(id) {
  try {
    const r = await fetch(`${SRV}/api/collect/product`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
      signal: AbortSignal.timeout(120000),
    });
    const j = await r.json();
    return j;
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

async function main() {
  log(`守护启动 limit=${LIMIT} interval=${INTERVAL}ms deadline=${DEADLINE}s gap=${GAP}ms`);
  const t0 = Date.now();
  let queue = null;
  let done = 0, okVid = 0, fail = 0;

  while (true) {
    if ((Date.now() - t0) / 1000 > DEADLINE) {
      log(`到点退出（${DEADLINE}s）。本轮到：处理 ${done} 件，拿到视频 ${okVid} 件，失败 ${fail} 件`);
      return;
    }

    const st = await getStatus();
    if (!st) { await sleep(INTERVAL); continue; }

    const attached = st?.engine?.attach?.attached || 0;
    if (attached <= 0) {
      log('小程序未连接，继续等…（在微信里打开商品页即可）');
      await sleep(INTERVAL);
      continue;
    }

    if (!queue) {
      queue = loadQueue().slice(0, LIMIT);
      log(`小程序已连接（attached=${attached}），本次排队 ${queue.length} 件`);
      if (!queue.length) { log('队列空，退出'); return; }
    }

    const id = queue.shift();
    done++;
    const r = await collectOne(id);
    const vids = r?.saved?.[0]?.videos ?? (Array.isArray(r?.videos) ? r.videos.length : 0);
    if (r && r.ok !== false) {
      if (Number(vids) > 0) { okVid++; log(`OK  ${id}  视频 ${vids} 条`); }
      else log(`OK  ${id}  无视频（该商品可能确实没视频）`);
    } else {
      fail++;
      log(`FAIL ${id}  ${JSON.stringify(r).slice(0, 200)}`);
      // 断线类失败：把 id 塞回去，等重连再试
      if (/attach|appservice|not.?found|断/i.test(JSON.stringify(r))) queue.unshift(id);
    }

    if (!queue.length) {
      log(`队列跑完：处理 ${done} 件，拿到视频 ${okVid} 件，失败 ${fail} 件`);
      log('现在可以跑：node tools\\export-shangwei.mjs');
      return;
    }
    await sleep(GAP);
  }
}

main().catch((e) => { log('异常退出: ' + (e.stack || e.message)); process.exit(1); });
