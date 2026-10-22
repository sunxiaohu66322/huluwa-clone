'use strict';
/** 离线自测：不连微信、不启动引擎，只验解析逻辑 */
const assert = require('assert');
const path = require('path');
const { extractVideoUrls } = require('../lib/video');
const { normalizeProduct } = require('../lib/parse');

const mock = require('./mock_detail.json');
let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  PASS  ' + name); }
  catch (e) { fail++; console.log('  FAIL  ' + name + ' → ' + e.message); }
}

console.log('== 视频提取 ==');
const v = extractVideoUrls(mock);
t('识别出视频地址', () => assert.ok(v.count >= 3, 'count=' + v.count));
t('primary 优先可播放地址', () => assert.ok(/playable=1/.test(v.primary), 'primary=' + v.primary));
t('h265 变体被保留并标记', () => assert.ok(v.items.some((x) => x.kind === 'h265'), JSON.stringify(v.items.map((x) => x.kind))));
t('覆盖图不被当成视频', () => assert.ok(!v.urls.some((u) => /cover\.jpg/.test(u))));
t('全部是 http(s)', () => assert.ok(v.urls.every((u) => /^https?:\/\//.test(u))));
t('无重复', () => assert.strictEqual(new Set(v.urls).size, v.urls.length));

console.log('== 商品规范化 ==');
const p = normalizeProduct(mock, 'detail');
t('标题', () => assert.strictEqual(p.title, '测试商品·氛围落地灯'));
t('店铺', () => assert.strictEqual(p.shop_name, '凡胜旗舰店'));
t('SKU 排除 skuId=0', () => assert.strictEqual(p.sku_count, 2));
t('SKU 规格名已翻译', () => assert.ok(/黑色/.test(p.skus[0].name), p.skus[0].name));
t('价格两档正确', () => assert.deepStrictEqual([p.skus[0].price, p.skus[0].list_price], [13.91, 16.8]));
t('库存', () => assert.strictEqual(p.skus[0].stock, 200));
t('价格区间', () => assert.deepStrictEqual([p.price_min, p.price_max], [13.91, 208]));
t('主图 2 张', () => assert.strictEqual(p.images.head.length, 2));
t('详情图 2 张', () => assert.strictEqual(p.images.detail.length, 2));
t('记录带视频', () => assert.ok(p.video_url && p.video_count >= 3));

console.log('== 空数据健壮性 ==');
t('空对象不崩', () => { const r = normalizeProduct({}, 'list'); assert.strictEqual(r.sku_count, 0); });
t('null 不崩', () => { const r = normalizeProduct(null, 'list'); assert.strictEqual(r.title, ''); });
t('无视频时为 null', () => assert.strictEqual(extractVideoUrls({ title: 'x' }).primary, null));

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
