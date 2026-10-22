'use strict';
/**
 * 视频地址提取器
 * 目标：从"商品详情 raw"里把视频地址单独分离出来，不依赖原软件、不联网。
 *
 * 依据（来自 driver\index.jsc 字符串表 + ui.html）：
 *   headVideoInfo -> videoUrl / playableVideoUrl / videoH265Url
 *   videoUrlsFromRaw  — 原软件就是靠它汇总成 p.videoUrls
 *   ui.html L1958 导出列「视频链接」= Array.isArray(p.videoUrls) ? p.videoUrls.join(' | ') : ''
 *
 * 设计原则：
 *   1. 已知字段优先（精确、快）；
 *   2. 兜底深度扫描（应对版本变化），但只认像 URL 的字符串；
 *   3. 全部去重、按"可播放性"排序，并标注编码类型。
 */

const KNOWN_VIDEO_KEYS = [
  'playableVideoUrl', 'videoH265Url', 'videoUrl', 'videoURL', 'playUrl', 'playURL',
  'h265Url', 'h264Url', 'videoSrc', 'srcUrl', 'mp4Url', 'url'
];

const VIDEO_CONTAINER_KEYS = [
  'headVideoInfo', 'videoInfo', 'video', 'videos', 'videoList', 'mediaList', 'videoUrls'
];

const URL_RE = /^(https?:)?\/\/[^\s"'<>]+$/i;
const MEDIA_HINT_RE = /(\.mp4|\.m3u8|\.m4v|\.mov|\.flv|videoplay|getvideo|playurl)/i;

function looksLikeUrl(v) {
  return typeof v === 'string' && v.length > 8 && v.length < 4000 && URL_RE.test(v.trim());
}

function normalizeUrl(u) {
  let s = String(u).trim();
  if (s.startsWith('//')) s = 'https:' + s;
  return s.split('#')[0];
}

function guessKind(url, keyName) {
  const k = String(keyName || '').toLowerCase();
  const u = url.toLowerCase();
  if (k.includes('h265') || u.includes('h265') || u.includes('hevc')) return 'h265';
  if (k.includes('h264') || u.includes('h264')) return 'h264';
  if (u.includes('.m3u8')) return 'hls';
  if (u.includes('.mp4')) return 'mp4';
  if (MEDIA_HINT_RE.test(u)) return 'video';
  return 'unknown';
}

/**
 * 从任意对象里递归挑出视频地址。
 * @returns {Array<{url:string, kind:string, key:string, path:string}>}
 */
function collectFromAny(node, out, path, depth) {
  out = out || [];
  path = path || '';
  depth = depth || 0;
  if (node == null || depth > 12) return out;

  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) collectFromAny(node[i], out, path + '[' + i + ']', depth + 1);
    return out;
  }
  if (typeof node !== 'object') return out;

  for (const key of Object.keys(node)) {
    const val = node[key];
    const childPath = path ? path + '.' + key : key;
    if (typeof val === 'string') {
      if (looksLikeUrl(val) && MEDIA_HINT_RE.test(val)) {
        out.push({ url: normalizeUrl(val), kind: guessKind(val, key), key, path: childPath });
      }
    } else if (val && typeof val === 'object') {
      collectFromAny(val, out, childPath, depth + 1);
    }
  }
  return out;
}

/** 已知字段优先提取（精确层） */
function collectFromKnown(raw) {
  const out = [];
  if (!raw || typeof raw !== 'object') return out;

  const push = (v, key, path) => {
    if (looksLikeUrl(v)) out.push({ url: normalizeUrl(v), kind: guessKind(v, key), key, path });
  };

  const walkKnown = (container, basePath) => {
    if (!container || typeof container !== 'object') return;
    for (const k of KNOWN_VIDEO_KEYS) {
      const v = container[k];
      if (typeof v === 'string') push(v, k, basePath ? basePath + '.' + k : k);
    }
  };

  // 情况一：详情页 headVideoInfo
  if (raw.headVideoInfo && typeof raw.headVideoInfo === 'object') {
    walkKnown(raw.headVideoInfo, 'headVideoInfo');
  }
  // 情况二：item.video / item.videos
  const item = raw.item || (raw.data && raw.data.item) || raw.goods || null;
  if (item && typeof item === 'object') {
    for (const k of VIDEO_CONTAINER_KEYS) {
      const v = item[k];
      if (!v) continue;
      if (typeof v === 'string') push(v, k, 'item.' + k);
      else if (Array.isArray(v)) v.forEach((x, i) => walkKnown(x, 'item.' + k + '[' + i + ']'));
      else walkKnown(v, 'item.' + k);
    }
  }
  // 情况三：顶层已经是数组/对象形态的 videoUrls
  for (const k of VIDEO_CONTAINER_KEYS) {
    const v = raw[k];
    if (!v) continue;
    if (typeof v === 'string') push(v, k, k);
    else if (Array.isArray(v)) v.forEach((x, i) => walkKnown(x, k + '[' + i + ']'));
    else walkKnown(v, k);
  }
  return out;
}

const KIND_RANK = { h265: 0, h264: 1, mp4: 2, hls: 3, video: 4, unknown: 5 };

/**
 * 主入口：从商品 raw 中提取视频地址
 * @param {object} raw 原始商品对象（详情页 raw / 列表项 / 导出行）
 * @returns {{count:number, primary:string|null, urls:string[], items:Array}}
 */
function extractVideoUrls(raw) {
  const buckets = [...collectFromKnown(raw), ...collectFromAny(raw, [], '', 0)];

  const seen = new Map();
  for (const b of buckets) {
    if (!b || !b.url) continue;
    const prev = seen.get(b.url);
    if (!prev) seen.set(b.url, b);
    else if ((KIND_RANK[b.kind] ?? 9) < (KIND_RANK[prev.kind] ?? 9)) seen.set(b.url, b);
  }

  const items = [...seen.values()].sort((a, b) => (KIND_RANK[a.kind] ?? 9) - (KIND_RANK[b.kind] ?? 9));
  const urls = items.map((x) => x.url);

  // primary：优先"可播放"的那个（playableVideoUrl > h264/mp4 > h265 > 其它）
  const playable = items.find((x) => /playable/i.test(x.key)) || items.find((x) => x.kind === 'mp4' || x.kind === 'h264') || items[0];

  return { count: urls.length, primary: playable ? playable.url : null, urls, items };
}

module.exports = { extractVideoUrls, collectFromKnown, collectFromAny, looksLikeUrl, guessKind };
