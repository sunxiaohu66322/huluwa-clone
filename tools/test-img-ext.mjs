// 测试微信 CDN 图片地址的各种"加扩展名"变体，找出服务器能认的形式
import fs from 'node:fs';

const BASE = 'https://wst.wxapp.tc.qq.com/161/20304/snscosdownload/SH/reserved/6a900ae20002dfe32b1295efda0b1b15000000a000004f50';

const variants = [
  ['原样', BASE],
  ['+.jpg', BASE + '.jpg'],
  ['+.png', BASE + '.png'],
  ['+.jpeg', BASE + '.jpeg'],
  ['+?wx_fmt=jpeg', BASE + '?wx_fmt=jpeg'],
  ['+?wx_fmt=jpg', BASE + '?wx_fmt=jpg'],
  ['+?imageView2', BASE + '?imageView2/1/w/800/h/800/q/80'],
  ['+?imageView2&format', BASE + '?imageView2/1/w/800/h/800&wx_fmt=jpeg'],
  ['+?.jpg', BASE + '?.jpg'],
  ['+.jpeg?x', BASE + '.jpeg?x=1'],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probe(name, url) {
  const out = { name, url: url.length > 120 ? url.slice(0, 120) + '…' : url };
  try {
    const r = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(20000) });
    out.status = r.status;
    out.type = r.headers.get('content-type') || '';
    out.len = r.headers.get('content-length') || '';
    const buf = Buffer.from(await r.arrayBuffer());
    out.realLen = buf.length;
    // 文件头判定
    if (buf.length > 4) {
      const h = buf.subarray(0, 4).toString('hex');
      if (h.startsWith('ffd8ff')) out.magic = 'JPEG';
      else if (h === '89504e47') out.magic = 'PNG';
      else if (h === '47494638') out.magic = 'GIF';
      else if (buf.subarray(4, 8).toString() === 'ftyp') out.magic = 'MP4';
      else out.magic = '其他:' + h;
    } else out.magic = '空';
  } catch (e) {
    out.status = 'ERR';
    out.err = String(e.message || e).slice(0, 60);
  }
  return out;
}

const results = [];
for (const [name, url] of variants) {
  const r = await probe(name, url);
  results.push(r);
  console.log(
    `${name.padEnd(20)} ${String(r.status).padEnd(5)} ${String(r.type).padEnd(14)} ${String(r.realLen || 0).padStart(8)}B  ${r.magic || r.err || ''}`
  );
  await sleep(400);
}

console.log('\n=== 结论 ===');
const ok = results.filter((r) => r.status === 200 && (r.magic === 'JPEG' || r.magic === 'PNG'));
if (ok.length) {
  console.log('可用变体：');
  ok.forEach((r) => console.log(`  ${r.name} → ${r.status} ${r.type} ${r.magic} ${r.realLen}B`));
} else {
  console.log('没有变体能拿到图片');
}
