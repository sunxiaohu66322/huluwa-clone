'use strict';
/**
 * 引擎启动器（本机验证得到的协议）
 *
 * 依据：ext_D\main.deob.js  startDriver()
 *   spawn(driverDir\node.exe, ["index.js","--debug-frida","--scripts-stdin"],
 *         { cwd: driverDir, env: childEnv(), windowsHide: true,
 *           stdio: ["pipe","pipe","pipe"] })
 *   stdin.write(JSON.stringify({ scripts: g_scripts || {}, scriptKey: g_scriptKey || '', relay: ... }) + "\n")
 *   stdin.end()
 *
 * 含义（这条最重要）：
 *   引擎本身是"纯本地"的 —— 脚本通过 stdin 一次性喂进去，喂完就关。
 *   也就是说：只要拿到脚本，就不需要任何服务器，也不需要动 Electron 外壳。
 *
 * 端口：
 *   9421  驱动调试口（frida 侧）
 *   62000 CDP 代理口（网页调试协议，可直接连 WeChatAppEx 页面）
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const DEFAULT_RUNTIME = 'F:\\Users\\Administrator\\AppData\\Roaming\\huluwa\\driver-runtime';
const DEBUG_PORT = 9421;
const CDP_PORT = 62000;

function loadScriptBundle(file) {
  if (!file) return {};
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const obj = JSON.parse(raw);
  // 允许两种写法：{scripts:{...}} 或直接 {...}
  return obj && obj.scripts ? obj.scripts : obj;
}

function buildPayload(scripts, scriptKey, relay) {
  return JSON.stringify({
    scripts: scripts || {},
    scriptKey: scriptKey || '',
    relay: relay || ''
  });
}

/**
 * 启动引擎
 * @param {object} opt {runtimeDir, scriptsFile, scriptKey, relay, logFile, dryRun}
 */
function launch(opt) {
  opt = opt || {};
  const runtimeDir = opt.runtimeDir || DEFAULT_RUNTIME;
  const nodeExe = path.join(runtimeDir, 'node.exe');
  const entry = path.join(runtimeDir, 'index.js');

  if (!fs.existsSync(nodeExe)) throw new Error('缺少引擎可执行文件: ' + nodeExe);
  if (!fs.existsSync(entry)) throw new Error('缺少引擎入口: ' + entry);

  const scripts = opt.scriptsFile ? loadScriptBundle(opt.scriptsFile) : {};
  const payload = buildPayload(scripts, opt.scriptKey, opt.relay);

  if (opt.dryRun) {
    return {
      dryRun: true,
      runtimeDir,
      nodeExe,
      entry,
      args: ['index.js', '--debug-frida', '--scripts-stdin'],
      scriptKeys: Object.keys(scripts),
      payloadBytes: Buffer.byteLength(payload, 'utf8'),
      payloadPreview: payload.length > 400 ? payload.slice(0, 400) + '…' : payload,
      ports: { debug: DEBUG_PORT, cdp: CDP_PORT }
    };
  }

  const env = Object.assign({}, process.env, {
    ELECTRON_RUN_AS_NODE: undefined
  });

  const proc = spawn(nodeExe, ['index.js', '--debug-frida', '--scripts-stdin'], {
    cwd: runtimeDir,
    env,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });

  const logFile = opt.logFile || path.join(__dirname, '..', 'logs', 'engine.log');
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const logStream = fs.createWriteStream(logFile, { flags: 'a' });
  const stamp = () => new Date().toLocaleString('zh-CN', { hour12: false });
  const pipe = (stream, tag) => stream.on('data', (b) => {
    logStream.write(`[${stamp()}]${tag} ${b.toString().replace(/\s+$/, '')}\n`);
  });
  pipe(proc.stdout, '');
  pipe(proc.stderr, '[err]');

  try {
    proc.stdin.write(payload + '\n');
    proc.stdin.end();
  } catch (e) {
    logStream.write(`[${stamp()}] 向引擎写脚本失败: ${e.message}\n`);
  }

  return {
    dryRun: false,
    pid: proc.pid,
    runtimeDir,
    logFile,
    scriptKeys: Object.keys(scripts),
    payloadBytes: Buffer.byteLength(payload, 'utf8'),
    ports: { debug: DEBUG_PORT, cdp: CDP_PORT },
    stop: () => { try { proc.kill(); } catch (_) {} }
  };
}

module.exports = { launch, buildPayload, loadScriptBundle, DEFAULT_RUNTIME, DEBUG_PORT, CDP_PORT };
