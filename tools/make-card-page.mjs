#!/usr/bin/env node
/**
 * 生成「卡片核对页面」—— 点开商品行，像微信小店一样看到主图/轮播/详情图/视频/SKU。
 * 图片按微信小店的一半尺寸显示，便于快速扫一眼核对。
 *
 * 用法：
 *   node tools\make-card-page.mjs                     # 生成 download-check.html
 *   node tools\make-card-page.mjs --limit 100         # 只放前 100 个
 *   node tools\make-card-page.mjs --only-full         # 只放有详情数据的
 *   node tools\make-card-page.mjs --out D:\x\a.html
 *
 * 说明：
 *   - 单文件 HTML，数据内嵌；图片用相对路径 downloads/<原ID>/…，所以要把 HTML 放在 D:\huluwa_clone 目录下
 *   - 缺图会显示占位格并标红，方便一眼看出哪些没下下来
 *   - 视频只有本机有文件才显示播放器（链接基本都已过期）
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'D:\\huluwa_clone';
const LIB = path.join(ROOT, 'data', 'products.jsonl');
const DL = path.join(ROOT, 'downloads');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const LIMIT = Number(arg('limit', 0)) || 0;
const ONLY_FULL = process.argv.includes('--only-full');
const OUT = typeof arg('out', null) === 'string' ? arg('out') : path.join(ROOT, 'download-check.html');

function listDir(pid, sub) {
  const d = path.join(DL, pid, sub);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => /\.(jpg|jpeg|png|webp|mp4)$/i.test(f)).sort()
    .map((f) => `downloads/${pid}/${sub}/${f}`);
}

const products = [];
for (const line of fs.readFileSync(LIB, 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue;
  let o;
  try { o = JSON.parse(line); } catch { continue; }
  const pid = String(o.productId);
  const main = listDir(pid, 'main');
  const detail = listDir(pid, 'detail');
  const skuImgs = listDir(pid, 'sku');
  const video = listDir(pid, 'video');
  const full = detail.length || (o.skus || []).length;
  if (ONLY_FULL && !full) continue;
  if (!main.length && !detail.length) continue;   // 一张图都没有的跳过
  products.push({
    id: pid,
    t: o.title || '',
    p: o.price == null ? '' : String(o.price),
    pm: o.priceMax == null ? '' : String(o.priceMax),
    sales: o.sales || o.salesText || '',
    stock: o.stock == null ? '' : String(o.stock),
    brand: o.brand || '',
    cat: Array.isArray(o.categoryIds) ? o.categoryIds.join(',') : '',
    attr: o.attrText || '',
    desc: o.desc || '',
    main, detail, skuImgs, video,
    vids: (o.videos || []).filter(Boolean),
    skus: (o.skus || []).map((s) => ({ id: s.skuId || '', n: s.name || '', p: s.price, o: s.originPrice })),
  });
}

const show = LIMIT ? products.slice(0, LIMIT) : products;
console.log(`放进页面的商品: ${show.length}（库内共 ${products.length} 个有本地图片）`);

const DATA = JSON.stringify(show).replace(/</g, '\\u003c');

const HTML = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>商品核对 · 卡片视图</title>
<style>
:root{--bg:#f7f7f9;--card:#fff;--line:#ebebef;--txt:#1a1a1e;--sub:#8a8a94;--brand:#e8541e;--ok:#16a34a;--miss:#dc2626}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--txt);font:14px/1.6 -apple-system,"Microsoft YaHei",sans-serif;padding:16px}
header{position:sticky;top:0;background:var(--bg);padding:12px 0;z-index:10;border-bottom:1px solid var(--line);margin-bottom:12px}
h1{font-size:17px;font-weight:600;margin-bottom:10px}
h1 span{font-weight:400;color:var(--sub);font-size:13px;margin-left:8px}
.bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
input[type=search]{flex:1;min-width:220px;padding:8px 12px;border:1px solid var(--line);border-radius:8px;background:#fff;font:inherit;outline:none}
input[type=search]:focus{border-color:#c7c7d0}
.btn{padding:8px 14px;border:1px solid var(--line);border-radius:8px;background:#fff;cursor:pointer;font:inherit;color:var(--txt)}
.btn:hover{background:#fafafa}
.stat{color:var(--sub);font-size:13px}
/* 列表行 */
.row{display:flex;align-items:center;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin-bottom:8px;cursor:pointer;transition:.12s}
.row:hover{border-color:#d4d4dc;box-shadow:0 1px 4px rgba(0,0,0,.04)}
.row.open{border-color:var(--brand);box-shadow:0 2px 10px rgba(232,84,30,.12)}
.row .thumb{width:56px;height:56px;border-radius:8px;object-fit:cover;background:#f0f0f4;flex:none}
.row .ti{flex:1;min-width:0}
.row .ti b{display:block;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row .ti small{color:var(--sub);font-size:12px}
.row .pr{color:var(--brand);font-weight:600;flex:none}
.tag{display:inline-block;padding:1px 7px;border-radius:5px;font-size:11px;margin-left:6px;vertical-align:1px}
.tag.g{background:#e9f9ef;color:var(--ok)}
.tag.r{background:#fdeaea;color:var(--miss)}
.tag.n{background:#f0f0f4;color:var(--sub)}
/* 展开卡片 */
.panel{display:none;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin:-4px 0 12px}
.panel.show{display:block}
.panel .top{display:flex;gap:16px;flex-wrap:wrap}
.gal{flex:none;width:400px;max-width:100%}
.gal .big{width:400px;height:400px;max-width:100%;object-fit:contain;background:#fafafa;border-radius:10px;border:1px solid var(--line)}
.gal .thumbs{display:flex;gap:6px;margin-top:8px;overflow-x:auto;padding-bottom:4px}
.gal .thumbs img{width:56px;height:56px;object-fit:cover;border-radius:6px;border:2px solid transparent;cursor:pointer;flex:none;background:#f0f0f4}
.gal .thumbs img.on{border-color:var(--brand)}
.info{flex:1;min-width:260px}
.info h2{font-size:16px;font-weight:600;margin-bottom:8px;line-height:1.4}
.price{font-size:22px;color:var(--brand);font-weight:700;margin-bottom:4px}
.price small{font-size:12px;color:var(--sub);font-weight:400;margin-left:8px;text-decoration:line-through}
.kv{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-size:13px;margin:12px 0}
.kv dt{color:var(--sub)}
.kv dd{word-break:break-all}
.skus{margin-top:14px}
.skus h3{font-size:13px;color:var(--sub);margin-bottom:8px;font-weight:500}
.skgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px}
.sk{display:flex;gap:8px;border:1px solid var(--line);border-radius:8px;padding:6px;align-items:center}
.sk img{width:44px;height:44px;object-fit:cover;border-radius:6px;flex:none;background:#f0f0f4}
.sk .sn{font-size:12px;line-height:1.3;flex:1;min-width:0;word-break:break-all}
.sk .sp{color:var(--brand);font-size:12px;font-weight:600;flex:none}
.detail{margin-top:16px;border-top:1px dashed var(--line);padding-top:14px}
.detail h3{font-size:13px;color:var(--sub);margin-bottom:10px;font-weight:500}
.detail .imgs{display:flex;flex-wrap:wrap;gap:8px}
.detail .imgs img{width:400px;max-width:100%;border-radius:8px;border:1px solid var(--line);background:#fafafa}
.miss{color:var(--miss);font-size:12px;padding:10px;border:1px dashed #f3c6c6;border-radius:8px;background:#fff8f8}
video{width:400px;max-width:100%;border-radius:10px;background:#000;margin-top:10px}
.vurl{font:11px/1.5 ui-monospace,Consolas,monospace;color:#7a8794;word-break:break-all;background:#0f1418;padding:8px;border-radius:6px;margin-top:6px;max-width:400px}
.tag.y{background:#3a2f14;color:#e8c469;border:1px solid #6b5620}
.empty{padding:40px;text-align:center;color:var(--sub)}
</style></head><body>
<header>
  <h1>商品核对 · 卡片视图 <span>图片按微信小店一半尺寸显示；点任意一行展开</span></h1>
  <div class="bar">
    <input type="search" id="q" placeholder="搜标题 / 商品ID / 品牌">
    <button class="btn" id="expandAll">全部展开</button>
    <button class="btn" id="collapseAll">全部收起</button>
    <span class="stat" id="stat"></span>
  </div>
</header>
<div id="list"></div>

<script>
const DATA = ${DATA};
const listEl = document.getElementById('list');
const statEl = document.getElementById('stat');
let openSet = new Set();

function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}

function badges(p){
  const b=[];
  b.push(p.main.length? \`<span class="tag g">主图\${p.main.length}</span>\` : '<span class="tag r">无主图</span>');
  if(p.detail.length) b.push(\`<span class="tag g">详情\${p.detail.length}</span>\`);
  if(p.skus.length) b.push(\`<span class="tag g">SKU\${p.skus.length}</span>\`);
  if(p.video.length) b.push(\`<span class="tag g">视频\${p.video.length}</span>\`);
  else if((p.vids||[]).length) b.push(\`<span class="tag y">视频\${p.vids.length}(地址已过期)</span>\`);
  else b.push('<span class="tag n">无视频</span>');
  return b.join('');
}

function rowHtml(p,i){
  return \`<div class="row" data-i="\${i}">
    <img class="thumb" src="\${p.main[0]||''}" alt="" loading="lazy" onerror="this.style.opacity=.15">
    <div class="ti"><b>\${esc(p.t)}</b><small>\${esc(p.id)}　\${esc(p.brand||'')}　\${esc(p.cat||'')}</small></div>
    <div class="pr">¥\${esc(p.p||'-')}</div>
    <div>\${badges(p)}</div>
  </div>
  <div class="panel" id="panel-\${i}"></div>\`;
}

function panelHtml(p){
  const thumbs = p.main.map((u,j)=>\`<img src="\${u}" data-src="\${u}" class="\${j===0?'on':''}" onerror="this.style.opacity=.15">\`).join('');
  const big = p.main[0] || '';
  const skus = p.skus.map((s,j)=>\`<div class="sk">
      <img src="\${p.skuImgs[j]||''}" onerror="this.style.visibility='hidden'">
      <div class="sn">\${esc(s.n||'（无规格名）')}</div>
      <div class="sp">\${s.p!=null?'¥'+esc(s.p):''}</div>
    </div>\`).join('');
  const det = p.detail.length
    ? \`<div class="imgs">\${p.detail.map(u=>\`<img src="\${u}" loading="lazy" onerror="this.style.opacity=.15">\`).join('')}</div>\`
    : '<div class="miss">这个商品没有下到详情图</div>';
  // 视频三态：本地有文件 → 播放器；只有地址 → 说明签名已过期 + 显示原址；都没有 → 空
  const _vids = p.vids || [];
  const vid = p.video.length
    ? \`<video controls preload="none" src="\${p.video[0]}"></video>\` + (p.video.length > 1 ? \`<div class="miss">本地另有 \${p.video.length - 1} 个视频文件</div>\` : '')
    : (_vids.length
        ? \`<div class="miss">采到 \${_vids.length} 个视频地址，但微信签名已过期（约 12 小时失效），文件没下到</div><div class="vurl">\${esc(_vids[0])}</div>\`
        : '');

  return \`<div class="top">
    <div class="gal">
      \${big? \`<img class="big" id="big" src="\${big}" onerror="this.style.opacity=.2">\` : '<div class="miss">无主图</div>'}
      <div class="thumbs">\${thumbs}</div>
    </div>
    <div class="info">
      <h2>\${esc(p.t)}</h2>
      <div class="price">¥\${esc(p.p||'-')} \${p.pm && p.pm!=p.p? \`<small>¥\${esc(p.pm)}</small>\`:''}</div>
      <dl class="kv">
        <dt>商品ID</dt><dd>\${esc(p.id)}</dd>
        <dt>品牌</dt><dd>\${esc(p.brand||'—')}</dd>
        <dt>分类</dt><dd>\${esc(p.cat||'—')}</dd>
        <dt>库存</dt><dd>\${esc(p.stock||'—')}</dd>
        <dt>销量</dt><dd>\${esc(p.sales||'—')}</dd>
        <dt>属性</dt><dd>\${esc(p.attr||'—')}</dd>
        \${p.desc? \`<dt>描述</dt><dd>\${esc(p.desc)}</dd>\`:''}
      </dl>
      \${vid}
    </div>
  </div>
  \${p.skus.length? \`<div class="skus"><h3>规格 \${p.skus.length} 个</h3><div class="skgrid">\${skus}</div></div>\`:''}
  <div class="detail"><h3>详情图 \${p.detail.length} 张</h3>\${det}</div>\`;
}

function render(){
  const q = (document.getElementById('q').value||'').trim().toLowerCase();
  const list = q ? DATA.filter(p=> (p.t+' '+p.id+' '+p.brand).toLowerCase().includes(q)) : DATA;
  listEl.innerHTML = list.map(p=>rowHtml(p, p.id)).join('') || '<div class="empty">没有匹配的商品</div>';
  statEl.textContent = \`\${list.length} / \${DATA.length} 个商品\`;
  // 恢复展开状态
  openSet.forEach(id=>{ const p=document.querySelector('.panel[id="'+'panel-'+id+'"]'); if(p){ p.classList.add('show'); p.innerHTML=panelHtml(DATA.find(x=>x.id===id)); const r=p.previousElementSibling; if(r) r.classList.add('open'); } });
}

listEl.addEventListener('click', (e)=>{
  const row = e.target.closest('.row');
  if(!row) return;
  const id = row.dataset ? row.dataset.i : null;
  const panel = row.nextElementSibling;
  if(!panel) return;
  const p = DATA.find(x=>x.id===id);
  if(!p) return;
  if(panel.classList.contains('show')){ panel.classList.remove('show'); row.classList.remove('open'); openSet.delete(id); }
  else { panel.innerHTML=panelHtml(p); panel.classList.add('show'); row.classList.add('open'); openSet.add(id); }
});

// 缩略图切换大图
listEl.addEventListener('click',(e)=>{
  const t=e.target.closest('.thumbs img');
  if(!t) return;
  e.stopPropagation();
  const gal=t.closest('.gal');
  const big=gal.querySelector('.big');
  if(big) big.src=t.dataset.src;
  gal.querySelectorAll('.thumbs img').forEach(x=>x.classList.remove('on'));
  t.classList.add('on');
});

document.getElementById('q').addEventListener('input', render);
document.getElementById('expandAll').onclick = ()=>{ DATA.forEach(p=>openSet.add(p.id)); render(); };
document.getElementById('collapseAll').onclick = ()=>{ openSet.clear(); document.querySelectorAll('.panel.show').forEach(p=>p.classList.remove('show')); document.querySelectorAll('.row.open').forEach(r=>r.classList.remove('open')); };

render();
</script></body></html>`;

fs.writeFileSync(OUT, HTML, 'utf8');
console.log(`已生成: ${OUT}`);
console.log(`大小: ${(HTML.length / 1024).toFixed(1)} KB`);
console.log(`\n用浏览器打开这个文件即可（图片是相对路径，别移动位置）`);
