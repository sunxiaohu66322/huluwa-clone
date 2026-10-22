// 试探微信小店买家版商品页的 URL 形态（用已登录的 Tabbit）
const PORT = 9222;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TESTS = [
  'https://store.weixin.qq.com/shop/product/10001314901341?appid=wxca8d4b8e8feedc2a',
  'https://store.weixin.qq.com/shop/productdetail/10001314901341',
  'https://store.weixin.qq.com/shop/detail/10001314901341',
  'https://store.weixin.qq.com/shop/goodsdetail/10001314901341',
  'https://store.weixin.qq.com/shop/mall/product/10001314901341',
];

const PROBE = `(() => {
  const b = document.body ? document.body.innerText : '';
  const h = document.documentElement.outerHTML;
  return JSON.stringify({
    title: document.title,
    len: b.length,
    head: b.slice(0, 120).replace(/\\n/g, ' | '),
    hasVideo: h.indexOf('headVideoInfo') >= 0 || h.indexOf('.mp4') >= 0,
    hasSku: h.indexOf('skuBase') >= 0 || h.indexOf('skuCore') >= 0,
    hasDetail: h.indexOf('detailImgs') >= 0
  });
})()`;

async function main() {
  const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 1;
  const pend = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}, sid) => new Promise((res) => {
    const mid = id++; pend.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params, ...(sid ? { sessionId: sid } : {}) }));
  });

  const c = await send('Target.createTarget', { url: 'about:blank' });
  const a = await send('Target.attachToTarget', { targetId: c.result.targetId, flatten: true });
  const sid = a.result.sessionId;
  await send('Page.enable', {}, sid);
  await send('Runtime.enable', {}, sid);

  for (const u of TESTS) {
    try {
      await send('Page.navigate', { url: u }, sid);
      await sleep(5500);
      const r = await send('Runtime.evaluate', { expression: PROBE, returnByValue: true }, sid);
      const o = JSON.parse(r.result.result.value);
      console.log(`${u}\n   title=${o.title} len=${o.len} video=${o.hasVideo} sku=${o.hasSku} detail=${o.hasDetail}\n   ${o.head}`);
    } catch (e) {
      console.log(`${u}\n   ERR ${e.message}`);
    }
  }
  await send('Target.closeTarget', { targetId: c.result.targetId });
  ws.close();
}

main().catch((e) => { console.log('FATAL', e.message); process.exit(1); });
