'use strict';
/**
 * 引擎管理（我们自己的实现，不含任何授权/上报逻辑）
 *
 * 协议来源：原软件 startDriver() 的实测代码
 *   spawn(node.exe, ["index.js","--debug-frida","--scripts-stdin"], {stdio:["pipe","pipe","pipe"]})
 *   stdin.write(JSON.stringify({scripts, scriptKey, relay}) + "\n"); stdin.end();
 * 实测引擎输出（本机已跑通）：
 *   [server] debug server running on ws://127.0.0.1:9421
 *   [server] 服务 server running on ws://127.0.0.1:62000
 *   [drive] control API on http://127.0.0.1:9422 (/drive/status, /drive/eval, /collect/*, /shops/*)
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const CTRL_PORT = 9422;
const DEBUG_PORT = 9421;
const CDP_PORT = 62000;

function defaultRuntimeDir() {
  return path.join(process.env.APPDATA || '', 'huluwa', 'driver-runtime');
}

const CTRL_TOKEN_HEADER = 'x-ctrl-token';   // 实测自 index.jsc 字符串表
let CONTROL_TOKEN = '';                     // 我们自己起的引擎才拿得到

function httpJson(method, urlPath, body, timeoutMs) {
  return new Promise((resolve) => {
    const data = body == null ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = { Accept: 'application/json' };
    if (data) Object.assign(headers, { 'Content-Type': 'application/json', 'Content-Length': data.length });
    if (CONTROL_TOKEN) headers[CTRL_TOKEN_HEADER] = CONTROL_TOKEN;
    const req = http.request(
      {
        host: '127.0.0.1',
        port: CTRL_PORT,
        path: urlPath,
        method,
        timeout: timeoutMs || 20000,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch (_) {}
          resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, json, text });
        });
      }
    );
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', (e) => resolve({ ok: false, status: 0, json: null, text: String(e.message || e) }));
    if (data) req.write(data);
    req.end();
  });
}

class Engine {
  constructor(opts) {
    opts = opts || {};
    this.runtimeDir = opts.runtimeDir || defaultRuntimeDir();
    this.scriptBundle = opts.scriptBundle || {};
    this.scriptKey = opts.scriptKey || '';
    this.relay = opts.relay || '';
    this.proc = null;
    this.adopted = false;          // true = 复用别人已经在跑的引擎（我们不拥有它）
    this.logs = [];
    this.startedAt = 0;
    this.logFile = opts.logFile || path.join(__dirname, '..', 'logs', 'engine.log');
    this._ensureLogDir();
  }

  _ensureLogDir() {
    try { fs.mkdirSync(path.dirname(this.logFile), { recursive: true }); } catch (_) {}
  }

  _log(line) {
    const s = `[${new Date().toISOString()}] ${line}`;
    this.logs.push(s);
    if (this.logs.length > 800) this.logs.splice(0, this.logs.length - 800);
    try { fs.appendFileSync(this.logFile, s + '\n'); } catch (_) {}
  }

  isRunning() {
    if (this.adopted) return true;
    return !!(this.proc && !this.proc.killed && this.proc.exitCode === null);
  }

  /**
   * 探测控制口上是否已经有一个引擎（可能已在采集、甚至已注入成功）。
   * 实测教训：9422/9421/62000 是固定端口，谁先占谁算。若原生软件已在跑，
   * 我们再 spawn 一个必然起不来 —— 而请求会打到原生那个引擎上，
   * 看起来像"我的引擎连不上"，其实是两个进程抢同一个口。
   */
  async probe(timeoutMs) {
    const s = await httpJson('GET', '/drive/status', null, timeoutMs || 1200);
    if (s.ok && s.json && typeof s.json === 'object') return { alive: true, status: s.json };
    return { alive: false, status: null, error: s.text };
  }

  /** 注入实况：attached / refused / contexts —— 判断"能不能采"的唯一依据 */
  async attachInfo() {
    const p = await this.probe(2500);
    const st = p.status || {};
    const inj = st.inject || {};
    return {
      alive: p.alive,
      adopted: this.adopted,
      connected: !!st.connected,
      unresponsive: !!st.unresponsive,
      attached: Number(inj.attached || 0),
      refused: Number(inj.refused || 0),
      everConnected: !!st.everConnected,
      lastError: inj.lastError || '',
      deniedError: inj.deniedError || '',
      contexts: Array.isArray(st.execContexts) ? st.execContexts.length : 0,
      origins: [...new Set((st.execContexts || []).map((x) => x && x.origin).filter(Boolean))],
    };
  }

  /** 启动引擎。返回 {ok, pid, ports, error} */
  async start() {
    if (this.isRunning()) return { ok: true, pid: this.proc && this.proc.pid, already: true, adopted: this.adopted, ports: this.ports() };

    // ① 先看端口上是不是已经有一个引擎
    const p0 = await this.probe(1200);
    if (p0.alive) {
      this.adopted = true;
      const prev = CONTROL_TOKEN;
      CONTROL_TOKEN = '';            // 外部引擎的令牌我们不知道，别拿自己的去试
      this._log('9422 上已有引擎在运行 → 直接复用（不另起，避免端口冲突）');
      this._log('注意：复用时 /drive/eval 需要对方令牌，会 403；/collect/* 不受影响，采集正常');
      return { ok: true, adopted: true, reused: true, ports: this.ports(), status: p0.status, tokenLost: !!prev };
    }

    const nodeExe = path.join(this.runtimeDir, 'node.exe');
    const entry = path.join(this.runtimeDir, 'index.js');
    if (!fs.existsSync(nodeExe)) return { ok: false, error: '找不到引擎: ' + nodeExe };
    if (!fs.existsSync(entry)) return { ok: false, error: '找不到入口: ' + entry };

    // 脚本一律走 stdin 注入，绝不往引擎目录写文件
    // —— 引擎目录可能与其它软件共用，写文件会造成互相污染（实测 stdin 已足够）。
    if (this.writeDevFile && Object.keys(this.scriptBundle).length) {
      const devFile = path.join(this.runtimeDir, '_scripts.dev.json');
      try {
        fs.writeFileSync(devFile, JSON.stringify({ scripts: this.scriptBundle, scriptKey: this.scriptKey }, null, 2), 'utf8');
        this._log(`已写入本地脚本包 ${devFile}（${Object.keys(this.scriptBundle).length} 段）`);
      } catch (e) { this._log('写本地脚本包失败: ' + e.message); }
    }

    // 环境变量必须与原软件 childEnv() 对齐 —— 引擎会读取 COLLECTOR_OUTPUT / PROXY_BASE。
    // 另有两个实测才发现的：
    //   COLLECTOR_RELAY / COLLECTOR_RELAY_TOKEN —— 控制口的鉴权令牌，
    //   缺了它 /drive/eval 会回 "forbidden: control token required"，
    //   /collect/* 不校验令牌但 /drive/* 校验。
    this.controlToken = this.controlToken || require('crypto').randomBytes(16).toString('hex');
    CONTROL_TOKEN = this.controlToken;
    const childEnv = Object.assign({}, process.env, {
      COLLECTOR_OUTPUT: this.outputDir || path.join(__dirname, '..', 'data'),
      PROXY_BASE: 'http://localhost:18801',
      COLLECTOR_RELAY: 'http://127.0.0.1:18803',
      COLLECTOR_RELAY_TOKEN: this.controlToken,
    });
    delete childEnv.COLLECTOR_DISCOVER;        // 原软件仅在 dev 模式置 1
    delete childEnv.COLLECTOR_SCRIPTS_DATA;

    const proc = spawn(nodeExe, ['index.js', '--debug-frida', '--debug-main', '--scripts-stdin'], {
      cwd: this.runtimeDir,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: childEnv,
    });

    this.proc = proc;
    this.startedAt = Date.now();

    const onChunk = (buf) => {
      const text = buf.toString('utf8');
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) { this._log(line.trim()); }
      }
    };
    proc.stdout.on('data', onChunk);
    proc.stderr.on('data', onChunk);
    proc.on('exit', (code) => { this._log(`引擎退出 code=${code}`); this.proc = null; });

    // 通过 stdin 注入脚本包（原软件同款协议）
    const payload = {
      scripts: this.scriptBundle,
      scriptKey: this.scriptKey,
      relay: this.relay,
    };
    try {
      proc.stdin.write(JSON.stringify(payload) + '\n');
      proc.stdin.end();
      this._log(`stdin 已注入脚本 ${Object.keys(this.scriptBundle).length} 段`);
    } catch (e) {
      this._log('stdin 注入失败: ' + e.message);
    }

    // 等控制口起来
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      const s = await httpJson('GET', '/drive/status', null, 1500);
      if (s.ok || s.status === 200) {
        this._log('控制口就绪 9422');
        return { ok: true, pid: proc.pid, ports: this.ports(), status: s.json };
      }
    }
    return { ok: false, error: '控制口 9422 在 10 秒内未就绪', pid: proc.pid, logs: this.logs.slice(-15) };
  }

  async stop() {
    if (this.adopted) {
      this.adopted = false;
      this._log('已解除复用：外部引擎保持不动（不是我们起的，不替它关）');
      return { ok: true, detached: true, note: '外部引擎未终止' };
    }
    if (!this.isRunning()) return { ok: true, already: true };
    const pid = this.proc.pid;
    try { this.proc.kill(); } catch (_) {}
    await new Promise((r) => setTimeout(r, 400));
    return { ok: true, pid };
  }

  async restart() { await this.stop(); return this.start(); }

  ports() { return { debug: DEBUG_PORT, cdp: CDP_PORT, ctrl: CTRL_PORT }; }

  // ---------- 只读/控制 API ----------
  status()      { return httpJson('GET', '/drive/status', null, 5000); }
  contexts()    { return httpJson('GET', '/drive/contexts', null, 5000); }
  evalJs(code)  { return httpJson('POST', '/drive/eval', { code }, 30000); }
  /**
   * /drive/nav 只读当前路由并回报，不改变页面（2026-10-22 实测：连调 4 个不同 path，
   * 页面始终停在 productDetail）。因此可以传一个必然不存在的路径当无害探针，
   * 用来判断「小程序逻辑层是否还活着」——这是 attached=1 无法回答的问题。
   */
  nav(path)     { return httpJson('POST', '/drive/nav' + this._qs({ path }), {}, 8000); }
  shops()       { return httpJson('GET', '/shops/list', null, 8000); }
  shopAdd(body) { return httpJson('POST', '/shops/add', body || {}, 8000); }
  shopRemove(body) { return httpJson('POST', '/shops/remove', body || {}, 8000); }
  shopClear()   { return httpJson('POST', '/shops/clear', {}, 8000); }
  shopImport(body) { return httpJson('POST', '/shops/import', body || {}, 8000); }
  shopHistory() { return httpJson('GET', '/shops/history', null, 8000); }

  // ---------- 采集（实测：引擎从 **查询串** 读参数，不读 JSON body） ----------
  _qs(obj) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(obj || {})) {
      if (v == null || v === '') continue;
      p.set(k, String(v));
    }
    const s = p.toString();
    return s ? '?' + s : '';
  }

  collectKeyword(body) {
    const b = body || {};
    // 参数名必须与原版界面一致：kw / maxPages / sort / priceMin / priceMax / services / recommend / delayMs
    // （实测：传 limit 会被忽略，结果换成了别的默认值）
    return httpJson('POST', '/collect/keyword' + this._qs({
      kw: b.kw || b.keyword,
      maxPages: b.maxPages || b.pages || 10,
      sort: b.sort,
      priceMin: b.priceMin,
      priceMax: b.priceMax,
      services: Array.isArray(b.services) ? b.services.join(',') : b.services,
      recommend: Array.isArray(b.recommend) ? b.recommend.join(',') : b.recommend,
      delayMs: b.delayMs,
    }), {}, 600000);
  }

  /** 采集实时进度（原版界面每 800ms 轮询这个） */
  collectLive(kind) {
    return httpJson('GET', '/collect/' + (kind || 'keyword') + '/live', null, 8000);
  }

  collectStop(kind) {
    return httpJson('GET', '/collect/' + (kind || 'keyword') + '/stop', null, 8000);
  }

  collectProduct(body) {
    const b = body || {};
    return httpJson('POST', '/collect/product' + this._qs({ id: b.id || b.productId, url: b.url }), {}, 300000);
  }

  collectShop(body) {
    const b = body || {};
    return httpJson('POST', '/collect/shop' + this._qs({ id: b.id, name: b.name, keyword: b.keyword, data: b.data }), {}, 900000);
  }

  collectShopsBatch(body) {
    const b = body || {};
    return httpJson('POST', '/collect/shops/batch' + this._qs({ ids: b.ids, data: b.data }), {}, 1800000);
  }

  shopDeep(body) {
    const b = body || {};
    return httpJson('POST', '/collect/shop/deep' + this._qs({ id: b.id, name: b.name }), {}, 900000);
  }

  shopProbe(body) {
    const b = body || {};
    return httpJson('POST', '/collect/shop/probe' + this._qs({ id: b.id, name: b.name }), {}, 60000);
  }

  /** 通用转发（前端自由调用 /collect|/drive|/shops 前缀的接口） */
  proxy(method, urlPath, body, timeoutMs) {
    if (!/^\/(drive|collect|shops|monitor)\//.test(urlPath)) {
      return Promise.resolve({ ok: false, status: 400, error: '不允许的路径: ' + urlPath });
    }
    return httpJson(method, urlPath, body, timeoutMs || 120000);
  }

  recentLogs(n) { return this.logs.slice(-(n || 120)); }
}

module.exports = { Engine, CTRL_PORT, DEBUG_PORT, CDP_PORT, defaultRuntimeDir, httpJson };
