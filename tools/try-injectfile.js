// 决定性实验：用引擎自带 frida 的 injectLibraryFile，塞一个"和 frida 毫无关系"的系统 DLL。
// 目的：分辨微信拦的是「frida 这一种载荷」还是「一切外来模块」。
// 只读性：不新建线程逻辑、不执行任何有害动作；塞完立即核对目标进程是否存活。
'use strict';
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const RT = path.join(process.env.APPDATA, 'huluwa', 'driver-runtime');

function alive(pid) {
  try {
    const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
    return out.includes(String(pid));
  } catch (e) { return false; }
}

const PID = Number(process.argv[2] || 0);
const DLL = process.argv[3] || 'C:\\Windows\\System32\\version.dll';
const ENTRY = process.argv[4] || '';

(async () => {
  console.log('target pid =', PID, 'alive =', alive(PID));
  console.log('dll =', DLL, fs.existsSync(DLL) ? '(存在)' : '(不存在!)');
  console.log('entry =', JSON.stringify(ENTRY));
  console.log('签名 =', '（系统 DLL，微软签名，与 frida 无任何关系）');

  const frida = require(path.join(RT, 'node_modules', 'frida'));
  console.log('injectLibraryFile arity =', frida.injectLibraryFile && frida.injectLibraryFile.length);

  const t0 = Date.now();
  const result = await new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; resolve({ status: 'TIMEOUT_12S' }); } }, 12000);
    try {
      const ret = frida.injectLibraryFile(PID, DLL, ENTRY, (err, id) => {
        if (done) return;
        done = true; clearTimeout(timer);
        resolve(err ? { status: 'ERROR', message: err.message, code: err.code } : { status: 'OK', id });
      });
      if (ret && typeof ret.then === 'function') {
        ret.then((v) => { if (!done) { done = true; clearTimeout(timer); resolve({ status: 'PROMISE_OK', value: v }); } })
           .catch((e) => { if (!done) { done = true; clearTimeout(timer); resolve({ status: 'PROMISE_ERROR', message: e && e.message }); } });
      }
    } catch (e) {
      if (!done) { done = true; clearTimeout(timer); resolve({ status: 'THROW', message: e.message }); }
    }
  });

  console.log('耗时 =', ((Date.now() - t0) / 1000).toFixed(1) + 's');
  console.log('结果 =', JSON.stringify(result));
  console.log('目标进程事后存活 =', alive(PID));
})();
