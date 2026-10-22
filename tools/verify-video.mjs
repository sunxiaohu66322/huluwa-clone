// 视频链路一键验证：抓包通道 + 已抓条目 + 视频字段统计
// 用法: node tools/verify-video.mjs [--detail]
const BASE_PROXY = 'http://127.0.0.1:18801';
const BASE_SRV = 'http://127.0.0.1:18802';
const DETAIL = process.argv.includes('--detail');

async function get(url, ms = 8000) {
  try {
    const ctl = AbortSignal.timeout(ms);
    const r = await fetch(url, { signal: ctl });
    const t = await r.text();
    let j = null;
    try { j = JSON.parse(t); } catch {}
    return { ok: r.ok, status: r.status, json: j, text: t };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

const VIDEO_KEY_RE = /headVideoInfo|videoUrl|playableVideoUrl|videoH265Url|videoUrls/i;
const URL_RE = /https?:\/\/[^\s"'<>]+/i;
const MP4_RE = /\.(mp4|m3u8|m4v|mov)(\?|$)/i;

function scanVideo(node, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 10) return out;
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === 'string') {
      if (VIDEO_KEY_RE.test(k) || MP4_RE.test(v)) out.push({ key: k, url: v.slice(0, 200) });
    } else if (v && typeof v === 'object') scanVideo(v, out, depth + 1);
  }
  return out;
}

console.log('=== 1. 抓包通道 ===');
const st = await get(`${BASE_PROXY}/api/capture/status`);
console.log(st.ok ? `  running=${st.json?.running} mode=${st.json?.mode} elevated=${st.json?.elevated}` : `  不可达: ${st.error}`);

console.log('\n=== 2. 抓到的条目 ===');
let allItems = [];
for (const src of ['link', 'shop']) {
  const r = await get(`${BASE_PROXY}/api/items?source=${src}`);
  const list = Array.isArray(r.json) ? r.json : (r.json?.items || r.json?.data || []);
  const arr = Array.isArray(list) ? list : [];
  console.log(`  ${src}: ${arr.length} 条`);
  allItems = allItems.concat(arr.map((x) => ({ ...x, __src: src })));
}

const seen = new Set();
allItems = allItems.filter((x) => {
  const k = String(x.productId || x.itemId || x.id || x.title || Math.random());
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
});

console.log('\n=== 3. 视频字段扫描（抓包原始数据）===');
let withVid = 0;
const details = [];
for (const it of allItems) {
  const hits = scanVideo(it, []);
  if (hits.length) {
    withVid++;
    details.push({ id: it.productId || it.itemId || it.id, title: String(it.title || '').slice(0, 40), hits });
  }
}
console.log(`  含视频地址的商品: ${withVid} / ${allItems.length}`);
if (DETAIL) {
  for (const d of details.slice(0, 10)) {
    console.log(`  - ${d.id} ${d.title}`);
    for (const h of d.hits.slice(0, 4)) console.log(`      [${h.key}] ${h.url}`);
  }
} else {
  for (const d of details.slice(0, 5)) console.log(`  - ${d.id} ${d.title} (${d.hits.length} 个地址)`);
}

console.log('\n=== 4. 库内统计 ===');
const lib = await get(`${BASE_SRV}/api/status`);
if (lib.ok && lib.json?.store) {
  console.log(`  total=${lib.json.store.total} withVideo=${lib.json.store.withVideo} shops=${lib.json.store.shops}`);
} else {
  console.log('  服务不可达');
}

console.log('\n=== 5. 结论 ===');
if (!allItems.length) {
  console.log('  抓包通道已就绪，但还没有抓到商品。');
  console.log('  → 请在微信里打开「微信小店」，浏览任意商品（列表或详情都算），');
  console.log('    停 3~5 秒后重新运行本脚本。');
} else if (withVid === 0) {
  console.log(`  抓到 ${allItems.length} 条商品，但没有任何视频地址。`);
  console.log('  → 说明这批商品的接口响应里确实没有 headVideoInfo（首页接口不带视频）。');
  console.log('  → 需要打开具体的【商品详情页】（不是列表），详情接口才返回视频。');
} else {
  console.log(`  ✅ ${withVid} 条商品带视频地址，链路通了。`);
  console.log('  → 在界面点「指定链接解析」或「关键词采集」即可入库。');
}
