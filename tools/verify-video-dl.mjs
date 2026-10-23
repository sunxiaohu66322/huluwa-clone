// 用一条仍未过期的真实微信视频链接，验证「采到即下」模块能不能真把 mp4 落到本地
import fs from 'node:fs';
import path from 'node:path';
import * as vd from '../lib/video-download.js';

const URLS = [
  'https://wst.wxapp.tc.qq.com/162/20302/snssvpdownload/SH/reserved/0bc37qab2aaajiaaf2k2izukp7gddx6aahia.f100001.mp4?wdis_k=b34923b45a75a56b2e68a03b2a5c9b7b450a8488&wdis_t=1792757512&appid=none&scene=0&ext=eyJjaSI6MTAwMDY5LCJjczBjIjoxNywiY3MwbyI6NDA1MzAsImNzMWMiOjQsImNzMW8iOjQ5NTk0LCJycyI6IjI0MjA0OjMifQ',
];

const outDir = 'D:\\huluwa_clone\\downloads\\_verify';

console.log('=== 1. 过期判断 ===');
for (const u of URLS) {
  const t = vd.expiresAt(u);
  console.log(`  过期时间 ${t ? t.toLocaleString('zh-CN') : '无签名'} | 已过期 ${vd.isExpired(u)}`);
}

console.log('\n=== 2. 真实下载 ===');
for (let i = 0; i < URLS.length; i++) {
  const file = path.join(outDir, `video${i + 1}.mp4`);
  const t0 = Date.now();
  const r = await vd.fetchToFile(URLS[i], file, 120000);
  const ms = Date.now() - t0;
  if (r.ok) {
    const st = fs.statSync(file);
    const head = fs.readFileSync(file).subarray(4, 8).toString();
    console.log(`  ✅ ${path.basename(file)}  ${(st.size / 1024 / 1024).toFixed(2)} MB  ${ms}ms  文件头=${head}`);
  } else {
    console.log(`  ❌ 失败  status=${r.status} ${r.error || r.reason || ''}`);
  }
}

console.log('\n=== 3. 磁盘核对 ===');
if (fs.existsSync(outDir)) {
  fs.readdirSync(outDir).forEach((f) => {
    const p = path.join(outDir, f);
    console.log(`  ${f}  ${(fs.statSync(p).size / 1024 / 1024).toFixed(2)} MB`);
  });
}
