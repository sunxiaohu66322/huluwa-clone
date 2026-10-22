// 微上微 · 注入探针（spawn gating 版）
// 原理：微信对已运行的 WeChatAppEx 拒绝 frida 注入（refused to load frida-agent），
//       但在进程刚创建、保护尚未生效的瞬间注入可以成功。
// 用法: node.exe gate_probe.js [秒数]
const path = require('path');
const fs = require('fs');
const RT = process.env.APPDATA + '\\huluwa\\driver-runtime';
const frida = require(path.join(RT, 'node_modules', 'frida'));

const VER = process.argv[2] || '25459';
const TTL = parseInt(process.argv[3] || '300', 10) * 1000;
const cfg = JSON.parse(fs.readFileSync(path.join(RT, 'frida', 'config', 'addresses.' + VER + '.json'), 'utf8'));

const t0 = Date.now();
const ts = () => '[' + new Date().toISOString().slice(11, 19) + '] ';
const log = m => console.log(ts() + m);

const probeSrc = `
send('PROBE pid=' + Process.id + ' arch=' + Process.arch);
let tries = 0;
const wait = () => {
  if (++tries > 1200) { send('TIMEOUT_NO_FLUE'); return; }
  let m = null;
  try { m = Process.findModuleByName('flue.dll'); } catch (e) {}
  if (m) {
    send('FLUE base=' + m.base + ' size=' + m.size);
    send('MODULE_READY');
    return;
  }
  setTimeout(wait, 50);
};
wait();
`;

(async () => {
  const dev = await frida.getLocalDevice();
  log('cfg ver=' + cfg.Version + ' ttl=' + (TTL / 1000) + 's');

  let injected = 0, seen = 0, resumedOthers = 0;

  const onSpawn = async (spawn) => {
    seen++;
    const isTarget = /WeChatAppEx/i.test(spawn.name);
    if (!isTarget) {
      try { await dev.resume(spawn.pid); resumedOthers++; } catch (e) {}
      return;
    }
    log('TARGET spawn pid=' + spawn.pid + ' name=' + spawn.name);
    try {
      const s = await dev.attach(spawn.pid);
      const sc = await s.createScript(probeSrc, { name: 'wmw-probe' });
      sc.message.connect(m => {
        if (m.payload && m.payload.type === 'send') log('  -> ' + m.payload.payload);
        else log('  -> ' + JSON.stringify(m.payload));
      });
      await sc.load();          // 挂起态加载 agent：此时保护未生效
      injected++;
      log('  agent loaded, resuming...');
    } catch (e) {
      log('  inject FAIL: ' + (e && e.message));
    } finally {
      try { await dev.resume(spawn.pid); } catch (e) {}
    }
  };

  dev.on('spawn-added', onSpawn);
  await dev.enableSpawnGating();
  log('SPAWN_GATING_ON — 现在请关掉微信小店再重新打开（300 秒内有效）');

  const tick = setInterval(() => {
    const left = Math.round((TTL - (Date.now() - t0)) / 1000);
    log('...等待中 剩余' + left + 's  spawn事件=' + seen + ' 已注入=' + injected + ' 放行其他=' + resumedOthers);
  }, 15000);

  setTimeout(async () => {
    clearInterval(tick);
    try { await dev.disableSpawnGating(); log('SPAWN_GATING_OFF'); } catch (e) { log('off err ' + e.message); }
    log('SUMMARY injected=' + injected + ' spawnEvents=' + seen);
    process.exit(0);
  }, TTL);
})().catch(e => {
  log('FATAL ' + (e && e.stack || e));
  process.exit(1);
});
