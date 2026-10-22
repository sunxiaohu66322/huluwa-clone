'use strict';
/**
 * tools/worker-probe.js —— 到 11 个 worker target 里去挖 productId
 *
 * 背景：页面层（ctx 1/5/6/7）只有渲染后的 WXML，商品数据由原生层持有。
 *       Target.getTargets 里还挂着 11 个 type=worker，逻辑层（V8）可能在其中。
 *
 * 用法：node tools/worker-probe.js [port] [--all]
 *   --all  也 attach 非 worker 的 target（page/iframe/other）
 *
 * 只读：只用 Runtime.evaluate 读值，不改页面、不点击、不导航。
 */

const PORT = Number((process.argv[2] || '62000').replace(/\D/g, '')) || 62000;
const URL = `ws://127.0.0.1:${PORT}`;
const INCLUDE_ALL = process.argv.includes('--all');
const WS = globalThis.WebSocket || require('ws');

const out = { port: PORT, ts: new Date().toISOString(), targets: [], results: [], errors: [] };

function main() {
  return new Promise((resolve) => {
    const ws = new WS(URL);
    let id = 0;
    const waits = new Map();

    const send = (method, params = {}, sessionId = null, timeout = 9000) =>
      new Promise((res) => {
        const i = ++id;
        const t = setTimeout(() => { waits.delete(i); res({ __timeout: true }); }, timeout);
        waits.set(i, (m) => { clearTimeout(t); res(m); });
        const msg = { id: i, method, params };
        if (sessionId) msg.sessionId = sessionId;
        try { ws.send(JSON.stringify(msg)); } catch (e) { clearTimeout(t); waits.delete(i); res({ __send_error: String(e) }); }
      });

    const onMsg = (raw) => {
      let m;
      try { m = JSON.parse(typeof raw === 'string' ? raw : (raw.data || raw)); } catch (_) { return; }
      if (m && m.id && waits.has(m.id)) { const f = waits.get(m.id); waits.delete(m.id); f(m); }
    };

    const ready = () => {
      ws.addEventListener('open', async () => {
        ws.addEventListener('message', (e) => onMsg(e.data));

        // ---------- 0) 连通性 ----------
        const ping = await send('Runtime.evaluate', { expression: '1+1', returnByValue: true });
        if (!(ping && ping.result && ping.result.result && ping.result.result.value === 2)) {
          out.errors.push('CDP 不通: ' + JSON.stringify(ping).slice(0, 200));
          finish(); return;
        }

        // ---------- 1) 枚举 target ----------
        const tl = await send('Target.getTargets', {});
        const all = (tl && tl.result && tl.result.targetInfos) || [];
        out.targets = all.map(t => ({
          type: t.type, id: (t.targetId || '').slice(0, 12),
          title: (t.title || '').slice(0, 40), url: (t.url || '').slice(0, 90),
        }));

        const want = INCLUDE_ALL ? all : all.filter(t => /worker|other|iframe/i.test(t.type));
        out.picked = want.length;

        // ---------- 2) 逐个 attach + 探 ----------
        const PROBE = `(function(){
          var o = { loc: (self.location && self.location.href) || '', keys: [], hit: 0, samples: [], arr: 0 };
          try { o.keys = Object.keys(globalThis).slice(0, 80); } catch(e) {}
          var seen = new WeakSet(), budget = 4000;
          function walk(x, d) {
            if (!x || typeof x !== 'object' || d > 4 || budget-- <= 0 || o.hit >= 6) return;
            try { if (seen.has(x)) return; seen.add(x); } catch(e) { return; }
            var ks;
            try { ks = Object.keys(x); } catch(e) { return; }
            for (var i = 0; i < ks.length; i++) {
              var k = ks[i], v;
              try { v = x[k]; } catch(e) { continue; }
              if (/^(productId|goodsId|spuId|product_id|goods_id|goodsID)$/i.test(k)) {
                o.hit++;
                if (o.samples.length < 4) {
                  var s = String(v);
                  if (/^\\d{8,}$/.test(s)) o.samples.push({ key: k, val: s, src: 'key' });
                }
              }
              if (typeof v === 'string' && /^\\d{10,}$/.test(v) && /id$/i.test(k)) {
                if (o.samples.length < 4) o.samples.push({ key: k, val: v, src: 'idkey' });
              }
              if (v && typeof v === 'object') walk(v, d + 1);
            }
          }
          try { walk(globalThis, 0); } catch(e) {}
          try {
            var t = document ? document.body && document.body.innerText : '';
          } catch(e) {}
          return JSON.stringify(o).slice(0, 2000);
        })()`;

        for (const t of want) {
          const rec = { targetId: t.targetId, type: t.type, title: (t.title || '').slice(0, 30), url: (t.url || '').slice(0, 70) };
          const at = await send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
          const sid = at && at.result && at.result.sessionId;
          if (!sid) { rec.attach = 'fail: ' + JSON.stringify(at).slice(0, 120); out.results.push(rec); continue; }
          rec.attach = 'ok';

          const r = await send('Runtime.evaluate', { expression: PROBE, returnByValue: true, awaitPromise: false }, sid, 9000);
          const v = r && r.result && r.result.result ? r.result.result.value : null;
          if (typeof v === 'string') {
            try {
              const p = JSON.parse(v);
              rec.loc = p.loc; rec.hit = p.hit; rec.samples = p.samples;
              rec.keys_head = (p.keys || []).slice(0, 25);
            } catch (_) { rec.raw = v.slice(0, 300); }
          } else {
            rec.raw = JSON.stringify(r).slice(0, 200);
          }
          out.results.push(rec);
          try { await send('Target.detachFromTarget', { sessionId: sid }); } catch (_) {}
        }

        finish();
      });
      ws.addEventListener('error', () => { out.errors.push('ws error'); finish(); });
    };

    let done = false;
    const finish = () => {
      if (done) return; done = true;
      try { ws.close(); } catch (_) {}
      resolve();
    };

    ready();
  });
}

main().then(() => {
  console.log(JSON.stringify(out, null, 2));
  const hitAny = out.results.some(r => (r.hit || 0) > 0 || (r.samples || []).length > 0);
  process.exit(hitAny ? 0 : 4);
});
