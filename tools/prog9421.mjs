// 扮演引擎的「程序」客户端：连 9421，发 CDP 命令，收结果
// 协议（实测反推，与 index.jsc 一致）：
//   外层: f1 varint=seq | f3 string="chromeDevtools" | f4 message=子消息 | f5 varint=0 | f6 varint=0
//   子消息: f1 varint=seq | f2 string=CDP JSON | f3 string=""
// 用法:
//   node prog9421.mjs eval "<js表达式>"        —— 发 Runtime.evaluate
//   node prog9421.mjs raw '<json>'             —— 原样发一条 CDP JSON
//   node prog9421.mjs listen [秒]              —— 只听
const PORT = 9421;
const WAIT_MS = 12000;

function varint(n) {
  const out = [];
  let v = Number(n) >>> 0;
  while (v > 127) { out.push((v & 127) | 128); v >>>= 7; }
  out.push(v);
  return Buffer.from(out);
}
function tag(field, wt) { return varint((field << 3) | wt); }
function pbStr(field, s) {
  const b = Buffer.from(s, 'utf8');
  return Buffer.concat([tag(field, 2), varint(b.length), b]);
}
function pbVarint(field, n) { return Buffer.concat([tag(field, 0), varint(n)]); }
function pbMsg(field, buf) { return Buffer.concat([tag(field, 2), varint(buf.length), buf]); }

function buildFrame(seq, cdpJson) {
  const sub = Buffer.concat([pbVarint(1, seq), pbStr(2, cdpJson), pbStr(3, '')]);
  return Buffer.concat([
    pbVarint(1, seq),
    pbStr(3, 'chromeDevtools'),
    pbMsg(4, sub),
    pbVarint(5, 0),
    pbVarint(6, 0),
  ]);
}

// 极简 protobuf 解析：取出子消息 f2 的字符串
function readVarint(buf, i) {
  let shift = 0, val = 0;
  while (i < buf.length) {
    const b = buf[i++];
    val |= (b & 127) << shift;
    shift += 7;
    if (!(b & 128)) break;
  }
  return [val >>> 0, i];
}
function parseFields(buf) {
  const out = [];
  let i = 0;
  while (i < buf.length) {
    let key;
    [key, i] = readVarint(buf, i);
    const field = key >>> 3, wt = key & 7;
    if (wt === 0) { let v; [v, i] = readVarint(buf, i); out.push({ field, wt, v }); }
    else if (wt === 2) {
      let len; [len, i] = readVarint(buf, i);
      out.push({ field, wt, bytes: buf.subarray(i, i + len) });
      i += len;
    } else if (wt === 5) { i += 4; }
    else if (wt === 1) { i += 8; }
    else break;
  }
  return out;
}

function extractCdp(buf) {
  const top = parseFields(buf);
  // f4 是子消息；也可能直接是顶层 f2（响应帧）
  const subs = [];
  for (const f of top) {
    if (f.bytes && (f.field === 4 || f.field === 2)) subs.push(f.bytes);
  }
  if (!subs.length && buf.length && buf[0] === 0x7b) subs.push(buf); // 裸 JSON
  const results = [];
  for (const s of subs) {
    const inner = parseFields(s);
    for (const g of inner) {
      if (g.bytes) {
        const t = g.bytes.toString('utf8');
        if (t.trim().startsWith('{') || t.trim().startsWith('[')) results.push(t);
      }
    }
    const t2 = s.toString('utf8');
    if (t2.trim().startsWith('{')) results.push(t2);
  }
  return [...new Set(results)];
}

const cmd = process.argv[2] || 'listen';
let seqCounter = Math.floor(Date.now() / 1000) % 100000 + 5000;

const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
ws.binaryType = 'arraybuffer';

const pending = new Map();
let finished = false;

ws.addEventListener('open', () => {
  console.log('[open] 已作为「程序」连上 9421');
  if (cmd === 'eval' || cmd === 'raw') {
    const expr = process.argv[3] || '1';
    const id = seqCounter++;
    const cdp = cmd === 'eval'
      ? JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } })
      : expr;
    const frame = buildFrame(id, cdp);
    console.log(`[发送] id=${id} ${cdp.slice(0, 160)}`);
    ws.send(frame);
    pending.set(id, { at: Date.now() });
  }
});

ws.addEventListener('message', (ev) => {
  const b = Buffer.from(ev.data);
  for (const j of extractCdp(b)) {
    let o;
    try { o = JSON.parse(j); } catch { continue; }
    // 只关心有 result/error 的响应
    if (o.id !== undefined) {
      if (o.result !== undefined || o.error !== undefined) {
        console.log(`\n[响应 id=${o.id}]`);
        const v = o.result && o.result.result ? o.result.result.value : (o.result || o.error);
        console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
        if (cmd === 'eval' || cmd === 'raw') { finished = true; }
      }
    }
  }
});

ws.addEventListener('error', (e) => console.log('[error] ' + (e.message || '')));

setTimeout(() => {
  if ((cmd === 'eval' || cmd === 'raw') && !finished) console.log('\n[超时] 12 秒内没收到响应');
  try { ws.close(); } catch {}
  process.exit(0);
}, WAIT_MS);
