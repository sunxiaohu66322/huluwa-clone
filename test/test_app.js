'use strict';
/**
 * 应用层自测（不依赖微信、不依赖引擎）
 *   node test/test_app.js
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

let pass = 0;
let fail = 0;
function t(name, fn) {
  try { fn(); console.log('  ✅ ' + name); pass++; }
  catch (e) { console.log('  ❌ ' + name + ' → ' + e.message); fail++; }
}

console.log('\n=== 应用自测 ===\n');

// 1. 脚本包
const { buildScriptBundle, DETAIL_JS, STATE_JS } = require('../lib/scripts');
t('脚本包含 extractScript/stateScript 等 8 个键', () => {
  const b = buildScriptBundle();
  assert.ok(Object.keys(b).length >= 8);
  for (const k of ['extractScript', 'stateScript', 'SHOP_EXTRACT_JS', 'FEED_EXTRACT_JS', 'detail', 'state']) {
    assert.ok(k in b, '缺键 ' + k);
  }
});
t('DETAIL_JS 是合法 JS（可被 new Function 解析）', () => {
  assert.doesNotThrow(() => new Function('return ' + DETAIL_JS));
});
t('STATE_JS 是合法 JS', () => {
  assert.doesNotThrow(() => new Function('return ' + STATE_JS));
});
t('DETAIL_JS 不引用外部变量（自成闭包）', () => {
  assert.ok(DETAIL_JS.trim().startsWith('(function(){'));
  assert.ok(DETAIL_JS.trim().endsWith('})()'));
});

// 2. 数据层
const store = require('../lib/store');
t('数据目录在 D:\\huluwa_clone\\data（与别家隔离）', () => {
  assert.ok(store.DATA_DIR.toLowerCase().endsWith('huluwa_clone\\data'.toLowerCase()), store.DATA_DIR);
  assert.ok(!store.DATA_DIR.toLowerCase().includes('huluwa采集数据'));
});
t('写入 → 读取 → 统计 一致', () => {
  const id = '__selftest_' + Date.now();
  store.upsertProduct({
    productId: id, title: '自测商品', shop: '自测店', price: 12.34, priceMax: 56.78,
    skus: [{ skuId: '1', name: '红', price: 12.34 }], images: ['http://x/1.jpg'],
    videos: ['http://x/a.mp4', 'http://x/b.mp4'], source: 'selftest',
  });
  const got = store.getProduct(id);
  assert.ok(got, '读不到');
  assert.strictEqual(got.title, '自测商品');
  assert.strictEqual(got.videos.length, 2);
  const r = store.removeProduct(id);
  assert.ok(r);
  assert.strictEqual(store.getProduct(id), null);
});
t('按 ID 去重：后采覆盖前采', () => {
  const id = '__selftest2_' + Date.now();
  store.upsertProduct({ productId: id, title: 'A' });
  store.upsertProduct({ productId: id, title: 'B' });
  assert.strictEqual(store.getProduct(id).title, 'B');
  store.removeProduct(id);
});

// 3. 微信探测（只验证结构，不要求真的有微信）
const { detect, versionFromPath } = require('../lib/wechat');
t('版本解析：新目录结构', () => {
  assert.strictEqual(versionFromPath('C:\\x\\plugins\\RadiumWMPF\\25459\\extracted\\runtime\\WeChatAppEx.exe'), 25459);
});
t('版本解析：老目录结构（Radium组件）', () => {
  assert.strictEqual(versionFromPath('C:\\x\\XPlugin\\Plugins\\Radium组件\\25799\\extracted\\runtime\\WeChatAppEx.exe'), 25799);
});
t('版本解析：exe 被提到根级（原软件瞎掉的那种）', () => {
  assert.strictEqual(versionFromPath('C:\\x\\plugins\\RadiumWMPF\\WeChatAppEx.exe'), null);
});
t('detect() 返回完整结构', () => {
  const d = detect();
  for (const k of ['running', 'disk', 'tables', 'activeVersion', 'tableAvailable', 'advice']) {
    assert.ok(k in d, '缺字段 ' + k);
  }
  assert.ok(Array.isArray(d.advice));
});

// 4. 引擎模块（只检查导出，不启动）
const eng = require('../lib/engine');
t('引擎模块导出与端口约定', () => {
  assert.ok(typeof eng.Engine === 'function');
  assert.strictEqual(eng.CTRL_PORT, 9422);
  assert.strictEqual(eng.DEBUG_PORT, 9421);
  assert.strictEqual(eng.CDP_PORT, 62000);
});
t('引擎 start/stop/status 方法齐全', () => {
  const e = new eng.Engine({ runtimeDir: 'X:\\nope' });
  for (const m of ['start', 'stop', 'restart', 'status', 'evalJs', 'collectKeyword', 'collectProduct', 'collectShop']) {
    assert.strictEqual(typeof e[m], 'function', '缺方法 ' + m);
  }
});

// 5. 服务端文件
t('界面文件存在且引用了核心元素', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8');
  for (const s of ['微上微采集助手', '/api/status', 'collectKeyword', 'exportCsv']) {
    assert.ok(html.includes(s), '界面缺 ' + s);
  }
});
t('启动脚本存在', () => {
  assert.ok(fs.existsSync(path.join(__dirname, '..', '启动.cmd')));
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
