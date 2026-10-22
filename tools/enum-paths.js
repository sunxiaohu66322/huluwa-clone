// 查 frida 枚举能否带出进程路径（引擎靠路径匹配），并对照磁盘真实大小写。
'use strict';
const path = require('path');
const fs = require('fs');
const RT = path.join(process.env.APPDATA, 'huluwa', 'driver-runtime');

(async () => {
  const frida = require(path.join(RT, 'node_modules', 'frida'));
  const dev = await frida.getLocalDevice();

  for (const opts of [{}, { scope: 'full' }, { scope: 'minimal' }]) {
    try {
      const ps = await dev.enumerateProcesses(opts);
      const hit = ps.filter((p) => /WeChatAppEx/i.test(p.name || ''));
      const withPath = hit.filter((p) => p.parameters && p.parameters.path);
      console.log(`opts=${JSON.stringify(opts)} total=${ps.length} wechat=${hit.length} 带路径=${withPath.length}`);
      withPath.slice(0, 3).forEach((p) => console.log('   ', p.pid, p.parameters.path));
    } catch (e) {
      console.log(`opts=${JSON.stringify(opts)} error: ${e.message}`);
    }
  }

  // 磁盘真实大小写
  const base = 'F:\\Users\\Administrator\\AppData\\Roaming\\Tencent\\xwechat';
  try {
    const names = fs.readdirSync(base);
    console.log('\n磁盘上 xwechat 下的条目:', names.join(' | '));
    const sub = path.join(base, names.find((n) => /xplugin/i.test(n)) || 'XPlugin');
    console.log('XPlugin 真名 =', path.basename(sub));
    const subs = fs.readdirSync(sub).map((x) => x);
    console.log('其下条目:', subs.join(' | '));
  } catch (e) {
    console.log('磁盘列举失败:', e.message);
  }
})();
