// 连 9421，按二进制解析引擎发来的消息（hex + ascii），并可回发探测帧
const PORT = Number(process.argv[2] || 12);
const REPLY = process.argv[3] || '';

const ws = new WebSocket('ws://127.0.0.1:9421');
ws.binaryType = 'arraybuffer';
let n = 0;

function toBuf(d) {
  if (typeof d === 'string') return Buffer.from(d, 'utf8');
  return Buffer.from(d);
}
function hex(b, max = 240) {
  const s = b.subarray(0, max).toString('hex').replace(/(..)/g, '$1 ').trim();
  return s.length >= max * 3 ? s + ' ...' : s;
}
function ascii(b, max = 240) {
  return b.subarray(0, max).toString('latin1').replace(/[^\x20-\x7e]/g, '.');
}

ws.addEventListener('open', () => console.log('[open] 已连上 9421：（此刻起被引擎当作"程序"）'));

ws.addEventListener('message', (ev) => {
  n++;
  const b = toBuf(ev.data);
  console.log(`\n[${n}] len=${b.length}`);
  console.log('  hex : ' + hex(b));
  console.log('  txt : ' + ascii(b));
  // 尝试当 JSON 解析
  const t = b.toString('utf8');
  if (t.trim().startsWith('{') || t.trim().startsWith('[')) {
    try { console.log('  json: ' + JSON.stringify(JSON.parse(t)).slice(0, 500)); } catch {}
  }
});

ws.addEventListener('error', (e) => console.log('[error] ' + (e.message || '')));
ws.addEventListener('close', () => console.log('[close]'));

setTimeout(() => {
  if (REPLY) {
    console.log('\n[回发] ' + REPLY.slice(0, 200));
    try { ws.send(REPLY); } catch (e) { console.log('回发失败: ' + e.message); }
    setTimeout(() => { try { ws.close(); } catch {}; process.exit(0); }, 3000);
  } else {
    console.log(`\n共 ${n} 条`);
    try { ws.close(); } catch {}
    process.exit(0);
  }
}, PORT * 1000);
