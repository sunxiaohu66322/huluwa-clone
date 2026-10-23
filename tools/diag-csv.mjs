// 诊断导出的上微模板 CSV 为什么系统读不了
// 用法: node tools/diag-csv.mjs [文件路径]
import fs from 'node:fs';
import path from 'node:path';

const dir = 'D:\\huluwa_clone\\data\\exports';
const arg = process.argv[2];
const file = arg || path.join(dir, fs.readdirSync(dir).filter((f) => /^上微模板_.*_GBK\.csv$/.test(f)).sort().pop());
console.log('诊断文件:', file);

const buf = fs.readFileSync(file);
const text = buf.toString('latin1'); // 逐字节看结构，不受编码影响

// ① BOM
if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) console.log('  ⚠ 有 UTF-8 BOM');
else console.log('  ✓ 无 UTF-8 BOM');

// ② 行尾
const crlf = (text.match(/\r\n/g) || []).length;
const lfOnly = (text.match(/(?<!\r)\n/g) || []).length;
console.log(`  行尾: CRLF ${crlf} 个 · 裸 LF ${lfOnly} 个  ${lfOnly > 0 ? '⚠ 有裸LF（字段内换行会破坏行结构）' : '✓'}`);

// ③ 按 CRLF 切行（忽略字段内换行的假行）
const rawLines = text.split(/\r\n/).filter((l) => l.length);

/** 严格 CSV 解析：返回 {cells, closed}，closed=false 表示该行引号没闭合 */
function parseStrict(line) {
  const cells = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQ) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { cells.push(cur); cur = ''; }
    else cur += c;
  }
  cells.push(cur);
  return { cells, closed: !inQ };
}

const header = parseStrict(rawLines[0]);
console.log(`\n=== 表头 ===`);
console.log(`  列数: ${header.cells.length}  引号闭合: ${header.closed}`);
console.log(`  ${header.cells.join(' | ')}`);

// ④ 逐行校验
let badColCount = 0, badQuote = 0;
const colMax = header.cells.map(() => 0);
const colMaxRow = header.cells.map(() => '');
const samples = { badCol: [], badQuote: [] };

for (let i = 1; i < rawLines.length; i++) {
  const { cells, closed } = parseStrict(rawLines[i]);
  if (!closed) { badQuote++; if (samples.badQuote.length < 3) samples.badQuote.push(i + 1); }
  if (cells.length !== header.cells.length) {
    badColCount++;
    if (samples.badCol.length < 3) samples.badCol.push({ line: i + 1, got: cells.length, first: String(cells[0] || '').slice(0, 20) });
  }
  cells.forEach((v, j) => {
    if (j < colMax.length) {
      const n = Buffer.byteLength(v, 'utf8');
      if (n > colMax[j]) { colMax[j] = n; colMaxRow[j] = String(cells[0] || '').slice(0, 16); }
    }
  });
}

console.log(`\n=== 结构校验（共 ${rawLines.length - 1} 数据行）===`);
console.log(`  列数不符: ${badColCount} 行  ${badColCount ? '⚠' : '✓'}`);
if (samples.badCol.length) samples.badCol.forEach((s) => console.log(`     第 ${s.line} 行 ${s.got} 列  首列=${s.first}`));
console.log(`  引号未闭合: ${badQuote} 行  ${badQuote ? '⚠' : '✓'}`);
if (samples.badQuote.length) console.log(`     行号: ${samples.badQuote.join(', ')}`);

console.log(`\n=== 各列最大长度（字节）===`);
header.cells.forEach((h, j) => {
  const kb = colMax[j] / 1024;
  const warn = colMax[j] > 8000 ? '  ⚠ 超长' : '';
  console.log(`  ${String(j + 1).padStart(2)}. ${h.padEnd(8)} ${String(colMax[j]).padStart(6)} B (${kb.toFixed(1)}KB)  来自 ${colMaxRow[j]}${warn}`);
});

// ⑤ 检查图片 URL 是否可访问的形状（协议、无反斜杠、无空格）
const { execSync } = await import('node:child_process');
const dataLines = rawLines.slice(1, 6);
console.log(`\n=== 前 5 行图片列形状检查 ===`);
for (const line of dataLines) {
  const { cells } = parseStrict(line);
  const pid = cells[0];
  const imgs = cells[7] || '';
  const det = cells[9] || '';
  const issues = [];
  for (const [name, v] of [['主图', imgs], ['详情图', det]]) {
    if (!v) continue;
    if (!/^https?:\/\//.test(v)) issues.push(`${name}非http开头`);
    if (v.includes('\\')) issues.push(`${name}含反斜杠`);
    if (/\s/.test(v)) issues.push(`${name}含空白`);
  }
  console.log(`  ${pid}: ${issues.length ? '⚠ ' + issues.join(', ') : '✓ 形状正常'}`);
}

// ⑥ 对比标准模板
const std = 'G:\\Users\\Administrator\\Downloads\\importCreate (1).csv';
if (fs.existsSync(std)) {
  const sb = fs.readFileSync(std);
  const st = sb.toString('latin1');
  const sLines = st.split(/\r\n/).filter((l) => l.length);
  const sHead = parseStrict(sLines[0]);
  console.log(`\n=== 与标准模板对比 ===`);
  console.log(`  标准: ${sb.length} B / ${sLines.length} 行 / ${sHead.cells.length} 列`);
  console.log(`  我们: ${buf.length} B / ${rawLines.length} 行 / ${header.cells.length} 列`);
  const same = sHead.cells.every((h, i) => h === header.cells[i]);
  console.log(`  表头逐列一致: ${same ? '✓' : '⚠ 不一致'}`);
  if (!same) {
    sHead.cells.forEach((h, i) => { if (h !== header.cells[i]) console.log(`     第${i + 1}列 标准=${h} 我们=${header.cells[i]}`); });
  }
  const sQuote = (st.match(/"/g) || []).length;
  const mQuote = (text.match(/"/g) || []).length;
  console.log(`  引号数: 标准 ${sQuote} / 我们 ${mQuote}（应为偶数）${mQuote % 2 ? ' ⚠ 奇数=有未闭合' : ''}`);
}
