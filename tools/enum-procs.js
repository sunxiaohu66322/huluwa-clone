// 用引擎自带 frida 枚举进程，对比系统枚举，定位 "WeChatAppEx.exe process not found" 的真因。
'use strict';
const path = require('path');
const { execFileSync } = require('child_process');
const RT = path.join(process.env.APPDATA, 'huluwa', 'driver-runtime');

function sysList() {
  const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq WeChatAppEx.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
  return out.split(/\r?\n/).map((l) => { const m = l.match(/^"WeChatAppEx\.exe","(\d+)"/i); return m ? Number(m[1]) : 0; }).filter(Boolean);
}

(async () => {
  const sys = sysList();
  console.log('tasklist 看到 WeChatAppEx =', sys.length, sys.join(','));

  const frida = require(path.join(RT, 'node_modules', 'frida'));
  console.log('frida.enumerateProcesses =', typeof frida.enumerateProcesses);

  // 宿主机枚举（不同版本的 API 名字不同，逐个试）
  const dev = await (frida.getLocalDevice ? frida.getLocalDevice() : Promise.resolve(null)).catch((e) => null);
  console.log('getLocalDevice ->', dev ? 'ok' : 'null', dev && dev.type);

  let procs = [];
  try {
    if (dev && dev.enumerateProcesses) procs = await dev.enumerateProcesses();
    else if (frida.enumerateProcesses) procs = await frida.enumerateProcesses();
  } catch (e) {
    console.log('enumerate error:', e.message);
  }
  console.log('frida 枚举到进程总数 =', procs.length);
  const hit = procs.filter((p) => /WeChatAppEx/i.test(p.name || ''));
  console.log('其中 WeChatAppEx =', hit.length);
  hit.slice(0, 10).forEach((p) => console.log('  pid', p.pid, p.name, p.parameters && p.parameters.path));

  // 全表里是否有任何 微信 相关
  const wx = procs.filter((p) => /Weixin|WeChat/i.test(p.name || ''));
  console.log('微信相关进程 =', wx.length, wx.slice(0, 8).map((p) => p.pid + ':' + p.name).join(','));
})();
