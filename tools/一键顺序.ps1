# 一键顺序.ps1 —— 把"能连上"的那套顺序固化成一条命令
#
# 实测出来的门道（2026-10-22）：
#   ① 小程序和葫芦娃【一起】关掉（双边清零）
#   ② 先起葫芦娃，等驱动 9422 就绪
#   ③ 再打开微信小店（点卡片）→ 自动 attach，attached=1
#   反过来（先开小程序再开葫芦娃）在部分情况下不连。
#
# 用法：
#   .\一键顺序.ps1 -Check      只查现状（默认）
#   .\一键顺序.ps1 -Reset      双边清零 → 起葫芦娃 → 等你点卡片
#   .\一键顺序.ps1 -Watch 30   起监控，抓"连上"那一刻（分钟）

param(
  [switch]$Check,
  [switch]$Reset,
  [int]$Watch = 0,
  [string]$Exe = 'D:\huluwa\葫芦娃-微店截流.exe'
)
$ErrorActionPreference = 'SilentlyContinue'
$LOG = 'D:\huluwa_clone\logs\sequence.log'
New-Item -ItemType Directory -Force -Path (Split-Path $LOG) | Out-Null
function W($s) { $l = ("{0} {1}" -f (Get-Date).ToString('HH:mm:ss'), $s); Add-Content $LOG $l -Encoding UTF8; Write-Host $l }

function Get-State {
  $r = [ordered]@{ engine = 'down'; attached = 'NA'; refused = 'NA'; ctx = 0; connected = $false; ever = $false; wx = 0; huluwa = 0; proxy = 0 }
  $r.wx     = @(Get-Process WeChatAppEx).Count
  $r.huluwa = @(Get-Process | Where-Object { $_.ProcessName -like '*葫芦娃*' }).Count
  $r.proxy  = @(Get-Process proxy-service).Count
  try {
    $s = Invoke-RestMethod 'http://127.0.0.1:9422/drive/status' -TimeoutSec 3
    $r.engine    = 'up'
    $r.attached  = $s.inject.attached
    $r.refused   = $s.inject.refused
    $r.ctx       = @($s.execContexts).Count
    $r.connected = $s.connected
    $r.ever      = $s.everConnected
  } catch {}
  [pscustomobject]$r
}

function Show-State($st, $tag) {
  W ("[{0}] 引擎={1} attached={2} refused={3} ctx={4} connected={5} | 葫芦娃进程={6} proxy={7} 小程序={8}" -f `
      $tag, $st.engine, $st.attached, $st.refused, $st.ctx, $st.connected, $st.huluwa, $st.proxy, $st.wx)
}

# ---------- 只查 ----------
if ($Check -or (-not $Reset -and $Watch -eq 0)) {
  Show-State (Get-State) 'check'
  if ((Get-State).attached -ne 'NA' -and [int](Get-State).attached -ge 1) {
    Write-Host "✅ 现在就是连着的，可以直接采集。" -ForegroundColor Green
  } else {
    Write-Host "🔴 现在没连上。要连请跑： .\一键顺序.ps1 -Reset" -ForegroundColor Yellow
  }
  return
}

# ---------- 双边清零 + 按序重开 ----------
if ($Reset) {
  W '=== 双边清零 开始 ==='

  W '① 关掉微信小程序宿主（这会关掉你打开的小程序窗口）'
  $wx = @(Get-Process WeChatAppEx)
  W ("  杀掉 {0} 个 WeChatAppEx" -f $wx.Count)
  foreach ($p in $wx) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 2

  W '② 关掉葫芦娃与它的代理（含引擎）'
  foreach ($p in @(Get-Process | Where-Object { $_.ProcessName -like '*葫芦娃*' -or $_.ProcessName -eq 'proxy-service' })) {
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
  }
  # 清掉可能残留的引擎（只清 driver-runtime 那一个）
  foreach ($e in @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*driver-runtime*' })) {
    Stop-Process -Id $e.ProcessId -Force -ErrorAction SilentlyContinue
  }
  Start-Sleep -Seconds 3
  Show-State (Get-State) '清零后'

  W '③ 先起葫芦娃（顺序的关键：它必须在小程序之前起来）'
  if (-not (Test-Path $Exe)) { W "!! 找不到 $Exe"; return }
  Start-Process -FilePath $Exe -WorkingDirectory (Split-Path $Exe) | Out-Null

  $ok = $false
  for ($i = 1; $i -le 45; $i++) {
    Start-Sleep -Seconds 1
    try { Invoke-RestMethod 'http://127.0.0.1:9422/drive/status' -TimeoutSec 2 | Out-Null; $ok = $true; W "   驱动就绪（第 $i 秒）"; break } catch {}
  }
  if (-not $ok) {
    W '!! 45 秒内驱动没就绪 —— 大概率停在登录页，请你在葫芦娃窗口点一次【登录】'
    return
  }
  Show-State (Get-State) '驱动就绪'

  W '=== 现在请你打开微信小店（点那张商品卡片）==='
  W '    它在 0 到 1 之间的那一刻，我会响铃并写进日志。'
  W '    如果你要我一直盯着，跑： .\一键顺序.ps1 -Watch 30'
  foreach ($n in 1..3) { [console]::beep(900, 150); Start-Sleep -Milliseconds 100 }
  return
}

# ---------- 只监控 ----------
if ($Watch -gt 0) {
  $end = (Get-Date).AddMinutes($Watch); $prev = ''; $hit = $false
  W ("=== 监控 {0} 分钟（每 2 秒，只记变化）===" -f $Watch)
  while ((Get-Date) -lt $end) {
    $st = Get-State
    $sig = "$($st.engine)|$($st.attached)|$($st.refused)|$($st.ctx)|$($st.connected)|$($st.wx)"
    if ($sig -ne $prev) { Show-State $st 'mon'; $prev = $sig }

    if (-not $hit -and $st.attached -ne 'NA' -and [int]$st.attached -ge 1) {
      $hit = $true
      W '★★★ 连上了 ★★★'
      try {
        Invoke-RestMethod 'http://127.0.0.1:9422/drive/status' -TimeoutSec 4 |
          ConvertTo-Json -Depth 6 |
          Set-Content "D:\huluwa_clone\logs\hit-$(Get-Date -Format 'yyyyMMdd-HHmmss').json" -Encoding UTF8
      } catch {}
      1..3 | ForEach-Object { [console]::beep(1200, 180); Start-Sleep -Milliseconds 120 }
    }
    Start-Sleep -Seconds 2
  }
  W ("=== 监控结束 · 命中={0} ===" -f $hit)
}
