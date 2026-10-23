// 验证导出的 CSV 里所有地址是否以扩展名结尾、是否真能访问
import fs from 'node:fs';
import path from 'node:path';

const dir = 'D:\\huluwa_clone\\data\\exports';
const files = fs.readdirSync(dir).filter((f) => /^上微模板_.*\.csv$/.test(f)).sort();
const target = process.argv[2] || files[files.length - 1];
const pid = process.argv[3] || '10000232840068';
const p = path.join(dir, target);
console.log('文件:', target, '| 商品:', pid);

function parseLine(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else { q = false; }
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

const text = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
const lines = text.split(/\r?\n/).filter(Boolean);
const line = lines.find((l) => l.startsWith(pid));
if (!line) { console.log('找不到该商品'); process.exit(1); }
const v = parseLine(line);

const urls = [];
for (const idx of [7, 8, 9, 11, 18]) {
  const cell = v[idx] || '';
  for (const u of cell.split(',')) {
    for (const x of u.split('|')) {
      const t = x.trim();
      if (/^https?:\/\//i.test(t)) urls.push(t);
    }
  }
}

console.log(`\n共取到 ${urls.length} 个地址`);
console.log('样例：');
urls.slice(0, 3).forEach((u) => console.log('  ' + u.slice(0, 100) + ' … ' + u.slice(-12)));
console.log('  视频：' + (urls.find((u) => u.includes('.mp4')) || '(无)').slice(-40));

const withExt = urls.filter((u) => /\.(jpg|jpeg|png|mp4)$/i.test(u));
console.log(`\n以扩展名结尾：${withExt.length}/${urls.length}`);

(async () => {
  let ok = 0, fail = 0;
  const sample = urls.slice(0, 8);
  console.log('\nHEAD 抽验（前 8 个）：');
  for (const u of sample) {
    try {
      const r = await fetch(u, { method: 'HEAD', signal: AbortSignal.timeout(12000) });
      const tag = /\.jpg$/i.test(u) ? '[.jpg]' : /\.mp4$/i.test(u) ? '[.mp4]' : '[无后缀]';
      console.log(`  ${String(r.status).padEnd(4)} ${String(r.headers.get('content-type')).padEnd(12)} ${tag} …${u.slice(-26)}`);
      if (r.status === 200) ok++; else fail++;
    } catch (e) { console.log('  ERR ' + String(e.message).slice(0, 40)); fail++; }
  }
  console.log(`\n结果：成功 ${ok} / 失败 ${fail}`);
})();
