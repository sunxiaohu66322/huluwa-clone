// 检查导出的上微模板 CSV：挑一条数据逐列打印，确认 19 列填了什么
import fs from 'node:fs';
import path from 'node:path';

const dir = 'D:\\huluwa_clone\\data\\exports';
const files = fs.readdirSync(dir).filter((f) => /^上微模板_.*\.csv$/.test(f)).sort();
const target = process.argv[2] || files[files.length - 1];
const p = path.join(dir, target);
console.log('检查文件:', p);

const text = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
const lines = text.split(/\r?\n/).filter(Boolean);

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

const head = parseLine(lines[0]);
console.log('列数:', head.length, '| 数据行:', lines.length - 1);

const want = process.argv[3] || '10001647096894';
let found = false;
for (let i = 1; i < lines.length; i++) {
  if (lines[i].startsWith(want)) {
    found = true;
    const v = parseLine(lines[i]);
    console.log(`\n=== ${want} 的 19 列 ===`);
    head.forEach((h, j) => {
      let s = String(v[j] ?? '');
      const n = s.length;
      if (n > 70) s = s.slice(0, 70) + `…(共${n}字)`;
      console.log(`${String(j + 1).padStart(2)}. ${h.padEnd(10)} = ${s || '(空)'}`);
    });
    break;
  }
}
if (!found) console.log(`没找到 ${want}，试前 3 条的 ID：`, lines.slice(1, 4).map((l) => l.split(',')[0]).join(', '));
