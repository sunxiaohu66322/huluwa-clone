# 抓连接 v2 —— 只记"变化"，不记噪音
# 盯四个关键信号：att 值 / refused / ctx 数 / pid_appid 记忆本大小 / 新 WeChatAppEx 进程
param(
  [int]$Minutes = 30,
  [string]$Log = "D:\huluwa_clone\logs\catch-attach.log"
)
$ErrorActionPreference = 'SilentlyContinue'
New-Item -ItemType Directory -Force -Path (Split-Path $Log) | Out-Null
function W($s) { $line = ("{0} {1}" -f (Get-Date).ToString('HH:mm:ss.fff'), $s); Add-Content -Path $Log -Value $line -Encoding UTF8; Write-Host $line }

W "=== 抓连接 v2 开始 · 上限 ${Minutes} 分钟 ==="

$end      = (Get-Date).AddMinutes($Minutes)
$prevSig  = ''
$prevPids = @{}
$hitAt    = $null

while ((Get-Date) -lt $end) {
  # --- 引擎状态 ---
  $st = $null
  try { $st = Invoke-RestMethod 'http://127.0.0.1:9422/drive/status' -TimeoutSec 2 } catch {}
  $att = 'NA'; $ref = 'NA'; $ctx = 0; $conn = 'NA'; $ever = 'NA'; $err = ''
  if ($st) {
    $att  = $st.inject.attached
    $ref  = $st.inject.refused
    $ctx  = @($st.execContexts).Count
    $conn = $st.connected
    $ever = $st.everConnected
    $err  = $st.inject.lastError
  }

  # --- 记忆本（注入成功的直接产物）---
  $memFile = "$env:APPDATA\huluwa\pid_appid.json"
  $memSize = if (Test-Path $memFile) { (Get-Item $memFile).Length } else { -1 }

  # --- 小程序进程 ---
  $wx = @(Get-Process WeChatAppEx -ErrorAction SilentlyContinue)
  $pids = @{}
  foreach ($w in $wx) { $pids[[string]$w.Id] = $w.StartTime.ToString('HH:mm:ss') }

  $sig = "$att|$ref|$ctx|$conn|$ever|$memSize|$($wx.Count)"
  if ($sig -ne $prevSig) {
    W ("att={0} ref={1} ctx={2} conn={3} ever={4} 记忆本={5}B wx={6} err=[{7}]" -f $att,$ref,$ctx,$conn,$ever,$memSize,$wx.Count,$err)
    $prevSig = $sig
  }

  foreach ($k in $pids.Keys) {
    if (-not $prevPids.ContainsKey($k)) { W ("  + 新进程 pid={0} 起={1}" -f $k, $pids[$k]) }
  }
  foreach ($k in $prevPids.Keys) {
    if (-not $pids.ContainsKey($k)) { W ("  - 进程消失 pid={0}" -f $k) }
  }
  $prevPids = $pids

  # --- 命中：第一次 att >= 1 ---
  if (-not $hitAt -and $att -ne 'NA' -and [int]$att -ge 1) {
    $hitAt = Get-Date
    W "★★★ 注入成功 attached=$att ctx=$ctx 记忆本=${memSize}B ★★★"
    try {
      $snap = Invoke-RestMethod 'http://127.0.0.1:9422/drive/status' -TimeoutSec 4
      $snap | ConvertTo-Json -Depth 6 | Set-Content -Path "D:\huluwa_clone\logs\hit-status-$(Get-Date -Format 'yyyyMMdd-HHmmss').json" -Encoding UTF8
      W "  已存命中快照"
    } catch { W "  快照失败: $($_.Exception.Message)" }
    1..3 | ForEach-Object { [console]::beep(1200, 180); Start-Sleep -Milliseconds 120 }
  }

  Start-Sleep -Milliseconds 900
}

W "=== 抓连接 v2 结束 · 命中=$(if($hitAt){'是 @ '+$hitAt.ToString('HH:mm:ss')}else{'否'}) ==="
