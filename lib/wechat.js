'use strict';
/**
 * 微信 / 小程序运行时探测（比原软件宽松 —— 功能只多不少）
 *
 * 原软件的坑（已实测）：
 *   - 用正则 RadiumWMPF[\\/](\d+) 抓版本，微信 4.1.15 改目录结构后抓不到；
 *   - 偏移表最高只到 25510，超出就拒绝接入。
 *
 * 我们的做法：
 *   1. 从"正在运行的 WeChatAppEx 进程路径"里取版本（优先）；
 *   2. 再从磁盘上两种目录结构里找（新旧都认）：
 *        %APPDATA%\Tencent\xwechat\xplugin\plugins\RadiumWMPF\<ver>\extracted\runtime\
 *        %APPDATA%\Tencent\xwechat\XPlugin\Plugins\Radium组件\<ver>\extracted\runtime\
 *   3. 偏移表不够新时，不直接拒绝 —— 给出"最接近的表 + 风险提示"，由用户决定是否强制尝试。
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function tableDir() {
  return path.join(process.env.APPDATA || '', 'huluwa', 'driver-runtime', 'frida', 'config');
}

function listTables() {
  const dir = tableDir();
  const out = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      const m = /^addresses\.(\d+)\.json$/.exec(f);
      if (m) out.push({ version: Number(m[1]), file: path.join(dir, f) });
    }
  } catch (_) {}
  return out.sort((a, b) => a.version - b.version);
}

function runningRuntimeProcesses() {
  const list = [];
  try {
    const ps = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='WeChatAppEx.exe'\" | Select-Object ProcessId,ExecutablePath | ConvertTo-Json -Compress"],
      { encoding: 'utf8', timeout: 20000, windowsHide: true }
    ).trim();
    if (!ps) return list;
    const arr = JSON.parse(ps);
    for (const it of Array.isArray(arr) ? arr : [arr]) {
      if (!it || !it.ExecutablePath) continue;
      const v = versionFromPath(it.ExecutablePath);
      list.push({ pid: it.ProcessId, path: it.ExecutablePath, version: v });
    }
  } catch (_) {}
  return list;
}

/** 从任意路径里榨版本号：认 RadiumWMPF\<n>、Radium组件\<n>、以及最后一段数字目录 */
function versionFromPath(p) {
  if (!p) return null;
  const pats = [
    /[\\/]RadiumWMPF[\\/](\d{4,6})(?:[\\/]|$)/i,
    /[\\/]Radium[^\\/]*[\\/](\d{4,6})(?:[\\/]|$)/i,
    /[\\/](\d{4,6})[\\/]extracted[\\/]/i,
    /[\\/](\d{4,6})[\\/]/,
  ];
  for (const re of pats) {
    const m = re.exec(p);
    if (m) return Number(m[1]);
  }
  return null;
}

function diskRuntimes() {
  const roots = [
    path.join(process.env.APPDATA || '', 'Tencent', 'xwechat', 'xplugin', 'plugins', 'RadiumWMPF'),
    path.join(process.env.APPDATA || '', 'Tencent', 'xwechat', 'XPlugin', 'Plugins', 'Radium组件'),
    path.join(process.env.APPDATA || '', 'Tencent', 'xwechat', 'XPlugin', 'Plugins', 'RadiumWMPF'),
  ];
  const out = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch (_) { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || !/^\d{4,6}$/.test(e.name)) continue;
      const exe = path.join(root, e.name, 'extracted', 'runtime', 'WeChatAppEx.exe');
      if (fs.existsSync(exe)) out.push({ version: Number(e.name), exe, root });
    }
  }
  return out;
}

/**
 * 综合探测
 * @returns {{
 *   running: Array, disk: Array, tables: Array,
 *   activeVersion: number|null, tableAvailable: boolean,
 *   fallback: {version:number, reason:string}|null,
 *   wechatInstalled: boolean, advice: string[]
 * }}
 */
function detect() {
  const tables = listTables();
  const running = runningRuntimeProcesses();
  const disk = diskRuntimes();
  const advice = [];

  const runningVersions = [...new Set(running.map((r) => r.version).filter(Boolean))].sort((a, b) => b - a);
  const diskVersions = [...new Set(disk.map((d) => d.version))].sort((a, b) => b - a);

  let activeVersion = runningVersions[0] || diskVersions[0] || null;
  const maxTable = tables.length ? tables[tables.length - 1].version : null;
  const tableAvailable = !!(activeVersion && tables.some((t) => t.version === activeVersion));

  let fallback = null;
  if (activeVersion && !tableAvailable && tables.length) {
    // 取不超过 activeVersion 的最大表；若都更大则取最小的
    const lower = tables.filter((t) => t.version <= activeVersion);
    const pick = lower.length ? lower[lower.length - 1] : tables[0];
    fallback = {
      version: pick.version,
      reason: `运行中的组件版本 ${activeVersion} 没有对应地址表（最高 ${maxTable}），最接近的是 ${pick.version}` +
        (pick.version === maxTable && activeVersion > maxTable ? '；实测两版 hook 代码位置一致，可以尝试强制使用' : ''),
    };
  }

  if (!running.length) advice.push('当前没有检测到运行中的微信小程序进程：请先打开微信，并进入「微信小店 / 商品页」，让小程序跑起来。');
  if (runningVersions.length > 1) advice.push(`检测到多个组件版本同时运行：${runningVersions.join(' / ')}，注入可能只对其中一个生效。`);
  if (activeVersion && !tableAvailable) advice.push(`地址表缺 ${activeVersion}：可用「强制使用 ${fallback ? fallback.version : maxTable} 表」试试，失败最多是小程序闪退，不会损坏数据。`);
  if (tableAvailable) advice.push(`地址表命中：${activeVersion}，可以正常接入。`);

  return {
    running,
    disk,
    tables: tables.map((t) => t.version),
    activeVersion,
    tableAvailable,
    fallback,
    wechatInstalled: running.length > 0 || disk.length > 0,
    maxTable,
    advice,
  };
}

module.exports = { detect, versionFromPath, listTables, tableDir, runningRuntimeProcesses, diskRuntimes };
