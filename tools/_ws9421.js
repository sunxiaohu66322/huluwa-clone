'use strict';
/**
 * L1 握手探测：连接 ws://127.0.0.1:9421，观察引擎是否因此开始注入。
 * 只读：连上后记录引擎主动发来的帧，不主动发命令（15 秒后退出）。
 */
const path = require('path');
const RT = path.join(process.env.APPDATA || '', 'huluwa', 'driver-runtime');
const WebSocket = require(path.join(RT, 'node_modules', 'ws'));
const URL = 'ws://127.0.0.1:9421';
const DUR = Number(process.argv[2] || 15000);

const ws = new WebSocket(URL);
const t0 = Date.now();
const log = (...a) => console.log(`[${String(Date.now() - t0).padStart(5)}ms]`, ...a);

ws.on('open', () => log('OPEN', URL));
ws.on('message', (d, isBin) => {
  const buf = Buffer.isBuffer(d) ? d : Buffer.from(d);
  const hex = buf.slice(0, 64).toString('hex');
  log(`MSG len=${buf.length} bin=${isBin} head=${hex}`);
});
ws.on('error', (e) => log('ERROR', e.message));
ws.on('close', (c, r) => log('CLOSE', c, String(r || '')));

setTimeout(() => {
  log('探测结束，主动断开');
  try { ws.close(); } catch {}
  setTimeout(() => process.exit(0), 300);
}, DUR);
