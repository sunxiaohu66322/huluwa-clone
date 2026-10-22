'use strict';
/**
 * tools/normalize.js —— 归一适配层 CLI + 自测
 *
 * 用法：
 *   node tools/normalize.js --selftest
 *   node tools/normalize.js --in <file.json|.jsonl> [--via auto|huluwa|weishangwei|contract]
 *                            [--source 标签] [--query 关键词] [--out <dir|file.csv>]
 *
 * 退出码：0 成功 / 1 失败 / 2 自测不通过
 */

const fs = require('fs');
const path = require('path');
const { normalize, toCSV } = require('../lib/normalize');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}

function readAny(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const t = raw.trim();
  // 先试整体 JSON（数组或单个对象）
  if (t.startsWith('[') || t.startsWith('{')) {
    try {
      const j = JSON.parse(t);
      // 兼容 葫芦娃 的 { ok, products:[...] } 与 { items:[...] }
      if (Array.isArray(j)) return { records: j };
      if (Array.isArray(j.products)) return { records: j.products, meta: j };
      if (Array.isArray(j.items)) return { records: j.items, meta: j };
      return { records: [j] };
    } catch (_) {
      // 落到 jsonl：整体解不开（多条对象逐行拼接）
    }
  }
  // jsonl / 多行 JSON
  const lines = t.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const records = [];
  let meta = null;
  for (const l of lines) {
    let o;
    try { o = JSON.parse(l); } catch (_) { continue; }
    if (Array.isArray(o)) { records.push(...o); continue; }
    if (Array.isArray(o.products)) { records.push(...o.products); meta = o; continue; }
    if (Array.isArray(o.items)) { records.push(...o.items); meta = o; continue; }
    records.push(o);
  }
  return { records, meta };
}

function selftest() {
  const fails = [];
  const ok = (cond, msg) => { if (!cond) fails.push(msg); };
  const log = (s) => console.log(s);

  log('=== 自测 1：契约往返（fixture 20 条）===');
  const fixPath = path.join(__dirname, '..', 'research', 'fixtures', 'products-25459-20.json');
  const fix = JSON.parse(fs.readFileSync(fixPath, 'utf8'));
  const r1 = normalize(fix, { via: 'contract' });
  log(`  输入 ${r1.stats.input} → 输出 ${r1.stats.output}（合并重 ${r1.stats.duplicates_merged}）`);
  log(`  覆盖率 ${JSON.stringify(r1.stats.coverage)}`);
  ok(r1.stats.input === 20, 'fixture 输入应为 20');
  ok(r1.stats.output === 20, `fixture 去重后应仍是 20，实际 ${r1.stats.output}`);
  ok(r1.stats.coverage.product_id === 100, 'product_id 覆盖率应 100%');
  ok(r1.stats.coverage.product_url === 0, 'H 通道 product_url 应为 0%');
  ok(r1.stats.coverage.title === 100, 'title 覆盖率应 100%');
  // 关键字段逐个比对
  const a = fix.find((x) => x.product_id === fix[0].product_id);
  const b = r1.records.find((x) => x.product_id === fix[0].product_id);
  ok(!!b, '往返后应能按 product_id 找到同一条');
  if (b) {
    ok(b.price_value === a.price_value, `price_value 往返不一致 ${a.price_value} vs ${b.price_value}`);
    ok(b.sales_value === a.sales_value, `sales_value 往返不一致 ${a.sales_value} vs ${b.sales_value}`);
    ok(b.shop_name === a.shop_name, 'shop_name 往返不一致');
    ok(b.appid === a.appid, 'appid 往返不一致');
    ok(/[+-]\d{2}:\d{2}$/.test(b.collected_at || ''), `collected_at 应带时区，实际 ${b.collected_at}`);
  }

  log('=== 自测 2：微上微 products.jsonl（真实库）===');
  const realPath = path.join(__dirname, '..', 'data', 'products.jsonl');
  const r2 = normalize(readAny(realPath).records, { via: 'weishangwei' });
  log(`  输入 ${r2.stats.input} → 输出 ${r2.stats.output}（合并重 ${r2.stats.duplicates_merged}）`);
  log(`  覆盖率 ${JSON.stringify(r2.stats.coverage)}`);
  log(`  flags ${JSON.stringify(r2.stats.flags)}`);
  ok(r2.stats.output > 0, '真实库应能读出记录');
  ok(r2.stats.output <= r2.stats.input, '去重后不应变多');
  ok(r2.stats.coverage.product_id === 100, `真实库 product_id 应 100%，实际 ${r2.stats.coverage.product_id}`);
  ok(r2.stats.flags.no_url > 0, '应识别出 no_url（该库无商品链接）');
  // 本轮实测发现：本地库 shop/sales/image 三项大面积为空 —— 这是数据质量问题，不是适配层问题，
  // 记录成可观测的断言，避免以后误以为归一化丢了字段。
  log(`  [数据质量] shop=${r2.stats.coverage.shop_name}% sales=${r2.stats.coverage.sales_value}% image=${r2.stats.coverage.image_url}%`);
  ok(r2.stats.flags.no_shop > 0 || r2.stats.coverage.shop_name > 0, 'no_shop 统计应存在');

  log('=== 自测 3：葫芦娃原生返回（含 ok/products）===');
  const hulFile = 'G:\\Users\\Administrator\\Documents\\葫芦娃采集数据\\keyword\\落地灯_2026-10-22_03-52-20.json';
  if (fs.existsSync(hulFile)) {
    const { records } = readAny(hulFile);
    const r3 = normalize(records, { via: 'huluwa', query: '落地灯' });
    log(`  输入 ${r3.stats.input} → 输出 ${r3.stats.output}`);
    log(`  覆盖率 ${JSON.stringify(r3.stats.coverage)}`);
    ok(r3.stats.output > 0, '葫芦娃产物应能读出');
    ok(r3.stats.coverage.product_id === 100, '葫芦娃 product_id 应 100%');
    ok(r3.stats.coverage.sales_value > 50, `葫芦娃 sales_value 覆盖应 >50%，实际 ${r3.stats.coverage.sales_value}`);
  } else {
    log('  （跳过：样例文件不存在）');
  }

  log('=== 自测 4：硬规则 ===');
  const edge = normalize([
    { productId: 'X1', title: 'A', sellingPrice: '', sales: '', shop: '', img: '' },
    { productId: '', title: 'B', sellingPrice: '¥99', sales: '已售1.2万', shop: '', img: '' },
  ], { via: 'huluwa' });
  const x1 = edge.records.find((r) => r.product_id === 'X1');
  ok(x1.price_value === null, '空价格必须是 null 不是 0');
  ok(x1.sales_value === null, '空销量必须是 null 不是 0');
  const x2 = edge.records.find((r) => r.title === 'B');
  ok(!!x2, '无 id 的记录应保留');
  ok(x2 && String(x2.product_id).startsWith('syn_'), '无 id 时应生成 syn_ 稳定主键');
  ok(x2 && x2.sales_value === 12000, `"已售1.2万" 应解析为 12000，实际 ${x2 && x2.sales_value}`);
  ok(x2 && x2.price_value === 99, '¥99 应解析为 99');

  log('=== 自测 5：CSV 导出 ===');
  const csv = toCSV(r1.records);
  const lines = csv.split('\r\n').filter(Boolean);
  ok(lines.length === 21, `CSV 应 1 表头 + 20 行，实际 ${lines.length}`);
  ok(lines[0].startsWith('source,query,product_id'), 'CSV 表头顺序不对');

  log('');
  if (fails.length) {
    console.log(`❌ 自测不通过 ${fails.length} 项：`);
    fails.forEach((f) => console.log('   - ' + f));
    process.exit(2);
  }
  console.log('✅ 自测全部通过');
}

