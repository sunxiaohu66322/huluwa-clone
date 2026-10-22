// 连 9421 调试口，监听引擎发给"程序"的消息，判断它需要什么
// 用法: node probe9421.mjs [监听秒数]
const PORT = Number(process.argv[2] || 12);

const ws = new WebSocket('ws://127.0.0.1:9421');
let n = 0;
ws.addEventListener('open', () => {
  console.log('[open] 已连上 9421');
});
ws.addEventListener('message', (ev) => {
  n++;
  const d = typeof ev.data === 'string' ? ev.data : '[binary]';
  console.log(`[${n}] ${d.slice(0, 600)}`);
});
ws.addEventListener('error', (e) => console.log('[error] ' + (e.message || 'unknown')));
ws.addEventListener('close', () => console.log('[close]'));

setTimeout(() => {
  console.log(`\n共收到 ${n} 条消息`);
  try { ws.close(); } catch {}
  process.exit(0);
}, PORT * 1000);
