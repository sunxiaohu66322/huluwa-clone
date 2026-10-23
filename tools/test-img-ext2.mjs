// 测：已经带 query 的微信图片地址，怎么加才是"看起来以 .jpg 结尾"且仍能取到图
const A = 'https://wst.wxapp.tc.qq.com/161/20304/snscosdownload/SH/reserved/6a900ae20002dfe32b1295efda0b1b15000000a000004f50';
const WITH_Q = A + '?imageView2/1/w/800/h/800/q/50';

const variants = [
  ['带q 原样', WITH_Q],
  ['带q +&.jpg', WITH_Q + '&.jpg'],
  ['带q +&wx_fmt=jpeg', WITH_Q + '&wx_fmt=jpeg'],
  ['带q 换 ?.jpg 覆盖', A + '?.jpg'],
  ['带q +.jpg(路径)', WITH_Q + '.jpg'],
  ['带q +#.jpg', WITH_Q + '#.jpg'],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probe(name, url) {
  const o = { name };
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    o.status = r.status;
    o.type = r.headers.get('content-type') || '';
    const buf = Buffer.from(await r.arrayBuffer());
    o.len = buf.length;
    const h = buf.subarray(0, 4).toString('hex');
    o.magic = h.startsWith('ffd8ff') ? 'JPEG' : (buf.length ? '其他:' + h : '空');
    o.finalLen = url.length;
  } catch (e) {
    o.status = 'ERR'; o.err = String(e.message || e).slice(0, 50);
  }
  return o;
}

console.log('=== 带 query 的地址怎么加扩展名 ===\n');
for (const [n, u] of variants) {
  const r = await probe(n, u);
  const tail = u.slice(-22);
  console.log(`${n.padEnd(20)} ${String(r.status).padEnd(5)} ${String(r.type).padEnd(13)} ${String(r.len || 0).padStart(7)}B ${r.magic || r.err}   …${tail}`);
  await sleep(350);
}

console.log('\n=== 视频地址同样处理（已过期，只看状态码是否变化） ===');
const V = 'https://wst.wxapp.tc.qq.com/162/20302/snssvpdownload/SH/reserved/0bc37qab2aaajiaaf2k2izukp7gddx6aahia.f100001.mp4';
for (const [n, u] of [['裸', V], ['+?.mp4', V + '?.mp4']]) {
  try {
    const r = await fetch(u, { method: 'HEAD', signal: AbortSignal.timeout(15000) });
    console.log(`${n.padEnd(10)} ${r.status} ${r.headers.get('content-type')} ${r.headers.get('content-length') || ''}`);
  } catch (e) { console.log(`${n.padEnd(10)} ERR ${e.message.slice(0, 40)}`); }
  await sleep(300);
}
