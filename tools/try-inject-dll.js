// 判定微信小程序进程到底拦什么：
//   A. 拦截的是"frida 这个 agent 被加载"  → 换个普通 DLL 能进
//   B. 拦截的是"任何外来 DLL"          → 普通 DLL 也进不去
// 做法：用引擎自带的 frida 模块，向一个可完全打开的 WeChatAppEx 进程
//       加载一个系统自带、无害、且通常已在该进程中加载过的 version.dll。
// 只读意图：不写目标内存、不改其行为；成功后立即结束（不 hook 任何东西）。
'use strict';
const path = require('path');

const RT = path.join(process.env.APPDATA, 'huluwa', 'driver-runtime');
const frida = require(path.join(RT, 'node_modules', 'frida'));

const PID = Number(process.argv[2] || 0);
const DLL = process.argv[3] || path.join(process.env.WINDIR, 'System32', 'version.dll');

function race(p, ms, tag) {
  return Promise.race([
    Promise.resolve(p),
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + tag)), ms)),
  ]);
}

(async () => {
  console.log('pid =', PID, 'dll =', DLL);
  console.log('typeof injectLibraryFile =', typeof frida.injectLibraryFile, 'arity =', frida.injectLibraryFile && frida.injectLibraryFile.length);
  console.log('typeof injectLibraryBlob =', typeof frida.injectLibraryBlob, 'arity =', frida.injectLibraryBlob && frida.injectLibraryBlob.length);
  console.log('typeof getLocalDevice =', typeof frida.getLocalDevice);

  // 方式一：直接顶层调用
  try {
    const r = await race(frida.injectLibraryFile(PID, DLL), 8000, 'injectLibraryFile(top)');
    console.log('TOP-LEVEL RESULT =', r);
    console.log('VERDICT = DLL_LOAD_OK');
    return;
  } catch (e) {
    console.log('top-level error:', e && e.message);
  }

  // 方式二：经 LocalDevice
  try {
    const dev = await race(frida.getLocalDevice(), 8000, 'getLocalDevice');
    console.log('device keys =', Object.keys(dev).join(','));
    if (typeof dev.injectLibraryFile === 'function') {
      const r = await race(dev.injectLibraryFile(PID, DLL), 8000, 'dev.injectLibraryFile');
      console.log('DEVICE RESULT =', r);
      console.log('VERDICT = DLL_LOAD_OK');
      return;
    }
  } catch (e) {
    console.log('device error:', e && e.message);
  }
  console.log('VERDICT = DLL_LOAD_FAIL');
})();
