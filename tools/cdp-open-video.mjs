// 用真实浏览器打开微信 CDN 视频链接，看它到底显示什么（回答「为什么打不开」）
const PORT = 9222;
const URL = process.argv[2];
if (!URL) { console.log('用法: node tools/cdp-open-video.mjs <url>'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PROBE = `(() => {
  const vids = [...document.querySelectorAll('video')].map(v => ({
    src: (v.currentSrc || v.src || '').slice(0, 80),
    readyState: v.readyState,
    error: v.error ? v.error.code : null,
    duration: v.duration,
    w: v.videoWidth, h: v.videoHeight
  }));
  return JSON.stringify({
    title: document.title,
    url: location.href.slice(0, 100),
    bodyLen: document.body ? document.body.innerText.length : 0,
    bodyHead: document.body ? document.body.innerText.slice(0, 200).replace(/\\n/g, ' | ') : '',
    videoCount: vids.length,
    videos: vids
  });
})()`;

async function main() {
  const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 1;
  const pend = new Map();
  const events = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    else if (m.method) events.push(m);
  };
  const send = (method, params = {}, sid) => new Promise((res) => {
    const mid = id++; pend.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params, ...(sid ? { sessionId: sid } : {}) }));
  });

  const c = await send('Target.createTarget', { url: 'about:blank' });
  const a = await send('Target.attachToTarget', { targetId: c.result.targetId, flatten: true });
  const sid = a.result.sessionId;
  await send('Page.enable', {}, sid);
  await send('Network.enable', {}, sid);
  await send('Runtime.enable', {}, sid);

  console.log('打开:', URL.slice(0, 100) + '…');
  await send('Page.navigate', { url: URL }, sid);
  await sleep(6000);

  const r = await send('Runtime.evaluate', { expression: PROBE, returnByValue: true }, sid);
  const o = JSON.parse(r.result.result.value);
  console.log('\n=== 页面状态 ===');
  console.log('  title   :', o.title);
  console.log('  url     :', o.url);
  console.log('  正文长度:', o.bodyLen);
  console.log('  正文开头:', o.bodyHead);
  console.log('  video 标签数:', o.videoCount);
  o.videos.forEach((v, i) => console.log(`    [${i + 1}] readyState=${v.readyState} error=${v.error} duration=${v.duration} ${v.w}x${v.h}`));

  console.log('\n=== 网络响应 ===');
  for (const e of events) {
    if (e.method === 'Network.responseReceived') {
      const u = e.params.response.url;
      if (u.includes('snssvpdownload') || u.includes('.mp4')) {
        console.log(`  ${e.params.response.status} ${e.params.response.mimeType} ${u.slice(0, 70)}`);
      }
    }
  }
  const fails = events.filter((e) => e.method === 'Network.loadingFailed');
  if (fails.length) {
    console.log('\n=== 加载失败 ===');
    fails.slice(0, 5).forEach((f) => console.log(`  ${f.params.errorText} ${String(f.params.blockedReason || '')}`));
  }

  await send('Target.closeTarget', { targetId: c.result.targetId });
  ws.close();
}

main().catch((e) => { console.log('ERR', e.message); process.exit(1); });
