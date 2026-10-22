'use strict';
/**
 * 地址表生成器（应对微信升级）
 *
 * 背景：微信小程序运行时 flue.dll 每个版本都会重排，地址表（addresses.<ver>.json）
 *       里的两个 hook 偏移必须逐版本重新定位，否则注入会写到错误地址 → 小程序闪退。
 *
 * 本工具的做法（不依赖符号表，纯字节特征）：
 *   1. 读旧版本表，取出两个偏移（RVA）；
 *   2. 用旧 dll（或用户指定的参照 dll）在该 RVA 处取一段字节作为"指纹"；
 *   3. 在新 dll 里全盘搜索这段指纹，命中唯一即认为位置未变；
 *   4. 生成新版本表；SceneOffsets 默认沿用旧表（这一组是结构偏移，跨版本极少变）。
 *
 * 用法：
 *   node tools/mktable.js --dll <flue.dll> --from 25459 --to 25799
 *   node tools/mktable.js --dll <flue.dll> --from 25459 --to 25799 --len 32 --scene "64,1536,8,1472,16,456"
 *
 * 结果写到引擎的 frida\config\addresses.<to>.json（先备份原文件）。
 * 失败时不会写任何文件，只报告。
 */

const fs = require('fs');
const path = require('path');

// ---------- 极简 PE 解析：RVA → 文件偏移 ----------
function peSections(buf) {
  if (buf.readUInt16LE(0) !== 0x5a4d) throw new Error('不是 PE 文件（缺 MZ）');
  const e_lfanew = buf.readUInt32LE(0x3c);
  if (buf.readUInt32LE(e_lfanew) !== 0x00004550) throw new Error('不是 PE 文件（缺 PE\\0\\0）');
  const coff = e_lfanew + 4;
  const numSections = buf.readUInt16LE(coff + 2);
  const sizeOptHeader = buf.readUInt16LE(coff + 16);
  const opt = coff + 20;
  const magic = buf.readUInt16LE(opt);
  const sizeOfImage = buf.readUInt32LE(opt + 56);
  const sectTable = opt + sizeOptHeader;
  const sections = [];
  for (let i = 0; i < numSections; i++) {
    const s = sectTable + i * 40;
    sections.push({
      name: buf.toString('ascii', s, s + 8).replace(/\0+$/, ''),
      vsize: buf.readUInt32LE(s + 8),
      vaddr: buf.readUInt32LE(s + 12),
      rawSize: buf.readUInt32LE(s + 16),
      rawPtr: buf.readUInt32LE(s + 20),
      flags: buf.readUInt32LE(s + 36),
    });
  }
  return { magic, sizeOfImage, sections };
}

function rvaToOffset(pe, rva) {
  for (const s of pe.sections) {
    if (rva >= s.vaddr && rva < s.vaddr + Math.max(s.vsize, s.rawSize)) {
      return rva - s.vaddr + s.rawPtr;
    }
  }
  return null;
}

// ---------- 指纹搜索 ----------
function findAll(buf, needle) {
  const hits = [];
  let pos = buf.indexOf(needle, 0);
  while (pos >= 0) {
    hits.push(pos);
    if (hits.length > 50) break;
    pos = buf.indexOf(needle, pos + 1);
  }
  return hits;
}

function configDir() {
  return path.join(process.env.APPDATA || '', 'huluwa', 'driver-runtime', 'frida', 'config');
}

function argOf(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}

function main() {
  const dll = argOf('dll');
  const from = Number(argOf('from'));
  const to = Number(argOf('to'));
  const len = Number(argOf('len', '24'));
  const sceneArg = argOf('scene', null);

  if (!dll || !from || !to) {
    console.log('用法: node tools/mktable.js --dll <flue.dll> --from <旧版本> --to <新版本> [--len 24] [--scene "64,1536,8,1472,16,456"]');
    process.exit(2);
  }
  if (!fs.existsSync(dll)) throw new Error('找不到 dll: ' + dll);

  const cfgDir = configDir();
  const oldFile = path.join(cfgDir, `addresses.${from}.json`);
  if (!fs.existsSync(oldFile)) throw new Error('找不到旧版本表: ' + oldFile);
  const oldCfg = JSON.parse(fs.readFileSync(oldFile, 'utf8'));

  const buf = fs.readFileSync(dll);
  const pe = peSections(buf);
  console.log(`[dll] ${path.basename(dll)}  ${(buf.length / 1048576).toFixed(1)} MB · ${pe.sections.length} 节`);

  const result = { Version: to, LoadStartHookOffset: null, CDPFilterHookOffset: null, SceneOffsets: oldCfg.SceneOffsets };
  if (sceneArg) result.SceneOffsets = sceneArg.split(',').map((x) => Number(x.trim()));

  const keys = ['LoadStartHookOffset', 'CDPFilterHookOffset'];
  const problems = [];

  for (const key of keys) {
    const rva = parseInt(oldCfg[key], 16);
    const off = rvaToOffset(pe, rva);
    if (off == null) { problems.push(`${key}: 旧表 RVA 0x${rva.toString(16)} 不在任何节内`); continue; }
    if (off + len > buf.length) { problems.push(`${key}: 偏移超出文件`); continue; }

    const needle = buf.subarray(off, off + len);
    const hits = findAll(buf, needle);

    if (hits.length === 1) {
      // 唯一命中 → 反算 RVA
      let foundRva = null;
      for (const s of pe.sections) {
        if (hits[0] >= s.rawPtr && hits[0] < s.rawPtr + s.rawSize) {
          foundRva = hits[0] - s.rawPtr + s.vaddr;
          break;
        }
      }
      if (foundRva == null) { problems.push(`${key}: 命中但无法反算 RVA`); continue; }
      result[key] = '0x' + foundRva.toString(16);
      const same = foundRva === rva;
      console.log(`[${key}] 0x${rva.toString(16)} → 0x${foundRva.toString(16)}  ${same ? '位置未变 ✅' : '位置已移动（已找到新地址）'}`);
    } else if (hits.length === 0) {
      problems.push(`${key}: 指纹 0 命中 —— 这段代码在新版本里被改过，需要重新逆向`);
    } else {
      problems.push(`${key}: 指纹命中 ${hits.length} 处，无法唯一定位 —— 提高 --len 再试`);
    }
  }

  if (problems.length) {
    console.log('\n[失败] 未能生成新表：');
    problems.forEach((p) => console.log('  - ' + p));
    console.log('\n建议：① 加大 --len；② 换一个更早但代码未变的版本表当参照；③ 手工逆向。');
    process.exit(1);
  }

  const outFile = path.join(cfgDir, `addresses.${to}.json`);
  if (fs.existsSync(outFile)) {
    const bak = outFile + '.bak-' + Date.now();
    fs.copyFileSync(outFile, bak);
    console.log('[备份] ' + bak);
  }
  fs.writeFileSync(outFile, JSON.stringify(result, null, 4), 'utf8');
  console.log('\n[完成] 已写入 ' + outFile);
  console.log(JSON.stringify(result, null, 4));
}

main();
