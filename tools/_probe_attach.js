// 用葫芦娃自己那份 frida 去 attach 当前所有 WeChatAppEx，逐条打印结果
const frida = require('frida');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

(async () => {
  const list = await frida.enumerateProcesses();
  const targets = list.filter(p => /WeChatAppEx/i.test(p.name));
  console.log('WeChatAppEx 进程数 =', targets.length);
  let ok = 0, refused = 0, other = 0;
  for (const t of targets.slice(0, 6)) {
    let session = null;
    try {
      session = await Promise.race([
        frida.attach(t.pid),
        sleep(8000).then(() => { throw new Error('timeout'); })
      ]);
      ok++;
      console.log(`[OK    ] pid=${t.pid} 已 attach，尝试跑一行脚本…`);
      try {
        const s = await session.createScript('send({p: Process.arch});');
        s.on('message', m => console.log('         agent 回传:', JSON.stringify(m.payload)));
        await s.load();
        await sleep(1200);
      } catch (e) { console.log('         脚本执行失败:', e.message); }
    } catch (e) {
      const msg = (e && e.message) || String(e);
      if (/refused/i.test(msg)) { refused++; console.log(`[拒绝  ] pid=${t.pid}  ${msg}`); }
      else { other++; console.log(`[失败  ] pid=${t.pid}  ${msg}`); }
    } finally {
      if (session) {
        try { await session.detach(); } catch (err) {}
      }
    }
    await sleep(300);
  }
  console.log(`\n小结：成功 ${ok} / 拒绝 ${refused} / 其它失败 ${other}（共试 ${Math.min(6, targets.length)} 个）`);
  process.exit(0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