function main() {
  if (process.argv.includes('--selftest') || process.argv.length <= 2) return selftest();

  const inp = arg('in');
  if (!inp || inp === true) { console.error('缺 --in'); process.exit(1); }

  const { records, meta } = readAny(inp);
  const res = normalize(records, {
    via: arg('via', 'auto'),
    source: arg('source', undefined),
    query: arg('query', (meta && meta.keyword) || undefined),
  });

  console.log(`来源判定: ${res.stats.via}`);
  console.log(`输入 ${res.stats.input} → 输出 ${res.stats.output}（合并重复 ${res.stats.duplicates_merged}）`);
  console.log('覆盖率:');
  for (const [k, v] of Object.entries(res.stats.coverage)) console.log(`  ${k.padEnd(12)} ${String(v).padStart(5)}%`);
  if (Object.keys(res.stats.flags).length) console.log('flags: ' + JSON.stringify(res.stats.flags));

  const out = arg('out');
  if (out && out !== true) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    let dir = out;
    if (/\.(csv|json)$/i.test(out)) {
      dir = path.dirname(out);
      fs.mkdirSync(dir, { recursive: true });
      const base = out.replace(/\.(csv|json)$/i, '');
      fs.writeFileSync(`${base}-${stamp}.json`, JSON.stringify(res.records, null, 2), 'utf8');
      fs.writeFileSync(`${base}-${stamp}.csv`, '\ufeff' + toCSV(res.records), 'utf8');
      console.log(`已写: ${base}-${stamp}.json / .csv`);
    } else {
      fs.mkdirSync(dir, { recursive: true });
      const stamp2 = stamp;
      fs.writeFileSync(path.join(dir, `normalized-${stamp2}.json`), JSON.stringify(res.records, null, 2), 'utf8');
      fs.writeFileSync(path.join(dir, `normalized-${stamp2}.csv`), '\ufeff' + toCSV(res.records), 'utf8');
      console.log(`已写: ${dir}\\normalized-${stamp2}.json / .csv`);
    }
  }
  process.exit(0);
}

main();
