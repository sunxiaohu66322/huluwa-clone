// 用 CDP 打开微信小店商品页，读渲染后的页面数据（含网络响应里的商品详情）
// 用法: node tools/cdp-shop-probe.mjs [productId] [appid]
const PORT = 9222;
const PRODUCT_ID = process.argv[2] || '10001314901341';
const APPID = process.argv[3] || 'wxca8d4b8e8feedc2a';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let id = 1;
  const pending = new Map();
  const events = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method) events.push(m);
  };
  const send = (method, params = {}, sessionId) => new Promise((res) => {
    const mid = id++;
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

  // 建一个新标签
  const created = await send('Target.createTarget', { url: 'about:blank' });
  const targetId = created.result.targetId;
  const attached = await send('Target.attachToTarget', { targetId, flatten: true });
  const sid = attached.result.sessionId;

  await send('Page.enable', {}, sid);
  await send('Network.enable', {}, sid);
  await send('Runtime.enable', {}, sid);

  const url = `https://store.weixin.qq.com/shop/product/${PRODUCT_ID}`;
  console.log('打开:', url);
  await send('Page.navigate', { url }, sid);
  await sleep(9000);

  // ① 页面标题与可见文本
  const txt = await send('Runtime.evaluate', {
    expression: `(function(){
      const t = document.body ? document.body.innerText : '';
      return JSON.stringify({
        title: document.title,
        url: location.href,
        len: t.length,
        head: t.slice(0, 600)
      });
    })()`, returnByValue: true
  }, sid);
  console.log('\n=== 页面 ===');
  try { console.log(JSON.parse(txt.result.result.value)); } catch { console.log(txt.result); }

  // ② 页面里的 __INITIAL_PINIA_DATA__ / __INITIAL_DATA__
  const init = await send('Runtime.evaluate', {
    expression: `(function(){
      const out = {};
      try{ out.pinia = JSON.stringify(window.__INITIAL_PINIA_DATA__ || null).slice(0,3000); }catch(e){}
      try{ out.data = JSON.stringify(window.__INITIAL_DATA__ || null).slice(0,3000); }catch(e){}
      try{ out.auth = JSON.stringify((window.__INITIAL_PINIA_DATA__||{}).baseStore || null).slice(0,600); }catch(e){}
      return JSON.stringify(out);
    })()`, returnByValue: true
  }, sid);
  console.log('\n=== 初始数据 ===');
  try {
    const o = JSON.parse(init.result.result.value);
    for (const [k, v] of Object.entries(o)) console.log(`  ${k}: ${String(v).slice(0, 400)}`);
  } catch { console.log(init.result); }

  // ③ 采集到的网络响应里搜视频/详情图字段
  const netHits = [];
  for (const e of events) {
    if (e.method !== 'Network.responseReceived') continue;
    const u = e.params?.response?.url || '';
    if (!/weixin|wxqcloud|channels|shop/i.test(u)) continue;
    netHits.push(u.slice(0, 160));
  }
  console.log('\n=== 微信相关网络请求（前 20）===');
  [...new Set(netHits)].slice(0, 20).forEach((u) => console.log('  ' + u));

  // ④ 直接评估：页面里有没有视频/详情图
  const scan = await send('Runtime.evaluate', {
    expression: `(function(){
      const h = document.documentElement.outerHTML;
      const res = {};
      for (const k of ['headVideoInfo','videoUrl','playableVideoUrl','detailImgs','skuBase','skuCore','.mp4']){
        res[k] = (h.split(k).length - 1);
      }
      const vids = [...document.querySelectorAll('video')].map(v=>v.src||v.currentSrc).filter(Boolean);
      const imgs = [...document.querySelectorAll('img')].map(i=>i.src).filter(s=>s && s.startsWith('http'));
      return JSON.stringify({counts: res, videos: vids.slice(0,5), imgCount: imgs.length, imgs: imgs.slice(0,8)});
    })()`, returnByValue: true
  }, sid);
  console.log('\n=== 页面内容扫描 ===');
  try { console.log(JSON.parse(scan.result.result.value)); } catch { console.log(scan.result); }

  await send('Target.closeTarget', { targetId });
  ws.close();
}

main().catch((e) => { console.log('ERR', e.message); process.exit(1); });
