// 只读诊断：复刻 win32.ts 的选进程逻辑，并对选中的 pid 单独试 attach
const path = require('path');
const frida = require(path.join(process.env.APPDATA, 'huluwa', 'driver-runtime', 'node_modules', 'frida'));

(async () => {
  const dev = await frida.getLocalDevice();
  const procs = await dev.enumerateProcesses({ scope: frida.Scope.Metadata });
  const w = procs.filter(p => p.name === 'WeChatAppEx.exe');
  console.log('WeChatAppEx count =', w.length);

  const rows = w.map(p => ({
    pid: p.pid,
    ppid: p.parameters.ppid,
    path: (p.parameters.path || '').slice(-100),
    hasArgv: Array.isArray(p.parameters.argv) ? p.parameters.argv.length : -1
  }));
  for (const r of rows) console.log('  pid', r.pid, 'ppid', r.ppid, 'argc', r.hasArgv, r.path);

  // 与上游一致：取出现次数最多的 ppid
  const counts = {};
  for (const r of rows) counts[String(r.ppid)] = (counts[String(r.ppid)] || 0) + 1;
  console.log('ppid counts =', JSON.stringify(counts));
  let best = null, bestN = -1;
  for (const k in counts) if (counts[k] > bestN) { bestN = counts[k]; best = k; }
  console.log('CHOSEN ppid =', best, '(x' + bestN + ')');

  const target = procs.find(p => p.pid === Number(best));
  if (!target) { console.log('TARGET NOT FOUND among', procs.length, 'procs'); return; }
  const argv = Array.isArray(target.parameters.argv) ? target.parameters.argv : [];
  console.log('TARGET name =', target.name, 'pid =', target.pid);
  console.log('TARGET path =', target.parameters.path);
  console.log('TARGET argv =', argv.join(' ').slice(0, 400));
  const matchPath = argv.find(e => String(e).startsWith('--flue-runtime-dir')) || target.parameters.path;
  const nums = matchPath ? String(matchPath).match(/\d+/g) : null;
  console.log('VERSION matched =', nums ? nums[nums.length - 1] : '(none)');

  for (const tryPid of [Number(best), w.length ? w[0].pid : null]) {
    if (!tryPid) continue;
    try {
      const s = await dev.attach(tryPid);
      console.log('ATTACH OK pid=' + tryPid + ' session=' + s.pid);
      await s.detach();
      console.log('DETACHED pid=' + tryPid);
    } catch (e) {
      console.log('ATTACH FAIL pid=' + tryPid + ' :: ' + e.message);
    }
  }
})().catch(e => { console.log('FATAL:', e && e.message); process.exit(1); });
