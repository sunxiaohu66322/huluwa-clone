'use strict';
/**
 * 体检工具：一条命令看清"现在能不能采、为什么不能"
 *   node tools/doctor.js
 *
 * 它只读不写，不会启动引擎、不会碰微信。
 */
const fs = require('fs');
const path = require('path');
const { detect, tableDir } = require('../lib/wechat');
const { defaultRuntimeDir } = require('../lib/engine');
const store = require('../lib/store');

function line(k, v, ok) {
  const mark = ok === undefined ? ' ' : (ok ? '✅' : '⚠️');
  console.log(`  ${mark} ${k.padEnd(20, ' ')} ${v}`);
}

console.log('\n=== 微上微采集助手 · 体检 ===\n');

// 1. 引擎
const rt = defaultRuntimeDir();
const files = ['node.exe', 'index.js', 'index.jsc', 'frida\\hook.js'];
console.log('[1] 引擎');
line('目录', rt);
line('目录存在', fs.existsSync(rt) ? '是' : '否', fs.existsSync(rt));
for (const f of files) {
  const p = path.join(rt, f);
  const ok = fs.existsSync(p);
  line(f, ok ? '存在' : '缺失', ok);
}

// 2. 地址表
const tables = (() => { try { return fs.readdirSync(tableDir()).filter((x) => /^addresses\.\d+\.json$/.test(x)).length; } catch (_) { return 0; } })();
console.log('\n[2] 地址表');
line('目录', tableDir());
line('数量', tables + ' 张', tables > 0);

// 3. 微信
const w = detect();
console.log('\n[3] 微信小程序');
line('运行实例', (w.running || []).length + ' 个', (w.running || []).length > 0);
line('活动版本', w.activeVersion || '未识别', !!w.activeVersion);
line('地址表命中', w.tableAvailable ? '命中 ' + w.activeVersion : ('缺表（最高 ' + w.maxTable + '）'), w.tableAvailable);
if (w.fallback) line('可尝试', '用 ' + w.fallback.version + ' 表 → ' + w.fallback.reason);
(w.advice || []).forEach((a) => console.log('    · ' + a));

// 4. 数据
const st = store.stats();
console.log('\n[4] 数据');
line('目录', st.dataDir);
line('商品数', st.total + ' 条', true);
line('含视频', st.withVideo + ' 条');
line('涉及店铺', st.shops + ' 家');

// 5. 结论
console.log('\n[5] 结论');
const engineOk = fs.existsSync(path.join(rt, 'index.js')) && fs.existsSync(path.join(rt, 'node.exe'));
const wxOk = (w.running || []).length > 0;
const tableOk = w.tableAvailable;
if (engineOk && wxOk && tableOk) {
  console.log('  ✅ 可以采集。打开 http://127.0.0.1:18802/ ，在详情页点「读当前页面」。');
} else if (!engineOk) {
  console.log('  ❌ 引擎文件不全。把 %APPDATA%\\huluwa\\driver-runtime 整个复制到 D:\\huluwa_clone\\runtime\\，');
  console.log('     再在 data\\settings.json 里把 engineRuntimeDir 指过去。');
} else if (!wxOk) {
  console.log('  ⚠️ 微信小程序没在跑。打开微信 → 微信小店 → 点进一个商品。');
} else {
  console.log('  ⚠️ 组件版本 ' + w.activeVersion + ' 没有地址表。按 更新应对.md 生成，或用设置里的「强制地址表版本」。');
}
console.log('');
