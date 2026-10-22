// 定向探测：分别对 renderer(带appid) / gpu / browser 试 attach，报真实错误
const path = require('path');
const frida = require(path.join(process.env.APPDATA, 'huluwa', 'driver-runtime', 'node_modules', 'frida'));

const ONLY = process.argv.slice(2).map(Number).filter(Boolean);

(async () => {
  const dev = await frida.getLocalDevice();
  const procs = await dev.enumerateProcesses({ scope: frida.Scope.Metadata });
  console.log('total visible procs =', procs.length);
  console.log('51612 visible =', procs.some(p => p.pid === 51612));
  const w = procs.filter(p => p.name === 'WeChatAppEx.exe');
  console.log('visible WeChatAppEx =', JSON.stringify(w.map(p => p.pid)));

  const targets = ONLY.length ? ONLY : w.map(p => p.pid);
  for (const pid of targets) {
    const meta = procs.find(p => p.pid === pid);
    console.log('--- pid', pid, meta ? '(visible)' : '(NOT visible)');
    try {
      const s = await dev.attach(pid);
      console.log('    ATTACH OK session=' + s.pid);
      try {
        const script = await s.createScript('rpc.exports = { hi() { return "ok"; } };');
        await script.load();
        const r = await script.exports.hi();
        console.log('    SCRIPT LOAD OK ->', r);
        await script.unload();
      } catch (e2) {
        console.log('    SCRIPT FAIL :: ' + e2.message);
      }
      await s.detach();
      console.log('    DETACHED');
    } catch (e) {
      console.log('    ATTACH FAIL :: ' + e.message);
    }
  }
})().catch(e => { console.log('FATAL:', e && e.message); process.exit(1); });
