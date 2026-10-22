'use strict';
/**
 * lib/cdp.js —— 自研 CDP 采集（绕开引擎的 collect）
 *
 * 为什么要它（2026-10-22 实测根因）：
 *   引擎的 /collect/keyword 在「跳搜索页#1=nav」之后，小程序页面 context 会重建
 *   （旧 ctx 4 消失，新建 ctx 6 承载搜索结果），但引擎仍绑着旧 ctx=4 去提取，
 *   于是滚动照做、数据恒为 0。日志实证：
 *     [collect] 页面 ctx = 4
 *     [collect] 跳搜索页#1=nav
 *     [程序] 程序 client disconnected / connected / setupContext   ← 重建
 *   而同一时刻 ctx 6 有 50 个商品（text_len=3347、prices=50）。
 *
 * 本模块每次调用都**重新探测**当前哪个 context 有列表数据，不缓存 ctx id。
 * 底层复用 tools/extract-cdp.js（已实测：50 条 / 78–137ms）。
 */

const path = require('path');
const { execFile } = require('child_process');

const TOOL = path.join(__dirname, '..', 'tools', 'extract-cdp.js');
const NODE = process.execPath;

/**
 * 从当前小程序页面提取商品列表。
 * @param {{ctx?:number, timeout?:number}} [opts]
 * @returns {Promise<{ok:boolean, ctx?:number, ms?:number, cards?:number, products:Array, coverage?:object, error?:string}>}
 */
function extract(opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    const args = [TOOL, '--extract'];
    if (o.ctx) args.push('--ctx', String(o.ctx));
    execFile(NODE, args, {
      timeout: o.timeout || 30000,
      maxBuffer: 16 * 1024 * 1024,
      encoding: 'utf8',
      windowsHide: true,
    }, (err, stdout, stderr) => {
      // ★ 工具在「等不到数据」时会以非零码退出，但**仍然打印了结构化 JSON**
      //   （{"ok":true,...,"result":{"__timeout":true}}）。若一遇 err 就丢弃 stdout，
      //   上层只会拿到 "Command failed: ..." 这种没有信息量的错误。
      //   所以：只要 stdout 能解析成 JSON，就按 JSON 判，err 只当兜底。
      let j = null;
      try { j = JSON.parse(String(stdout)); } catch (_) { j = null; }
      if (!j) {
        return resolve({
          ok: false,
          error: String((err && err.message) || err || '工具无输出'),
          stderr: String(stderr || '').slice(0, 300),
          products: [],
        });
      }
      const r = j && j.result;
      resolve({
        ok: !!(j && j.ok && r && !r.__timeout),
        ctx: j && j.ctx,
        ms: j && j.ms,
        cards: r && r.cards,
        products: (r && Array.isArray(r.products)) ? r.products : [],
        coverage: r && r.coverage,
        timeout: !!(r && r.__timeout),
        error: j && j.error,
      });
    });
  });
}

/**
 * CDP 路径拿不到商品 ID（半原生小程序的 productId 在原生层），
 * 所以用「标题+价格+店铺」生成稳定合成键：同一商品重复采集不会重复入库。
 * 打标 idSynthetic，等详情采集拿到真 ID 时可替换。
 */
function syntheticId(p) {
  const s = [p.title || '', p.price_value == null ? '' : p.price_value, p.shop_name || ''].join('|');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return 'cdp' + Math.abs(h).toString(36) + s.length.toString(36);
}

module.exports = { extract, syntheticId, TOOL };
