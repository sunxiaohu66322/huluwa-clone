'use strict';
/**
 * 命令行入口
 *   node cli.js video  <file.json>   只提视频地址
 *   node cli.js parse  <file.json>   规范化整条商品
 *   node cli.js launch --dry-run     检查引擎与脚本包（不真正启动）
 *   node cli.js launch --scripts <bundle.json>   真正启动引擎
 */
const fs = require('fs');
const path = require('path');
const { extractVideoUrls } = require('./lib/video');
const { normalizeProduct } = require('./lib/parse');
const { launch } = require('./lib/launch');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : dflt;
}
function flag(name) { return process.argv.includes('--' + name); }

function readJson(p) {
  const raw = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw);
}

const cmd = process.argv[2];
try {
  if (cmd === 'video') {
    const file = process.argv[3];
    if (!file) throw new Error('用法: node cli.js video <file.json>');
    const raw = readJson(file);
    const list = Array.isArray(raw) ? raw : [raw];
    let total = 0;
    for (const item of list) {
      const r = extractVideoUrls(item);
      if (!r.count) continue;
      total += r.count;
      console.log(`# ${item.title || item.product_id || item.productId || '(无标题)'}`);
      console.log(`  primary : ${r.primary}`);
      for (const u of r.urls) console.log(`  - ${u}`);
    }
    if (!total) console.log('未发现视频地址');
    else console.log(`\n共 ${total} 条视频地址`);
  } else if (cmd === 'parse') {
    const file = process.argv[3];
    if (!file) throw new Error('用法: node cli.js parse <file.json>');
    const raw = readJson(file);
    const rec = normalizeProduct(Array.isArray(raw) ? raw[0] : raw, arg('level', 'detail'));
    console.log(JSON.stringify(rec, null, 2));
  } else if (cmd === 'launch') {
    const res = launch({
      runtimeDir: arg('runtime', undefined),
      scriptsFile: arg('scripts', undefined),
      scriptKey: arg('key', ''),
      relay: arg('relay', ''),
      dryRun: flag('dry-run')
    });
    console.log(JSON.stringify(res, (k, v) => (typeof v === 'function' ? '[fn]' : v), 2));
  } else {
    console.log(fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8'));
  }
} catch (e) {
  console.error('ERROR: ' + e.message);
  process.exit(1);
}
