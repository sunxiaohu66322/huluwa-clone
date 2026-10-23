import fs from 'node:fs';
import path from 'node:path';

const dir = 'D:\\huluwa_clone\\data\\exports';
const files = fs.readdirSync(dir).filter((f) => /^本机模板_.*\.csv$/.test(f)).sort();
const target = process.argv[2] || files[files.length - 1];
const p = path.join(dir, target);
console.log('检查:', p);

const text = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
const lines = text.split(/\r?\n/).filter(Boolean);

function parse(l) {
  const o = [];
  let c = '';
  let q = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i];
    if (q) {
      if (ch === '"') { if (l[i + 1] === '"') { c += '"'; i++; } else q = false; }
      else c += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { o.push(c); c = ''; }
    else c += ch;
  }
  o.push(c);
  return o;
}

const head = parse(lines[0]);
console.log('列数:', head.length, '| 数据行:', lines.length - 1);

// 统计
let withDetail = 0, missMark = 0, emptyMain = 0;
for (let i = 1; i < lines.length; i++) {
  const v = parse(lines[i]);
  if (String(v[9] || '').includes('downloads/')) withDetail++;
  if (lines[i].includes('__缺图__')) missMark++;
  if (!String(v[7] || '').startsWith('downloads/')) emptyMain++;
}
console.log(`有本机详情图路径: ${withDetail} | 含__缺图__标记: ${missMark} | 主图非本机路径: ${emptyMain}`);

// 找一条有详情图的逐列打印
for (let i = 1; i < lines.length; i++) {
  if (lines[i].includes('/detail/')) {
    const v = parse(lines[i]);
    console.log(`\n=== 第 ${i} 行（19 列）===`);
    head.forEach((h, j) => {
      let s = String(v[j] || '');
      const n = s.length;
      if (n > 90) s = s.slice(0, 90) + `…(共${n}字)`;
      console.log(`${String(j + 1).padStart(2)}. ${h.padEnd(9)} = ${s || '(空)'}`);
    });
    break;
  }
}

// 验证若干本地文件真的存在
const ROOT = 'D:\\huluwa_clone';
let checked = 0, okc = 0;
for (let i = 1; i < lines.length && checked < 40; i++) {
  const v = parse(lines[i]);
  for (const col of [7, 8, 9, 18]) {
    const val = String(v[col] || '');
    if (!val.startsWith('downloads/')) continue;
    for (const f of val.split(';').slice(0, 2)) {
      checked++;
      if (fs.existsSync(path.join(ROOT, f.replace(/\//g, path.sep)))) okc++;
    }
    break;
  }
}
console.log(`\n路径抽查: ${checked} 个，存在 ${okc} 个`);
