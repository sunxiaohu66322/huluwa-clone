// 自动守候：contexts>0 时立刻采集并入库。用户只需打开商品卡。
const fs = require('fs');
const LOG = 'D:\\huluwa_clone\\logs\\auto-collect.log';
const log = (m) => {
  const line = `${new Date().toISOString()} ${m}`;
  fs.appendFileSync(LOG, line + '\n', 'utf8');
  console.log(line);
};

const get = async (u, t = 8000) => {
  const c = new AbortController();
  const id = setTimeout(() => c.abort(), t);
  try { const r = await fetch(u, { signal: c.signal }); return await r.json(); }
  finally { clearTimeout(id); }
};
const post = async (u, body, t = 180000) => {
  const c = new AbortController();
  const id = setTimeout(() => c.abort(), t);
  try {
    const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal: c.signal });
    return await r.json();
  } finally { clearTimeout(id); }
};

(async () => {
  log('=== 守候启动：等小程序页面连入 ===');
  const deadline = Date.now() + 25 * 60 * 1000; // 最多等 25 分钟
  let done = false;
  let rounds = 0;

  while (Date.now() < deadline && !done) {
    rounds++;
    let ctx = 0;
    try {
      const s = await get('http://127.0.0.1:9422/drive/status', 5000);
      ctx = (s.execContexts || []).length;
      if (rounds % 15 === 1) log(`第 ${rounds} 次探测 contexts=${ctx} attached=${s.inject && s.inject.attached}`);
    } catch (e) {
      if (rounds % 15 === 1) log(`探测失败: ${String(e.message || e).slice(0, 80)}`);
      await new Promise(r => setTimeout(r, 2000));
      continue;
    }

    if (ctx > 0) {
      log(`>>> contexts=${ctx}，开始整店采集`);
      try {
        const before = await get('http://127.0.0.1:18802/api/products?limit=1', 15000);
        const beforeTotal = before.total || 0;

        const r = await post('http://127.0.0.1:18802/api/collect/shop', {});
        log('collect/shop → ' + JSON.stringify(r).slice(0, 800));

        await new Promise(res => setTimeout(res, 2500));
        const after = await get('http://127.0.0.1:18802/api/products?limit=1', 15000);
        const afterTotal = after.total || 0;
        log(`库条数 ${beforeTotal} → ${afterTotal}`);

        if (afterTotal > beforeTotal) {
          log('=== 采集成功，已入库 ===');
          const exp = await post('http://127.0.0.1:18802/api/export/csv', {}, 60000);
          log('导出: ' + JSON.stringify(exp));
          done = true;
        } else {
          log('本次未新增，继续守候');
        }
      } catch (e) {
        log('采集异常: ' + String(e.message || e).slice(0, 300));
      }
    }
    await new Promise(r => setTimeout(r, 2000));
  }
  log(done ? '=== 完成 ===' : '=== 守候结束（超时或未采到）===');
  process.exit(0);
})();
