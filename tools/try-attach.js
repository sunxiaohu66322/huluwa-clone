// 用「引擎自己的 frida 模块」测试能否 attach 微信小程序进程。
// 只读：attach 成功后立刻 detach，不加载任何脚本、不改内存。
// 目的：判定"微信拒绝注入"是普遍事实，还是只针对我们另装的 frida。
'use strict';
const path = require('path');
const { execFileSync } = require('child_process');

const RT = path.join(process.env.APPDATA, 'huluwa', 'driver-runtime');
const FRIDA_DIR = path.join(RT, 'node_modules', 'frida');

function pids() {
  try {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq WeChatAppEx.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
    return out.split(/\r?\n/)
      .map((l) => { const m = l.match(/^"WeChatAppEx\.exe","(\d+)"/i); return m ? Number(m[1]) : 0; })
      .filter(Boolean);
  } catch (e) { return []; }
}

function withTimeout(p, ms, tag) {
  return Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + tag + ' ' + ms + 'ms')), ms)),
  ]);
}

(async () => {
  console.log('node   =', process.version, process.execPath);
  let frida;
  try { frida = require(FRIDA_DIR); } catch (e) { console.log('require frida FAILED:', e.message); return; }
  console.log('frida  =', FRIDA_DIR);
  console.log('keys   =', Object.keys(frida).join(','));
  console.log('attach =', typeof frida.attach, ' injectLibraryFile =', typeof frida.injectLibraryFile, ' spawn =', typeof frida.spawn);

  const all = pids();
  console.log('WeChatAppEx pids =', all.length, all.join(','));

  // 挑最后一个（最新）进程试
  const targets = all.slice(-2);
  for (const pid of targets) {
    process.stdout.write(`\n--- pid ${pid} ---\n`);
    if (typeof frida.attach === 'function') {
      try {
        const s = await withTimeout(frida.attach(pid), 8000, 'attach');
        console.log('ATTACH OK, session keys =', Object.keys(s).join(','));
        try { await withTimeout(s.detach(), 3000, 'detach'); console.log('detached'); } catch (e) { console.log('detach err:', e.message); }
        console.log('RESULT = ATTACH_OK');
      } catch (e) {
        console.log('attach error:', e && e.message);
        console.log('RESULT = ATTACH_FAIL');
      }
    } else {
      console.log('no frida.attach in this binding; injectLibraryFile arity =', frida.injectLibraryFile && frida.injectLibraryFile.length);
      console.log('RESULT = NO_ATTACH_API');
    }
  }
})();
