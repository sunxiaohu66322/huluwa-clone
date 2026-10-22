// 直连引擎 CDP 口 62000，列出 target 并可选执行 JS
// 用法:
//   node cdp62000.mjs targets
//   node cdp62000.mjs eval <targetId> "<js>"
//   node cdp62000.mjs evalall "<js>"
const PORT = 62000;

function rpc(ws, method, params, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const id = Math.floor(Math.random() * 1e9);
    const timer = setTimeout(() => resolve({ error: 'timeout' }), timeoutMs);
    const onMsg = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.id === id) {
        clearTimeout(timer);
        ws.removeEventListener('message', onMsg);
        resolve(m);
      }
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
    ws.addEventListener('open', () => resolve(ws));
    ws.addEventListener('error', (e) => reject(new Error('WS error: ' + (e.message || 'unknown'))));
    setTimeout(() => reject(new Error('连接超时')), 8000);
  });
}

const [, , cmd, a1, a2] = process.argv;
let ws;
try {
  ws = await connect();
} catch (e) {
  console.log('连接失败: ' + e.message);
  process.exit(1);
}

try {
  if (cmd === 'targets') {
    const r = await rpc(ws, 'Target.getTargets');
    console.log(JSON.stringify(r.result || r, null, 2));
  } else if (cmd === 'eval') {
    const r = await rpc(ws, 'Runtime.evaluate', { expression: a2, returnByValue: true, awaitPromise: true }, 15000);
    const v = r.result && r.result.result ? r.result.result.value : r;
    console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  } else if (cmd === 'evalall') {
    const t = await rpc(ws, 'Target.getTargets');
    const list = (t.result && t.result.targetInfos) || [];
    console.log('target 数: ' + list.length);
    for (const info of list) {
      console.log(`\n--- ${info.type} ${info.targetId} ${info.title || ''} ${info.url || ''}`);
      const att = await rpc(ws, 'Target.attachToTarget', { targetId: info.targetId, flatten: true }, 5000);
      if (att.error) { console.log('  attach 失败: ' + JSON.stringify(att.error)); continue; }
      const sid = att.result.sessionId;
      const id2 = Math.floor(Math.random() * 1e9);
      const res = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve({ error: 'timeout' }), 12000);
        const onMsg = (ev) => {
          let m; try { m = JSON.parse(ev.data); } catch { return; }
          if (m.id === id2) { clearTimeout(timer); ws.removeEventListener('message', onMsg); resolve(m); }
        };
        ws.addEventListener('message', onMsg);
        ws.send(JSON.stringify({ id: id2, sessionId: sid, method: 'Runtime.evaluate', params: { expression: a2, returnByValue: true, awaitPromise: true } }));
      });
      const v = res.result && res.result.result ? res.result.result.value : res;
      console.log('  => ' + (typeof v === 'string' ? v.slice(0, 1200) : JSON.stringify(v).slice(0, 1200)));
    }
  } else {
    console.log('未知命令');
  }
} finally {
  ws.close();
}
