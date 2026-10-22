// 独立 frida 注入：不依赖官方引擎的 attach 逻辑
// 用法: node.exe inject.js [版本号]
const path = require('path');
const fs = require('fs');

const RT = process.env.APPDATA + '\\huluwa\\driver-runtime';
const frida = require(path.join(RT, 'node_modules', 'frida'));

const wantVer = process.argv[2] || '25459';
const cfgPath = path.join(RT, 'frida', 'config', 'addresses.' + wantVer + '.json');
if (!fs.existsSync(cfgPath)) { console.log('NO_TABLE ' + cfgPath); process.exit(2); }
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
let hookSrc = fs.readFileSync(path.join(RT, 'frida', 'hook.js'), 'utf8');
hookSrc = hookSrc.replace('`@@CONFIG@@`', JSON.stringify(cfg));

function log(m){ console.log('[' + new Date().toISOString().slice(11,19) + '] ' + m); }

(async () => {
  const dev = await frida.getLocalDevice();
  const procs = await dev.enumerateProcesses();
  const cands = procs.filter(p => /WeChatAppEx/i.test(p.name));
  log('WeChatAppEx processes: ' + cands.length + '  cfgVer=' + cfg.Version);
  if (!cands.length) { log('NO_TARGET'); process.exit(3); }

  // 优先选已加载 flue.dll 的（体积大、带 runtime 目录的通常是主容器）
  let attached = 0, ok = 0;
  for (const p of cands) {
    try {
      const s = await dev.attach(p.pid);
      const script = await s.createScript(hookSrc, { name: 'huluwa-hook' });
      script.message.connect(m => {
        const t = m.payload && m.payload.type === 'send' ? m.payload.payload : JSON.stringify(m.payload);
        log('  [pid ' + p.pid + '] ' + t);
      });
      await script.load();
      attached++;
      log('ATTACHED pid=' + p.pid + ' name=' + p.name);
      // 读模块版本
      const probe = await s.createScript(
        'var m=Process.findModuleByName("flue.dll");' +
        'send(m ? ("flue.dll base="+m.base+" size="+m.size) : "flue.dll NOT LOADED");'
      );
      probe.message.connect(mm => { if(mm.payload && mm.payload.type==='send') log('  ' + JSON.stringify(mm.payload.payload)); });
      await probe.load();
    } catch (e) {
      log('FAIL pid=' + p.pid + ': ' + (e && e.message));
    }
  }
  log('total attached=' + attached);
  setTimeout(() => { log('DONE'); process.exit(0); }, 8000);
})().catch(e => { log('ERR ' + (e && e.stack || e)); process.exit(1); });
