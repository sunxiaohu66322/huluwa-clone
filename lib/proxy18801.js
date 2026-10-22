'use strict';
/**
 * 18801 兼容服务（替代原软件的 proxy-service.exe 中引擎需要的那部分）
 *
 * 依据：原软件 childEnv() 把 PROXY_BASE=http://localhost:18801 传给引擎，
 * 而引擎字节码里确实读取 PROXY_BASE / COLLECTOR_OUTPUT / COLLECTOR_DISCOVER。
 * 该端口未监听时，引擎既不报错也不去 attach 小程序（实测 attached=0、无任何日志）。
 *
 * 这里只提供引擎会去打的最小接口，绝不接管系统代理、不改 hosts、不碰微信流量。
 */

const http = require('http');

const PORT = 18801;
const HOST = '127.0.0.1';

const state = {
  products: [],
  started: false,
  hits: {},
};

function json(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
  });
  res.end(body);
}

function handle(req, res) {
  const p = (req.url || '/').split('?')[0];
  state.hits[p] = (state.hits[p] || 0) + 1;

  if (p === '/api/products' || p === '/api/products/list') {
    return json(res, 200, { ok: true, success: true, total: state.products.length, products: state.products });
  }
  if (p === '/api/start') {
    state.started = true;
    return json(res, 200, { ok: true, success: true, running: true });
  }
  if (p === '/api/stop') {
    state.started = false;
    return json(res, 200, { ok: true, success: true, running: false });
  }
  if (p === '/api/status') {
    return json(res, 200, { ok: true, running: state.started, total: state.products.length });
  }
  // 兜底：引擎/驱动可能问别的接口，一律回成功，避免它卡住
  return json(res, 200, { ok: true, success: true, data: [] });
}

function start() {
  return new Promise((resolve) => {
    const srv = http.createServer(handle);
    srv.on('error', (e) => {
      // 端口被占用（例如原软件正在跑）不算错误，直接复用
      resolve({ ok: true, reused: true, note: String((e && e.code) || e) });
    });
    srv.listen(PORT, HOST, () => {
      console.log(`[18801] 兼容服务已启动 http://${HOST}:${PORT}（不接管系统代理）`);
      resolve({ ok: true, port: PORT });
    });
  });
}

module.exports = { start, state, PORT };
