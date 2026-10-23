// 用 CDP 打开本机卡片页面，验证渲染与展开是否正常
const PAGE = process.argv[2] || 'file:///D:/huluwa_clone/download-check.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const ver = await (await fetch('http://127.0.0.1:9222/json/version')).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 1;
  const pend = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}, sid) => new Promise((res) => {
    const mid = id++; pend.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params, ...(sid ? { sessionId: sid } : {}) }));
  });

  const c = await send('Target.createTarget', { url: PAGE });
  const a = await send('Target.attachToTarget', { targetId: c.result.targetId, flatten: true });
  const sid = a.result.sessionId;
  await send('Runtime.enable', {}, sid);
  await sleep(3500);

  const PROBE = `JSON.stringify({
    title: document.title,
    rows: document.querySelectorAll('.row').length,
    imgs: document.querySelectorAll('img').length,
    stat: (document.getElementById('stat')||{}).textContent || '',
    bodyLen: document.body.innerHTML.length
  })`;
  const r1 = await send('Runtime.evaluate', { expression: PROBE, returnByValue: true }, sid);
  console.log('页面状态:', r1.result.result.value);

  // 点第一行
  await send('Runtime.evaluate', {
    expression: `document.querySelector('.row').click()`,
    returnByValue: true
  }, sid);
  await sleep(1200);

  const PROBE2 = `(() => {
    const p = document.querySelector('.panel.show');
    if (!p) return JSON.stringify({ panelShow: 0 });
    return JSON.stringify({
      panelShow: 1,
      imgs: p.querySelectorAll('img').length,
      skuCards: p.querySelectorAll('.sk').length,
      detailImgs: p.querySelectorAll('.detail img').length,
      hasVideo: !!p.querySelector('video'),
      bigSrc: (p.querySelector('.big')||{}).getAttribute ? p.querySelector('.big').getAttribute('src') : ''
    });
  })()`;
  const r2 = await send('Runtime.evaluate', { expression: PROBE2, returnByValue: true }, sid);
  console.log('展开后:', r2.result.result.value);

  // 检查图片是否真的加载成功（naturalWidth > 0）
  const PROBE3 = `(() => {
    const p = document.querySelector('.panel.show');
    const imgs = [...(p ? p.querySelectorAll('img') : [])];
    const loaded = imgs.filter(i => i.naturalWidth > 0).length;
    return JSON.stringify({ total: imgs.length, loaded, failed: imgs.length - loaded });
  })()`;
  await sleep(2500);
  const r3 = await send('Runtime.evaluate', { expression: PROBE3, returnByValue: true }, sid);
  console.log('图片加载:', r3.result.result.value);

  await send('Target.closeTarget', { targetId: c.result.targetId });
  ws.close();
}
main().catch((e) => { console.log('ERR', e.message); process.exit(1); });
