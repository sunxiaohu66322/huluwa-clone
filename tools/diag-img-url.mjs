import fs from 'node:fs';

const KEY = process.argv[2] || '6a900ae20002dfe32b1295efda0b1b15';
const LIB = 'D:\\huluwa_clone\\data\\products.jsonl';
const lines = fs.readFileSync(LIB, 'utf8').split(/\r?\n/).filter(Boolean);

let hit = null;
for (const l of lines) {
  if (l.includes(KEY)) { try { hit = JSON.parse(l); } catch { } break; }
}
if (!hit) { console.log('库里没有这张图:', KEY); process.exit(0); }

console.log('商品:', hit.productId, '|', String(hit.title || '').slice(0, 40));
console.log('source:', hit.source, '| 视频:', (hit.videos || []).length, '| SKU:', (hit.skus || []).length);

for (const k of ['images', 'detailImgs']) {
  const v = hit[k];
  if (!Array.isArray(v)) continue;
  const i = v.findIndex((x) => String(x).includes(KEY));
  if (i >= 0) console.log(`  出现在 ${k}[${i}]，该字段共 ${v.length} 项`);
}
if (Array.isArray(hit.skus)) {
  hit.skus.forEach((s, i) => {
    if (JSON.stringify(s).includes(KEY)) console.log(`  出现在 skus[${i}].image`);
  });
}

const all = JSON.stringify(hit);
const idx = all.indexOf(KEY);
if (idx >= 0) {
  const start = all.lastIndexOf('http', idx);
  const end = all.indexOf('"', idx);
  console.log('\n库里的完整 URL（原样）:');
  console.log('  ' + all.slice(start, end));
}

// 再看导出 CSV 里这一行长什么样
const dir = 'D:\\huluwa_clone\\data\\exports';
const csvs = fs.readdirSync(dir).filter((f) => /^上微模板_.*\.csv$/.test(f)).sort();
if (csvs.length) {
  const p = `${dir}\\${csvs[csvs.length - 1]}`;
  const text = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  const row = text.split(/\r?\n/).find((l) => l.includes(hit.productId));
  if (row) {
    console.log('\n导出 CSV 里该商品的行（只看含这张图的片段）:');
    const i2 = row.indexOf(KEY);
    if (i2 >= 0) console.log('  …' + row.slice(Math.max(0, i2 - 80), i2 + KEY.length + 40) + '…');
    else console.log('  (该行不含这张图)');
  }
}
